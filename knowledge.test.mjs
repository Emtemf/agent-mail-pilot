import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { identity } from './identity.mjs';

const exec = promisify(execFile);
const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'),
  'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js');
const subject = 'agent-mail-pilot/collab';
const privateText = 'private conversation never for republication';

async function fixture(t, git = false) {
  const root = await mkdtemp(join(tmpdir(), 'pilot-knowledge-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const dir = join(root, 'mail');
  const backend = git ? `git+${pathToFileURL(dir).href}?channel=team` : `file://${dir.replaceAll('\\', '/')}`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTCOMM_|GIT_|PILOT_IN_LISTENER$)/i.test(k)));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_ALLOW_PROTOCOL: 'file',
    AGENTCOMM_NO_AUTO_HOOKS: '1', AGENTCOMM_GIT_CACHE_DIR: join(root, 'cache') });
  const options = { cwd: root, timeout: 15000, env };
  if (git) await exec('git', ['init', '--bare', dir], options);
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const store = !git && await createBackend(backend);
  const bus = store && new Bus(store);
  const people = ['alice', 'bob', 'carol'];
  async function person(agent) {
    const home = join(root, agent), workspace = join(root, `${agent}-work`);
    await mkdir(home);
    await mkdir(workspace);
    const config = { agent, peers: people.filter(name => name !== agent), backend, workspace, cli, runner: 'codex', binary: join(root, 'unused') };
    const save = () => writeFile(join(home, 'config.json'), JSON.stringify(config));
    await save();
    const run = async (...args) => JSON.parse((await exec(process.execPath, [pilot, ...args, '--home', home], options)).stdout);
    const query = (action, topic, ...args) => run(action, '--project', 'api', '--topic', topic, ...args);
    const decide = ({ thread, id }, summary, ...args) => query('decide', 'Duration units', '--thread', thread, '--request', id, '--text', summary, ...args);
    return { home, config, save, run, query, decide };
  }
  const [alice, bob, carol] = await Promise.all(people.map(person));
  const mail = async (thread, from, to, type, extra = {}) => {
    const body = JSON.stringify({ type, text: privateText, ...extra });
    if (bus) return bus.send({ thread, from, to, subject, body });
    const { stdout } = await exec(process.execPath, [cli, '--direct', '--json', '--as', from, '--backend', backend,
      '--thread', thread, '--subject', subject, 'send', to, body], options);
    return JSON.parse(stdout);
  };
  return { alice, bob, carol, store, bus, mail, createBackend };
}

const rejected = { stdout: '', stderr: /own successful DONE or RESPONSE/ };

test('intents overlap by term within an exact alias; expiry and withdrawal never revive prior leases or wake peers', async t => {
  const { alice, bob, carol, store, bus } = await fixture(t);
  const topic = '搜索接口';
  const first = await alice.query('intent', topic, '--text', '分页', '--hours', '168');
  const second = await alice.query('intent', topic, '--text', '过滤', '--hours', '1');
  const overlap = await bob.query('intent', '首页搜索');
  assert.deepEqual(overlap.intents.map(i => [i.author, i.text]), [['alice', '过滤']]);
  assert.deepEqual((await bob.run('related', '--project', 'API', '--topic', topic)).intents, []);
  assert.deepEqual((await bob.query('related', 'unrelated')).intents, []);
  const now = Date.now();
  for (const key of await store.list('')) {
    const mail = JSON.parse(await store.get(key));
    if (mail.id !== first.id && mail.id !== second.id) continue;
    mail.ts = new Date(now - (mail.id === first.id ? 3 : 2) * 3600000).toISOString();
    await store.put(key, Buffer.from(JSON.stringify(mail)));
  }
  assert.deepEqual((await carol.query('related', topic)).intents.map(i => i.author), ['bob']);
  await bob.query('intent', '首页搜索', '--off');
  assert.deepEqual((await carol.query('related', topic)).intents, []);
  for (const name of ['alice', 'bob', 'carol']) assert.deepEqual(await bus.peek(name), []);
});

test('a copied legacy record stays on its original bus and reduced project access hides it', async t => {
  const { alice, bob, store, createBackend } = await fixture(t);
  await alice.query('intent', 'duration-units');
  const active = () => bob.query('related', 'duration');
  assert.equal((await active()).intents[0].author, 'alice');
  bob.config.peerAccess = { alice: 'chat' };
  await bob.save();
  assert.deepEqual((await active()).intents, []);
  delete bob.config.peerAccess;
  bob.config.backend += '-other';
  await bob.save();
  const other = await createBackend(bob.config.backend);
  for (const key of await store.list('')) await other.put(key, await store.get(key));
  assert.deepEqual((await active()).intents, []);
});

test('only an owned, successful, exact-project request can authorize a choice; no history is republished', async t => {
  const { alice, bob, carol, mail, bus, store } = await fixture(t);
  const chat = () => mail('same', 'alice', 'bob', 'CHAT', { project: 'api' });
  const first = await chat();
  await mail('same', 'carol', 'alice', 'RESPONSE', { project: 'api', replyTo: first.id });
  await assert.rejects(alice.decide(first, 'invalid'), rejected);
  await mail('same', 'bob', 'alice', 'RESPONSE', { project: 'api', replyTo: first.id });
  const failed = await chat();
  await mail('same', 'bob', 'alice', 'RESPONSE', { project: 'api', replyTo: failed.id, failed: true });
  const wrong = await chat();
  await mail('same', 'bob', 'alice', 'RESPONSE', { project: 'other', replyTo: wrong.id });
  await bus.inbox('alice', { deliver() {} });
  await bus.inbox('bob', { deliver() {} });
  await assert.rejects(bob.decide(first, 'not mine'), rejected);
  await assert.rejects(alice.decide(failed, 'not successful'), rejected);
  await assert.rejects(alice.decide(wrong, 'not here'), rejected);
  const choice = await alice.decide(first, 'seconds');
  const found = await carol.query('related', 'duration field');
  assert.deepEqual(found.decisions.map(d => [d.text, d.version, d.author, d.peer, d.request]), [['seconds', 1, 'alice', 'bob', first.id]]);
  assert.ok(!JSON.stringify([choice, found]).includes(privateText));
  for (const key of await store.list('')) if (key.startsWith('knowledge/')) {
    const saved = (await store.get(key)).toString();
    assert.ok(!saved.includes(privateText) && !saved.includes(carol.config.backend));
  }
  carol.config.peers = ['alice'];
  await carol.save();
  assert.deepEqual((await carol.query('related', 'duration')).decisions, []);
  await mail('same', 'bob', 'alice', 'RESPONSE', { project: 'api', replyTo: first.id });
  assert.deepEqual((await alice.query('related', 'duration')).decisions, []);
});

test('DONE requires a valid chain; competing revisions survive until explicitly reconciled', async t => {
  const { alice, bob, carol, mail } = await fixture(t);
  const goal = await mail('goal', 'alice', 'alice', 'GOAL', { project: 'api', peer: 'bob' });
  const task = await mail('goal', 'alice', 'bob', 'TASK', { project: 'api', replyTo: goal.id });
  const result = await mail('goal', 'bob', 'alice', 'RESULT', { replyTo: task.id });
  await assert.rejects(alice.decide(goal, 'unaccepted'), rejected);
  await mail('goal', 'alice', 'bob', 'DONE', { replyTo: result.id });
  await alice.decide(goal, 'seconds');
  const chat = await mail('chat', 'bob', 'alice', 'CHAT', { project: 'api' });
  await mail('chat', 'alice', 'bob', 'RESPONSE', { project: 'api', replyTo: chat.id });
  await bob.decide(chat, 'milliseconds', '--version', '1');
  const choices = async () => (await carol.query('related', 'duration')).decisions;
  const competing = await choices();
  assert.deepEqual(competing.map(d => d.text).sort(), ['milliseconds', 'seconds']);
  assert.ok(competing.every(d => d.conflict && d.version === 1));
  await assert.rejects(alice.decide(goal, 'seconds'), { stderr: /Conflicting.*--version 2/ });
  await alice.decide(goal, 'seconds on wire', '--version', '2');
  assert.deepEqual((await choices()).map(d => [d.version, d.text, d.conflict]), [[2, 'seconds on wire', false]]);
  await assert.rejects(bob.decide(chat, 'stale', '--version', '1'), { stderr: /Stale/ });
});

test('strict readers ignore edited publications and cannot import unsigned evidence', async t => {
  const { alice, bob, store, mail } = await fixture(t);
  const q = await mail('chat', 'alice', 'bob', 'CHAT', { project: 'api' });
  await mail('chat', 'bob', 'alice', 'RESPONSE', { project: 'api', replyTo: q.id });
  for (const [sender, recipient] of [[alice, bob], [bob, alice]]) {
    const { invite } = await identity({ ...sender, action: 'invite', opts: { peer: recipient.config.agent } });
    await identity({ ...recipient, action: 'trust', opts: { invite } });
  }
  await assert.rejects(alice.decide(q, 'unsupported'), rejected);
  await alice.query('intent', 'duration', '--text', 'wire units');
  assert.equal((await bob.query('related', 'duration')).intents[0].text, 'wire units');
  const key = (await store.list('')).find(key => key.startsWith('knowledge/'));
  await store.put(key, Buffer.from((await store.get(key)).toString().replace('wire units', 'tampered')));
  assert.deepEqual((await bob.query('related', 'duration')).intents, []);
});

test('offline Git channel retains evidence and decisions across separate profile caches', async t => {
  const { alice, bob, mail } = await fixture(t, true);
  const request = await mail('gitChat', 'alice', 'bob', 'CHAT', { project: 'api' });
  await mail('gitChat', 'bob', 'alice', 'RESPONSE', { project: 'api', replyTo: request.id });
  await alice.decide(request, 'seconds');
  assert.deepEqual((await bob.query('related', 'duration')).decisions.map(d => [d.state, d.text]), [['RESPONSE', 'seconds']]);
});
