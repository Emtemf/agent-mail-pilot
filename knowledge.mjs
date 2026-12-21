import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { retryGitFetch } from './git-network.mjs';
import { backendScope, mailVerifier, peerAccess, signMail } from './identity.mjs';
import { history, readSelected, trace, validateProfile, validateSend } from './pilot-mail.mjs';
import { load } from './pilot-spaces.mjs';
import { generic, tokens } from './routing.mjs';

const subject = 'agent-mail-pilot/knowledge';
const unconfirmed = 'Knowledge operation unconfirmed. Check the mailbox and run related before retrying.';
const hour = 3600000;
const isName = value => typeof value === 'string' && /^[A-Za-z0-9][\w-]*$/.test(value);
const isLabel = (value, limit) => typeof value === 'string' && value.length <= limit && value.trim() &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
const canonical = topic => topic.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const validHours = n => Number.isInteger(n) && n >= 1 && n <= 168;
const validVersion = n => Number.isSafeInteger(n) && n > 0;

function validate({ action, opts }) {
  const { project, topic, text, hours, thread, request, version, off } = opts;
  if (!isName(project)) throw new Error('Use --project ALIAS');
  if (!isLabel(topic, 160)) throw new Error('Use --topic TEXT (1–160 characters on one line)');
  if ((action === 'decide' || text !== undefined) && !isLabel(text, 1000)) {
    throw new Error('Use --text SUMMARY (1–1000 public characters on one line)');
  }
  if (action === 'intent') {
    if (off && (hours !== undefined || text !== undefined)) throw new Error('Use --off without --text or --hours');
    if (hours !== undefined && (!/^\d+$/.test(hours) || !validHours(Number(hours)))) throw new Error('Use --hours 1–168');
  } else if (action === 'decide') {
    if (!isName(thread) || !isName(request)) throw new Error('Use --thread ID --request ID from your receipt');
    if (version !== undefined && (!/^\d+$/.test(version) || !validVersion(Number(version)))) throw new Error('Use a positive integer for --version');
  } else if (action !== 'related') throw new Error('Use intent, related or decide');
}

function matching(topic) {
  const target = canonical(topic);
  const words = key => tokens(key.replace(/[-_]/g, ' '));
  const terms = new Set(words(target).filter(t => t.length >= 2 && /\p{L}/u.test(t) && !generic.has(t)));
  return key => key === target || words(key).some(term => terms.has(term));
}

// One immutable key per publication. A withdrawal or shorter lease must not
// uncover an older, longer lease when it expires. Only the author's latest wins.
async function collect(store, prefix, scope, config, names, opts, action) {
  const verified = mailVerifier(config);
  const target = canonical(opts.topic);
  const matches = action === 'decide' ? key => key === target : matching(target);
  const intents = new Map(), decisions = [];
  const select = key => key.startsWith(prefix) && key.endsWith('.json') && names.has(key.slice(prefix.length).split('/', 1)[0]);
  function add(key, bytes) {
    let mail, body;
    try {
      mail = JSON.parse(bytes.toString('utf8'));
      body = JSON.parse(mail.body);
    } catch { return; }
    const { id, from: author, ts } = mail;
    const at = typeof ts === 'string' ? Date.parse(ts) : NaN;
    if (!isName(id) || !names.has(author) || mail.to !== author || mail.subject !== subject || mail.thread !== id ||
        !(at <= Date.now()) || new Date(at).toISOString() !== ts || key !== `${prefix}${author}/${id}.json` ||
        !verified(mail) || body?.scope !== scope || body.project !== opts.project || !isLabel(body.topic, 160)) return;
    const topic = canonical(body.topic);
    if (!matches(topic)) return;
    const entry = { id, author, topic: body.topic, at: ts };
    if (body.type === 'INTENT') {
      if (action === 'decide' || (body.hours !== 0 && !validHours(body.hours)) ||
          (body.text !== undefined && !isLabel(body.text, 1000))) return;
      const slot = `${author}:${topic}`;
      const previous = intents.get(slot);
      const expires = at + body.hours * hour;
      if (!previous || ts > previous.at || (ts === previous.at && (body.hours === 0 ||
          (previous.expires > at && id > previous.id)))) {
        intents.set(slot, { ...entry, expires, text: body.text });
      }
    } else if (body.type === 'DECISION' && validVersion(body.version) && isLabel(body.text, 1000) &&
        isName(body.thread) && isName(body.request) && names.has(body.peer) && body.peer !== author &&
        isName(body.messageId) && Array.isArray(body.replaces) && body.replaces.every(isName)) {
      const { text, thread, request, peer, messageId, version, replaces } = body;
      decisions.push({ ...entry, text, thread, request, peer, messageId, version, replaces });
    }
  }
  await readSelected(store, select, add);
  return { intents, decisions };
}

// Resolve all citations at one Git tip and in one mailbox pass. Use watch's
// authenticated, causal request resolution, not the newest turn or a text match.
async function sources(store, names, config, decisions, pending) {
  const groups = new Map();
  for (const { thread } of decisions) groups.set(thread, []);
  if (pending) groups.set(pending.thread, []);
  if (!groups.size) return groups;
  await readSelected(store, key => {
    const match = /^(?:inbox|read)\/([^/]+)\/[^/]+\.json$/.exec(key);
    return match && names.has(match[1]);
  }, (key, bytes) => {
    let mail;
    try { mail = JSON.parse(bytes.toString('utf8')); } catch { return; }
    groups.get(mail?.thread)?.push([key, bytes]);
  });
  for (const [thread, bodies] of groups) {
    try {
      groups.set(thread, await history({ snapshot: async () => ({ bodies }) }, names, thread, undefined, config));
    } catch (error) {
      if (!/^Conflicting message ID in /.test(error.message)) throw error;
      groups.set(thread, null);
    }
  }
  return groups;
}

function evidence(groups, project, { author, thread, request }) {
  const snapshot = groups.get(thread);
  if (!snapshot) return;
  const root = snapshot.messages.get(request) ?? snapshot.chats.get(request);
  if (root?.from !== author || root.envelope.project !== project || root.envelope.failed !== undefined ||
      root.envelope.needInfo !== undefined) return;
  let receipt;
  try { receipt = trace(snapshot, author, thread, undefined, request); }
  catch (error) {
    if (/^(Conflicting replies|Invalid goal chain|Ambiguous GOAL) in /.test(error.message)) return;
    throw error;
  }
  if (receipt?.state === 'RESPONSE') {
    const reply = snapshot.chats.get(receipt.messageId).envelope;
    if (reply.project !== project || (reply.failed !== undefined && reply.failed !== false) || reply.needInfo !== undefined) return;
  } else if (receipt?.state !== 'DONE') return;
  return { peer: receipt.peer, messageId: receipt.messageId, state: receipt.state };
}

// A higher number alone cannot bury another writer's simultaneous choice.
// Supersede only the exact heads the publisher saw, retaining late forks.
function current(decisions, groups, project) {
  const topics = new Map();
  for (const item of decisions) {
    const proof = evidence(groups, project, item);
    if (!proof || proof.peer !== item.peer || proof.messageId !== item.messageId) continue;
    const topic = canonical(item.topic);
    if (!topics.has(topic)) topics.set(topic, new Map());
    item.state = proof.state;
    topics.get(topic).set(item.id, item);
  }
  const result = [];
  for (const records of topics.values()) {
    const replaced = new Set();
    for (const item of records.values()) {
      for (const id of item.replaces) if (records.get(id)?.version < item.version) replaced.add(id);
    }
    const heads = [...records.values()].filter(item => !replaced.has(item.id));
    const conflict = heads.some(item => item.text !== heads[0].text);
    for (const { replaces, ...head } of heads) result.push({ ...head, conflict });
  }
  return result.sort((a, b) => b.version - a.version || a.id.localeCompare(b.id));
}

class KnowledgeError extends Error {}

function decision(opts, author, heads, groups) {
  const { thread, request, project } = opts;
  const proof = evidence(groups, project, { thread, request, author });
  if (!proof) throw new KnowledgeError('Use your own successful DONE or RESPONSE receipt for this project and an approved peer.');
  const latest = heads[0]?.version ?? 0;
  const version = Number(opts.version ?? latest + 1);
  if (!validVersion(version) || version < latest || version > latest + 1) {
    throw new KnowledgeError(`Stale or skipped version. Check related; the next version is ${latest + 1}.`);
  }
  if (heads.some(head => head.conflict) && opts.version === undefined) {
    throw new KnowledgeError(`Conflicting decisions. Review related and resolve with --version ${latest + 1}.`);
  }
  return { type: 'DECISION', text: opts.text.trim(), version, thread, request, ...proof,
    replaces: heads.filter(head => head.version < version).map(head => head.id) };
}

async function run({ home, config, action, opts }) {
  const { agent, backend, cli, workspace, peers } = config;
  const names = new Set([agent, ...peers.filter(peer => ['read', 'write'].includes(peerAccess(config, peer)))]);
  const uri = backend.startsWith('file://') ? `file://${resolve(workspace, backend.slice(7))}` : backend;
  const scope = backendScope(uri);
  const { project } = opts;
  const topic = opts.topic.trim();
  const prefix = `knowledge/${scope}/p-${project}/`;
  const { createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const store = await createBackend(uri);
  let view = store;
  if (store.snapshot && !opts.off) {
    const tip = await retryGitFetch(() => store.tip());
    view = Object.create(store);
    view.tip = async () => tip;
  }
  const writing = action === 'decide';
  let groups, decisions, intents;
  if (!opts.off) {
    const records = await collect(view, prefix, scope, config, names, opts, action);
    groups = await sources(view, names, config, records.decisions, writing ? opts : undefined);
    decisions = current(records.decisions, groups, project);
    const now = Date.now();
    intents = [...records.intents.values()].filter(item => item.expires > now &&
      (action !== 'intent' || item.author !== agent)).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  }
  if (JSON.stringify(load({ home })) !== JSON.stringify(config)) throw new KnowledgeError('Profile changed. Review the selected space.');
  if (action === 'related') return { project, topic, intents, decisions };
  const publication = writing ? decision(opts, agent, decisions, groups) :
    { type: 'INTENT', hours: opts.off ? 0 : Number(opts.hours ?? 6), text: opts.text?.trim() };
  const id = randomUUID(), ts = new Date().toISOString();
  const mail = signMail(home, { id, ts, from: agent, to: agent, thread: id, subject,
    body: JSON.stringify({ scope, project, topic, ...publication }) });
  await store.put(`${prefix}${agent}/${id}.json`, Buffer.from(JSON.stringify(mail)));
  const receipt = { id, author: agent, project, topic, at: ts };
  if (writing) {
    const { type, replaces, ...choice } = publication;
    return { ...receipt, ...choice, conflict: decisions.some(item => item.version === choice.version && item.text !== choice.text) };
  }
  return opts.off ? { ...receipt, state: 'withdrawn' } :
    { ...receipt, state: 'published', expires: Date.parse(ts) + publication.hours * hour, intents, decisions };
}

// Isolate AgentComm's cache, credentials and proxy settings per profile. No
// arbitrary SDK errors, URLs, source text or private paths cross this boundary.
if (workerData?.knowledge) {
  try { parentPort.postMessage(await run(workerData.knowledge)); }
  catch (error) { parentPort.postMessage({ error: error instanceof KnowledgeError ? error.message : unconfirmed }); }
}

export async function knowledge(ctx) {
  const { action, home, config, env, opts } = ctx;
  validateProfile(ctx);
  validateSend(ctx, opts.project);
  validate(ctx);
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { env, execArgv: [], workerData: { knowledge: { action, home, config, opts } } });
    const fail = () => reject(new Error(unconfirmed));
    const timer = setTimeout(() => { fail(); void worker.terminate(); }, 180000);
    worker.once('message', resolve);
    worker.once('error', fail);
    worker.once('exit', () => { clearTimeout(timer); fail(); });
  });
  if (result.error) throw new Error(result.error);
  console.log(JSON.stringify(ctx.name ? { space: ctx.name, ...result } : result, null, 2));
}
