import { execFile } from 'node:child_process';
import { on } from 'node:events';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Worker, parentPort, workerData } from 'node:worker_threads';

const run = promisify(execFile);
const subject = 'agent-mail-pilot/collab';
const isName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const terminal = state => state === 'DONE' || state === 'BLOCKED';
const print = value => console.log(JSON.stringify(value, null, 2));

function duration(value, flag, minimum) {
  const ms = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(ms) || ms < minimum || ms > 2147483647) {
    throw new Error(`${flag} must be an integer between ${minimum} and 2147483647 ms`);
  }
  return ms;
}

// Acknowledgement moves the same message from inbox to read. Read Git at one
// revision; on disk follow a move that races the list/get pair. Never ack.
async function history(backend, names, thread) {
  const select = key => {
    const [box, recipient, file, extra] = key.split('/');
    return (box === 'inbox' || box === 'read') && names.has(recipient) && file?.endsWith('.json') && !extra;
  };
  const messages = new Map();
  function add(key, bytes) {
    let mail, body;
    try {
      mail = JSON.parse(bytes.toString('utf8'));
      if (mail?.thread !== thread || mail.subject !== subject || !isName(mail.id) ||
          mail.to !== key.split('/')[1] || !names.has(mail.from)) return;
      body = JSON.parse(mail.body);
    } catch { return; }
    if (!hasText(body?.text)) return;
    if (body.type === 'GOAL') {
      if (mail.from !== mail.to || !names.has(body.peer) || body.peer === mail.from || body.replyTo !== undefined) return;
    } else if (!['TASK', 'RESULT', 'DONE', 'BLOCKED'].includes(body.type) || mail.from === mail.to || !isName(body.replyTo)) return;
    const previous = messages.get(mail.id);
    if (previous && (previous.from !== mail.from || previous.to !== mail.to || previous.body !== mail.body)) {
      throw new Error(`Conflicting message ID in ${thread}; refusing to infer completion`);
    }
    messages.set(mail.id, { ...mail, envelope: body });
  }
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
  return messages;
}

// Order by causality, not filenames or clocks on different machines. The
// coordinator decides after GOAL or RESULT; only the delegate answers TASK.
function trace(messages, agent, thread, seed) {
  const goals = [...messages.values()].filter(({ id, from, envelope }) => envelope.type === 'GOAL' &&
    (from === agent || envelope.peer === agent) && (!seed ||
      (id === seed.id && from === seed.coordinator && envelope.peer === seed.peer)));
  if (!goals.length) return;
  if (goals.length !== 1) throw new Error(`Ambiguous GOAL in ${thread}; refusing to infer completion`);
  const [goal] = goals;
  const { id, from: coordinator, envelope: { peer } } = goal;
  const replies = new Map();
  for (const message of messages.values()) {
    const { from, to, envelope: { type, replyTo } } = message;
    const parent = messages.get(replyTo)?.envelope.type;
    if (type === 'RESULT') {
      if (from !== peer || to !== coordinator || parent !== 'TASK') continue;
    } else if (from !== coordinator || to !== peer || (parent !== 'GOAL' && parent !== 'RESULT')) continue;
    if (replies.has(replyTo)) replies.set(replyTo, null);
    else replies.set(replyTo, message);
  }
  let latest = goal;
  while (replies.has(latest.id)) {
    latest = replies.get(latest.id);
    if (!latest) throw new Error(`Conflicting replies in ${thread}; refusing to infer completion`);
  }
  const state = latest === goal ? 'queued' : latest.envelope.type;
  return { id, thread, coordinator, peer, state, messageId: latest.id,
    ...(terminal(state) ? { text: latest.envelope.text } : {}) };
}

// SDK environment (proxy, cache, Git timeout) is process-local. A worker keeps
// it profile-specific and lets the caller bound even a stalled SDK operation.
async function readMailbox({ agent, peers, thread, pollMs, seed }) {
  const { AGENTCOMM_CLI: cli, AGENTCOMM_BACKEND: uri } = process.env;
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  // The listener launches agentcomm in the profile workspace, whereas workers
  // inherit the pilot invocation directory. Resolve relative file buses there.
  const backend = await createBackend(uri.startsWith('file://')
    ? `file://${resolve(process.env.AGENTCOMM_WORKSPACE, uri.slice('file://'.length))}` : uri);
  if (!thread) {
    const roster = new Map(peers.map(name => [name, { name, approved: true, registered: false }]));
    for (const { name, status, lastSeen } of await new Bus(backend).agents()) {
      if (!isName(name) || name === agent) continue;
      roster.set(name, { name, approved: peers.includes(name), registered: true, status, lastSeen });
    }
    parentPort.postMessage({ peers: [...roster.values()] });
    return;
  }
  for (;;) {
    const names = new Set(seed ? [seed.coordinator, seed.peer] : [agent, ...peers]);
    const result = trace(await history(backend, names, thread), agent, thread, seed);
    parentPort.postMessage(result ?? { thread, state: 'waiting for an approved GOAL' });
    if (result) {
      if (terminal(result.state)) return;
      seed ??= result;
    }
    await delay(pollMs);
  }
}

if (workerData?.pilotMailbox) {
  try { await readMailbox(workerData.pilotMailbox); }
  catch (error) {
    // SDK errors can include authenticated remote URLs. Only relay our own
    // protocol diagnostics, not arbitrary Git output or mailbox contents.
    const reason = /^(Conflicting |Ambiguous GOAL )/.test(error.message) ? error.message :
      'Mailbox offline or unreadable. Check the configured backend, agentcomm installation, access and proxy.';
    parentPort.postMessage({ error: reason });
  }
}

async function observe({ config, env }, { thread, seed, timeoutMs, pollMs }) {
  const { agent, peers } = config;
  const signal = AbortSignal.timeout(timeoutMs);
  const worker = new Worker(new URL(import.meta.url), {
    env, workerData: { pilotMailbox: { agent, peers, thread, seed, pollMs } },
  });
  const resume = thread ? ` Resume with watch --thread ${thread}; do not resubmit.` : '';
  let state = seed?.state ?? 'checking mailbox';
  const progress = () => console.error(`[${thread}] ${state}`);
  if (thread) progress();
  const heartbeat = thread && setInterval(progress, 30000);
  try {
    for await (const [result] of on(worker, 'message', { signal, close: ['exit'] })) {
      if (result.error) throw new Error(result.error + resume);
      if (!thread || terminal(result.state)) return result;
      if (state !== result.state) {
        state = result.state;
        progress();
      }
    }
    throw new Error(`Mailbox reader exited unexpectedly.${resume}`);
  } catch (error) {
    if (!signal.aborted) throw error;
    throw new Error(`Mailbox ${thread ? 'watch' : 'discovery'} timed out after ${timeoutMs} ms (${state}).${resume}`);
  } finally {
    clearInterval(heartbeat);
    await worker.terminate();
  }
}

async function submit({ config, env }, argv, operation) {
  try {
    const { stdout } = await run(process.execPath, argv, {
      env, cwd: config.workspace, windowsHide: true, timeout: 180000,
    });
    return JSON.parse(stdout);
  } catch {
    // execFile errors contain the entire command, including the objective.
    throw new Error(`${operation} unconfirmed: mailbox offline, command failed or timed out. Check the profile, connectivity and mailbox before retrying.`);
  }
}

export async function mail(ctx) {
  const { action, args, config, opts, root, env } = ctx;
  const { agent, peers, backend, cli } = config;
  if (!isName(agent) || !Array.isArray(peers) || !peers.every(isName) || !hasText(cli) ||
      !/^(file|git\+(file|https?|ssh)):\/\/.+/.test(backend) || env.AGENTCOMM_BACKEND !== backend ||
      env.AGENTCOMM_AGENT !== agent || env.AGENTCOMM_CLI !== cli) {
    throw new Error('Invalid mail profile. Check the mailbox, peers, agentcomm CLI and file:// or git+ backend.');
  }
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
  if (action === 'peers') return print(await observe(ctx, { timeoutMs: 180000 }));
  if (!['goal', 'watch'].includes(action)) throw new Error('Use goal, watch, peers or capability publish --description TEXT');
  const timeoutMs = duration(opts.timeoutMs ?? 1800000, '--timeout-ms', 1);
  const pollMs = duration(opts.pollMs ?? 15000, '--poll-ms', 1000);
  let thread = opts.thread, seed;
  if (action === 'goal') {
    const { peer, objective } = opts;
    if (!isName(peer) || !peers.includes(peer) || peer.toLowerCase() === agent.toLowerCase()) {
      throw new Error('Choose another approved mailbox with --peer NAME');
    }
    if (!hasText(objective) || objective.length > 12000) throw new Error('Provide --objective TEXT (1–12000 characters)');
    seed = await submit(ctx, [join(root, 'mail-listener.mjs'), 'goal', agent, peer, objective], 'Goal submission');
    if (seed?.state !== 'queued' || seed.coordinator !== agent || seed.peer !== peer || !isName(seed.id) || !isName(seed.thread)) {
      throw new Error('Unexpected goal receipt; check the mailbox before retrying');
    }
    if (!opts.wait) return print(seed);
    thread = seed.thread;
  }
  if (!isName(thread)) throw new Error('Use watch --thread ID from a goal receipt');
  const result = await observe(ctx, { thread, seed, timeoutMs, pollMs });
  if (result.state === 'BLOCKED') process.exitCode = 2;
  print(result);
}
