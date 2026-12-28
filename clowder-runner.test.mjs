import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const clowderBin = (process.env.CLOWDER_E2E_BIN || '').trim();
const listener = fileURLToPath(new URL('./mail-listener.mjs', import.meta.url));
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'npm', 'node_modules', '@yonidavidson', 'agentcomm', 'dist', 'cli.js');
const subject = 'agent-mail-pilot/collab';
const QUESTION = '请选择方案 A 还是方案 B？';

const wrapperGo = `package main

import (
	"os"
	"os/exec"
)

func main() {
	script := os.Getenv("FAKE_CLAUDE_SCRIPT")
	args := append([]string{script}, os.Args[1:]...)
	cmd := exec.Command("node", args...)
	cmd.Stdin = os.Stdin
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Env = os.Environ()
	if err := cmd.Run(); err != nil {
		if e, ok := err.(*exec.ExitError); ok {
			os.Exit(e.ExitCode())
		}
		os.Exit(1)
	}
}
`;

function fakeClaudeSource() {
  return `
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';

const QUESTION = ${JSON.stringify(QUESTION)};
const argv = process.argv.slice(2);
if (argv.includes('auth') && argv.includes('status')) {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'oauth', email: 'e2e@pilot.test' }) + '\\n');
  process.exit(0);
}
if (argv.includes('--version') || argv.includes('-v')) {
  process.stdout.write('2.1.0 (Claude Code)\\n');
  process.exit(0);
}

const resumeIdx = argv.indexOf('--resume');
const sid = resumeIdx >= 0 && argv[resumeIdx + 1] ? argv[resumeIdx + 1] : crypto.randomUUID();
const stateDir = process.env.FAKE_STATE_DIR || '.';
const { leader: leaderId, workerA: workerAId, workerB: workerBId } = JSON.parse(fs.readFileSync(path.join(stateDir, 'agents.json'), 'utf8'));
const selfId = process.env.CLOWDER_AGENT_ID || '';
const api = (process.env.CLOWDER_API_URL || '').replace(/\\/+$/, '');
const topic = process.env.CLOWDER_TOPIC_ID || 'none';
fs.mkdirSync(stateDir, { recursive: true });

let initSent = false;
let msgSeq = 0;
let turnActive = false;
let awaitingSteer = null;
let turnNo = 0;

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}
function nextMsgId() {
  msgSeq += 1;
  return 'msg_' + crypto.randomUUID().replaceAll('-', '').slice(0, 20) + '_' + msgSeq;
}
function assistantText(text) {
  send({ type: 'assistant', message: { id: nextMsgId(), role: 'assistant', model: 'fake-claude-e2e', content: [{ type: 'text', text }] }, session_id: sid });
}
function resultOk(text) {
  turnActive = false;
  send({ type: 'result', subtype: 'success', is_error: false, session_id: sid, result: text, duration_ms: 5, usage: { input_tokens: 10, output_tokens: 5 } });
}
function resultFail(message) {
  turnActive = false;
  send({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: sid, result: message, errors: [message], duration_ms: 5, usage: { input_tokens: 10, output_tokens: 5 } });
}
function touch(name, data = '') {
  fs.writeFileSync(path.join(stateDir, name), data, 'utf8');
}
function nextTurnNumber() {
  const dir = path.join(stateDir, 'turns');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, Buffer.from(topic + ':' + selfId).toString('base64url') + '.count');
  const cur = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) || 0 : 0;
  fs.writeFileSync(file, String(cur + 1), 'utf8');
  return cur + 1;
}
function extractEventBody(content) {
  const blocks = [...content.matchAll(/<external_event>\\n([\\s\\S]*?)\\n<\\/external_event>/g)];
  if (!blocks.length) return content;
  return blocks.at(-1)[1].replace(/^\\*\\*[^\\n]*\\*\\*\\n\\n/, '');
}
function currentInput(content) {
  const body = extractEventBody(content);
  const newest = [...body.matchAll(/Newest message:\\n(\\{[^\\n]*\\})/g)].at(-1);
  if (newest) {
    try { return JSON.parse(newest[1]).text || ''; } catch {}
  }
  return body;
}
async function postJSON(pathname, body) {
  const res = await fetch(api + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(pathname + ' HTTP ' + res.status + ': ' + (await res.text()));
  return res.json();
}

async function handleTurnInput(content, isSteerFrame) {
  if (isSteerFrame) {
    const mode = awaitingSteer;
    awaitingSteer = null;
    touch('steer-received-' + mode + '.flag', String(process.pid));
    assistantText('STEER_LATE_TEXT');
    resultOk('STEER_LATE_TEXT');
    return;
  }
  turnNo = nextTurnNumber();
  const input = currentInput(content);

  if (selfId === workerAId && content.includes('E2E_GOAL_PARALLEL')) {
    await new Promise(r => setTimeout(r, 120));
    assistantText('WORKER_A_BRANCH_RESULT');
    resultOk('WORKER_A_BRANCH_RESULT');
    return;
  }
  if (selfId === workerBId && content.includes('E2E_GOAL_PARALLEL')) {
    assistantText('WORKER_B_BRANCH_RESULT');
    resultOk('WORKER_B_BRANCH_RESULT');
    return;
  }
  if (selfId === workerAId && content.includes('E2E_GOAL_WORKER_A')) {
    assistantText('WORKER_A_FINAL_RESULT');
    resultOk('WORKER_A_FINAL_RESULT');
    return;
  }
  if (input.includes('E2E_PING_QUESTION')) {
    await postJSON('/api/v1/topics/' + encodeURIComponent(topic) + '/ping', { fromAgentId: selfId, reason: 'choose-plan' });
    assistantText(QUESTION);
    resultOk(QUESTION);
    return;
  }
  if (input.includes('E2E_FAIL_AUTH')) {
    resultFail('HTTP 401 Unauthorized: invalid api key sk-fake-secret-do-not-leak');
    return;
  }
  if (input.includes('E2E_SERIAL') && selfId === leaderId) {
    await postJSON('/api/v1/topics/' + encodeURIComponent(topic) + '/handoff', {
      fromAgentId: selfId, targets: [workerAId], goal: 'E2E_GOAL_WORKER_A', parallel: false, thenNotify: '', effort: '', title: '',
    });
    assistantText('LEADER_HANDOFF_SERIAL');
    resultOk('LEADER_HANDOFF_SERIAL');
    return;
  }
  if (input.includes('E2E_PARALLEL') && selfId === leaderId && turnNo === 1) {
    await postJSON('/api/v1/topics/' + encodeURIComponent(topic) + '/handoff', {
      fromAgentId: selfId, targets: [workerAId, workerBId], goal: 'E2E_GOAL_PARALLEL', parallel: true, thenNotify: leaderId, effort: '', title: '',
    });
    assistantText('LEADER_DISPATCH_PARALLEL');
    resultOk('LEADER_DISPATCH_PARALLEL');
    return;
  }
  if (selfId === leaderId && turnNo >= 2 && (content.includes('WORKER_A_BRANCH_RESULT') || content.includes('E2E_GOAL_PARALLEL'))) {
    assistantText('CONSOLIDATED_SUMMARY_AB');
    resultOk('CONSOLIDATED_SUMMARY_AB');
    return;
  }
  if (input.includes('E2E_STEER_NOSPLIT')) {
    turnActive = true;
    awaitingSteer = 'nosplit';
    touch('steer-ready-nosplit.flag', String(process.pid));
    return;
  }
  if (input.includes('E2E_STEER_SPLIT')) {
    assistantText('STEER_EARLY_TEXT');
    turnActive = true;
    awaitingSteer = 'split';
    touch('steer-ready-split.flag', String(process.pid));
    return;
  }
  const direct = input.match(/E2E_DIRECT:([^\\n]+)/);
  const reply = direct ? direct[1].trim() : 'ECHO:' + input.slice(0, 200);
  assistantText(reply);
  resultOk(reply);
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let frame;
  try { frame = JSON.parse(trimmed); } catch { return; }
  if (frame.type !== 'user') return;
  if (!initSent) {
    initSent = true;
    send({ type: 'system', subtype: 'init', session_id: sid, model: 'fake-claude-e2e', cwd: process.cwd(), tools: [], mcp_servers: [] });
  }
  if (frame.uuid) send({ type: 'user', isReplay: true, uuid: frame.uuid, session_id: sid });
  const content = Array.isArray(frame.message?.content)
    ? frame.message.content.map(c => typeof c === 'string' ? c : (c?.text || '')).join('\\n')
    : String(frame.message?.content ?? '');
  const isSteerFrame = turnActive;
  if (!isSteerFrame) turnActive = true;
  handleTurnInput(content, isSteerFrame).catch(error => {
    try { touch('fake-error-' + process.pid + '-' + Date.now() + '.txt', String(error?.stack || error)); } catch {}
    resultFail('fake handler failed');
  });
});
rl.on('close', () => process.exit(0));
process.stdin.on('end', () => process.exit(0));
`;
}

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

function fixtureEnv(root) {
  const system = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(SystemRoot|WINDIR|PATHEXT|ComSpec)$/i.test(key)));
  return { ...system, PATH: process.env.PATH, HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
    TMP: root, TEMP: root, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
}

async function stopChild(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  if (child.connected) {
    child.disconnect();
    await Promise.race([exited, delay(8000, undefined, { ref: false })]);
  }
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
  } else child.kill('SIGKILL');
  await Promise.race([exited, delay(5000, undefined, { ref: false })]);
  assert.ok(child.exitCode !== null || child.signalCode !== null, 'fixture process did not exit');
}

async function startDaemon(t, { bin, hermetic = true, extraEnv = {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pilot-clowder-e2e-'));
  let child;
  t.after(async () => {
    try { await stopChild(child); }
    finally { await rm(root, { recursive: true, force: true, maxRetries: 10 }); }
  });
  const stateDir = join(root, 'state');
  const db = join(root, 'clowder.db');
  await mkdir(stateDir, { recursive: true });
  let pathEnv;
  if (hermetic) {
    const fakeBin = join(root, 'fake-bin');
    await mkdir(fakeBin, { recursive: true });
    const script = join(root, 'fake-claude.mjs');
    const wrapperSrc = join(root, 'wrapper.go');
    await writeFile(script, fakeClaudeSource(), 'utf8');
    await writeFile(wrapperSrc, wrapperGo, 'utf8');
    const goPath = process.env.GO_BIN || 'go';
    const wrapper = process.platform === 'win32' ? 'claude.exe' : 'claude';
    execFileSync(goPath, ['build', '-o', join(fakeBin, wrapper), wrapperSrc], {
      env: { ...fixtureEnv(root), CGO_ENABLED: '0', GOPROXY: 'off', GOTOOLCHAIN: 'local',
        GOCACHE: process.env.GOCACHE || join(root, 'go-cache') },
      cwd: root, windowsHide: true, timeout: 90000, stdio: 'pipe',
    });
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const gitDir = dirname(execFileSync('git', ['--exec-path'], { env: fixtureEnv(root), windowsHide: true, encoding: 'utf8' }).trim());
    pathEnv = [fakeBin, dirname(process.execPath), gitDir, join(systemRoot, 'System32'), systemRoot].join(delimiter);
    extraEnv = {
      ...extraEnv,
      CLOWDER_DATA_PATH: db,
      FAKE_CLAUDE_SCRIPT: script,
      FAKE_STATE_DIR: stateDir,
    };
  }
  const baseEnv = hermetic ? fixtureEnv(root) : Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => !/^(AGENTCOMM_|CLOWDER_)/i.test(k)));
  child = spawn(bin, ['serve', '--addr', '127.0.0.1:0', '--data', db], {
    cwd: root,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...baseEnv,
      ...extraEnv,
      PATH: pathEnv || baseEnv.PATH,
      NO_PROXY: '127.0.0.1,localhost',
      no_proxy: '127.0.0.1,localhost',
    },
  });
  let log = '';
  child.stdout.on('data', c => { log += c.toString(); });
  child.stderr.on('data', c => { log += c.toString(); });
  await once(child, 'spawn');
  const statePath = join(root, 'server.json');
  const until = Date.now() + 45000;
  let api = '';
  while (Date.now() < until) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    if (await exists(statePath)) {
      try {
        const s = JSON.parse(await readFile(statePath, 'utf8'));
        if (s.pid === child.pid && /^127\.0\.0\.1:\d+$/.test(s.addr)) {
          const r = await fetch(`http://${s.addr}/api/v1/health`, { redirect: 'error', signal: AbortSignal.timeout(2000) }).catch(() => null);
          if (r?.ok) { api = `http://${s.addr}`; break; }
        }
      } catch {}
    }
    await delay(150);
  }
  assert.ok(api, `daemon did not become healthy:\n${log.slice(-4000)}`);
  return { root, stateDir, db, api, child, getLog: () => log };
}

async function postJSON(url, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: res.status, json, text };
}

function emitFrom(root, bin, args, input, timeoutMs = 90000) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: root,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: fixtureEnv(root),
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', c => { stdout += c; });
    child.stderr.setEncoding('utf8').on('data', c => { stderr += c; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`emit timed out: ${stderr}`)); }, timeoutMs);
    child.once('error', err => { clearTimeout(timer); reject(err); });
    child.once('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.stdin.end(input);
  });
}

async function collectSSE(url, { token, headers = {}, predicate, idleMs = 1500, timeoutMs = 12000 } = {}) {
  const controller = new AbortController();
  const h = { accept: 'text/event-stream', ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers: h, signal: controller.signal });
  if (res.status !== 200) {
    controller.abort();
    return { status: res.status, frames: [], closed: true, raw: await res.text().catch(() => '') };
  }
  const frames = [];
  let raw = '';
  let buffer = '';
  let done = false;
  let closed = false;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const started = Date.now();
  let lastData = Date.now();
  const pump = (async () => {
    try {
      while (!done) {
        const { value, done: end } = await reader.read();
        if (end) { closed = true; done = true; break; }
        lastData = Date.now();
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          raw += block + '\n';
          let id = '', event = '', data = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith('id:')) id = line.slice(3).trim();
            else if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          }
          if (event === 'reply' && data.length) {
            // The SSE id is a nanosecond int64, beyond Number's exact range.
            frames.push({ cursor: BigInt(id), ...JSON.parse(data.join('\n')) });
          }
        }
        if (predicate && predicate(frames)) { done = true; break; }
      }
    } catch {
      done = true;
    }
  })();
  while (!done && Date.now() - started < timeoutMs) {
    if (!predicate && frames.length > 0 && Date.now() - lastData > idleMs) break;
    await delay(50);
  }
  controller.abort();
  await Promise.race([pump, delay(1000)]);
  return { status: 200, frames, closed, raw };
}

async function waitFor(check, { timeoutMs = 30000, label = 'condition', onFail = () => '' } = {}) {
  const until = Date.now() + timeoutMs;
  let last;
  while (Date.now() < until) {
    last = await check();
    if (last) return last;
    await delay(100);
  }
  assert.fail(`Timed out waiting for ${label}\n${onFail()}`);
}

const skipReason = !clowderBin ? 'Set CLOWDER_E2E_BIN to a clowder binary from PR #2779 (with emit --wait) to run cross-process integration tests.' : null;

test('pilot --runner clowder end-to-end against isolated Clowder daemon', { timeout: 360_000, skip: skipReason || false }, async t => {
  const daemon = await startDaemon(t, { bin: clowderBin, hermetic: true });
  const { api, stateDir } = daemon;
  const runEmit = emitFrom.bind(null, daemon.root);
  const agents = {};
  for (const [key, name] of [['leader', 'e2e-lead'], ['workerA', 'e2e-worka'], ['workerB', 'e2e-workb']]) {
    const r = await postJSON(`${api}/api/v1/agents`, { name, displayName: name, adapter: 'claude', available: true, customName: true });
    assert.equal(r.status, 201, r.text);
    agents[key] = r.json;
  }
  await writeFile(join(stateDir, 'agents.json'), JSON.stringify(Object.fromEntries(
    Object.entries(agents).map(([role, agent]) => [role, agent.id]))));
  const src = await postJSON(`${api}/api/v1/ingress/sources`, {
    id: 'pilot', name: 'Pilot E2E', defaultTargets: [agents.leader.id], defaultMode: 'wake', maxWakesPerHour: 10000, enabled: true,
  });
  assert.equal(src.status, 201, src.text);
  const token = src.json.token;
  assert.ok(token, 'source creation must return a plaintext token');

  t.diagnostic(`members: adapter=claude, driver=local deterministic stream-json script (leader=${agents.leader.id}, workerA=${agents.workerA.id}, workerB=${agents.workerB.id})`);

  await t.test('complete over Bearer token and local loopback without token', async () => {
    const a = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', 'tok-basic', '--title', 't', '--type', 'pilot.message', '--mode', 'wake', '--wait', '--timeout', '30s', '-'], 'E2E_DIRECT:TOKEN_COMPLETE_OK');
    assert.equal(a.code, 0, a.stderr);
    const ja = JSON.parse(a.stdout);
    assert.equal(ja.status, 'complete');
    assert.equal(ja.final, true);
    assert.equal(ja.content, 'TOKEN_COMPLETE_OK');
    assert.equal(ja.agentId, agents.leader.id);

    const b = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--key', 'local-basic', '--title', 't', '--type', 'pilot.message', '--mode', 'wake', '--wait', '--timeout', '30s', '-'], 'E2E_DIRECT:LOCAL_COMPLETE_OK');
    assert.equal(b.code, 0, b.stderr);
    const jb = JSON.parse(b.stdout);
    assert.equal(jb.status, 'complete');
    assert.equal(jb.content, 'LOCAL_COMPLETE_OK');
    assert.equal(jb.topicKey, 'local-basic');
  });

  await t.test('reused topicKey gives each sequential request its own new reply', async () => {
    const first = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', 'reuse-key-1', '--title', 't1', '--mode', 'wake', '--wait', '--timeout', '30s', '-'], 'E2E_DIRECT:FIRST_TURN_REPLY');
    assert.equal(first.code, 0, first.stderr);
    const j1 = JSON.parse(first.stdout);
    assert.equal(j1.content, 'FIRST_TURN_REPLY');
    const second = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', 'reuse-key-1', '--title', 't2', '--mode', 'wake', '--wait', '--timeout', '30s', '-'], 'E2E_DIRECT:SECOND_TURN_REPLY');
    assert.equal(second.code, 0, second.stderr);
    const j2 = JSON.parse(second.stdout);
    assert.equal(j2.topicId, j1.topicId);
    assert.equal(j2.content, 'SECOND_TURN_REPLY');
    assert.notEqual(j2.requestMessageId, j1.requestMessageId);

    const replayFinal = await collectSSE(`${api}/api/v1/ingest/pilot/events?requestMessageId=${encodeURIComponent(j1.requestMessageId)}`, { token, timeoutMs: 5000, idleMs: 20000 });
    assert.equal(replayFinal.closed, true, 'stream should close right after delivering the final frame');
    assert.equal(replayFinal.frames.filter(f => f.final).length, 1);
    assert.equal(replayFinal.frames.at(-1).content, 'FIRST_TURN_REPLY');

    const caughtUp = await collectSSE(`${api}/api/v1/ingest/pilot/events?requestMessageId=${encodeURIComponent(j1.requestMessageId)}`, { token, headers: { 'Last-Event-ID': String(replayFinal.frames.at(-1).cursor) }, timeoutMs: 4000 });
    assert.equal(caughtUp.status, 200);
    assert.equal(caughtUp.closed, true, 'caught-up requestMessageId stream must close without hanging');
    assert.equal(caughtUp.frames.length, 0, 'cursor at final must not replay stale terminal frame');

    const badCursor = await fetch(`${api}/api/v1/ingest/pilot/events`, { headers: { authorization: `Bearer ${token}`, 'Last-Event-ID': 'abc' } });
    assert.equal(badCursor.status, 400);
  });

  await t.test('serial handoff consumes only worker final answer while SSE carries progress', async () => {
    const r = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', 'serial-key-1', '--title', 'serial', '--mode', 'wake', '--targets', agents.leader.id, '--wait', '--timeout', '40s', '-'], 'E2E_SERIAL please review');
    assert.equal(r.code, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.status, 'complete');
    assert.equal(j.final, true);
    assert.equal(j.content, 'WORKER_A_FINAL_RESULT');
    assert.equal(j.agentId, agents.workerA.id);
    assert.notEqual(j.content, 'LEADER_HANDOFF_SERIAL');

    const stream = await collectSSE(`${api}/api/v1/ingest/pilot/events?requestMessageId=${encodeURIComponent(j.requestMessageId)}`, { token, timeoutMs: 5000, idleMs: 20000 });
    const progress = await collectSSE(`${api}/api/v1/ingest/pilot/events?after=0`, { token, timeoutMs: 5000, idleMs: 1200, predicate: f => f.some(x => x.requestMessageId === j.requestMessageId && x.final) });
    const forRequest = progress.frames.filter(f => f.requestMessageId === j.requestMessageId);
    assert.ok(forRequest.some(f => !f.final && f.content === 'LEADER_HANDOFF_SERIAL'), `missing non-final leader progress frame: ${JSON.stringify(forRequest.map(f => f.content))}`);
    assert.equal(forRequest.filter(f => f.final).length, 1);
    assert.deepEqual(stream.frames, forRequest);
  });

  await t.test('parallel handoff with thenNotify returns only leader consolidated summary', async () => {
    const r = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', 'parallel-key-1', '--title', 'parallel', '--mode', 'wake', '--targets', agents.leader.id, '--wait', '--timeout', '45s', '-'], 'E2E_PARALLEL cross check');
    assert.equal(r.code, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.equal(j.status, 'complete');
    assert.equal(j.final, true);
    assert.equal(j.content, 'CONSOLIDATED_SUMMARY_AB');
    assert.equal(j.agentId, agents.leader.id);

    const progress = await collectSSE(`${api}/api/v1/ingest/pilot/events?after=0`, { token, timeoutMs: 5000, idleMs: 1200, predicate: f => f.some(x => x.requestMessageId === j.requestMessageId && x.final) });
    const forRequest = progress.frames.filter(f => f.requestMessageId === j.requestMessageId);
    const finals = forRequest.filter(f => f.final);
    assert.equal(finals.length, 1, `exactly one final reply expected: ${JSON.stringify(forRequest.map(f => f.content))}`);
    assert.equal(finals[0].content, 'CONSOLIDATED_SUMMARY_AB');
    assert.ok(forRequest.some(f => !f.final && f.content === 'LEADER_DISPATCH_PARALLEL'));
    assert.ok(forRequest.some(f => !f.final && f.content === 'WORKER_A_BRANCH_RESULT'));
    assert.ok(forRequest.some(f => !f.final && f.content === 'WORKER_B_BRANCH_RESULT'));
  });

  await t.test('needs_reply exits non-zero but prints JSON with the question, then reused topic recovers complete', async () => {
    const r = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', 'ping-key-1', '--title', 'ping', '--mode', 'wake', '--wait', '--timeout', '30s', '-'], 'E2E_PING_QUESTION');
    assert.notEqual(r.code, 0, 'needs_reply must exit non-zero');
    const j = JSON.parse(r.stdout);
    assert.equal(j.status, 'needs_reply');
    assert.equal(j.final, true);
    assert.equal(j.content, QUESTION);

    const next = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', 'ping-key-1', '--title', 'next', '--mode', 'wake', '--wait', '--timeout', '30s', '-'], 'E2E_DIRECT:AFTER_NEEDS_REPLY_OK');
    assert.equal(next.code, 0, next.stderr);
    const jn = JSON.parse(next.stdout);
    assert.equal(jn.status, 'complete');
    assert.equal(jn.content, 'AFTER_NEEDS_REPLY_OK');
  });

  await t.test('wrong ingress token returns HTTP 401 on ingest and SSE without waking any agent', async () => {
    const bad = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', 'bad-token-SECRET_SHOULD_NOT_LEAK', '--key', 'bad-auth-1', '--title', 'bad', '--mode', 'wake', '--wait', '--timeout', '10s', '-'], 'E2E_DIRECT:SHOULD_NOT_RUN');
    assert.notEqual(bad.code, 0);
    assert.equal(bad.stdout, '', '401 before waiting must not print reply JSON');
    assert.match(bad.stderr, /invalid or missing ingress credentials/i);
    const rejected = await postJSON(`${api}/api/v1/ingest/pilot`, { topicKey: 'bad-auth-1', body: 'SHOULD_NOT_RUN' }, 'bad-token');
    assert.equal(rejected.status, 401);
    const sse = await collectSSE(`${api}/api/v1/ingest/pilot/events`, { token: 'bad-token-SECRET_SHOULD_NOT_LEAK', timeoutMs: 2000 });
    assert.equal(sse.status, 401);
    const list = await fetch(`${api}/api/v1/topics`, { signal: AbortSignal.timeout(5000) }).then(r => r.json());
    const topics = list.topics || list;
    assert.ok(!topics.some(x => x.topicKey === 'bad-auth-1' || x.externalKey === 'bad-auth-1'));
  });

  await t.test('agent turn failure exposes error_text in error status (direct JSON)', async t => {
    // Auth failures can disable the adapter for subsequent turns. Isolate its state.
    const isolated = await startDaemon(t, { bin: clowderBin });
    const failing = await postJSON(`${isolated.api}/api/v1/agents`, { name: 'e2e-fail', adapter: 'claude', available: true, customName: true });
    assert.equal(failing.status, 201, failing.text);
    await writeFile(join(isolated.stateDir, 'agents.json'), JSON.stringify({ leader: failing.json.id }));
    const source = await postJSON(`${isolated.api}/api/v1/ingress/sources`, { id: 'pilot', name: 'Pilot error', defaultTargets: [failing.json.id], enabled: true });
    assert.equal(source.status, 201, source.text);
    const r = await emitFrom(isolated.root, clowderBin, ['emit', '--api', isolated.api, '--source', 'pilot', '--token', source.json.token, '--key', 'fail-auth-direct', '--title', 'fail', '--mode', 'wake', '--wait', '--timeout', '40s', '-'], 'E2E_FAIL_AUTH');
    assert.notEqual(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.status, 'error');
    assert.equal(j.final, true);
    assert.match(j.error, /401|Unauthorized|invalid api key/);
  });

  await t.test('SSE Last-Event-ID and after resume replay strictly after cursor without loss or duplicates', async () => {
    const reqs = [];
    for (const key of ['cursor-a', 'cursor-b', 'cursor-c']) {
      const r = await runEmit(clowderBin, ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', key, '--title', key, '--mode', 'wake', '--wait', '--timeout', '30s', '-'], `E2E_DIRECT:CURSOR_${key}`);
      assert.equal(r.code, 0, r.stderr);
      reqs.push(JSON.parse(r.stdout));
    }
    const all = await collectSSE(`${api}/api/v1/ingest/pilot/events?after=0`, { token, timeoutMs: 6000, idleMs: 1500, predicate: f => reqs.every(x => f.some(r => r.requestMessageId === x.requestMessageId && r.final)) });
    for (let i = 1; i < all.frames.length; i++) assert.ok(all.frames[i].cursor > all.frames[i - 1].cursor, 'cursors strictly increasing');
    const marker = reqs[0].requestMessageId;
    const markIdx = all.frames.findIndex(f => f.requestMessageId === marker && f.final);
    assert.ok(markIdx >= 0);
    const pivotCursor = all.frames[markIdx].cursor;

    for (const mode of ['header', 'query']) {
      const resumed = await collectSSE(
        `${api}/api/v1/ingest/pilot/events${mode === 'query' ? `?after=${pivotCursor}` : ''}`,
        { token, headers: mode === 'header' ? { 'Last-Event-ID': String(pivotCursor) } : {}, timeoutMs: 6000, idleMs: 1500, predicate: f => f.some(r => r.requestMessageId === reqs[2].requestMessageId && r.final) },
      );
      assert.ok(resumed.frames.every(f => f.cursor > pivotCursor), `no frame <= pivotCursor in ${mode}`);
      const expected = all.frames.filter(f => f.cursor > pivotCursor).map(f => `${f.cursor}:${f.requestMessageId}:${f.messageId}`);
      const actual = resumed.frames.map(f => `${f.cursor}:${f.requestMessageId}:${f.messageId}`);
      assert.deepEqual(actual, expected, `${mode} resume must match exact tail with no loss or duplicate`);
      for (const r of reqs.slice(1)) assert.ok(resumed.frames.some(f => f.requestMessageId === r.requestMessageId && f.final));
    }
  });

  for (const mode of ['nosplit', 'split']) {
    await t.test(`steer on busy topic (${mode}) routes prior and steered replies to their own requestMessageId`, async () => {
      const key = `steer-${mode}-key`;
      const flag = join(stateDir, `steer-ready-${mode}.flag`);
      const recvFlag = join(stateDir, `steer-received-${mode}.flag`);
      const common = ['emit', '--api', api, '--source', 'pilot', '--token', token, '--key', key, '--title', 'steer', '--mode', 'wake', '--targets', agents.leader.id, '--wait', '--timeout', '40s', '-'];
      const e1 = runEmit(clowderBin, common, mode === 'nosplit' ? 'E2E_STEER_NOSPLIT' : 'E2E_STEER_SPLIT');
      const pidText = await Promise.race([
        waitFor(async () => (await exists(flag)) ? readFile(flag, 'utf8') : null, { label: 'first turn steer-ready flag', timeoutMs: 20000 }),
        e1.then(r => assert.fail(`emit exited before steer: ${r.stderr || r.stdout}`)),
      ]);
      const e2 = runEmit(clowderBin, common, 'steer insert: give the steered answer');
      const [r1, r2] = await Promise.all([e1, e2]);
      assert.ok(await exists(recvFlag), 'steer must arrive on the live claude process stdin');
      assert.equal(await readFile(recvFlag, 'utf8'), String(pidText), 'steer handled by the exact same claude process PID');

      const j2 = JSON.parse(r2.stdout);
      assert.equal(r2.code, 0, r2.stderr);
      assert.equal(j2.final, true);
      assert.equal(j2.status, 'complete');
      assert.equal(j2.content, 'STEER_LATE_TEXT');
      assert.notEqual(j2.requestMessageId, '');

      const j1 = JSON.parse(r1.stdout);
      assert.equal(j1.requestMessageId === j2.requestMessageId, false);
      if (mode === 'nosplit') {
        assert.equal(j1.status, 'error');
        assert.equal(j1.final, true);
        assert.equal(j1.content, '');
        assert.notEqual(r1.code, 0);
      } else {
        assert.equal(j1.content, 'STEER_EARLY_TEXT');
        assert.notEqual(j1.content, 'STEER_LATE_TEXT');
      }
    });
  }

  // Full Pilot mail-listener bridge over signed agentcomm CHAT mail.
  await t.test('mail-listener --runner clowder bridges signed CHAT to emit --wait (complete, continuity, handoff, needs_reply, AUTH sanitization)', async t2 => {
    const busRoot = join(daemon.root, 'mail');
    const backend = `file://${busRoot.replaceAll('\\', '/')}`;
    const { identity, signMail, verifyMail } = await import('./identity.mjs');
    const { Bus, createBackend } = await import(pathToFileURL(join(cli, '..', 'index.js')).href);
    const store = await createBackend(backend), bus = new Bus(store);
    const signed = new Bus({ put: (key, bytes) => store.put(key, Buffer.from(JSON.stringify(signMail(sender.home, JSON.parse(bytes))))) });
    const sender = { home: join(daemon.root, 'sender'), config: { agent: 'sender', peers: ['receiver'], backend, workspace: join(daemon.root, 'ws-sender') } };
    const receiver = { home: join(daemon.root, 'receiver'), config: { agent: 'receiver', peers: ['sender'], backend, workspace: join(daemon.root, 'ws-receiver'), budget: { hourly: 1000, perPeer: 1000 } } };
    await Promise.all([sender.home, sender.config.workspace, receiver.home, receiver.config.workspace].map(p => mkdir(p, { recursive: true })));
    for (const [a, b] of [[sender, receiver], [receiver, sender]]) {
      const { invite } = await identity({ ...a, action: 'invite', opts: { peer: b.config.agent } });
      await identity({ ...b, action: 'trust', opts: { invite } });
    }

    // Pilot profiles require Git; exercise CLI parsing on a local URL and use
    // the selected runner settings with the file transport below.
    const profile = join(daemon.root, 'cli-profile');
    execFileSync(process.execPath, [join(import.meta.dirname, 'pilot.mjs'), 'init', '--home', profile,
      '--agent', 'receiver', '--peers', 'sender', '--workspace', receiver.config.workspace,
      '--backend', `git+${pathToFileURL(join(daemon.root, 'bus.git')).href}`, '--cli', cli,
      '--runner', 'clowder', '--runner-bin', clowderBin, '--clowder-source', 'pilot', '--clowder-api', api,
      '--clowder-targets', agents.leader.id], { windowsHide: true, env: fixtureEnv(daemon.root) });
    const selected = JSON.parse(await readFile(join(profile, 'config.json'), 'utf8'));
    assert.equal(selected.runner, 'clowder');
    assert.equal(selected.clowderApi, api);
    assert.equal(selected.clowderTargets, agents.leader.id);
    let log = '';
    const env = fixtureEnv(daemon.root);
    Object.assign(env, {
      AGENTCOMM_BACKEND: backend, AGENTCOMM_CLI: cli, AGENTCOMM_NO_AUTO_HOOKS: '1',
      AGENTCOMM_AGENT: 'receiver', AGENTCOMM_ALLOWED_PEERS: 'sender', AGENTCOMM_PROFILE_HOME: receiver.home,
      AGENTCOMM_WORKSPACE: receiver.config.workspace, AGENTCOMM_OUTBOX_DIR: join(receiver.home, 'outbox'),
      AGENTCOMM_POLL_MS: '1000', AGENTCOMM_STATUS_MS: '1000', AGENTCOMM_MAIL_TIMEOUT_MS: '10000', AGENTCOMM_RUNNER_TIMEOUT_MS: '60000',
      AGENTCOMM_CHAT_INTAKE_SINCE: '2020-01-01T00:00:00Z',
      AGENTCOMM_RUNNER: selected.runner, AGENTCOMM_RUNNER_BIN: selected.binary,
      AGENTCOMM_CLOWDER_API: selected.clowderApi, AGENTCOMM_CLOWDER_SOURCE: selected.clowderSource,
      AGENTCOMM_CLOWDER_TARGETS: selected.clowderTargets, CLOWDER_TOKEN: token,
      CLOWDER_DATA_PATH: daemon.db,
    });
    const child = spawn(process.execPath, [listener], { windowsHide: true, cwd: receiver.config.workspace, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    for (const s of [child.stdout, child.stderr]) s.on('data', c => { log += c.toString(); });
    t2.after(() => stopChild(child));

    const sendChat = (text, thread) => signed.send({ from: 'sender', to: 'receiver', thread, subject, body: JSON.stringify({ type: 'CHAT', text, track: true }) });
    async function expectReply(msgId, timeoutMs = 45000) {
      const packets = await waitFor(async () => {
        assert.equal(child.exitCode, null, `listener exited:\n${log.slice(-4000)}`);
        const replies = await bus.peek('sender');
        assert.ok(replies.every(m => verifyMail(sender.home, m)));
        const hit = replies.map(m => ({ m, p: JSON.parse(m.body) })).filter(x => x.p.replyTo === msgId && x.p.type === 'RESPONSE');
        return hit.length ? hit.map(x => x.p) : null;
      }, { timeoutMs, label: `RESPONSE for ${msgId}`, onFail: () => log.slice(-4000) });
      assert.equal(packets.length, 1, 'each CHAT produces exactly one RESPONSE');
      return packets[0];
    }

    const m1 = await sendChat('E2E_DIRECT:MAIL_FIRST_1001', 'pilot-thread-a');
    const r1 = await expectReply(m1.id);
    assert.equal(r1.text, 'MAIL_FIRST_1001');
    assert.ok(!r1.failed);

    const m2 = await sendChat('E2E_DIRECT:MAIL_SECOND_1002', 'pilot-thread-a');
    const r2 = await expectReply(m2.id);
    assert.equal(r2.text, 'MAIL_SECOND_1002');
    assert.equal(r2.replyTo, m2.id);

    const m3 = await sendChat('E2E_SERIAL delegate this', 'pilot-thread-serial');
    const r3 = await expectReply(m3.id);
    assert.equal(r3.text, 'WORKER_A_FINAL_RESULT');
    assert.ok(!r3.text.includes('LEADER_HANDOFF_SERIAL'));

    const parallel = await sendChat('E2E_PARALLEL cross check', 'pilot-thread-parallel');
    assert.equal((await expectReply(parallel.id)).text, 'CONSOLIDATED_SUMMARY_AB');

    const m4 = await sendChat('E2E_PING_QUESTION', 'pilot-thread-ping');
    const r4 = await expectReply(m4.id);
    assert.equal(r4.text, QUESTION);
    assert.ok(!r4.failed, `needs_reply must reach peer as a normal clarification RESPONSE: ${JSON.stringify(r4)}`);

    const followup = await sendChat('E2E_DIRECT:MAIL_AFTER_QUESTION', 'pilot-thread-ping');
    assert.equal((await expectReply(followup.id)).text, 'MAIL_AFTER_QUESTION');

    const m5 = await sendChat('E2E_FAIL_AUTH', 'pilot-thread-fail');
    const r5 = await expectReply(m5.id);
    assert.equal(r5.failed, true);
    assert.equal(r5.failureCode, 'AUTH');
    assert.equal(r5.text, 'Check the runner login and credentials.');
    assert.ok(!JSON.stringify(r5).includes('sk-fake-secret-do-not-leak'));
    assert.ok(!/Unauthorized|401/.test(r5.text));

    const errFiles = await readdir(stateDir).catch(() => []);
    assert.ok(!errFiles.some(f => f.startsWith('fake-error-')), `fake claude errors: ${errFiles.join(',')}`);
  });

  await t.test('mail-listener with wrong CLOWDER_TOKEN returns sanitized AUTH RESPONSE without leaking token', async t3 => {
    const busRoot = join(daemon.root, 'mail-auth');
    const backend = `file://${busRoot.replaceAll('\\', '/')}`;
    const { identity, signMail, verifyMail } = await import('./identity.mjs');
    const { Bus, createBackend } = await import(pathToFileURL(join(cli, '..', 'index.js')).href);
    const store = await createBackend(backend), bus = new Bus(store);
    const sender = { home: join(daemon.root, 'sender-auth'), config: { agent: 'sendrauth', peers: ['recauth'], backend, workspace: join(daemon.root, 'ws-sa') } };
    const receiver = { home: join(daemon.root, 'receiver-auth'), config: { agent: 'recauth', peers: ['sendrauth'], backend, workspace: join(daemon.root, 'ws-ra') } };
    await Promise.all([sender.home, sender.config.workspace, receiver.home, receiver.config.workspace].map(p => mkdir(p, { recursive: true })));
    for (const [a, b] of [[sender, receiver], [receiver, sender]]) {
      const { invite } = await identity({ ...a, action: 'invite', opts: { peer: b.config.agent } });
      await identity({ ...b, action: 'trust', opts: { invite } });
    }
    const secretToken = 'wrong-cred-ULTRA_SECRET_998877';
    const env = fixtureEnv(daemon.root);
    Object.assign(env, {
      AGENTCOMM_BACKEND: backend, AGENTCOMM_CLI: cli, AGENTCOMM_NO_AUTO_HOOKS: '1',
      AGENTCOMM_AGENT: 'recauth', AGENTCOMM_ALLOWED_PEERS: 'sendrauth', AGENTCOMM_PROFILE_HOME: receiver.home,
      AGENTCOMM_WORKSPACE: receiver.config.workspace, AGENTCOMM_OUTBOX_DIR: join(receiver.home, 'outbox'),
      AGENTCOMM_POLL_MS: '1000', AGENTCOMM_STATUS_MS: '1000', AGENTCOMM_MAIL_TIMEOUT_MS: '10000', AGENTCOMM_RUNNER_TIMEOUT_MS: '45000',
      AGENTCOMM_CHAT_INTAKE_SINCE: '2020-01-01T00:00:00Z',
      AGENTCOMM_RUNNER: 'clowder', AGENTCOMM_RUNNER_BIN: clowderBin,
      AGENTCOMM_CLOWDER_API: api, AGENTCOMM_CLOWDER_SOURCE: 'pilot', CLOWDER_TOKEN: secretToken,
      CLOWDER_DATA_PATH: daemon.db,
    });
    const child = spawn(process.execPath, [listener], { windowsHide: true, cwd: receiver.config.workspace, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let log = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', c => { log += c.toString(); });
    t3.after(() => stopChild(child));
    const signed = new Bus({ put: (key, bytes) => store.put(key, Buffer.from(JSON.stringify(signMail(sender.home, JSON.parse(bytes))))) });
    const sent = await signed.send({ from: 'sendrauth', to: 'recauth', thread: 'badtoken-thread', subject, body: JSON.stringify({ type: 'CHAT', text: 'hello', track: true }) });
    const p = await waitFor(async () => {
      assert.equal(child.exitCode, null, `listener exited:\n${log.slice(-4000)}`);
      const replies = await bus.peek('sendrauth');
      assert.ok(replies.every(m => verifyMail(sender.home, m)));
      const hit = replies.map(m => JSON.parse(m.body)).filter(x => x.replyTo === sent.id && x.type === 'RESPONSE');
      return hit.length ? hit[0] : null;
    }, { timeoutMs: 30000, label: 'sanitized AUTH RESPONSE', onFail: () => log.slice(-4000) });
    assert.equal(p.failed, true);
    assert.equal(p.failureCode, 'AUTH');
    assert.equal(p.text, 'Check the runner login and credentials.');
    assert.ok(!JSON.stringify(p).includes('ULTRA_SECRET_998877'));
  });
});

test('real model adapter round-trip through emit --wait (opt-in)', { timeout: 240_000, skip: process.env.PILOT_E2E_REAL_MODEL === '1' ? false : 'Set PILOT_E2E_REAL_MODEL=1 to run a real model adapter turn' }, async t => {
  const adapter = process.env.PILOT_E2E_REAL_ADAPTER || 'opencode';
  const daemon = await startDaemon(t, { bin: clowderBin, hermetic: false, extraEnv: { PATH: process.env.PATH } });
  const r = await postJSON(`${daemon.api}/api/v1/agents`, { name: `real-${adapter}`, displayName: `Real ${adapter}`, adapter, available: true, customName: true, model: process.env.PILOT_E2E_REAL_MODEL_ID || '' });
  assert.equal(r.status, 201, r.text);
  const agentId = r.json.id;
  const tokenReply = `REAL_${adapter.toUpperCase()}_${Date.now().toString(36).toUpperCase()}`;
  const src = await postJSON(`${daemon.api}/api/v1/ingress/sources`, {
    id: 'pilot', name: 'Pilot Real', defaultTargets: [agentId], defaultMode: 'wake', maxWakesPerHour: 100, enabled: true,
  });
  assert.equal(src.status, 201, src.text);
  const run = await emitFrom(daemon.root, clowderBin, ['emit', '--api', daemon.api, '--source', 'pilot', '--key', 'real-smoke-1', '--title', 'real smoke', '--mode', 'wake', '--targets', agentId, '--wait', '--timeout', '180s', '-'], `Do not use any tools. Reply with exactly this string and nothing else: ${tokenReply}`, 200_000);
  t.diagnostic(`real model adapter=${adapter} agentId=${agentId} exit=${run.code} stderrTail=${run.stderr.slice(-300)}`);
  assert.equal(run.code, 0, run.stderr);
  const j = JSON.parse(run.stdout);
  assert.equal(j.status, 'complete');
  assert.equal(j.final, true);
  assert.ok(j.content.includes(tokenReply), `expected ${tokenReply} in ${j.content}`);
});
