import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { probePeer } from './pilot-mail.mjs';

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
  const storage = git ? undefined : await createBackend(backend);
  const bus = storage && new Bus(storage);
  return { run, read, bus, storage, config, save, dir, options };
}

async function untilStatus(waiting, status) {
  let output = '';
  for await (const chunk of waiting.child.stderr.iterator({ destroyOnReturn: false })) {
    output += chunk;
    if (output.includes(status)) return;
  }
  assert.fail(`Missing ${status} in ${output}`);
}

test('probe requires its own linked PONG, times out as unknown and accepts archived replies', async t => {
  const { run, bus } = await fixture(t);
  const probe = timeout => run('probe', '--peer', 'bob', '--poll-ms', '1000', '--timeout-ms', timeout);
  const first = probe('2500');
  const unknown = assert.rejects(first, error => {
    assert.equal(error.code, 1);
    assert.equal(JSON.parse(error.stdout).state, 'unknown');
    assert.doesNotMatch(error.stderr, /offline|watch --thread/i);
    return true;
  });
  await untilStatus(first, 'queued');
  const [ping] = await bus.peek('bob');
  assert.equal(ping.subject, subject);
  assert.deepEqual(JSON.parse(ping.body), { type: 'PING', text: 'probe' });
  const pong = ({ thread, id }, overrides = {}, fields = {}) => bus.send({ from: 'bob', to: 'alice', thread, subject,
    body: JSON.stringify({ type: 'PONG', text: 'online', replyTo: id, ...fields }), ...overrides });
  await pong(ping, { from: 'carol' });
  await pong(ping, { subject: 'unrelated' });
  await pong(ping, { thread: 'unrelated' });
  await pong(ping, {}, { replyTo: 'unrelated' });
  await pong(ping, {}, { type: 'RESPONSE' });
  await pong(ping, {}, { text: 'wrong' });
  await unknown;
  await bus.inbox('bob', { deliver() {} });
  await pong(ping);
  const second = probe('8000');
  await untilStatus(second, 'queued');
  const [next] = await bus.peek('bob');
  assert.notEqual(next.thread, ping.thread);
  const reply = await pong(next);
  await bus.inbox('alice', { deliver() {} });
  assert.deepEqual(JSON.parse((await second).stdout),
    { id: next.id, thread: next.thread, from: 'alice', peer: 'bob', state: 'online', messageId: reply.id });
});

test('probe only trusts boolean hints for the requested project, not arbitrary reply fields', async t => {
  const { run, bus } = await fixture(t);
  for (const project of ['reports', 'other']) {
    const waiting = run('probe', '--peer', 'bob', '--project', 'reports', '--timeout-ms', '8000', '--poll-ms', '1000');
    await untilStatus(waiting, 'queued');
    const [ping] = await bus.peek('bob');
    assert.equal(JSON.parse(ping.body).project, 'reports');
    await bus.send({ from:'bob', to:'alice', subject, thread:ping.thread, body: JSON.stringify({ type:'PONG',
      replyTo:ping.id, text:'online', chatEnabled:false, project, projectAvailable:true, workspace:'private' }) });
    const status = JSON.parse((await waiting).stdout);
    assert.equal(status.chatEnabled, false);
    assert.equal(status.projectAvailable, project === 'reports' ? true : undefined);
    assert.ok(!('workspace' in status));
    await bus.inbox('bob', { deliver() {} });
  }
});

test('send forwards remote project aliases on both request types', async t => {
  const { read, bus } = await fixture(t);
  const project = 'Remote_2-src';
  const send = ['send', '--peer', 'bob', '--project', project];
  await read(...send, '--text', 'Which file?');
  await read(...send, '--objective', 'verify');
  const [chat] = await bus.peek('bob');
  const [goal] = await bus.peek('alice');
  assert.deepEqual(JSON.parse(chat.body), { type: 'CHAT', text: 'Which file?', project, track: true });
  assert.deepEqual(JSON.parse(goal.body), { type: 'GOAL', peer: 'bob', text: 'verify', project, track: true });
});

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
  assert.deepEqual(JSON.parse(question.body), { type: 'CHAT', text, track: true });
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
  assert.equal((await read(...watch, '--request', first.id, '--timeout-ms', '5000')).text, 'report.txt');
  await assert.rejects(run(...watch, '--request', 'absent', '--timeout-ms', '600'), { stderr: /timed out.*--request absent/ });
  await respond(question.id, 'different answer');
  await assert.rejects(run(...watch), { code: 1, stderr: /Conflicting replies/ });
});

test('send --text --wait pins its own question and leaves the response unread', async t => {
  const { run, bus } = await fixture(t);
  const waiting = run('send', '--peer', 'bob', '--text', 'Which file?', '--wait', '--timeout-ms', '8000', '--poll-ms', '1000');
  await untilStatus(waiting, 'queued');
  const [question] = await bus.peek('bob');
  const { thread, id } = question;
  const next = await bus.send({ from: 'alice', to: 'bob', thread, subject,
    body: JSON.stringify({ type: 'CHAT', text: 'Which revision?' }) });
  const respond = (replyTo, text) => bus.send({ from: 'bob', to: 'alice', thread, subject,
    body: JSON.stringify({ type: 'RESPONSE', replyTo, text }) });
  await respond(next.id, 'latest');
  const received = untilStatus(waiting, 'received');
  await bus.send({ from: 'bob', to: 'alice', thread, subject,
    body: JSON.stringify({ type: 'PROGRESS', replyTo: id, text: 'received' }) });
  await received;
  const reply = await respond(id, 'report.txt');
  const result = JSON.parse((await waiting).stdout);
  assert.deepEqual(result, { id, thread, from: 'alice', peer: 'bob', state: 'RESPONSE', messageId: reply.id, text: 'report.txt' });
  assert.ok((await bus.peek('alice')).some(mail => mail.id === reply.id));
});

test('watch follows an archived incoming chat and its failed RESPONSE overrides progress', async t => {
  const { run, read, bus } = await fixture(t);
  const { thread, id } = await read('send', '--peer', 'bob', '--text', 'original');
  const send = (from, to, body) => bus.send({ from, to, thread, subject, body: JSON.stringify(body) });
  await send('bob', 'alice', { type: 'RESPONSE', text: 'old answer', replyTo: id });
  const question = await send('bob', 'alice', { type: 'CHAT', text: 'follow up' });
  await send('alice', 'bob', { type: 'PROGRESS', text: 'running', replyTo: question.id });
  await bus.inbox('alice', { deliver() {} });
  await bus.inbox('bob', { deliver() {} });
  const waiting = run('watch', '--thread', thread, '--poll-ms', '1000', '--timeout-ms', '8000');
  const failed = assert.rejects(waiting, error => {
    assert.equal(error.code, 2);
    const result = JSON.parse(error.stdout);
    assert.equal(result.id, question.id);
    assert.equal(result.state, 'RESPONSE');
    assert.equal(result.failed, true);
    assert.deepEqual(result.failure, { mailbox: 'alice', requestId: question.id, code: 'QUOTA' });
    assert.match(result.text, /credit/);
    assert.doesNotMatch(error.stdout + error.stderr, /PRIVATE_DETAIL/);
    assert.ok(!('progress' in result));
    return true;
  });
  await untilStatus(waiting, 'running');
  await send('alice', 'bob', { type: 'RESPONSE', text: 'PRIVATE_DETAIL', replyTo: question.id, failed: true, failureCode: 'QUOTA' });
  await failed;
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
  await assert.rejects(run(...send, '--text', 'hi', '--project', '../other'), { stderr: /--project/ });
  await assert.rejects(run(...send, '--objective', 'verify', '--project', 'C:\\private'), { stderr: /--project/ });
  await assert.rejects(run('probe', '--peer', 'outsider'), { stderr: /approved/ });
  await assert.rejects(run('probe', '--peer', 'bob', '--timeout-ms', '0'), { stderr: /timeout-ms/ });
  await assert.rejects(run('probe', '--peer', 'bob', '--project', '../other'), { stderr: /--project/ });
  await assert.rejects(run('watch', '--thread', 't', '--request', '../other'), { stderr: /--request/ });
  options.env.PILOT_IN_LISTENER = '1';
  await assert.rejects(run(...send, '--text', 'hi'), { stderr: /Nested/ });
  await assert.rejects(run(...send, '--objective', 'verify'), { stderr: /Nested/ });
  await assert.rejects(run('probe', '--peer', 'bob'), { stderr: /Nested/ });
  delete options.env.PILOT_IN_LISTENER;
  for (const name of ['alice', 'bob', 'outsider']) assert.deepEqual(await bus.peek(name), []);
});

test('progress expires during a long poll for an inbound archived task', async t => {
  const { run, bus, storage } = await fixture(t);
  const thread = 'inbound';
  const goal = await bus.send({ from: 'bob', to: 'bob', thread, subject,
    body: JSON.stringify({ type: 'GOAL', peer: 'alice', text: 'verify' }) });
  const task = await bus.send({ from: 'bob', to: 'alice', thread, subject,
    body: JSON.stringify({ type: 'TASK', text: 'check', replyTo: goal.id }) });
  await bus.inbox('alice', { deliver() {} });
  await storage.put('read/bob/receipt.json', Buffer.from(JSON.stringify({ from: 'alice', to: 'bob', thread, subject,
    id: 'receipt', ts: new Date(Date.now() - 298000).toISOString(),
    body: JSON.stringify({ type: 'PROGRESS', replyTo: task.id, text: 'running' }) })));
  await assert.rejects(run('watch', '--thread', thread, '--timeout-ms', '3200'), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /TASK \(running\)[\s\S]*timed out.*\(TASK\)/);
    return true;
  });
});

test('watch reports progress only for the current linked task, once across polls and archives', async t => {
  const { run, read, bus, storage } = await fixture(t);
  const { thread, id } = await read('send', '--peer', 'bob', '--objective', 'verify');
  const reply = (from, to, type, replyTo, text) => bus.send({ from, to, thread, subject,
    body: JSON.stringify({ type, replyTo, text }) });
  const first = await reply('alice', 'bob', 'TASK', id, 'check');
  const result = await reply('bob', 'alice', 'RESULT', first.id, 'evidence');
  const next = await reply('alice', 'bob', 'TASK', result.id, 'more evidence');
  await reply('bob', 'alice', 'PROGRESS', next.id, 'received');
  await reply('bob', 'alice', 'PROGRESS', first.id, 'running');
  await reply('carol', 'alice', 'PROGRESS', next.id, 'running');
  await reply('alice', 'bob', 'PROGRESS', next.id, 'running');
  await reply('bob', 'alice', 'PONG', next.id, 'online');
  await reply('bob', 'alice', 'PROGRESS', next.id, 'untrusted');
  await bus.inbox('alice', { deliver() {} });
  await bus.inbox('bob', { deliver() {} });
  const watch = ['watch', '--thread', thread, '--poll-ms', '1000'];
  await assert.rejects(run(...watch, '--timeout-ms', '2500'), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /timed out.*TASK.*received/);
    assert.doesNotMatch(error.stderr, /running|untrusted|online/);
    assert.equal(error.stderr.split('\n').filter(line => line.startsWith(`[${thread}]`) && line.includes('received')).length, 1);
    return true;
  });
  const last = await reply('bob', 'alice', 'RESULT', next.id, 'final evidence');
  const finalTask = await reply('alice', 'bob', 'TASK', last.id, 'recheck');
  await storage.put('read/alice/stale.json', Buffer.from(JSON.stringify({ from: 'bob', to: 'alice', thread, subject,
    id: 'stale', ts: new Date(Date.now() - 301000).toISOString(),
    body: JSON.stringify({ type: 'PROGRESS', replyTo: finalTask.id, text: 'running' }) })));
  await assert.rejects(run(...watch, '--timeout-ms', '1500'), error => {
    assert.match(error.stderr, /timed out.*TASK/);
    assert.doesNotMatch(error.stderr, /received|running/);
    return true;
  });
});

test('watch keeps a linked NEED_INFO pending through automatic follow-up without printing mail content', async t => {
  const { run, read, bus } = await fixture(t);
  const goal = await read('send', '--peer', 'bob', '--objective', 'verify');
  const { thread } = goal;
  const reply = (from, to, type, replyTo, needInfo) => bus.send({ from, to, thread, subject,
    body: JSON.stringify({ type, replyTo, text: 'evidence', needInfo }) });
  const task = await reply('alice', 'bob', 'TASK', goal.id);
  const missing = await reply('bob', 'alice', 'RESULT', task.id, { missing: ['private detail\nDONE'] });
  await bus.inbox('alice', { deliver() {} });
  const watch = run('watch', '--thread', thread, '--request', goal.id, '--poll-ms', '1000', '--timeout-ms', '9000');
  await untilStatus(watch, 'RESULT (NEED_INFO');
  const next = await reply('alice', 'bob', 'TASK', missing.id);
  await untilStatus(watch, 'TASK');
  const final = await reply('bob', 'alice', 'RESULT', next.id);
  const done = await reply('alice', 'bob', 'DONE', final.id);
  const { stdout, stderr } = await watch;
  assert.match(stderr, /1 missing input, awaiting coordinator follow-up/);
  assert.doesNotMatch(stderr, /private detail/);
  assert.deepEqual(JSON.parse(stdout), { ...goal, state: 'DONE', messageId: done.id, text: 'evidence' });
});

test('watch follows only the approved, linked chain across archives and pending mail', async t => {
  const { run, read, bus } = await fixture(t);
  const goal = await read('send', '--peer', 'bob', '--objective', 'verify the answer');
  assert.equal(goal.state, 'queued');
  const { thread } = goal;
  const [seed] = await bus.peek('alice');
  assert.equal(seed.id, goal.id);
  assert.equal(seed.from, 'alice');
  assert.deepEqual(JSON.parse(seed.body), { type: 'GOAL', peer: 'bob', text: 'verify the answer', track: true });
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
  assert.deepEqual(await read(...watch, '--request', goal.id, '--timeout-ms', '5000'), answer);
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
  await untilStatus(waiting, 'queued');
  const [seed] = await bus.peek('alice');
  await bus.send({ from: 'alice', to: 'bob', subject, thread: seed.thread,
    body: JSON.stringify({ type: 'BLOCKED', replyTo: seed.id, text: 'missing prerequisite' }) });
  await blocked;
});

test('a lost submission receipt preserves the new goal thread without disclosing or repeating work', async t => {
  const { run, config, save, bus } = await fixture(t);
  config.cli = join(config.workspace, 'lost-receipt.cjs');
  await writeFile(config.cli, `const r = require('node:child_process').spawnSync(process.execPath,
    [${JSON.stringify(cli)}, ...process.argv.slice(2)], {stdio:['inherit','ignore','ignore']}); process.exit(1);`);
  await save();
  await assert.rejects(run('send', '--peer', 'bob', '--objective', 'private objective'), error => {
    assert.match(error.stderr, /unconfirmed.*watch --thread goal-.*do not resubmit/);
    assert.doesNotMatch(error.stderr, /private objective/);
    return true;
  });
  const jobs = await bus.peek('alice');
  assert.equal(jobs.length, 1);
  assert.equal(JSON.parse(jobs[0].body).text, 'private objective');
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

for (const source of ['listener', 'remote', 'disconnected']) test(`dashboard verifies a Git PONG via ${source} across branches and channels`, async t => {
  const { dir, options, config } = await fixture(t, true);
  const home = config.workspace;
  const git = async (...args) => (await exec('git', args, options)).stdout.trim();
  await git('init', '--bare', dir);
  const remote = pathToFileURL(dir).href;
  config.backend += '?branch=team/qa&channel=alpha';
  const env = { ...options.env, AGENTCOMM_CLI: cli, AGENTCOMM_AGENT: config.agent,
    AGENTCOMM_BACKEND: config.backend, AGENTCOMM_WORKSPACE: home };
  const listenerCache = join(home, 'git-cache');
  const cache = join(listenerCache, createHash('sha1').update(remote).digest('hex').slice(0,16) + '.git');
  await git('init', '--bare', cache);
  const local = (...args) => git('--git-dir', cache, ...args);
  await local('remote', 'add', 'origin', remote);
  const tracking = 'refs/remotes/origin/team/qa';
  const empty = await local('write-tree');
  await local('update-ref', tracking, empty);
  const submitted = Promise.withResolvers();
  const result = probePeer({ config, env, listenerCache, opts: { timeoutMs: 15000, pollMs: source === 'listener' ? 30000 : 1000 },
    onProbeSubmitted() {
      if (source === 'disconnected') env.GIT_ALLOW_PROTOCOL = 'https'; // Fail the reader's first fetch after a successful PING.
      else submitted.resolve();
    },
    onProbeLocalOnly: submitted.resolve }, 'bob');
  await Promise.race([submitted.promise, result]);
  const branch = 'refs/heads/team/qa';
  const key = await git('--git-dir', dir, 'ls-tree', '-r', '--name-only', branch, 'channels/alpha/inbox/bob');
  const ping = JSON.parse(await git('--git-dir', dir, 'show', `${branch}:${key}`));
  const pong = { from:'bob', to:'alice', id:'receipt', thread:ping.thread, subject,
    body:JSON.stringify({ type:'PONG', text:'online', replyTo:ping.id, chatEnabled:true }) };
  const file = join(home, 'reply.json');
  async function blob(message) {
    await writeFile(file, JSON.stringify(message));
    return local('hash-object', '-w', file);
  }
  // A matching envelope on another channel or the SDK's generic ref
  // must not confirm this probe. Keep the decoys in the final snapshot.
  const archive = 'channels/alpha/read/alice/1-0_receipt.json';
  const put = (path, hash) => local('--work-tree', home, 'update-index', '--add', '--cacheinfo', `100644,${hash},${path}`);
  await put(archive.replace('alpha','beta'), await blob({ ...pong, id:'wrongChannel' }));
  await put(archive, await blob({ ...pong, id:'wrongBranch' }));
  await local('update-ref', 'refs/agentcomm/tip', await local('write-tree'));
  await put(archive, await blob({ ...pong, id:'wrongPeer', from:'carol' }));
  await local('update-ref', tracking, await local('write-tree'));
  if (source !== 'remote') {
    await put('channels/alpha/read/alice/2-0_receipt.json', await blob(pong));
    await local('update-ref', tracking, await local('write-tree'));
  } else {
    const { stdout } = await exec(process.execPath, [cli, '--direct', '--json', '--as', 'bob', '--backend', config.backend,
      '--thread', ping.thread, '--subject', subject, 'send', 'alice', pong.body], options);
    pong.id = JSON.parse(stdout).id;
  }
  const receipt = await result;
  assert.equal(receipt.state, 'online');
  assert.equal(Boolean(receipt.timing.local), source !== 'remote');
  assert.equal(receipt.chatEnabled, true);
  assert.equal(receipt.messageId, pong.id);
});

test('local Git snapshot sees pending goals and distinguishes unreachable backend', async t => {
  const { run, read, dir, options, config, save } = await fixture(t, true);
  await exec('git', ['init', '--bare', dir], options);
  const { thread, id } = await read('send', '--peer', 'bob', '--objective', 'verify');
  const reply = async (from, to, type, replyTo) => JSON.parse((await exec(process.execPath,
    [cli, '--direct', '--json', '--as', from, '--backend', config.backend, '--thread', thread,
      '--subject', subject, 'send', to, JSON.stringify({ type, replyTo, text: 'verified' })], options)).stdout);
  const task = await reply('alice', 'bob', 'TASK', id);
  const result = await reply('bob', 'alice', 'RESULT', task.id);
  await reply('alice', 'bob', 'DONE', result.id);
  assert.equal((await read('watch', '--thread', thread, '--timeout-ms', '8000')).text, 'verified');
  config.backend = `git+${pathToFileURL(join(dir, 'missing')).href}`;
  await save();
  await assert.rejects(run('watch', '--thread', thread, '--timeout-ms', '8000'), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /offline or unreadable.*repository URL.*read access/);
    assert.ok(!error.stderr.includes(config.backend));
    assert.ok(error.stderr.includes(`watch --thread ${thread}`));
    return true;
  });
});

test('watch identifies the failed delegate input, not the final BLOCKED receipt or untrusted body', async t => {
  const { read, run, bus } = await fixture(t);
  const { thread, id } = await read('send', '--peer', 'bob', '--objective', 'verify');
  const send = (from, to, body) => bus.send({ from, to, thread, subject, body: JSON.stringify({ text: 'test', ...body }) });
  const task = await send('alice', 'bob', { type: 'TASK', replyTo: id });
  const result = await send('bob', 'alice', { type: 'RESULT', replyTo: task.id, failed: true,
    failureCode: 'PRIVATE_CODE', failure: { mailbox: 'carol' } });
  await send('alice', 'bob', { type: 'BLOCKED', replyTo: result.id, text: 'PRIVATE_DETAIL' });
  await assert.rejects(run('watch', '--thread', thread, '--request', id, '--timeout-ms', '4000'), error => {
    assert.equal(error.code, 2);
    assert.deepEqual(JSON.parse(error.stdout).failure, { mailbox: 'bob', requestId: task.id });
    assert.doesNotMatch(error.stdout + error.stderr, /PRIVATE_|carol/);
    return true;
  });
});

test('watch never reports acceptance before delegation or for failed, incomplete or cross-project work', async t => {
  const { read, run, bus } = await fixture(t);
  for (const fields of [null, {failed:true}, {needInfo:{missing:['key']}}, {project:'other'}]) {
    const { thread, id } = await read('send', '--peer', 'bob', '--objective', 'verify');
    const reply = (from, to, type, replyTo, extra) => bus.send({from, to, thread, subject,
      body:JSON.stringify({type, replyTo, text:'incorrect acceptance', ...extra})});
    let parent = id;
    if (fields) {
      const task = await reply('alice', 'bob', 'TASK', id);
      parent = (await reply('bob', 'alice', 'RESULT', task.id, fields)).id;
    }
    await reply('alice', 'bob', 'DONE', parent);
    await assert.rejects(run('watch', '--thread', thread, '--request', id, '--timeout-ms', '4000'),
      { code:1, stderr:/Invalid goal chain/, stdout:'' });
  }
});

test('ambiguous project history needs a pinned receipt and cannot accept a different project reply', async t => {
  const { run, read, bus } = await fixture(t);
  const { id, thread } = await read('send', '--peer', 'bob', '--project', 'api', '--text', 'check');
  const post = (from, to, body) => bus.send({from, to, thread, subject, body:JSON.stringify(body)});
  const other = await post('alice', 'bob', {type:'CHAT', text:'other', project:'ui'});
  await post('bob', 'alice', {type:'RESPONSE', replyTo:id, project:'ui', text:'wrong project'});
  await post('bob', 'alice', {type:'RESPONSE', replyTo:other.id, project:'ui', text:'correct'});
  const watch = ['watch', '--thread', thread, '--timeout-ms', '4000'];
  await assert.rejects(run(...watch), {stderr:/Ambiguous thread.*--request/});
  await assert.rejects(run(...watch, '--request', id), {stderr:/Conflicting replies/});
  assert.equal((await read(...watch, '--request', other.id)).text, 'correct');
});
