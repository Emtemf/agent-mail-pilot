import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, execFile, execFileSync } from 'node:child_process';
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
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(AGENTCOMM_|CLOWDER_)/i.test(name)));
  Object.assign(env, { AGENTCOMM_CLI: cli, AGENTCOMM_NO_AUTO_HOOKS: '1', AGENTCOMM_OUTBOX_DIR: join(cwd, 'outbox'),
    AGENTCOMM_GIT_CACHE_DIR: join(cwd, 'cache'), AGENTCOMM_BACKEND: 'file://' + cwd.replaceAll('\\', '/') + '/mail' });
  let child, exited, log;
  async function stop() {
    if (child?.connected) child.disconnect();
    await exited;
  }
  t.after(async () => { await stop(); await rm(cwd, { recursive: true, force: true, maxRetries: 8 }); });
  async function start(mailboxes, routes) {
    const config = join(cwd, 'routes.json');
    await writeFile(config, JSON.stringify(routes ?? mailboxes.map(mailbox => ({ mailbox, peers: 'sender', runner: 'omp', workspace: '.',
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
  return { cwd, env, start, stop, until, mail, readLog: () => log };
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

// A real .exe the listener can spawn as the Clowder runner binary. It forwards its
// arguments and stdin to the stand-in script, so the test observes exactly what the
// listener passed without needing a Clowder daemon or a model.
const clowderWrapper = `package main
import ("os"; "os/exec")
func main() {
  args := append([]string{os.Getenv("PILOT_STAND_IN")}, os.Args[1:]...)
  cmd := exec.Command("node", args...)
  cmd.Stdin, cmd.Stdout, cmd.Stderr, cmd.Env = os.Stdin, os.Stdout, os.Stderr, os.Environ()
  if err := cmd.Run(); err != nil { if e, ok := err.(*exec.ExitError); ok { os.Exit(e.ExitCode()) }; os.Exit(1) }
}`;

test('clowder routes keep source, API and targets isolated per mailbox', { skip: !process.env.GO_BIN && 'Set GO_BIN to a Go toolchain to build the runner stand-in', timeout: 60_000 }, async t => {
  const { cwd, env, start, stop, until, mail, readLog } = await fixture(t);
  const wrapper = join(cwd, 'clowder-stand-in.exe');
  await writeFile(join(cwd, 'wrapper.go'), clowderWrapper);
  execFileSync(process.env.GO_BIN, ['build', '-o', wrapper, 'wrapper.go'], {
    cwd, windowsHide: true, timeout: 90_000, stdio: 'pipe',
    env: { ...env, CGO_ENABLED: '0', GOPROXY: 'off', GOTOOLCHAIN: 'local', GOCACHE: join(cwd, 'go-cache') },
  });
  const standIn = join(cwd, 'stand-in.cjs');
  await writeFile(standIn, [
    "const fs = require('node:fs');",
    "fs.readFileSync(0, 'utf8');",
    "const flag = name => process.argv[process.argv.indexOf(name) + 1];",
    `fs.appendFileSync(${JSON.stringify(join(cwd, 'calls.jsonl'))}, JSON.stringify({ mailbox: process.env.AGENTCOMM_AGENT, route: ['--source', '--api', '--targets'].map(flag) }) + String.fromCharCode(10));`,
    "process.stdout.write(JSON.stringify({ status: 'complete', final: true, content: 'reply from ' + process.env.AGENTCOMM_AGENT }));",
  ].join('\n'));
  env.PILOT_STAND_IN = standIn;
  await start(['alpha', 'beta'], ['alpha', 'beta'].map((mailbox, index) => ({ mailbox, peers: 'sender', runner: 'clowder', workspace: '.',
    chatSince: '2020-01-01T00:00:00Z', binary: wrapper, clowderSource: `${mailbox}-src`, clowderApi: `http://127.0.0.1:310${index + 1}`,
    clowderTargets: index ? 'claude,codex' : 'codex' })));
  await until(log => log.split('"phase":"idle"').length === 3);
  for (const mailbox of ['alpha', 'beta']) {
    await mail('sender', '--thread', `t-${mailbox}`, 'send', mailbox, JSON.stringify({ type: 'CHAT', text: 'isolation check' }));
  }
  await until(log => (log.match(/sent RESPONSE to sender in t-(alpha|beta)/g) || []).length === 2);
  await stop();
  assert.doesNotMatch(readLog(), /Reply generation failed/, 'the stand-in must answer; RUNNER means the listener could not spawn it');
  const calls = (await readFile(join(cwd, 'calls.jsonl'), 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.deepEqual(calls.sort((a, b) => a.mailbox.localeCompare(b.mailbox)), [
    { mailbox: 'alpha', route: ['alpha-src', 'http://127.0.0.1:3101', 'codex'] },
    { mailbox: 'beta', route: ['beta-src', 'http://127.0.0.1:3102', 'claude,codex'] },
  ]);
});
