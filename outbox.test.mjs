import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOutbox } from './outbox.mjs';

const message = { id: 'input', thread: 'thread', from: 'peer', subject: 'collab', body: 'request' };
const answer = { type: 'RESULT', replyTo: message.id, text: 'report' };
const fallback = reason => ({ type: 'RESULT', replyTo: message.id, failed: true, text: reason });

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pilot-outbox-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  function open() {
    const old = process.env.AGENTCOMM_OUTBOX_DIR;
    process.env.AGENTCOMM_OUTBOX_DIR = root;
    try { return createOutbox('backend', 'reader', root); }
    finally {
      if (old === undefined) delete process.env.AGENTCOMM_OUTBOX_DIR;
      else process.env.AGENTCOMM_OUTBOX_DIR = old;
    }
  }
  const box = open();
  await box.prepare();
  return { box, open, root };
}

test('only one racing worker runs and the saved reply lasts until acknowledgment', async t => {
  const { box, open } = await fixture(t);
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const generate = t.mock.fn(() => { started.resolve(); return finish.promise; });
  const fail = t.mock.fn(fallback);
  const workers = [box, open()].map(worker => worker.reply(message, 'peer', generate, fail));
  const results = Promise.allSettled(workers);
  await started.promise;
  try {
    await assert.rejects(Promise.race(workers), /already in progress/);
  } finally { finish.resolve(answer); }
  const settled = await results;
  assert.deepEqual(settled.filter(r => r.status === 'fulfilled').map(r => r.value), [answer]);
  assert.deepEqual(await open().reply(message, 'peer', generate, fail), answer);
  assert.equal(generate.mock.callCount(), 1);
  assert.equal(fail.mock.callCount(), 0);
  await box.clear(message, 'peer');
  await box.clear(message, 'peer');
  const fresh = { ...answer, text: 'new report' };
  assert.deepEqual(await open().reply(message, 'peer', () => fresh, fail), fresh);
});

test('generator errors stay local and only the safe failure reply is replayed', async t => {
  const { box, open, root } = await fixture(t);
  const log = t.mock.method(console, 'error', () => {});
  const error = new Error('private runner details');
  const generate = t.mock.fn(async () => { throw error; });
  const fail = t.mock.fn(fallback);
  for (const worker of [box, open()]) {
    assert.deepEqual(await worker.reply(message, 'peer', generate, fail), fallback('EXECUTION_FAILED'));
  }
  assert.equal(generate.mock.callCount(), 1);
  const diagnostics = log.mock.calls.map(call => call.arguments.join(' ')).join('\n');
  assert.ok(diagnostics.includes(message.id));
  assert.match(diagnostics, /EXECUTION_FAILED/);
  assert.doesNotMatch(diagnostics, /private runner details/);
  const file = (await readdir(root, { recursive: true })).find(name => name.endsWith('.json'));
  assert.doesNotMatch(await readFile(join(root, file), 'utf8'), /private runner details/);
});

test('a live process keeps its claim and a killed process leaves an interrupted reply', { timeout: 15000 }, async t => {
  const { box, open, root } = await fixture(t);
  const script = `
    import { createOutbox } from ${JSON.stringify(new URL('./outbox.mjs', import.meta.url).href)};
    const box = createOutbox('backend', 'reader', process.env.AGENTCOMM_OUTBOX_DIR);
    await box.reply(${JSON.stringify(message)}, 'peer', () => {
      process.send('started');
      return new Promise(() => setInterval(() => {}, 60000));
    }, () => { throw new Error('unexpected recovery'); });`;
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], {
    env: { ...process.env, AGENTCOMM_OUTBOX_DIR: root }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exited = once(child, 'exit');
  const generate = t.mock.fn(() => answer);
  const fail = t.mock.fn(fallback);
  try {
    const [event] = await Promise.race([once(child, 'message'), exited]);
    assert.equal(event, 'started');
    await assert.rejects(box.reply(message, 'peer', generate, fail), /already in progress/);
    assert.equal(fail.mock.callCount(), 0);
  } finally {
    child.kill('SIGKILL');
    await exited;
  }
  for (const worker of [open(), box]) {
    assert.deepEqual(await worker.reply(message, 'peer', generate, fail), fallback('INTERRUPTED'));
  }
  assert.equal(generate.mock.callCount(), 0);
  assert.deepEqual(fail.mock.calls.map(call => call.arguments), [['INTERRUPTED']]);
});

test('a rejected fallback leaves the input recoverable without another execution', async t => {
  const { box, open } = await fixture(t);
  t.mock.method(console, 'error', () => {});
  const generate = t.mock.fn(() => { throw new Error('runner stopped'); });
  await assert.rejects(box.reply(message, 'peer', generate, () => ({ ...answer, replyTo: 'other' })), /Invalid pending reply/);
  assert.deepEqual(await open().reply(message, 'peer', generate, fallback), fallback('INTERRUPTED'));
  assert.equal(generate.mock.callCount(), 1);
});

test('invalid saved replies fail closed without rerunning the model', async t => {
  const { box, open, root } = await fixture(t);
  await box.reply(message, 'peer', () => answer, fallback);
  const file = (await readdir(root, { recursive: true })).find(name => name.endsWith('.json'));
  const generate = t.mock.fn(() => answer);
  for (const saved of ['{', JSON.stringify({ ...answer, replyTo: 'other' }), JSON.stringify({ ...answer, text: ' ' })]) {
    await writeFile(join(root, file), saved);
    await assert.rejects(open().reply(message, 'peer', generate, fallback), /JSON|Invalid pending reply/);
  }
  assert.equal(generate.mock.callCount(), 0);
});

test('a failure saving the result permits only one recovery and no further model calls', async t => {
  const { box, open } = await fixture(t);
  t.mock.method(console, 'error', () => {});
  const generate = t.mock.fn(() => ({ ...answer, toJSON() { throw new Error('cannot serialize'); } }));
  await assert.rejects(box.reply(message, 'peer', generate, fallback), /cannot serialize/);

  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const recovering = open().reply(message, 'peer', generate, async reason => {
    started.resolve(reason);
    await finish.promise;
    return fallback(reason);
  });
  try {
    assert.equal(await Promise.race([started.promise, recovering]), 'INTERRUPTED');
    await assert.rejects(box.reply(message, 'peer', generate, fallback), /already in progress/);
  } finally { finish.resolve(); }
  assert.deepEqual(await recovering, fallback('INTERRUPTED'));
  assert.deepEqual(await box.reply(message, 'peer', generate, fallback), fallback('INTERRUPTED'));
  assert.equal(generate.mock.callCount(), 1);
});
