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
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTCOMM_|GIT_)/i.test(k)));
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

test('watch follows only the approved, linked chain across archives and pending mail', async t => {
  const { run, read, bus } = await fixture(t);
  const goal = await read('goal', '--peer', 'bob', '--objective', 'verify the answer');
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

test('goal --wait reports its receipt and returns BLOCKED without running a model', async t => {
  const { run, bus } = await fixture(t);
  const waiting = run('goal', '--peer', 'bob', '--objective', 'verify', '--wait', '--timeout-ms', '8000', '--poll-ms', '1000');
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
  await assert.rejects(run('goal', '--peer', 'outsider', '--objective', 'work'), { stderr: /approved/ });
  await assert.rejects(run('goal', '--peer', 'bob', '--objective', 'work', '--wait', '--poll-ms', '0'), { stderr: /poll-ms/ });
  await assert.rejects(run('publish', '--description', '   '), { stderr: /description/ });
  assert.deepEqual(await bus.peek('alice'), []);
  assert.equal(await bus.tryGetAgent('alice'), null);
  await read('publish', '--description', 'review reports');
  assert.equal((await bus.tryGetAgent('alice')).status, 'review reports');
});

test('local Git snapshot sees pending goals and distinguishes unreachable backend', async t => {
  const { run, read, dir, options, config, save } = await fixture(t, true);
  await exec('git', ['init', '--bare', dir], options);
  const { thread, id } = await read('goal', '--peer', 'bob', '--objective', 'verify');
  await exec(process.execPath, [cli, '--direct', '--as', 'alice', '--backend', config.backend, '--thread', thread,
    '--subject', subject, 'send', 'bob', JSON.stringify({ type: 'DONE', replyTo: id, text: 'verified' })], options);
  assert.equal((await read('watch', '--thread', thread, '--timeout-ms', '8000')).text, 'verified');
  config.backend = `git+${pathToFileURL(join(dir, 'missing')).href}`;
  await save();
  await assert.rejects(run('watch', '--thread', thread, '--timeout-ms', '8000'), { code: 1, stderr: /offline or unreadable/ });
});
