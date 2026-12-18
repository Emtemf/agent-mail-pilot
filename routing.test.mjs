import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { inferPeer } from './routing.mjs';

const profile = { agent: 'alice', peers: ['bob', 'carol'] };
const member = (name, status) => ({ name, registered: true, approved: true, status });
const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'),
  'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js');
const exec = promisify(execFile);

test('only repeated outgoing DONE goals for this alias outrank a capability, with recovery after a failure', () => {
  const now = Date.now();
  const goal = (thread, age, extra) => ({ kind: 'goal', thread, updatedAt: now - age, outgoing: true,
    project: 'api', peer: 'bob', state: 'DONE', ...extra });
  const route = (threads, peer = 'carol') => inferPeer(profile, { project: 'api', text: 'Postgres' },
    { members: [member(peer, 'postgres')], threads }, now).peer;
  const first = goal('first', 4000);
  const second = goal('second', 3000);
  assert.equal(route([first, first, goal('chat', 1, { kind: 'chat' }), goal('other', 1, { project: 'API' }),
    goal('incoming', 2, { outgoing: false }), goal('old', 31 * 86400000), goal('ambiguous', 1, { ambiguous: true })]), 'carol');
  assert.equal(route([second, first]), 'bob');
  assert.equal(route([first, second, goal('chat-error', 5, { kind: 'chat', state: 'BLOCKED' })]), 'bob');
  const failure = goal('blocked', 2000, { state: 'BLOCKED' });
  assert.throws(() => route([failure, first, second], 'bob'), /failure/);
  assert.equal(route([goal('third', 1000), failure, second, first]), 'carol');
  assert.equal(route([goal('fourth', 5), failure, goal('third', 1000)]), 'bob');
  assert.throws(() => route([first, second, goal('c1', 5, { peer: 'carol' }), goal('c2', 1, { peer: 'carol' })]), /Ambiguous/);
});

test('capability claims must match a distinct registered and approved peer', () => {
  const route = members => inferPeer(profile, { objective: 'Check postgres migrations' }, { threads: [], members });
  const bob = member('bob', 'Postgres');
  const others = [member('outsider', 'postgres'), member('alice', 'postgres'), { ...bob, registered: false },
    { ...bob, approved: false }, member('carol', 'check postgresql')];
  assert.throws(() => route(others), /--peer/);
  assert.equal(route([...others, bob]).peer, 'bob');
  assert.throws(() => route([bob, member('carol', 'migrations')]), /Ambiguous/);
});

test('Chinese capabilities match distinct terms but generic requests are not a route', () => {
  const members = [member('bob', '后端 接口'), member('carol', '分析 项目')];
  const route = text => inferPeer(profile, { text }, { threads: [], members });
  assert.equal(route('请检查后端接口').peer, 'bob');
  assert.throws(() => route('帮忙分析一下这个项目'), /--peer/);
});

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'pilot-routing-'));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const backend = `file://${join(home, 'bus').replaceAll('\\', '/')}`;
  const config = { ...profile, workspace: home, cli, backend, runner: 'codex', binary: join(home, 'unused') };
  const file = join(home, 'config.json');
  await writeFile(file, JSON.stringify(config));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AGENTCOMM_|PILOT_IN_LISTENER$)/i.test(key)));
  const run = (...args) => exec(process.execPath, [pilot, ...args, '--home', home], { env, cwd: home, timeout: 15000 });
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const bus = new Bus(await createBackend(backend));
  return { bus, run, env, config, saved: async () => JSON.parse(await readFile(file, 'utf8')) };
}

test('manual choice overrides preferences, auto is opt-in, and removal and forgetting clear preferences', async t => {
  const { bus, run, env, config, saved } = await fixture(t);
  const remember = ['remember', '--project', 'api', '--peer'];
  await assert.rejects(run(...remember, 'outsider'), /approved/);
  await assert.rejects(run('remember', '--project', '../private', '--peer', 'bob'), /--project/);
  await run(...remember, 'bob');
  const send = ['send', '--project', 'api', '--text', 'question'];
  await assert.rejects(run(...send), /--peer/);
  await assert.rejects(run(...send, '--auto', '--peer', 'outsider'), /approved/);
  env.PILOT_IN_LISTENER = '1';
  await assert.rejects(run(...send, '--auto'), /Nested/);
  await assert.rejects(run('forget', '--project', 'api'), /Nested/);
  delete env.PILOT_IN_LISTENER;
  await run(...send, '--auto', '--peer', 'carol');
  assert.deepEqual(await bus.peek('bob'), []);
  assert.deepEqual((await bus.peek('carol')).map(item => JSON.parse(item.body).type), ['CHAT']);
  await run('forget', '--project', 'api');
  assert.deepEqual(await saved(), config);
  await run(...remember, 'bob');
  await run('peers', '--remove', 'bob');
  assert.deepEqual(await saved(), { ...config, peers: ['carol'] });
});

test('follow-ups preserve the original alias and endpoint even after the preferred peer changes', async t => {
  const { bus, run } = await fixture(t);
  const { thread } = JSON.parse((await run('send', '--peer', 'bob', '--project', 'api', '--text', 'First')).stdout);
  await run('remember', '--project', 'api', '--peer', 'carol');
  const reply = ['send', '--auto', '--text', 'Next', '--thread'];
  await assert.rejects(run(...reply, 'missing', '--project', 'api'), /thread/);
  await assert.rejects(run(...reply, thread, '--project', 'other'), /--project/);
  const receipt = JSON.parse((await run(...reply, thread)).stdout);
  const message = (await bus.peek('bob')).find(m => m.id === receipt.id);
  assert.equal(message.thread, thread);
  assert.equal(JSON.parse(message.body).project, 'api');
  assert.deepEqual(await bus.peek('carol'), []);
  const manual = ['send', '--thread', thread, '--text', 'Manual', '--peer'];
  await assert.rejects(run(...manual, 'carol'), /Cannot change --peer/);
  await assert.rejects(run(...manual, 'bob', '--project', 'other'), /Cannot change --project/);
  await run(...manual, 'bob');
  assert.equal(JSON.parse((await bus.peek('bob')).at(-1).body).project, 'api');
  assert.deepEqual(await bus.peek('carol'), []);
  await bus.send({ from:'alice', to:'carol', thread, subject:message.subject, body:JSON.stringify({ type:'CHAT', text:'Unrelated' }) });
  await assert.rejects(run('watch', '--thread', thread, '--timeout-ms', '4000'), /Ambiguous thread.*--request/);
  await assert.rejects(run(...reply, thread), /ambiguous/);
});

test('removing a peer cannot turn a generated follow-up into a new thread', async t => {
  const { run, bus } = await fixture(t);
  const { thread } = JSON.parse((await run('send', '--peer', 'bob', '--text', 'first')).stdout);
  await run('peers', '--remove', 'bob');
  await assert.rejects(run('send', '--peer', 'carol', '--thread', thread, '--text', 'follow-up'), /ambiguous chat/);
  assert.deepEqual(await bus.peek('carol'), []);
});

test('automatic send probes one peer, never leaks work on timeout or missing/incompatible hints', async t => {
  const { run, bus } = await fixture(t);
  await bus.register('carol', undefined, 'api');
  await run('remember', '--project', 'api', '--peer', 'bob');
  const send = ['send', '--auto', '--project', 'api', '--poll-ms', '1000'];
  await assert.rejects(run(...send, '--text', 'question', '--timeout-ms', '100'), /Probe timed out/);
  assert.deepEqual((await bus.peek('bob')).map(m => JSON.parse(m.body)), [{ type: 'PING', text: 'probe', project: 'api' }]);
  for (const [flag, hints, error] of [
    ['--text', { project: 'api', projectAvailable: true, chatEnabled: false }, /Chat intake/],
    ['--objective', { project: 'api', projectAvailable: false }, /Project availability/],
    ['--objective', { project: 'other', projectAvailable: true }, /Project availability/],
    ['--objective', { project: 'api', projectAvailable: true, chatEnabled: false }],
  ]) {
    await bus.inbox('bob', { deliver() {} });
    const pending = run(...send, flag, 'private work', '--timeout-ms', '8000');
    const result = error ? assert.rejects(pending, error) : pending;
    const deadline = Date.now() + 6000;
    let ping;
    while (!ping && Date.now() < deadline) {
      [ping] = await bus.peek('bob');
      if (!ping) await delay(30);
    }
    assert.ok(ping, 'expected a new probe');
    assert.deepEqual(JSON.parse(ping.body), { type: 'PING', text: 'probe', project: 'api' });
    await bus.send({ from: 'bob', to: 'alice', thread: ping.thread, subject: ping.subject,
      body: JSON.stringify({ type: 'PONG', text: 'online', replyTo: ping.id, ...hints }) });
    await result;
    assert.deepEqual((await bus.peek('bob')).map(m => JSON.parse(m.body).type), ['PING']);
    const goals = (await bus.peek('alice')).map(m => JSON.parse(m.body)).filter(body => body.type === 'GOAL');
    assert.deepEqual(goals, error ? [] : [{ type: 'GOAL', peer: 'bob', project: 'api', text: 'private work', track: true }]);
  }
  assert.deepEqual(await bus.peek('carol'), []);
});

test('revocation while a probe is outstanding stops dispatch even with a positive reply', async t => {
  const { run, bus, config } = await fixture(t);
  await run('remember', '--project', 'api', '--peer', 'bob');
  const result = assert.rejects(run('send', '--auto', '--project', 'api', '--objective', 'check',
    '--poll-ms', '1000', '--timeout-ms', '8000'), /Profile changed/);
  const deadline = Date.now() + 6000;
  let ping;
  while (!ping && Date.now() < deadline) {
    [ping] = await bus.peek('bob');
    if (!ping) await delay(30);
  }
  assert.ok(ping);
  await writeFile(join(config.workspace, 'config.json'), JSON.stringify({ ...config, peers:['carol'] }));
  await bus.send({ from:'bob', to:'alice', subject:ping.subject, thread:ping.thread,
    body:JSON.stringify({ type:'PONG', text:'online', replyTo:ping.id, project:'api', projectAvailable:true }) });
  await result;
  assert.deepEqual((await bus.peek('alice')).map(m => JSON.parse(m.body).type), ['PONG']);
});
