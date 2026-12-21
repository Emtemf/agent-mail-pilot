import './quiet-git.mjs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { summarize } from './timeline.mjs';
import { mailVerifier, strictProfile } from './identity.mjs';
import { load } from './pilot-spaces.mjs';
import { retryGitFetch } from './git-network.mjs';

// Both routing and the board read the same immutable view. No markRead,
// registration, model, or per-member network calls.
async function collect({ agent, peers, cli, backend, workspace, thread, strict }) {
  const home = process.env.AGENTCOMM_PROFILE_HOME;
  const config = home && load({ home });
  if (home && (config?.agent !== agent || config.backend !== backend || strictProfile(config) !== strict)) {
    throw new Error('Team profile changed');
  }
  const verify = strict && mailVerifier(config);
  const { createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const store = await createBackend(backend.startsWith('file://')
    ? `file://${resolve(workspace, backend.slice(7))}` : backend);
  const members = new Map(peers.map(name => [name, { name, approved: true, registered: false }]));
  const boxes = new Set([agent, ...peers]);
  const messages = [];
  const registry = /^agents\/([A-Za-z0-9][\w-]*)\.json$/;
  function select(key) {
    if (registry.test(key)) return !thread;
    const match = /^(?:inbox|read)\/([^/]+)\/[^/]+\.json$/.exec(key);
    return match && boxes.has(match[1]);
  }
  function add(key, bytes) {
    let record;
    try { record = JSON.parse(bytes.toString('utf8')); } catch { return; }
    const name = registry.exec(key)?.[1];
    if (name) {
      if (record?.name !== name || name === agent) return;
      // Registry entries are unsigned; never route by a claimed capability
      // in a signed space. Registration itself is not presence evidence.
      const status = !strict && typeof record.status === 'string'
        ? record.status.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 200) : '';
      const lastSeen = Date.parse(record.lastSeen);
      members.set(name, { name, approved: boxes.has(name), registered: true, status,
        lastSeen: Number.isFinite(lastSeen) ? lastSeen : null });
    } else if (record?.to === key.split('/')[1] && boxes.has(record.from) &&
               (!thread || record.thread === thread) &&
               (record.subject === 'agent-mail-pilot/collab' || record.subject === 'agent-mail-pilot/review') &&
               (!verify || verify(record))) {
      // Only the mailbox location, never a field supplied by the sender,
      // establishes that this copy was archived.
      record.archived = key.startsWith('read/');
      messages.push(record);
    }
  }
  if (store.snapshot) {
    const { bodies } = await retryGitFetch(() => store.snapshot('', { bodies: select }));
    for (const [key, bytes] of bodies) add(key, bytes);
  } else {
    for (const key of await store.list('')) {
      if (!select(key)) continue;
      try { add(key, await store.get(key)); }
      catch (error) {
        if (error.code !== 'ENOENT' || !key.startsWith('inbox/')) throw error;
        const archived = key.replace(/^inbox\//, 'read/');
        add(archived, await store.get(archived));
      }
    }
  }
  const { threads, presence } = summarize(messages, agent, peers);
  for (const [name, evidence] of presence) {
    const member = members.get(name);
    if (member?.approved) member.evidence = evidence;
  }
  return { members: [...members.values()], threads, syncedAt: Date.now(), threadSeen: Boolean(thread && messages.length) };
}

if (workerData?.teamProfile) parentPort.postMessage(await collect(workerData.teamProfile));

export function teamSnapshot({ config, env, thread }) {
  const { agent, peers, cli, backend, workspace } = config;
  const strict = strictProfile(config);
  if ((strict && !env.AGENTCOMM_PROFILE_HOME) ||
      env.AGENTCOMM_BACKEND !== backend || env.AGENTCOMM_AGENT !== agent ||
      env.AGENTCOMM_CLI !== cli || !cli || !/^(file|git\+(?:file|https?|ssh)):\/\//.test(backend)) {
    throw new Error('Check the team profile and mailbox environment');
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { env, execArgv: [],
      workerData: { teamProfile: { agent, peers, cli, backend, workspace, thread, strict } } });
    const fail = () => reject(new Error('Team snapshot unavailable. Check the mailbox connection.'));
    const timer = setTimeout(() => { fail(); void worker.terminate(); }, 45000);
    worker.once('message', resolve);
    worker.once('error', fail);
    worker.once('exit', () => { clearTimeout(timer); fail(); });
  });
}
