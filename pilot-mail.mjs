import './quiet-git.mjs';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mailVerifier, peerAccess, strictProfile } from './identity.mjs';
import { on } from 'node:events';
import { readFile } from 'node:fs/promises';
import { failureSource, goalChain } from './goal-chain.mjs';
import { failureInfo, failureText } from './execution-failure.mjs';
import { gitHint, retryGitFetch, revisionReader } from './git-network.mjs';
import { resolveRoute, requirePeer } from './routing.mjs';
import { load } from './pilot-spaces.mjs';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Worker, parentPort, workerData } from 'node:worker_threads';

const run = promisify(execFile);
const subject = 'agent-mail-pilot/collab';
const isName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const terminal = state => state === 'DONE' || state === 'BLOCKED' || state === 'RESPONSE' || state === 'online';
const progressTtl = 5 * 60_000;

export function duration(value, flag, minimum) {
  const ms = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(ms) || ms < minimum || ms > 2147483647) {
    throw new Error(`${flag} must be an integer between ${minimum} and 2147483647 ms`);
  }
  return ms;
}

// Acknowledgement moves the same message from inbox to read. Read Git at one
// revision; on disk follow a move that races the list/get pair. Never ack.
export async function history(backend, names, thread, ping, home = process.env.AGENTCOMM_PROFILE_HOME) {
  const verified = mailVerifier(home);
  const select = key => {
    const [box, recipient, file, extra] = key.split('/');
    return (box === 'inbox' || box === 'read') && (ping ? recipient === ping.from : names.has(recipient)) && file?.endsWith('.json') && !extra;
  };
  const messages = new Map();
  const chats = new Map();
  const progress = [];
  let pong;
  let pongBody;
  function add(key, bytes) {
    let mail, body;
    try {
      mail = JSON.parse(bytes.toString('utf8'));
      if (mail?.thread !== thread || !isName(mail.id) || mail.to !== key.split('/')[1] ||
          !names.has(mail.from) || !verified(mail)) return;
      body = JSON.parse(mail.body);
      if (mail.subject !== (body?.type === 'GOAL' && body.readOnly === true ? 'agent-mail-pilot/review' : subject)) return;
    } catch { return; }
    if (!hasText(body?.text)) return;
    // Probe replies and progress never enter either business reply chain.
    if (ping) {
      if (body.type === 'PONG' && body.text === 'online' && body.replyTo === ping.id &&
          mail.from === ping.peer && mail.to === ping.from) {
        if (pong && (pong.messageId !== mail.id || pongBody !== mail.body)) {
          throw new Error(`Conflicting replies in ${thread}; refusing to infer completion`);
        }
        pongBody = mail.body;
        pong = { messageId: mail.id };
        if (typeof body.chatEnabled === 'boolean') pong.chatEnabled = body.chatEnabled;
        if (typeof body.readOnlyReview === 'boolean') pong.readOnlyReview = body.readOnlyReview;
        if (ping.project && body.project === ping.project && typeof body.projectAvailable === 'boolean') {
          pong.projectAvailable = body.projectAvailable;
        }
      }
      return;
    }
    if (body.type === 'PROGRESS') {
      if (typeof mail.ts === 'string' && isName(body.replyTo) && ['received','running','deferred'].includes(body.text)) {
        progress.push({ from: mail.from, to: mail.to, replyTo: body.replyTo, stage: body.text, at: Date.parse(mail.ts) });
      }
      return;
    }
    const chat = body.type === 'CHAT' || body.type === 'RESPONSE';
    if (chat) {
      if (mail.from === mail.to || (body.type === 'CHAT' ? body.replyTo !== undefined : !isName(body.replyTo))) return;
    } else if (body.type === 'GOAL') {
      if (mail.from !== mail.to || !names.has(body.peer) || body.peer === mail.from || body.replyTo !== undefined) return;
    } else if (!['TASK', 'RESULT', 'DONE', 'BLOCKED'].includes(body.type) || mail.from === mail.to || !isName(body.replyTo)) return;
    const previous = messages.get(mail.id) ?? chats.get(mail.id);
    if (previous && (previous.from !== mail.from || previous.to !== mail.to || previous.body !== mail.body)) {
      throw new Error(`Conflicting message ID in ${thread}; refusing to infer completion`);
    }
    // Keep chat replies out of the goal decision chain, even on a shared thread.
    mail.envelope = body;
    if (chat) {
      mail.order = key.slice(key.lastIndexOf('/') + 1);
      chats.set(mail.id, mail);
    } else messages.set(mail.id, mail);
  }
  await readSelected(backend, select, add);
  return { messages, chats, progress, pong };
}

export async function readSelected(backend, select, add) {
  if (backend.snapshot) {
    const { bodies } = await backend.snapshot('', { bodies: select });
    for (const [key, bytes] of bodies) add(key, bytes);
  } else {
    for (const key of await backend.list('')) {
      if (!select(key)) continue;
      try { add(key, await backend.get(key)); }
      catch (error) {
        if (error.code !== 'ENOENT' || !key.startsWith('inbox/')) throw error;
        add(key, await backend.get(key.replace(/^inbox\//, 'read/')));
      }
    }
  }
}

// Only an unanswered request at the tip of the chain can have live progress.
function pending(receipt, request, progress) {
  const now = Date.now();
  let latest;
  for (const item of progress) {
    if (item.replyTo !== request.id || item.from !== request.to || item.to !== request.from ||
        !(item.at <= now && item.at > now - progressTtl)) continue;
    if (!latest || item.at > latest.at || (item.at === latest.at && item.stage === 'running')) latest = item;
  }
  if (latest) receipt.progress = { stage: latest.stage, expires: latest.at + progressTtl };
  return receipt;
}

function traceChat({ chats, progress }, agent, thread, seed) {
  // Watch the latest question involving this mailbox across inbox/read.
  // Pin both endpoints and the ID once selected, just like --wait.
  let question;
  for (const item of chats.values()) {
    if (item.envelope.type !== 'CHAT' || (item.from !== agent && item.to !== agent) ||
        (seed && (item.id !== seed.id || item.from !== seed.from || item.to !== seed.peer))) continue;
    if (question && (question.envelope.project !== item.envelope.project ||
        (question.from === agent ? question.to : question.from) !== (item.from === agent ? item.to : item.from))) {
      throw new Error(`Ambiguous thread in ${thread}; specify --request ID`);
    }
    if (!question || item.order > question.order) question = item;
  }
  if (!question) return;
  const { id, from, to: peer } = question;
  let reply;
  for (const item of chats.values()) {
    if (item.envelope.type !== 'RESPONSE' || item.envelope.replyTo !== id ||
        item.from !== peer || item.to !== from) continue;
    if (item.envelope.project !== undefined && item.envelope.project !== question.envelope.project) {
      throw new Error(`Conflicting replies in ${thread}; refusing to infer completion`);
    }
    if (reply) throw new Error(`Conflicting replies in ${thread}; refusing to infer completion`);
    reply = item;
  }
  const receipt = { id, thread, from, peer };
  if (!reply) return pending({ ...receipt, state: 'queued' }, question, progress);
  const response = { ...receipt, state: 'RESPONSE', messageId: reply.id };
  if (reply.envelope.failed === true) {
    const failure = failureInfo(reply);
    return { ...response, failed: true, failure, text: failureText(failure.code) };
  }
  return { ...response, text: reply.envelope.text };
}

// Order by causality, not filenames or clocks on different machines. The
// coordinator decides after GOAL or RESULT; only the delegate answers TASK.
export function trace(snapshot, agent, thread, seed, request) {
  // Resolve the receipt against approved history, never against the latest question.
  if (!seed && request) {
    const chat = snapshot.chats.get(request);
    if (chat?.envelope.type === 'CHAT') seed = { id: request, from: chat.from, peer: chat.to };
    else {
      const goal = snapshot.messages.get(request);
      if (goal?.envelope.type !== 'GOAL') return;
      seed = { id: request, coordinator: goal.from, peer: goal.envelope.peer };
    }
  }
  if (seed?.from) return traceChat(snapshot, agent, thread, seed);
  const { messages, progress } = snapshot;
  const goals = [...messages.values()].filter(({ id, from, envelope }) => envelope.type === 'GOAL' &&
    (from === agent || envelope.peer === agent) && (!seed ||
      ((id === seed.id || (seed.readOnly === true && seed.id === undefined)) && from === seed.coordinator && envelope.peer === seed.peer)));
  if (!goals.length) return seed ? undefined : traceChat(snapshot, agent, thread);
  if (!seed && [...snapshot.chats.values()].some(item => item.envelope.type === 'CHAT' && (item.from === agent || item.to === agent))) {
    throw new Error(`Ambiguous thread in ${thread}; specify --request ID`);
  }
  if (goals.length !== 1) throw new Error(`Ambiguous GOAL in ${thread}; refusing to infer completion`);
  const [goal] = goals;
  const { id, from: coordinator, envelope: { peer } } = goal;
  if (seed?.readOnly === true && (goal.envelope.readOnly !== true || goal.envelope.project !== seed.project ||
      (seed.objectiveHash && createHash('sha256').update(goal.envelope.text).digest('hex') !== seed.objectiveHash))) {
    throw new Error(`Invalid goal chain in ${thread}; refusing to infer completion`);
  }
  const chain = goalChain(messages, goal, thread);
  const latest = chain.at(-1);
  const state = latest === goal ? 'queued' : latest.envelope.type;
  const receipt = { id, thread, coordinator, peer, state, messageId: latest.id };
  if (state === 'TASK' || state === 'RESULT') pending(receipt, latest, progress);
  if (state === 'RESULT' && latest.envelope.failed !== true) {
    const missing = latest.envelope.needInfo?.missing;
    // Mail can contain sensitive data and control characters. Report only the count.
    if (Array.isArray(missing) && missing.length && missing.every(hasText)) receipt.missingCount = missing.length;
  }
  const failure = failureSource(chain);
  if (failure) receipt.failure = failure;
  if (terminal(state)) receipt.text = failure ? failureText(failure.code) : latest.envelope.text;
  if (terminal(state) && goal.envelope.readOnly === true) {
    const result = chain.at(-2);
    if (result?.envelope.type === 'RESULT' && !result.envelope.failed) receipt.result = { id: result.id, text: result.envelope.text };
  }
  return receipt;
}

// Dashboard only. Watch the listener's branch-specific tracking ref while
// normal Git reads continue. Never open/init a cache, fetch into it, or use
// the SDK's generic tip, which can refer to another branch of this remote.
async function localProbe(store, root, seed) {
  if (!/^[\w][\w./-]*$/.test(store.branch) || store.branch.includes('..')) return;
  const view = Object.create(store);
  view.dir = join(root, basename(store.dir));
  const ref = `refs/remotes/origin/${store.branch}`;
  const names = new Set([seed.from, seed.peer]);
  let previous;
  for (;;) {
    const tip = (await readFile(join(view.dir, ref), 'utf8')).trim();
    if (tip !== previous && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tip)) {
      const origin = await view.git(['config', '--local', '--get', 'remote.origin.url']);
      if (origin.toString().trim() !== store.remote) return;
      view.tip = async () => tip;
      const { pong } = await history(view, names, seed.thread, seed);
      if (pong) {
        parentPort.postMessage({ ...seed, state: 'online', ...pong, local: true });
        return;
      }
      previous = tip;
    }
    await delay(250);
  }
}

// SDK environment (proxy, cache, Git timeout) is process-local. A worker keeps
// it profile-specific and lets the caller bound even a stalled SDK operation.
async function readMailbox({ agent, peers, thread, pollMs, seed, probe, request, quickProbe, listenerCache }) {
  const { AGENTCOMM_CLI: cli, AGENTCOMM_BACKEND: uri } = process.env;
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  // The listener launches agentcomm in the profile workspace, whereas workers
  // inherit the pilot invocation directory. Resolve relative file buses there.
  const backend = await createBackend(uri.startsWith('file://')
    ? `file://${resolve(process.env.AGENTCOMM_WORKSPACE, uri.slice('file://'.length))}` : uri);
  if (!thread) {
    const roster = new Map(peers.map(name => [name, { name, approved: true, registered: false }]));
    const registry = backend.snapshot ? (await backend.snapshot('agents/', { bodies: key => key.endsWith('.json') })).bodies : undefined;
    const bus = new Bus(registry ? { list: async () => registry.keys(), get: async key => registry.get(key) } : backend);
    for (const { name, status, lastSeen } of await bus.agents()) {
      if (!isName(name) || name === agent) continue;
      roster.set(name, { name, approved: peers.includes(name), registered: true, status, lastSeen });
    }
    parentPort.postMessage({ peers: [...roster.values()] });
    return;
  }
  let previous;
  const project = (store, selection) => history(store, new Set(selection.split(',')), thread, probe ? seed : undefined);
  const readRevision = backend.snapshot && revisionReader(backend, project);
  if (readRevision?.close) process.once('exit', readRevision.close);
  // Missing, packed or unreadable refs leave the normal remote reader in
  // charge. Both paths share the parent's deadline and stop on termination.
  const local = probe && listenerCache && backend.snapshot
    ? localProbe(backend, listenerCache, seed).catch(() => undefined) : undefined;
  for (;;) {
    const started = performance.now();
    const selection = (seed ? [seed.coordinator ?? seed.from, seed.peer] : [agent, ...peers]).join(',');
    let snapshot;
    try {
      snapshot = readRevision ? await retryGitFetch(() => readRevision(selection)) : await project(backend, selection);
    } catch (error) {
      // Only defer fetch failures. Protocol conflicts must still fail closed.
      if (local && /^agentcomm: git fetch (failed|on )/.test(error.message)) {
        parentPort.postMessage({ localOnly: true });
        await local;
      }
      throw error;
    }
    if (probe) {
      if (snapshot.pong) {
        parentPort.postMessage({ ...seed, state: 'online', ...snapshot.pong });
        return;
      }
    } else {
      const result = trace(snapshot, agent, thread, seed, request);
      // Refresh the expiry when a new receipt arrives, even at the same stage.
      if (!previous || previous.state !== result?.state || previous.progress?.stage !== result?.progress?.stage ||
          previous.missingCount !== result?.missingCount ||
          previous.progress?.expires !== result?.progress?.expires) {
        parentPort.postMessage(result ?? { thread, state: 'waiting for an approved GOAL or CHAT' });
        previous = result ?? {};
      }
      if (terminal(result?.state)) return;
      seed ??= result;
    }
    const interval = readRevision?.fast && quickProbe ? 1500 : pollMs;
    await delay(backend.snapshot ? Math.max(1000, interval - (performance.now() - started)) : interval);
  }
}

if (workerData?.pilotMailbox) {
  try { await readMailbox(workerData.pilotMailbox); }
  catch (error) {
    // SDK errors can include authenticated remote URLs. Only relay our own
    // protocol diagnostics, not arbitrary Git output or mailbox contents.
    const diagnostic = /^(Conflicting (?:message ID|replies)|Invalid goal chain|Ambiguous GOAL) in [A-Za-z0-9_-]+; refusing to infer completion$/.test(error.message) ||
      /^Ambiguous thread in [A-Za-z0-9_-]+; specify --request ID$/.test(error.message);
    const reason = diagnostic ? error.message : 'Mailbox offline or unreadable. ' +
      (process.env.AGENTCOMM_BACKEND.startsWith('git+') ? gitHint(error) :
        'Check the configured backend, agentcomm installation, access and proxy.');
    parentPort.postMessage({ error: reason });
  }
}

function resumeHint(ctx, thread, request) {
  const scope = ctx.name ? ` --space ${ctx.name}` : ' (use the same --home)';
  const pin = request ? ` --request ${request}` : '';
  return ` Resume with watch --thread ${thread}${pin}${scope}; do not resubmit.`;
}

export async function observe(ctx, { thread, seed, timeoutMs, pollMs, quiet = false, once = false }) {
  const { config, env, action, opts: { request } } = ctx;
  const probe = action === 'probe';
  const { agent, peers } = config;
  const signal = AbortSignal.timeout(timeoutMs);
  const worker = new Worker(new URL(import.meta.url), {
    env, workerData: { pilotMailbox: { agent, peers, thread, seed, pollMs, probe, request,
      listenerCache: ctx.listenerCache, quickProbe: probe && ctx.opts.pollMs === undefined } },
  });
  let current = seed, lastStatus, expiry;
  let localOnly = false;
  const resume = () => thread && !probe ? resumeHint(ctx, thread, current?.id ?? seed?.id ?? request) : '';
  const status = () => {
    const { state = 'checking mailbox', progress, missingCount } = current ?? {};
    if (current?.failure) {
      const { mailbox, requestId, code } = current.failure;
      return `${state} (${code ?? 'EXECUTION_FAILED'} reported by ${mailbox}, check listener log for ${requestId})`;
    }
    if (missingCount) return `${state} (NEED_INFO, ${missingCount} missing input${missingCount === 1 ? '' : 's'}, awaiting coordinator follow-up)`;
    return progress?.expires > Date.now() ? `${state} (${progress.stage})` : state;
  };
  const report = (heartbeat = false) => {
    const next = status();
    if (heartbeat || next !== lastStatus) console.error(`[${thread}] ${next}`);
    lastStatus = next;
  };
  if (thread && !quiet) report();
  const heartbeat = thread && !quiet && setInterval(report, 30000, true);
  try {
    for await (const [result] of on(worker, 'message', { signal, close: ['exit'] })) {
      if (result.localOnly) {
        localOnly = true;
        ctx.onProbeLocalOnly?.();
        continue;
      }
      if (result.error) throw new Error(result.error + resume());
      if (once || !thread || terminal(result.state)) return result;
      current = result;
      if (quiet) continue;
      report();
      clearTimeout(expiry);
      if (result.progress) {
        expiry = setTimeout(report, result.progress.expires - Date.now());
      }
    }
    throw new Error(`Mailbox reader exited unexpectedly.${resume()}`);
  } catch (error) {
    if (!signal.aborted) throw error;
    if (localOnly) throw new Error('Mailbox read failed and no local reply was confirmed before the deadline.');
    if (probe) return { ...seed, state: 'unknown' };
    throw new Error(`Mailbox ${thread ? 'watch' : 'discovery'} timed out after ${timeoutMs} ms (${status()}).${resume()}`);
  } finally {
    clearTimeout(expiry);
    clearInterval(heartbeat);
    await worker.terminate();
  }
}

export async function submit({ config, env }, argv, operation, input) {
  try {
    if (process.platform === 'win32') argv.unshift('--import', new URL('./quiet-git.mjs', import.meta.url).href);
    const command = run(process.execPath, argv, {
      env, cwd: config.workspace, windowsHide: true, timeout: 180000,
    });
    const sending = input === undefined ? undefined : pipeline([input], command.child.stdin);
    const [{ stdout }] = await Promise.all([command, sending]);
    return JSON.parse(stdout);
  } catch {
    // Never expose the command or the message body in diagnostics.
    throw new Error(`${operation} unconfirmed: mailbox offline, command failed or timed out.`);
  }
}

export async function sendDirect(ctx, peer, thread, envelope) {
  // A snapshot or a PING can take long enough for the operator to revoke a peer.
  if (['send','review'].includes(ctx.action) && JSON.stringify(load(ctx)) !== JSON.stringify(ctx.config)) {
    throw new Error('Profile changed during routing. No work sent. Review the current space.');
  }
  const { agent, cli, backend } = ctx.config;
  const body = JSON.stringify(envelope);
  const goal = envelope.type === 'GOAL';
  const subject = goal && envelope.readOnly === true ? 'agent-mail-pilot/review' : 'agent-mail-pilot/collab';
  const access = peerAccess(ctx.config, peer);
  if (!access || (goal && !['read','write'].includes(access)) ||
      (envelope.type === 'CHAT' && (access === 'probe' || (access === 'chat' && envelope.project !== undefined)))) {
    throw new Error(`No local permission for this exchange with ${peer}. Check identity and access.`);
  }
  const to = goal ? agent : peer;
  const operation = goal ? 'Goal' : envelope.type === 'PING' ? 'Probe' : 'Chat';
  let delivery;
  try {
    const submission = `${operation} submission`;
    delivery = backend.startsWith('git+') || strictProfile(ctx.config)
      ? await submit(ctx, [fileURLToPath(new URL('./git-inbox.mjs', import.meta.url))], submission,
        JSON.stringify({ send: { from: agent, to, thread, body, subject } }))
      : await submit(ctx, [cli, '--as', agent, '--backend', backend, '--direct', '--json',
        '--thread', thread, '--subject', subject, 'send', to], submission, body);
    if (!isName(delivery?.id) || delivery.from !== agent || delivery.to !== to || delivery.thread !== thread ||
        delivery.subject !== subject || delivery.body !== body) throw new Error(`Unexpected ${operation} receipt.`);
  } catch (error) {
    if (operation === 'Probe') throw error;
    // A follow-up can share a thread with an older completed question. Without
    // its receipt, a bare watch cannot establish that this send succeeded.
    const hint = ctx.opts.thread ? ` Check the original mailbox history for ${thread}; do not resubmit or assume the latest answer is yours.`
      : resumeHint(ctx, thread);
    throw new Error(error.message + hint);
  }
  const sender = goal ? { coordinator: agent } : { from: agent };
  return { id: delivery.id, thread, ...sender, peer, state: 'queued' };
}

export function validateProfile({ config, env }) {
  const { agent, peers, backend, cli } = config;
  if (!isName(agent) || !Array.isArray(peers) || !peers.every(isName) || !hasText(cli) ||
      !/^(file|git\+(file|https?|ssh)):\/\/.+/.test(backend) || env.AGENTCOMM_BACKEND !== backend ||
      env.AGENTCOMM_AGENT !== agent || env.AGENTCOMM_CLI !== cli) {
    throw new Error('Invalid mail profile. Check the mailbox, peers, agentcomm CLI and file:// or git+ backend.');
  }
}

export function validateSend({ env }, project) {
  if (env.PILOT_IN_LISTENER === '1' || process.env.PILOT_IN_LISTENER === '1') {
    throw new Error('Nested sends are disabled inside listener runs');
  }
  if (project !== undefined && !isName(project)) throw new Error('Use --project ALIAS with mailbox name syntax');
}

async function ping(ctx, peer, project, quiet) {
  const { opts = {}, config } = ctx;
  validateProfile(ctx);
  validateSend(ctx, project);
  requirePeer(config, peer);
  const timeoutMs = duration(opts.timeoutMs ?? 60000, '--timeout-ms', 1);
  const pollMs = duration(opts.pollMs ?? 3000, '--poll-ms', 1000);
  const start = performance.now();
  const seed = await sendDirect(ctx, peer, `probe-${randomUUID()}`, { type: 'PING', text: 'probe', project });
  if (project) seed.project = project;
  const submitted = performance.now();
  const submitMs = Math.round(submitted - start);
  ctx.onProbeSubmitted?.(submitMs);
  const result = await observe({ ...ctx, action: 'probe', opts }, { thread: seed.thread, seed, timeoutMs, pollMs, quiet });
  if (quiet && result.state === 'online') {
    result.timing = { submitMs, waitMs: Math.round(performance.now() - submitted) };
    if (result.local) result.timing.local = true;
  }
  return result;
}

export async function probePeer(ctx, peer, project) {
  return ping(ctx, peer, project, true);
}

async function preflight(ctx, peer, project) {
  const result = await probePeer(ctx, peer, project);
  if (result.state !== 'online') throw new Error(`Probe timed out for ${peer}. No work sent.`);
  if (project && result.projectAvailable !== true) throw new Error(`Project availability unconfirmed for ${peer}. No work sent.`);
  if (ctx.opts.text !== undefined && result.chatEnabled !== true) throw new Error(`Chat intake unconfirmed for ${peer}. No work sent.`);
}

export async function mail(ctx) {
  const { action, args, config, opts } = ctx;
  // Local routing metadata never belongs in a shared envelope.
  const print = value => console.log(JSON.stringify(ctx.name ? { space: ctx.name, ...value } : value, null, 2));
  if (action === 'probe') {
    if (args.length) throw new Error('Unexpected arguments for probe');
    const result = await ping(ctx, opts.peer, opts.project, false);
    if (result.state === 'unknown') process.exitCode = 1;
    return print(result);
  }
  validateProfile(ctx);
  const { agent, backend, cli } = config;
  const publish = action === 'capability' && args.length === 1 && args[0] === 'publish';
  if (!publish && args.length) throw new Error(`Unexpected arguments for ${action}`);
  if (publish) {
    const { description } = opts;
    if (!hasText(description)) throw new Error('Use capability publish --description "public capability summary"');
    const record = await submit(ctx, [cli, '--as', agent, '--backend', backend, '--direct', '--json',
      'register', '--status', description], 'Capability registration');
    if (record?.name !== agent || record.status !== description) throw new Error('Unexpected registration receipt; check peers before retrying');
    return print({ name: agent, status: record.status, state: 'published' });
  }
  if (action === 'peers') {
    const result = await observe(ctx, { timeoutMs: 180000 });
    if (strictProfile(config)) {
      for (const entry of result.peers) {
        entry.approved = Boolean(peerAccess(config, entry.name));
        delete entry.status; // Registry descriptions are not signed.
      }
    }
    return print(result);
  }
  if (!['send', 'watch'].includes(action)) throw new Error('Use send, probe, watch, peers or capability publish --description TEXT');
  const timeoutMs = duration(opts.timeoutMs ?? 1800000, '--timeout-ms', 1);
  const pollMs = duration(opts.pollMs ?? (opts.wait && backend.startsWith('git+') ? 3000 : 15000), '--poll-ms', 1000);
  let thread = opts.thread, seed;
  if (opts.request !== undefined && !isName(opts.request)) throw new Error('Use --request ID from the original receipt');
  if (action === 'send') {
    const { objective, text } = opts;
    let { peer, project } = opts;
    validateSend(ctx, project);
    const implicit = opts.auto === true && peer === undefined;
    if (!implicit) requirePeer(config, peer);
    if ((text === undefined) === (objective === undefined)) {
      throw new Error('Choose exactly one of --text TEXT or --objective TEXT');
    }
    if (text !== undefined) {
      if (!hasText(text) || text.length > 12000) throw new Error('Provide --text TEXT (1–12000 characters)');
      if (thread !== undefined && !isName(thread)) throw new Error('Use --thread ID with letters, digits, underscores or hyphens');
    } else {
      if (thread !== undefined) throw new Error('--thread is only supported with --text');
      if (!hasText(objective) || objective.length > 12000) throw new Error('Provide --objective TEXT (1–12000 characters)');
    }
    if (implicit || thread) {
      const route = await resolveRoute(ctx);
      ({ peer, project } = route);
      if (implicit) console.error(`Selected ${peer} by ${route.reason}.`);
      if (!thread) await preflight(ctx, peer, project);
    }
    if (text !== undefined) {
      thread ??= `chat-${randomUUID()}`;
      seed = await sendDirect(ctx, peer, thread, { type: 'CHAT', text, project, track: true });
    } else {
      seed = await sendDirect(ctx, peer, `goal-${randomUUID()}`, { type: 'GOAL', peer, text: objective, project, track: true });
    }
    if (!opts.wait) return print(seed);
    console.error(`Request ${seed.id}.${resumeHint(ctx, seed.thread, seed.id)}`);
    thread = seed.thread;
  }
  if (!isName(thread)) throw new Error('Use watch --thread ID from a send receipt');
  const result = await observe(ctx, { thread, seed, timeoutMs, pollMs });
  if (result.state === 'BLOCKED' || result.failed) process.exitCode = 2;
  print(result);
}
