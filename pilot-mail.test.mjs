import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'),
  'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js');
const subject = 'agent-mail-pilot/collab';

async function fixture(t, git = false) {
  const home = await mkdtemp(join(tmpdir(), 'pilot-mail-'));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const dir = join(home, 'mail');
  const backend = git ? `git+${pathToFileURL(dir).href}` : `file://${dir.replaceAll('\\', '/')}`;
  const config = { agent: 'alice', peers: ['bob', 'carol'], workspace: home, cli, backend, runner: 'codex', binary: join(home, 'no-runner') };
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTCOMM_|GIT_|PILOT_IN_LISTENER$)/i.test(k)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_ALLOW_PROTOCOL: 'file',
    AGENTCOMM_NO_AUTO_HOOKS: '1', AGENTCOMM_GIT_CACHE_DIR: join(home, 'fixture-cache') });
  const options = { cwd: home, timeout: 15000, env };
  const save = () => writeFile(join(home, 'config.json'), JSON.stringify(config));
  await save();
  const run = (...args) => exec(process.execPath, [pilot, ...args, '--home', home], options);
  const read = async (...args) => JSON.parse((await run(...args)).stdout);
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const bus = git ? undefined : new Bus(await createBackend(backend));
  return { run, read, bus, config, save, dir, options };
}

test('send --text tracks the latest question across archives and ignores unrelated answers', async t => {
  const { read, run, bus } = await fixture(t);
  const send = ['send', '--peer', 'bob', '--text'];
  const first = await read(...send, 'Which file?');
  const { thread } = first;
  const respond = (replyTo, text, overrides) => bus.send({ from: 'bob', to: 'alice', thread, subject,
    body: JSON.stringify({ type: 'RESPONSE', replyTo, text }), ...overrides });
  await respond(first.id, 'report.txt');
  const text = 'Which "commit"?\nPlease give the public URL.';
  const followup = await read(...send, text, '--thread', thread);
  const question = (await bus.peek('bob')).find(item => item.id === followup.id);
  assert.equal(question.from, 'alice');
  assert.equal(question.thread, thread);
  assert.equal(question.subject, subject);
  assert.deepEqual(JSON.parse(question.body), { type: 'CHAT', text });
  assert.deepEqual(followup, { id: question.id, thread, from: 'alice', peer: 'bob', state: 'queued' });
  await bus.inbox('bob', { deliver() {} });
  await respond(question.id, 'wrong sender', { from: 'carol' });
  await respond(question.id, 'wrong recipient', { to: 'carol' });
  await respond(question.id, 'wrong subject', { subject: 'unrelated' });
  await respond(question.id, 'wrong thread', { thread: 'unrelated' });
  await respond('missing', 'wrong link');
  const watch = ['watch', '--thread', thread];
  await assert.rejects(run(...watch, '--timeout-ms', '1200'), { code: 1, stderr: /timed out.*watch --thread/ });
  const reply = await respond(question.id, 'public link');
  await bus.inbox('alice', { deliver() {} });
  assert.deepEqual(await read(...watch, '--timeout-ms', '5000'),
    { ...followup, state: 'RESPONSE', messageId: reply.id, text: 'public link' });
  await respond(question.id, 'different answer');
  await assert.rejects(run(...watch), { code: 1, stderr: /Conflicting replies/ });
});

test('send --text --wait pins its own question and leaves the response unread', async t => {
  const { run, bus } = await fixture(t);
  const waiting = run('send', '--peer', 'bob', '--text', 'Which file?', '--wait', '--timeout-ms', '8000', '--poll-ms', '1000');
  let progress = '';
  for await (const chunk of waiting.child.stderr.iterator({ destroyOnReturn: false })) {
    progress += chunk;
    if (progress.includes('queued')) break;
  }
  const [question] = await bus.peek('bob');
  const { thread, id } = question;
  const next = await bus.send({ from: 'alice', to: 'bob', thread, subject,
    body: JSON.stringify({ type: 'CHAT', text: 'Which revision?' }) });
  const respond = (replyTo, text) => bus.send({ from: 'bob', to: 'alice', thread, subject,
    body: JSON.stringify({ type: 'RESPONSE', replyTo, text }) });
  await respond(next.id, 'latest');
  const reply = await respond(id, 'report.txt');
  const result = JSON.parse((await waiting).stdout);
  assert.deepEqual(result, { id, thread, from: 'alice', peer: 'bob', state: 'RESPONSE', messageId: reply.id, text: 'report.txt' });
  assert.ok((await bus.peek('alice')).some(mail => mail.id === reply.id));
});

test('send rejects invalid or nested submissions before writing', async t => {
  const { run, bus, options } = await fixture(t);
  const send = ['send', '--peer', 'bob'];
  await bus.register('outsider', undefined, 'review');
  await assert.rejects(run('send', '--peer', 'outsider', '--text', 'hi'), { stderr: /approved/ });
  await assert.rejects(run(...send), { stderr: /--text.*--objective/ });
  await assert.rejects(run(...send, '--text', 'hi', '--objective', 'verify'), { stderr: /--text.*--objective/ });
  await assert.rejects(run(...send, '--text', '   '), { stderr: /--text/ });
  await assert.rejects(run(...send, '--text', 'hi', '--thread', '../other'), { stderr: /--thread/ });
  await assert.rejects(run(...send, '--objective', 'verify', '--thread', 'existing'), { stderr: /--thread/ });
  options.env.PILOT_IN_LISTENER = '1';
  await assert.rejects(run(...send, '--text', 'hi'), { stderr: /Nested/ });
  await assert.rejects(run(...send, '--objective', 'verify'), { stderr: /Nested/ });
  delete options.env.PILOT_IN_LISTENER;
  for (const name of ['alice', 'bob', 'outsider']) assert.deepEqual(await bus.peek(name), []);
});

test('watch follows only the approved, linked chain across archives and pending mail', async t => {
  const { run, read, bus } = await fixture(t);
  const goal = await read('send', '--peer', 'bob', '--objective', 'verify the answer');
  assert.equal(goal.state, 'queued');
  const { thread } = goal;
  const [seed] = await bus.peek('alice');
  assert.equal(seed.id, goal.id);
  assert.equal(seed.from, 'alice');
  assert.deepEqual(JSON.parse(seed.body), { type: 'GOAL', peer: 'bob', text: 'verify the answer' });
  const reply = (from, to, type, replyTo, overrides) => bus.send({ from, to, thread, subject,
    body: JSON.stringify({ type, text: 'evidence', replyTo }), ...overrides });
  const task = await reply('alice', 'bob', 'TASK', seed.id);
  const result = await reply('bob', 'alice', 'RESULT', task.id);
  const next = await reply('alice', 'bob', 'TASK', result.id);
  await bus.inbox('alice', { deliver() {} });
  await bus.inbox('bob', { deliver() {} });
  const last = await reply('bob', 'alice', 'RESULT', next.id);
  await reply('alice', 'bob', 'DONE', last.id, { thread: 'unrelated' });
  await reply('alice', 'bob', 'DONE', last.id, { subject: 'unrelated' });
  await reply('alice', 'carol', 'DONE', last.id);
  await reply('bob', 'alice', 'DONE', last.id);
  await reply('alice', 'bob', 'DONE', next.id);
  await reply('alice', 'bob', 'DONE', 'missing');
  await reply('alice', 'bob', 'DONE', last.id, { body: 'not JSON' });
  const watch = ['watch', '--thread', thread];
  await assert.rejects(run(...watch, '--timeout-ms', '1200'), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /RESULT/);
    assert.match(error.stderr, /timed out/);
    assert.ok(error.stderr.includes(`watch --thread ${thread}`));
    return true;
  });
  const done = await reply('alice', 'bob', 'DONE', last.id);
  const answer = await read(...watch, '--timeout-ms', '5000');
  assert.deepEqual(answer, { ...goal, state: 'DONE', text: 'evidence', messageId: done.id });
  assert.ok((await bus.peek('bob')).some(item => item.id === done.id));
  await reply('alice', 'bob', 'BLOCKED', last.id);
  await assert.rejects(run(...watch), { code: 1, stderr: /Conflicting replies/ });
});

test('send --objective --wait reports its receipt and returns BLOCKED without running a model', async t => {
  const { run, bus } = await fixture(t);
  const waiting = run('send', '--peer', 'bob', '--objective', 'verify', '--wait', '--timeout-ms', '8000', '--poll-ms', '1000');
  const blocked = assert.rejects(waiting, error => {
    assert.equal(error.code, 2);
    const result = JSON.parse(error.stdout);
    assert.equal(result.state, 'BLOCKED');
    assert.equal(result.text, 'missing prerequisite');
    assert.ok(error.stderr.includes(`[${result.thread}] queued`));
    return true;
  });
  // Wait for the actual listener receipt rather than sleeping for a guessed startup time.
  let progress = '';
  for await (const chunk of waiting.child.stderr.iterator({ destroyOnReturn: false })) {
    progress += chunk;
    if (!progress.includes('queued')) continue;
    const [seed] = await bus.peek('alice');
    await bus.send({ from: 'alice', to: 'bob', subject, thread: seed.thread,
      body: JSON.stringify({ type: 'BLOCKED', replyTo: seed.id, text: 'missing prerequisite' }) });
    break;
  }
  await blocked;
});

test('discovery never registers, and an advertised capability does not grant approval', async t => {
  const { read, run, bus } = await fixture(t);
  await bus.register('outsider', undefined, 'review');
  const { peers } = await read('peers');
  assert.equal(peers.find(p => p.name === 'outsider').approved, false);
  assert.equal(peers.find(p => p.name === 'bob').registered, false);
  await assert.rejects(run('send', '--peer', 'outsider', '--objective', 'work'), { stderr: /approved/ });
  await assert.rejects(run('send', '--peer', 'bob', '--objective', 'work', '--wait', '--poll-ms', '0'), { stderr: /poll-ms/ });
  await assert.rejects(run('publish', '--description', '   '), { stderr: /description/ });
  assert.deepEqual(await bus.peek('alice'), []);
  assert.equal(await bus.tryGetAgent('alice'), null);
  await read('publish', '--description', 'review reports');
  assert.equal((await bus.tryGetAgent('alice')).status, 'review reports');
});

test('local Git snapshot sees pending goals and distinguishes unreachable backend', async t => {
  const { run, read, dir, options, config, save } = await fixture(t, true);
  await exec('git', ['init', '--bare', dir], options);
  const { thread, id } = await read('send', '--peer', 'bob', '--objective', 'verify');
  await exec(process.execPath, [cli, '--direct', '--as', 'alice', '--backend', config.backend, '--thread', thread,
    '--subject', subject, 'send', 'bob', JSON.stringify({ type: 'DONE', replyTo: id, text: 'verified' })], options);
  assert.equal((await read('watch', '--thread', thread, '--timeout-ms', '8000')).text, 'verified');
  config.backend = `git+${pathToFileURL(join(dir, 'missing')).href}`;
  await save();
  await assert.rejects(run('watch', '--thread', thread, '--timeout-ms', '8000'), { code: 1, stderr: /offline or unreadable/ });
});
