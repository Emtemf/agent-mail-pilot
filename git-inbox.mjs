import './quiet-git.mjs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { gitHint, rejectToolMailbox, retryGitFetch, revisionReader } from './git-network.mjs';

export const backend = process.env.AGENTCOMM_BACKEND;
function requireBackend() {
  if (!backend?.trim()) throw new Error('Set AGENTCOMM_BACKEND explicitly before starting a listener or router.');
  rejectToolMailbox(backend);
}
export const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js');
const sdk = () => import(pathToFileURL(join(dirname(cli), 'index.js')).href);
let gitBackend;
async function storage() {
  requireBackend();
  return gitBackend ??= await (await sdk()).createBackend(backend);
}

// Pin only this read, never the shared SDK instance.
async function snapshotAt(store, tip, prefix, bodies) {
  const view = Object.create(store);
  view.tip = async () => tip;
  return (await view.snapshot(prefix, { bodies })).bodies;
}

export async function gitSnapshot(prefix, bodies, revision) {
  const store = await storage();
  const tip = revision ?? await store.tip();
  return { tip, bodies: await snapshotAt(store, tip, prefix, bodies) };
}

export function createInbox() {
  requireBackend();
  if (!backend.startsWith('git+')) return;
  let read;
  async function project(view, selection, tip) {
    const result = new Map(selection.split(',').map(agent => [agent, []]));
    const { bodies } = await view.snapshot('inbox/', { bodies: key => key.endsWith('.json') && result.has(key.split('/', 2)[1]) });
    result.revision = tip;
    for (const [key, bytes] of bodies) {
      const recipient = key.split('/', 2)[1];
      let mail;
      try { mail = JSON.parse(bytes.toString('utf8')); }
      catch { continue; } // Leave malformed entries unread, like agentcomm peek.
      if (mail?.to === recipient) result.get(recipient).push(mail);
    }
    return result;
  }
  async function inbox(agents) {
    read ??= revisionReader(await storage(), project);
    const batch = await read(agents.join(','));
    inbox.fast = read.fast;
    return batch;
  }
  inbox.close = () => read?.close?.();
  return inbox;
}

// Run in a bounded subprocess with the caller's profile, cache and proxy.
// Bus.send preserves AgentComm's envelope and sequence without the CLI's
// post-push roster scan (one fetch per registered member).
async function deliver({ send, incoming, revision }) {
  const { Bus } = await sdk();
  const store = await storage();
  // Sign only after the pinned SDK materializes the wire ID and timestamp.
  // The SDK's storage operation still owns sequencing and commit retries.
  const home = process.env.AGENTCOMM_PROFILE_HOME;
  const signer = home && send ? (await import('./identity.mjs')).signMail : undefined;
  const sendVia = async target => {
    if (!signer) return new Bus(target).send(send);
    let signed;
    await new Bus({ put(key, bytes) {
      signed = signer(home, JSON.parse(bytes));
      return target.put(key, Buffer.from(JSON.stringify(signed)));
    } }).send(send);
    return signed;
  };
  if (!incoming) {
    if (backend.startsWith('file://')) return sendVia(store);
    const view = Object.create(store);
    view.tip = () => retryGitFetch(() => store.tip());
    return sendVia(view);
  }

  // AgentComm 0.21.1 Git plumbing. Stage the reply, archive and optional
  // heartbeat in one commit. A rejected push must recheck the original mail
  // against the new tree before rebuilding, never replay a stale deletion.
  const agent = process.env.AGENTCOMM_AGENT;
  if (incoming.to !== agent || !/^[A-Za-z0-9_-]+$/.test(incoming.id)) throw new Error('Invalid archive target');
  const registration = `agents/${agent}.json`;
  const prefix = `inbox/${agent}/`;
  const filename = new RegExp(`^\\d+-\\d+_${incoming.id}\\.json$`);
  const source = key => key.startsWith(prefix) && filename.test(key.slice(prefix.length));
  for (let attempt = 0; attempt < 6; attempt++) {
    const tip = !attempt && revision ? revision : await store.tip();
    const records = await snapshotAt(store, tip, '', key => key === registration || source(key));
    const matches = [...records.keys()].filter(source);
    if (matches.length !== 1) throw new Error('Missing or ambiguous pending mail');
    const [key] = matches;
    const data = records.get(key);
    if (JSON.stringify(JSON.parse(data)) !== JSON.stringify(incoming)) throw new Error('Pending mail changed');
    const add = [];
    const staged = {
      get: async key => records.get(key),
      put: async (key, bytes) => { add.push({ key, blob: await store.writeBlob(bytes) }); },
    };
    const receipt = send ? await sendVia(staged) : { acked: [incoming.id] };
    if (records.has(registration)) await new Bus(staged).markRead(agent);
    add.push({ key: `read/${key.slice('inbox/'.length)}`, blob: await store.writeBlob(data) });
    const summary = send ? `${agent} → ${send.to} [${receipt.id}]` : `archive ${incoming.id}`;
    if (await store.commitAndPush(tip, `agentcomm: ${summary}`, { add, remove: [key] })) return receipt;
    await delay(30 * (attempt + 1) + Math.random() * 80);
  }
  throw new Error('Contended Git mailbox');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    let input = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk;
    console.log(JSON.stringify(await deliver(JSON.parse(input))));
  } catch (error) {
    console.error(gitHint(error));
    process.exitCode = 1;
  }
}
