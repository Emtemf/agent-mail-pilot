import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'),
  'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js');
const subject = 'agent-mail-pilot/collab';
const peers = ['bob', 'carol'];
const objective = 'Check the units independently';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pilot-reviews-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const home = join(root, 'profile'), workspace = join(root, 'project');
  await mkdir(home);
  await mkdir(workspace);
  const backend = `file://${join(root, 'mail').replaceAll('\\', '/')}`;
  const config = { agent: 'alice', peers, workspace, cli, backend, runner: 'codex', binary: join(root, 'no-runner') };
  const save = () => writeFile(join(home, 'config.json'), JSON.stringify(config));
  await save();
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTCOMM_|GIT_|PILOT_)/i.test(k)));
  const run = (...args) => exec(process.execPath, [pilot, 'review', '--home', home, ...args], { env, cwd: workspace, timeout: 15000 });
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const bus = new Bus(await createBackend(backend));
  const goals = async () => (await bus.peek('alice')).filter(m => JSON.parse(m.body).type === 'GOAL');
  async function send(from, to, parent, type, text, fields) {
    return bus.send({ from, to, thread: parent.thread, subject,
      body: JSON.stringify({ type, text, replyTo: parent.id, ...fields }) });
  }
  async function begin(second = {}) {
    const command = run('--peers', peers.join(','), '--objective', objective, '--project', 'api',
      '--timeout-ms', '8000', '--poll-ms', '1000');
    // Both probes must be outstanding before either is answered. Surface
    // early CLI failures rather than waiting out a stalled fixture.
    const until = Date.now() + 8000;
    for (;;) {
      const probes = await Promise.all(peers.map(peer => bus.peek(peer)));
      if (probes.every(messages => messages.length)) {
        for (const [i, [ping]] of probes.entries()) {
          assert.equal(JSON.parse(ping.body).type, 'PING');
          assert.equal(JSON.parse(ping.body).project, 'api');
          await send(peers[i], 'alice', ping, 'PONG', 'online', { project: 'api', projectAvailable: true,
            readOnlyReview: true, ...(i ? second : {}) });
        }
        return command;
      }
      assert.ok(Date.now() < until, 'Expected a probe for each peer');
      await Promise.race([command, delay(30)]);
    }
  }
  const reply = (parent, peer, type, text) => type === 'RESULT'
    ? send(peer, 'alice', parent, type, text, { readOnly: true })
    : send('alice', peer, parent, type, text, { readOnly: true, project: 'api' });
  async function finish(goal, text, decision = 'DONE') {
    const { peer } = JSON.parse(goal.body);
    const task = await reply(goal, peer, 'TASK', 'Check evidence');
    const result = await reply(task, peer, 'RESULT', text);
    await reply(result, peer, decision, 'Coordinator decision');
    return result;
  }
  return { home, config, save, run, bus, goals, begin, reply, finish };
}

test('review refuses implicit routing, out-of-policy peers and ambiguous batch options before probing', async t => {
  const { config, save, run, bus } = await fixture(t);
  for (const names of ['bob', 'bob,bob', 'bob,alice', 'bob,carol,dan,ed,frank,gina', 'bob,outsider']) {
    await assert.rejects(run('--peers', names, '--objective', objective), { code: 1, stderr: /approved/ });
  }
  await assert.rejects(run('--peers', 'bob,carol', '--auto', '--objective', objective), { stderr: /Unknown option for review: auto/ });
  await assert.rejects(run('--batch', '../config'), { stderr: /Use review/ });
  await assert.rejects(run('--batch', '11111111-1111-1111-1111-111111111111', '--objective', objective), { stderr: /Use review/ });
  config.peerAccess = { carol: 'chat' };
  await save();
  await assert.rejects(run('--peers', 'bob,carol', '--objective', objective), { stderr: /access not approved/ });
  for (const peer of ['alice', ...peers]) assert.deepEqual(await bus.peek(peer), []);
});

for (const unsupported of [{ readOnlyReview: 'true' }, { project: 'other' }]) {
  test(`one unconfirmed ${Object.keys(unsupported)[0]} prevents every review`, async t => {
    const { begin, goals } = await fixture(t);
    await assert.rejects(begin(unsupported), { code: 1, stderr: /unconfirmed for carol.*No work sent/ });
    assert.deepEqual(await goals(), []);
  });
}

test('a batch pins separate goals, retains independent evidence across archives and never treats acceptance as agreement', async t => {
  const { home, config, save, run, bus, goals, begin, finish } = await fixture(t);
  const { stdout, stderr } = await begin();
  const { batch, state, reviews } = JSON.parse(stdout);
  assert.equal(state, 'pending');
  assert.ok(stderr.includes(`review --batch ${batch}`));
  assert.ok(!(stdout + stderr).includes(objective));
  const jobs = await goals();
  assert.equal(jobs.length, 2);
  assert.notEqual(jobs[0].thread, jobs[1].thread);
  for (const { peer, id, thread } of reviews) {
    const job = jobs.find(m => m.id === id);
    assert.equal(job.thread, thread);
    assert.equal(job.subject, 'agent-mail-pilot/review');
    assert.deepEqual(JSON.parse(job.body), { type: 'GOAL', peer, text: objective, project: 'api', track: true, readOnly: true });
  }
  const file = join(home, 'reviews', batch + '.json');
  const local = await readFile(file, 'utf8');
  assert.ok(!local.includes(objective) && !local.includes(config.backend));
  // Simulate a crash after the transport committed but before receipt save.
  const manifest = JSON.parse(local);
  manifest.requests[0].id = null;
  await writeFile(file, JSON.stringify(manifest));
  const sent = peers.map(peer => jobs.find(m => JSON.parse(m.body).peer === peer));
  const first = await finish(sent[0], 'Seconds');
  const resume = (...args) => run('--batch', batch, ...args);
  const current = JSON.parse((await resume()).stdout);
  assert.equal(current.state, 'pending');
  assert.equal(current.reviews[0].id, sent[0].id);
  assert.deepEqual(current.reviews[0].result, { id: first.id, text: 'Seconds' });
  assert.equal(current.reviews[1].state, 'queued');
  assert.deepEqual((await goals()).map(g => g.id), jobs.map(g => g.id));
  await bus.inbox('alice', { deliver() {} });
  await finish(sent[1], 'Milliseconds');
  const final = JSON.parse((await resume('--wait', '--timeout-ms', '5000')).stdout);
  assert.equal(final.state, 'accepted');
  assert.match(final.note, /agreement is not inferred/);
  assert.deepEqual(final.reviews.map(r => r.result.text), ['Seconds', 'Milliseconds']);
  assert.deepEqual(await goals(), []);
  config.peers = ['carol'];
  await save();
  await assert.rejects(resume(), { stderr: /approved/ });
  config.peers = peers;
  config.backend += '-other';
  await save();
  await assert.rejects(resume(), { stderr: /different mailbox/ });
});

test('a second assignment in a read-only lane cannot be accepted', async t => {
  const { run, goals, begin, reply, finish } = await fixture(t);
  const { batch } = JSON.parse((await begin()).stdout);
  const [first, second] = await goals();
  const { peer } = JSON.parse(first.body);
  const task = await reply(first, peer, 'TASK', 'Check evidence');
  const result = await reply(task, peer, 'RESULT', 'Incomplete');
  const extra = await reply(result, peer, 'TASK', 'Ask again');
  const another = await reply(extra, peer, 'RESULT', 'Second result');
  await reply(another, peer, 'DONE', 'Accepted');
  await finish(second, 'One result');
  await assert.rejects(run('--batch', batch), error => {
    const lane = JSON.parse(error.stdout).reviews.find(r => r.peer === peer);
    assert.equal(lane.state, 'conflict');
    return error.code === 2;
  });
});

test('every peer can block before dispatch; recovery rejects altered read-only goals even without a receipt ID', async t => {
  const { home, run, goals, begin, reply } = await fixture(t);
  const { batch } = JSON.parse((await begin()).stdout);
  for (const goal of await goals()) await reply(goal, JSON.parse(goal.body).peer, 'BLOCKED', 'Cannot inspect');
  const resume = () => run('--batch', batch);
  await assert.rejects(resume(), error => {
    assert.equal(error.code, 2);
    const report = JSON.parse(error.stdout);
    assert.equal(report.state, 'blocked');
    assert.deepEqual(report.reviews.map(r => r.text), ['Cannot inspect', 'Cannot inspect']);
    return true;
  });
  const file = join(home, 'reviews', batch + '.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  manifest.requests[1].id = null;
  manifest.objectiveHash = '0'.repeat(64);
  await writeFile(file, JSON.stringify(manifest));
  await assert.rejects(resume(), error => {
    assert.equal(error.code, 2);
    const report = JSON.parse(error.stdout);
    assert.equal(report.state, 'conflict');
    assert.deepEqual(report.reviews.map(r => r.state), ['conflict', 'conflict']);
    return true;
  });
});

test('wait retains finished evidence on timeout; contradictory decisions or forks cannot complete the batch', async t => {
  const { run, goals, begin, reply, finish } = await fixture(t);
  const { batch } = JSON.parse((await begin()).stdout);
  const jobs = await goals();
  const [bob, carol] = peers.map(peer => jobs.find(m => JSON.parse(m.body).peer === peer));
  const result = await finish(bob, 'First check');
  const resume = (code, state, ...args) => assert.rejects(run('--batch', batch, ...args), error => {
    assert.equal(error.code, code);
    const report = JSON.parse(error.stdout);
    assert.equal(report.state, state);
    if (state === 'pending') {
      assert.equal(report.reviews[0].result.id, result.id);
      assert.equal(report.reviews[1].state, 'timed out');
    } else assert.equal(report.reviews[1].state, 'BLOCKED');
    return true;
  });
  await resume(1, 'pending', '--wait', '--timeout-ms', '1800');
  await finish(carol, 'Second check', 'BLOCKED');
  await resume(2, 'conflict');
  await reply(result, 'bob', 'BLOCKED', 'Conflicting reply');
  await assert.rejects(run('--batch', batch), error => {
    const report = JSON.parse(error.stdout);
    assert.equal(report.state, 'conflict');
    assert.equal(report.reviews[0].state, 'conflict');
    assert.equal(report.reviews[0].result, undefined);
    return true;
  });
});
