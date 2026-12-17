import './quiet-git.mjs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const backend = process.env.AGENTCOMM_BACKEND;
function requireBackend() {
  if (!backend?.trim()) throw new Error('Set AGENTCOMM_BACKEND explicitly before starting a listener or router.');
}
export const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js');
let gitBackend;
export async function gitSnapshot(prefix, bodies) {
  if (!gitBackend) {
    requireBackend();
    const { createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
    gitBackend = await createBackend(backend);
  }
  return (await gitBackend.snapshot(prefix, { bodies })).bodies;
}

export function createInbox() {
  requireBackend();
  if (!backend.startsWith('git+')) return;
  return async function readInboxes(agents) {
    const result = new Map(agents.map(agent => [agent, []]));
    const bodies = await gitSnapshot('inbox/', key => key.endsWith('.json') && result.has(key.split('/', 2)[1]));
    for (const [key, bytes] of bodies) {
      const recipient = key.split('/', 2)[1];
      let mail;
      try { mail = JSON.parse(bytes.toString('utf8')); }
      catch { continue; } // Leave malformed entries unread, like agentcomm peek.
      if (mail?.to === recipient) result.get(recipient).push(mail);
    }
    return result;
  };
}
