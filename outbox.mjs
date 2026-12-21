import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { failureCode } from './execution-failure.mjs';

const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
const privateWrite = { flag: 'wx', mode: 0o600, flush: true };

function validate(body, id) {
  if (body?.replyTo !== id || typeof body.text !== 'string' || !body.text.trim()) {
    throw new Error('Invalid pending reply');
  }
  return body;
}

async function queued(file, id) {
  let saved;
  try { saved = await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  const body = validate(JSON.parse(saved), id);
  console.log(`Resuming queued ${body.type} for ${id}`);
  return body;
}

// Publish a complete PID atomically. Only slot zero may run the model. Each
// recovery claims the next slot so two workers cannot both take over a dead
// owner, even if recovery itself is interrupted. Never expire a slow worker.
async function claim(attempts, id) {
  await mkdir(attempts, { recursive: true, mode: 0o700 });
  const temp = join(attempts, randomUUID());
  try {
    await writeFile(temp, String(process.pid), privateWrite);
    for (let slot = 0; ; slot++) {
      const owner = join(attempts, String(slot));
      try {
        await link(temp, owner);
        return { owner, interrupted: slot > 0 };
      } catch (error) { if (error.code !== 'EEXIST') throw error; }
      const saved = await readFile(owner, 'utf8');
      if (!saved) continue; // Owner explicitly relinquished a failed save.
      const pid = Number(saved);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('Invalid outbox owner');
      try { process.kill(pid, 0); }
      catch (error) { if (error.code === 'ESRCH') continue; throw error; }
      throw new Error(`Reply for ${id} already in progress (pid ${pid})`);
    }
  } finally { await rm(temp, { force: true }); }
}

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
    async reply(message, peer, generate, onFailure, admit) {
      const file = path(message, peer);
      const saved = await queued(file, message.id);
      if (saved) return saved;

      // Do not leave an interrupted-execution claim for work still in queue.
      if (admit && !await admit()) return;
      const attempts = `${file}.attempts`;
      const { owner, interrupted } = await claim(attempts, message.id);
      try {
        // A previous owner may have committed between the read and takeover.
        const committed = await queued(file, message.id);
        if (committed) return committed;
        let body;
        if (interrupted) {
          console.error(`Reply generation interrupted for ${message.id}`);
          body = await onFailure('INTERRUPTED');
        } else {
          try { body = validate(await generate(), message.id); }
          catch (error) {
            const code = failureCode(error?.code);
            console.error(`Reply generation failed for ${message.id}: ${code}`);
            body = await onFailure(code);
          }
        }
        // A crash during the write leaves any partial plaintext in the
        // per-input directory, so acknowledgment cleans it up too.
        const temp = join(attempts, `${randomUUID()}.tmp`);
        try {
          await writeFile(temp, JSON.stringify(validate(body, message.id)), privateWrite);
          await rename(temp, file);
        } finally { await rm(temp, { force: true }); }
        return body;
      } catch (error) {
        // Allow recovery in this process, without undoing the execution claim.
        await truncate(owner);
        throw error;
      }
    },
    async clear(message, peer) {
      const file = path(message, peer);
      await rm(`${file}.attempts`, { recursive: true, force: true });
      await rm(file, { force: true });
    },
  };
}
