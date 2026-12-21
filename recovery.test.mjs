import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { cli } from './git-inbox.mjs';
import { retryGitFetch, revisionReader } from './git-network.mjs';

const exec = promisify(execFile);
const router = fileURLToPath(new URL('./mail-router.mjs', import.meta.url));
async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), 'pilot-recovery-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('AGENTCOMM_')));
  Object.assign(env, { AGENTCOMM_CLI: cli, AGENTCOMM_NO_AUTO_HOOKS: '1', AGENTCOMM_OUTBOX_DIR: join(cwd, 'outbox'),
    AGENTCOMM_GIT_CACHE_DIR: join(cwd, 'cache'), AGENTCOMM_BACKEND: 'file://' + cwd.replaceAll('\\', '/') + '/mail' });
  let child, exited, log;
  async function stop() {
    if (child?.connected) child.disconnect();
    await exited;
  }
  t.after(async () => { await stop(); await rm(cwd, { recursive: true, force: true, maxRetries: 8 }); });
  async function start(mailboxes) {
    const config = join(cwd, 'routes.json');
    await writeFile(config, JSON.stringify(mailboxes.map(mailbox => ({ mailbox, peers: 'sender', runner: 'omp', workspace: '.',
      chatSince: '2020-01-01T00:00:00Z', binary: process.execPath, ompCli: 'runner.cjs' }))));
    log = '';
    child = spawn(process.execPath, [router, config], { cwd, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    exited = once(child, 'exit');
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk; });
  }
  async function until(check) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && child.exitCode === null) {
      if (check(log)) return;
      await delay(40);
    }
    assert.fail(log);
  }
  async function mail(agent, ...args) {
    const { stdout } = await exec(process.execPath, [cli, '--backend', env.AGENTCOMM_BACKEND, '--direct', '--json', '--as', agent, ...args], { cwd, env });
    return JSON.parse(stdout);
  }
  return { cwd, env, start, stop, until, mail };
}

test('a raw listener cannot start without an explicit mailbox backend', async () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AGENTCOMM_/i.test(key)));
  const listener = fileURLToPath(new URL('./mail-listener.mjs', import.meta.url));
  await assert.rejects(exec(process.execPath, [listener], { env, timeout: 5000 }), { stderr: /Set AGENTCOMM_BACKEND explicitly/ });
  env.AGENTCOMM_BACKEND = 'git+ssh://git@ssh.github.com:443/Emtemf/agent-mail-pilot.git?branch=trial';
  await assert.rejects(exec(process.execPath, [listener], { env, timeout: 5000 }), { stderr: /public Pilot repository/ });
});

for (const mode of ['before', 'after']) test(`restart when send fails ${mode} delivery`, async t => {
  const { cwd, env, start, stop, until, mail } = await fixture(t);
  const input = await mail('sender', '--thread', 'retry', 'send', 'reader', 'read the report');
  await writeFile(join(cwd, 'runner.cjs'), `
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const {type,id} = JSON.parse(line);
      const emit = value => console.log(JSON.stringify(value));
      emit({type:'response', command:type, id, success:true, data:{protocolVersion:2, sessionId:'test'}});
      if (type !== 'prompt') return;
      require('node:fs').appendFileSync('calls', '1');
      emit({type:'agent_end',messages:[{role:'assistant',content:[{type:'text',text:'pending report'}]}]});
      emit({type:'prompt_result',id,status:'completed',sessionSettled:true});
    });`);
  env.AGENTCOMM_CLI = join(cwd, 'interrupt.cjs');
  await writeFile(env.AGENTCOMM_CLI, `
    const args = process.argv.slice(2);
    const send = args.includes('send');
    if (!send || '${mode}' === 'after') {
      const result = require('node:child_process').spawnSync(process.execPath, [${JSON.stringify(cli)}, ...args], {stdio:'inherit'});
      if (result.status !== 0) process.exit(2);
    }
    if (send) { console.error('injected interruption'); process.exit(1); }`);
  await start(['reader']);
  await until(log => log.includes('injected interruption'));
  await stop();
  assert.equal((await mail('reader', 'peek'))[0].id, input.id);
  assert.equal((await mail('sender', 'peek')).length, mode === 'after' ? 1 : 0);
  env.AGENTCOMM_CLI = cli;
  await start(['reader']);
  await until(log => log.includes(`archived ${input.id}`));
  await stop();
  assert.equal(await readFile(join(cwd, 'calls'), 'utf8'), '1');
  const replies = await mail('sender', 'peek');
  assert.deepEqual(replies.map(m => JSON.parse(m.body)), [{ type: 'RESPONSE', text: 'pending report', replyTo: input.id }]);
  assert.deepEqual((await readdir(env.AGENTCOMM_OUTBOX_DIR, { recursive: true })).filter(f => f.endsWith('.json')), []);
});

test('two idle Git routes check their inboxes with one fetch', async t => {
  const { cwd, env, start, until, stop } = await fixture(t);
  const bus = join(cwd, 'bus');
  await exec('git', ['init', '--bare', bus], { cwd, env });
  env.AGENTCOMM_BACKEND = 'git+' + pathToFileURL(bus).href;
  env.GIT_TRACE2_EVENT = join(cwd, 'trace').replaceAll('\\', '/');
  await start(['first', 'second']);
  await until(log => log.split('"phase":"idle"').length === 3);
  await stop();
  const events = (await readFile(env.GIT_TRACE2_EVENT, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(events.filter(e => e.event === 'cmd_name' && e.name === 'fetch').length, 1);
});

test('Git reply and archive survive an unrelated concurrent push without duplicating replies', async t => {
  const { cwd, env, mail } = await fixture(t);
  const bus = join(cwd, 'bus');
  const git = async (...args) => (await exec('git', ['--git-dir', bus, ...args], { cwd, env })).stdout.trim();
  await exec('git', ['init', '--bare', bus], { cwd, env });
  env.AGENTCOMM_BACKEND = `git+${pathToFileURL(bus).href}?channel=qa`;
  env.AGENTCOMM_AGENT = 'reader';
  await mail('reader', 'register', '--status', 'review');
  const incoming = await mail('sender', '--thread', 'topic', 'send', 'reader', 'question');
  const revision = await git('rev-parse', 'refs/heads/agentcomm');
  const unrelated = await mail('sender', 'send', 'reader', 'keep pending');
  const previous = await git('rev-parse', 'refs/heads/agentcomm');
  const deliver = () => {
    const child = exec(process.execPath, [fileURLToPath(new URL('./git-inbox.mjs', import.meta.url))], { cwd, env });
    child.child.stdin.end(JSON.stringify({ incoming, revision, send: {
      from: 'reader', to: 'sender', thread: 'topic', body: 'answer', subject: 'agent-mail-pilot/collab',
    } }));
    return child;
  };
  const result = await Promise.allSettled([deliver(), deliver()]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(await git('rev-parse', 'refs/heads/agentcomm^'), previous);
  assert.deepEqual((await mail('sender', 'peek')).map(m => m.body), ['answer']);
  assert.deepEqual((await mail('reader', 'peek')).map(m => m.id), [unrelated.id]);
  const record = JSON.parse(await git('show', 'refs/heads/agentcomm:channels/qa/agents/reader.json'));
  assert.equal(record.status, 'review');
  assert.ok(record.lastRead);
  const path = await git('ls-tree', '-r', '--name-only', 'refs/heads/agentcomm', '--', 'channels/qa/read/reader');
  assert.deepEqual(JSON.parse(await git('show', `refs/heads/agentcomm:${path}`)), incoming);
});

test('an interrupted fetch resumes the read but push and certificate errors surface immediately', async () => {
  const failure = (command, gitStderr) => Object.assign(new Error(`agentcomm: git ${command} failed`), { gitStderr });
  let calls = 0;
  for (const detail of ['SSL routines::unexpected eof while reading', 'schannel: failed to receive handshake',
    'HTTP/2 stream 1 was not closed cleanly']) {
    calls = 0;
    assert.equal(await retryGitFetch(async () => {
      if (++calls === 1) throw failure('fetch', detail);
      return 'reply';
    }), 'reply');
  }
  for (const error of [failure('push', 'unexpected eof'), failure('fetch', 'certificate verify failed: connection reset')]) {
    calls = 0;
    await assert.rejects(retryGitFetch(async () => { calls++; throw error; }), error);
    assert.equal(calls, 1);
  }
});

test('an unchanged Git tip cannot hide a mailbox switch, a network error or a failed projection', async () => {
  let tip = 'one', reads = 0;
  const store = { tip: async () => { if (!tip) throw Error('offline'); return tip; } };
  const read = revisionReader(store, async (view, agent) => {
    reads++;
    if (reads === 3) throw Error('interrupted');
    return `${agent}-${await view.tip()}`;
  });
  assert.equal(await read('a'), 'a-one');
  assert.equal(await read('a'), 'a-one');
  assert.equal(await read('b'), 'b-one');
  tip = undefined;
  await assert.rejects(read('b'), /offline/);
  tip = 'two';
  await assert.rejects(read('b'), /interrupted/);
  assert.equal(await read('b'), 'b-two');
});
