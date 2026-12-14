import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');

// The unacknowledged incoming message is the durable retry trigger. Only a
// still-authorized reader of the same input can resume its pending delivery.
export function createOutbox(backend, agent, workspace) {
  const root = process.env.AGENTCOMM_OUTBOX_DIR || join(process.env.LOCALAPPDATA || homedir(), '.agent-mail-pilot', 'outbox');
  const dir = join(resolve(root), digest([backend, agent, resolve(workspace)]));
  function path(message, peer) {
    return join(dir, digest([message.id, message.thread, message.from, peer, message.subject, message.body]) + '.json');
  }
  return {
    async prepare() { await mkdir(dir, { recursive: true, mode: 0o700 }); },
    async reply(message, peer, generate) {
      const file = path(message, peer);
      let saved;
      try { saved = await readFile(file, 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (saved !== undefined) {
        const body = JSON.parse(saved);
        if (body.replyTo !== message.id || !body.text?.trim()) throw new Error('Invalid pending reply');
        console.log(`Resuming queued ${body.type} for ${message.id}`);
        return body;
      }
      const body = await generate();
      const temp = join(dir, `${randomUUID()}.tmp`);
      try {
        await writeFile(temp, JSON.stringify(body), { flag: 'wx', mode: 0o600, flush: true });
        await rename(temp, file);
      } finally { await rm(temp, { force: true }); }
      return body;
    },
    clear(message, peer) { return rm(path(message, peer), { force: true }); },
  };
}
