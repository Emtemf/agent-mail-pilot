import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
const listener = fileURLToPath(new URL('./mail-listener.mjs', import.meta.url));
const cli = resolve(process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'),
  'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js'));
const agent = 'alice', peer = 'bob', project = 'reports', thread = 'shared-thread';

// Return the actual context supplied to a fresh OMP session. The runner has no
// space identifier or expected history; only the selected project has evidence.
const runnerSource = String.raw`
const fs = require('node:fs');
const sessionId = require('node:crypto').randomUUID();
const emit = event => console.log(JSON.stringify(event));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const command = JSON.parse(line);
  emit({ type:'response', command:command.type, id:command.id, success:true, data:{ sessionId, protocolVersion:2 } });
  if (command.type !== 'prompt') return;
  if (process.env.PILOT_IN_LISTENER !== '1' || !process.argv.includes('read')) throw new Error('Expected read-only listener');
  const lines = command.message.trimEnd().split('\n');
  const incoming = JSON.parse(lines.at(-1));
  const history = JSON.parse(lines.at(-3));
  const answer = fs.readFileSync('chat-source.txt', 'utf8');
  const text = JSON.stringify({ answer, question:incoming.text, history });
  emit({ type:'agent_end', messages:[{ role:'assistant', content:[{ type:'text', text }] }] });
  emit({ type:'prompt_result', id:command.id, status:'completed', sessionSettled:true });
});
`;

test('named Git spaces isolate simultaneous same-thread chats and rebuild only their own history after restart',
  { timeout: 150_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'agent-mail-spaces-'));
  const runner = join(root, 'runner.cjs');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AGENTCOMM_|PILOT_|GIT_|LOCALAPPDATA$)/i.test(key)));
  Object.assign(env, {
    LOCALAPPDATA: join(root, 'local'), GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), AGENTCOMM_NO_AUTO_HOOKS: '1',
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  });
  const options = { cwd: root, env, windowsHide: true, timeout: 15_000, signal: t.signal };
  const listeners = [];
  async function stopListeners() {
    await Promise.all(listeners.splice(0).map(async ({ child, exited }) => {
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000);
      try {
        if (child.connected) child.disconnect();
        await exited;
      } finally {
        clearTimeout(kill);
        child.stdout.destroy();
        child.stderr.destroy();
      }
    }));
  }
  t.after(async () => {
    try { await stopListeners(); }
    finally { await rm(root, { recursive: true, force: true, maxRetries: 8 }); }
  });
  await writeFile(runner, runnerSource);

  // Both senders use the same LOCALAPPDATA and invocation directory. Only
  // --space selects a profile; no backend, cache or --home override is passed.
  async function command(space, action, ...args) {
    const { stdout } = await exec(process.execPath, [pilot, action, '--space', space.name, ...args],
      { ...options, timeout: action === 'watch' ? 45_000 : options.timeout });
    return stdout;
  }
  const spaces = [
    { name: 'north', answer: 'cobalt-1837' },
    { name: 'south', answer: 'amber-2371' },
  ];
  for (const space of spaces) {
    const dir = join(root, space.name);
    const sender = join(dir, agent);
    space.sender = sender;
    const workspace = join(dir, peer);
    const evidence = join(dir, 'approved project');
    for (const path of [sender, workspace, evidence]) await mkdir(path, { recursive: true });
    await writeFile(join(evidence, 'chat-source.txt'), space.answer);
    space.bus = join(dir, 'mail.git');
    await exec('git', ['init', '--bare', space.bus], options);
    const backend = `git+${pathToFileURL(space.bus).href}`;
    await command(space, 'init', '--agent', agent, '--peers', peer, '--workspace', sender, '--backend', backend,
      '--cli', cli, '--runner', 'omp', '--runner-bin', process.execPath, '--omp-cli', runner);
    space.listenerEnv = {
      ...env, AGENTCOMM_CLI: cli, AGENTCOMM_BACKEND: backend, AGENTCOMM_AGENT: peer, AGENTCOMM_ALLOWED_PEERS: agent,
      AGENTCOMM_WORKSPACE: workspace, PILOT_PROJECTS: JSON.stringify({ [project]: await realpath(evidence) }),
      AGENTCOMM_GIT_CACHE_DIR: join(dir, 'git-cache'), AGENTCOMM_OUTBOX_DIR: join(dir, 'outbox'),
      AGENTCOMM_RUNNER: 'omp', AGENTCOMM_RUNNER_BIN: process.execPath, AGENTCOMM_OMP_CLI: runner,
      AGENTCOMM_ALLOW_WRITE: '0', AGENTCOMM_CHAT_INTAKE_SINCE: '2020-01-01T00:00:00Z',
      AGENTCOMM_POLL_MS: '1000', AGENTCOMM_RUNNER_TIMEOUT_MS: '5000', AGENTCOMM_MAIL_TIMEOUT_MS: '10000',
    };
    space.history = [];
  }

  async function exchange(space, question) {
    const child = spawn(process.execPath, [listener], {
      cwd: root, env: space.listenerEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    listeners.push({ child, exited: once(child, 'exit') });
    let log = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => { log += chunk; });
    try {
      const sent = await exec(process.execPath, [pilot, 'send', '--peer', peer, '--project', project, '--thread', thread, '--text', question],
        { ...options, cwd: space.sender });
      const queued = JSON.parse(sent.stdout);
      assert.equal(queued.space, space.name);
      assert.ok(queued.id);
      assert.deepEqual([queued.state, queued.thread, queued.from, queued.peer], ['queued', thread, agent, peer]);
      const reply = JSON.parse(await command({ name: queued.space }, 'watch', '--thread', queued.thread, '--request', queued.id, '--timeout-ms', '40000', '--poll-ms', '1000'));
      assert.equal(reply.space, queued.space);
      assert.deepEqual([reply.state, reply.thread, reply.from, reply.peer, reply.id], ['RESPONSE', thread, agent, peer, queued.id]);
      assert.ok(reply.messageId);
      assert.deepEqual(JSON.parse(reply.text), { answer: space.answer, question, history: space.history });
      space.history.push(
        { id: queued.id, from: agent, body: { type: 'CHAT', text: question, project, track: true } },
        { id: reply.messageId, from: peer, body: { type: 'RESPONSE', project, text: reply.text, replyTo: queued.id } },
      );
      // Watch can see the response before ack. Don't interrupt an in-flight Git push.
      const deadline = Date.now() + 15_000;
      while (!log.includes(`archived ${queued.id} in ${thread}`)) {
        assert.ok(child.connected && Date.now() < deadline, `Missing archive for ${queued.id}`);
        await delay(100, undefined, { signal: t.signal });
      }
    } catch (error) {
      t.diagnostic(`${space.name} listener:\n${log}`);
      throw error;
    }
  }

  for (const followup of [false, true]) {
    // Settle both sides even on failure, then fully exit both listeners before
    // reusing the profiles, repositories, aliases and thread in the next round.
    const results = await Promise.allSettled(spaces.map(space => exchange(space,
      followup ? 'What was the previous result?' : `Which result for ${space.name}?`)));
    await stopListeners();
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }

  // An apparently correct latest reply must not hide duplicate or foreign mail.
  for (const space of spaces) {
    const git = async (...args) => (await exec('git', ['--git-dir', space.bus, ...args], options)).stdout.trim();
    const rev = await git('rev-parse', 'refs/heads/agentcomm');
    const paths = await git('ls-tree', '-r', '--name-only', rev, '--', 'inbox', 'read');
    const expected = new Map(space.history.map(item => [item.id, item]));
    const questions = new Set(space.history.filter(item => item.body.type === 'CHAT').map(item => item.id));
    for (const path of paths.split(/\r?\n/).filter(path => path.endsWith('.json'))) {
      const { id, thread: actualThread, from, to, body } = JSON.parse(await git('show', `${rev}:${path}`));
      const packet = JSON.parse(body);
      assert.ok(!Object.hasOwn(packet, 'space'));
      assert.equal(actualThread, thread);
      assert.equal(to, from === agent ? peer : agent);
      if (packet.type === 'PROGRESS') {
        assert.equal(from, peer);
        assert.ok(questions.has(packet.replyTo));
      } else {
        assert.deepEqual({ id, from, body: packet }, expected.get(id), `${space.name}: ${path}`);
        expected.delete(id);
      }
    }
    assert.deepEqual([...expected.keys()], [], `Missing mail in ${space.name}`);
  }
});
