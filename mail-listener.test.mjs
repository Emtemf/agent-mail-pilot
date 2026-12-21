import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const listener = fileURLToPath(new URL("./mail-listener.mjs", import.meta.url));
const router = fileURLToPath(new URL('./mail-router.mjs', import.meta.url));
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "npm", "node_modules", "@yonidavidson", "agentcomm", "dist", "cli.js");
const subject = "agent-mail-pilot/collab";
const exec = promisify(execFile);

// The real listener and agentcomm exchange mail. A deterministic runner reads
// its own fixture and asks for a correction only when the evidence is invalid.
const runnerSource = `
const fs = require('node:fs');
const readline = require('node:readline');
let previousChat;
function answer(prompt) {
  if (process.env.PILOT_IN_LISTENER !== '1') throw new Error('Missing listener context');
  const incoming = JSON.parse(prompt.trimEnd().split('\\n').at(-1));
  if (Array.isArray(incoming)) return incoming.map(item => item.text).join(' + ');
  if (incoming.type === 'GOAL' && incoming.text === 'premature') return JSON.stringify({type:'DONE', text:'no evidence'});
  if (incoming.type === 'GOAL' && incoming.text === 'failed run') return JSON.stringify({type:'TASK', text:'unavailable'});
  if (incoming.type === 'TASK' && incoming.text === 'unavailable') {
    emit({ type:'agent_end', messages:[{ role:'assistant', stopReason:'error', errorMessage:'HTTP 429 insufficient_quota /private/path FAKE_KEY', content:[{type:'text',text:'partial output'}] }] });
    return;
  }
  if (incoming.type === 'GOAL' && incoming.text.includes('identify the source')) return JSON.stringify({type:'TASK', text:'locate report'});
  if (incoming.type === 'TASK' && incoming.text === 'locate report') {
    if (process.env.AGENTCOMM_BACKEND.startsWith('git+')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 11000);
    return JSON.stringify({type:'NEED_INFO', missing:[' report filename ', 'report filename'], text:'Which report?', failed:true, replyTo:'wrong'});
  }
  if (incoming.type === 'RESULT' && incoming.needInfo?.missing[0] === 'report filename') {
    return JSON.stringify({type:'TASK', text:'source.json'});
  }
  if (incoming.type === 'TASK') return fs.readFileSync(incoming.text, 'utf8');
  if (incoming.type === 'CHAT') {
    if (!process.argv.includes('read') || process.argv.includes('read,edit,write')) throw new Error('Chat needs read-only tools');
    const source = fs.readFileSync('chat-source.txt', 'utf8');
    if (incoming.text === 'Which commit was that?') {
      const history = JSON.parse(prompt.trimEnd().split('\\n').at(-3));
      if (!history.some(mail => mail.body.type === 'RESPONSE' && mail.body.text === source)) throw new Error('Missing prior answer');
      if (!previousChat) throw new Error('Follow-up did not return to the original OMP session');
    }
    previousChat = true;
    return source;
  }
  const evidence = incoming.type === 'RESULT' && JSON.parse(incoming.text);
  if (evidence && evidence.unit === 'ms') return JSON.stringify({type:'DONE', text:incoming.text});
  return JSON.stringify({type:'TASK', text:evidence ? 'source.json' : 'draft.json'});
}
const id = require('node:crypto').randomUUID();
const emit = event => console.log(JSON.stringify(event));
readline.createInterface({ input: process.stdin }).on('line', line => {
  const command = JSON.parse(line);
  emit({ type:'response', command:command.type, id:command.id, success:true, data:{ sessionId:id, protocolVersion:2 } });
  if (command.type !== 'prompt') return;
  const text = answer(command.message);
  if (text === undefined) return;
  emit({ type:'agent_end', messages:[{ role:'assistant', content:[{ type:'text', text }] }] });
  emit({ type:'prompt_result', id:command.id, status:'completed', sessionSettled:true });
});
`;

test('signed bursts share a wake, forged mail stays unread and a deferred chat resumes after restart', { timeout: 30000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'pilot-burst-'));
  const workspace = join(root, 'project'), home = join(root, 'receiver'), sender = join(root, 'sender');
  const backend = `file://${join(root, 'mail').replaceAll('\\', '/')}`;
  const runner = join(root, 'runner.cjs');
  const { identity, signMail, verifyMail } = await import('./identity.mjs');
  const { Bus, createBackend } = await import(pathToFileURL(join(cli, '../index.js')).href);
  const store = await createBackend(backend), bus = new Bus(store);
  let child, exited, log = '';
  async function stop() {
    if (child?.connected) child.disconnect();
    await exited;
  }
  t.after(async () => { await stop(); await rm(root, { recursive: true, force: true, maxRetries: 5 }); });
  await Promise.all([home, sender, workspace].map(path => mkdir(path)));
  await writeFile(runner, runnerSource);
  await writeFile(join(workspace, 'chat-source.txt'), 'resumed evidence');
  const receiver = { home, config: { agent: 'receiver', peers: ['sender'], backend, workspace, budget: { hourly: 1, perPeer: 1 } } };
  const writer = { home: sender, config: { agent: 'sender', peers: ['receiver'], backend, workspace } };
  for (const [a,b] of [[writer,receiver],[receiver,writer]]) {
    const { invite } = await identity({ ...a, action: 'invite', opts: { peer: b.config.agent } });
    await identity({ ...b, action: 'trust', opts: { invite } });
  }
  const chat = (text, thread = 'burst') => ({ from: 'sender', to: 'receiver', thread, subject,
    body: JSON.stringify({ type: 'CHAT', text, track: true }) });
  const forged = await bus.send(chat('forged'));
  const signed = new Bus({ put: (key, bytes) => store.put(key, Buffer.from(JSON.stringify(signMail(sender, JSON.parse(bytes))))) });
  const first = await signed.send(chat('one')), second = await signed.send(chat('two'));
  const last = await signed.send(chat('other thread', 'separate'));
  function start() {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(AGENTCOMM_|PILOT_)/i.test(k)));
    Object.assign(env, { AGENTCOMM_BACKEND: backend, AGENTCOMM_CLI: cli, AGENTCOMM_AGENT: 'receiver', AGENTCOMM_ALLOWED_PEERS: 'sender',
      AGENTCOMM_PROFILE_HOME: home, AGENTCOMM_RUNNER: 'omp', AGENTCOMM_RUNNER_BIN: process.execPath, AGENTCOMM_OMP_CLI: runner,
      AGENTCOMM_WORKSPACE: workspace, AGENTCOMM_POLL_MS: '1000', AGENTCOMM_OUTBOX_DIR: join(home, 'outbox'),
      AGENTCOMM_CHAT_INTAKE_SINCE: '2020-01-01T00:00:00Z' });
    child = spawn(process.execPath, [listener], { cwd: workspace, env, stdio: ['ignore','pipe','pipe','ipc'] });
    exited = once(child, 'exit');
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log += chunk; });
  }
  async function waitFor(check) {
    const until = Date.now() + 10000;
    while (child.exitCode === null && Date.now() < until) {
      const replies = await bus.peek('sender');
      assert.ok(replies.every(m => verifyMail(sender, m)));
      const packets = replies.map(m => JSON.parse(m.body));
      if (check(packets)) return packets;
      await delay(50);
    }
    assert.fail(log);
  }
  start();
  const packets = await waitFor(items => items.some(p => p.replyTo === last.id && p.text === 'deferred'));
  for (const { id } of [first, second]) {
    assert.deepEqual(packets.filter(p => p.type === 'RESPONSE' && p.replyTo === id).map(p => p.text), ['one + two']);
  }
  assert.deepEqual((await bus.peek('receiver')).map(m => m.id), [forged.id, last.id]);
  await stop();
  const file = join(home, 'wakes.json');
  const state = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(state.starts.length, 1);
  state.starts[0].at -= 3600001;
  await writeFile(file, JSON.stringify(state));
  start();
  await waitFor(items => items.some(p => p.replyTo === last.id && p.type === 'RESPONSE' && p.text === 'resumed evidence'));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).deferred, []);
  assert.equal(log.match(/OMP turn:/g)?.length, 2);
});
for (const transport of ["file", "git"]) test(`approved peers exchange chat replies and goals over ${transport}`, { timeout: transport === 'git' ? 240_000 : 145_000 }, async t => {
  // A local Git delivery still launches multiple processes for fetch, commit and push.
  const deliveryMs = transport === 'git' ? 15_000 : 5_000;
  const root = await mkdtemp(join(tmpdir(), "agent-mail-collab-"));
  const bus = join(root, "mail");
  const runner = join(root, "runner.cjs");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AGENTCOMM_")));
  env.AGENTCOMM_GIT_CACHE_DIR = join(root, "goal-cache");
  env.AGENTCOMM_OUTBOX_DIR = join(root, 'outbox');
  Object.assign(env, {
    AGENTCOMM_BACKEND: transport === "git" ? `git+${pathToFileURL(bus).href}` : `file://${bus.replaceAll("\\", "/")}`,
    AGENTCOMM_CLI: cli, AGENTCOMM_NO_AUTO_HOOKS: "1",
    AGENTCOMM_POLL_MS: "1000", AGENTCOMM_STATUS_MS: "1000", AGENTCOMM_MAIL_TIMEOUT_MS: String(deliveryMs), AGENTCOMM_RUNNER_TIMEOUT_MS: "20000",
  });
  const listeners = [];
  const logs = new Map();
  t.after(async () => {
    for (const { child } of listeners) if (child.connected) child.disconnect();
    await Promise.all(listeners.map(({ child, exited }) => exited.finally(() => {
      child.stdout.destroy();
      child.stderr.destroy();
    })));
    // On Windows an in-flight Git subprocess can release its cwd after the listener exits.
    await rm(root, { recursive: true, force: true, maxRetries: 8 });
  });
  if (transport === "git") await exec("git", ["init", "--bare", bus], { cwd: root, env });
  await writeFile(runner, runnerSource);
  const evidence = { alice: { duration: 1837, unit: 'ms' }, bob: { duration: 2371, unit: 'ms' }, carol: { duration: 7, unit: 'seconds' } };

  async function waitFor(check, timeout = transport === 'git' ? 48000 : 9500) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      assert.ok(listeners.every(({ child }) => child.exitCode === null), [...logs.values()].join("\n"));
      const result = await check();
      if (result) return result;
      await delay(transport === "git" ? 250 : 50);
    }
    assert.fail(`Mail deadline exceeded:\n${[...logs.values()].join("\n")}`);
  }
  async function send(from, to, thread, body) {
    const args = [cli, "--backend", env.AGENTCOMM_BACKEND, "--as", from, "--json", "--direct"];
    if (thread) args.push("--thread", thread);
    if (typeof body !== "string") args.push("--subject", subject);
    args.push("send", to, typeof body === "string" ? body : JSON.stringify(body));
    return JSON.parse((await exec(process.execPath, args, { cwd: root, env, timeout: deliveryMs })).stdout);
  }
  // Re-list membership on every poll but read each immutable mail blob once.
  const blobs = new Map();
  async function messages(state, ...agents) {
    if (transport === "git") {
      const git = async args => (await exec("git", ["--git-dir", bus, ...args], { cwd: root, env })).stdout.trim();
      const ids = await git(['ls-tree', '-r', '--object-only', 'refs/heads/agentcomm', '--', ...agents.map(agent => `${state}/${agent}/`)]);
      if (!ids) return [];
      return Promise.all(ids.split(/\r?\n/).map(id => {
        if (!blobs.has(id)) blobs.set(id, git(['cat-file', 'blob', id]).then(JSON.parse));
        return blobs.get(id);
      }));
    }
    if (agents.length > 1) return (await Promise.all(agents.map(agent => messages(state, agent)))).flat();
    const dir = join(bus, state, agents[0]);
    const files = await readdir(dir).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    const found = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try { found.push(JSON.parse(await readFile(join(dir, file), "utf8"))); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    return found;
  }
  async function runGoal(from, peer) {
    const goalEnv = { ...env, AGENTCOMM_AGENT: from, AGENTCOMM_ALLOWED_PEERS: peer };
    const objective = from === 'bob' ? 'Please identify the source and verify milliseconds.' : 'Verify that the report uses milliseconds.';
    const { stdout } = await exec(process.execPath, [listener, 'goal', from, peer, objective], { cwd: root, env: goalEnv, timeout: deliveryMs });
    const goal = JSON.parse(stdout);
    // Six sequential deliveries and their archives need more than the
    // single-message deadline when multiple test workers compete for CPU.
    const { chain, receipts } = await waitFor(async () => {
      const mails = (await messages("read", from, peer))
        .filter(mail => mail.thread === goal.thread).map(mail => ({ ...mail, body: JSON.parse(mail.body) }));
      // A sender publishes DONE before archiving its incoming RESULT.
      const business = mails.filter(m => m.body.type !== 'PROGRESS');
      const receipts = mails.filter(m => m.body.type === 'PROGRESS');
      const expectedReceipts = transport === 'file' ? 2 : from === 'bob' ? 1 : 0;
      if (business.length >= 6 && business.some(mail => mail.body.type === 'DONE') && receipts.length >= expectedReceipts) {
        return { chain: business, receipts };
      }
    }, transport === 'file' ? 24_000 : 6 * deliveryMs);
    assert.equal(chain.length, 6);
    let replyTo = goal.id;
    const steps = ["TASK", "RESULT", "TASK", "RESULT", "DONE"];
    const expected = [
      [from, peer, "TASK"], [peer, from, "RESULT"],
      [from, peer, "TASK"], [peer, from, "RESULT"], [from, peer, "DONE"],
    ];
    const replies = steps.map((type, index) => {
      const mail = chain.find(candidate => candidate.body.replyTo === replyTo);
      assert.ok(mail, `Missing reply to ${replyTo}`);
      assert.deepEqual([mail.from, mail.to, mail.body.type], expected[index]);
      replyTo = mail.id;
      return mail;
    });
    for (const task of [replies[0], replies[2]]) {
      const tracked = transport === 'file' || task.body.text === 'locate report';
      assert.deepEqual(receipts.filter(m => m.body.replyTo === task.id).map(m => m.body.text), tracked ? ['running'] : []);
    }
    if (from === 'bob') {
      assert.deepEqual(replies[1].body, { type: 'RESULT', replyTo: replies[0].id,
        text: 'Missing inputs: report filename\nWhich report?', needInfo: { missing: ['report filename'] } });
      assert.equal(replies[2].body.text, 'source.json');
    } else assert.equal(JSON.parse(replies[1].body.text).unit, 'seconds');
    assert.deepEqual(JSON.parse(replies[4].body.text), evidence[peer]);
    if (transport === 'git') {
      const home = join(root, `${from}-profile`);
      await mkdir(home);
      await writeFile(join(home, 'config.json'), JSON.stringify({ agent: from, peers: [peer], cli,
        backend: env.AGENTCOMM_BACKEND, runner: 'omp', binary: process.execPath, ompCli: runner,
        workspace: join(root, from), allowWrite: false }));
      const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
      const result = await exec(process.execPath, [pilot, 'watch', '--home', home, '--thread', goal.thread,
        '--timeout-ms', '10000', '--poll-ms', '1000'], { cwd: root, env, timeout: 15000 });
      assert.match(result.stdout, /DONE/);
      assert.ok(result.stdout.includes(String(evidence[peer].duration)));
    }
    return { thread: goal.thread, firstTask: replies[0].id };
  }

  const oldChat = await send("bob", "alice", "old-chat", "[CHAT] This mail predates activation");
  env.AGENTCOMM_CHAT_INTAKE_SINCE = new Date(Date.parse(oldChat.ts) + 1).toISOString();
  const chat = await send("bob", "alice", "existing-chat-thread", "[CHAT] Could you give the correct public path?");
  const natural = await send("bob", "alice", undefined, "Could you give the correct public path?");
  const duplicate = await send("bob", "alice", "already-answered", { type: "CHAT", text: "Pending after reply was sent" });
  const previous = await send("alice", "bob", duplicate.thread, { type: "RESPONSE", text: "Earlier reply", replyTo: duplicate.id });
  const guide = await send("alice", "bob", "old-guidance", { type: "GUIDANCE", text: "Old format hint", replyTo: chat.id });
  const outsiderChat = await send("outsider", "alice", "outsider-chat", "[CHAT] Unauthorized");
  const chatThread = chat.thread ?? chat.id;
  const expectedEvidence = "https://example.com/vllm/blob/1234567/docs/metrics.md";
  const routes = [];
  const extra = join(root, 'other project');
  await mkdir(extra);
  await writeFile(join(extra, 'chat-source.txt'), 'alternate evidence');
  env.PILOT_PROJECTS = JSON.stringify({ extra: await realpath(extra) });
  const pairs = transport === 'file' ? [['alice','bob,carol'], ['bob','alice,carol'], ['carol','alice,bob']] : [['alice','bob'], ['bob','alice']];
  for (const [agent, peer] of pairs) {
    const workspace = join(root, agent);
    await mkdir(workspace);
    await writeFile(join(workspace, "draft.json"), JSON.stringify({ duration: 7, unit: "seconds" }));
    await writeFile(join(workspace, "source.json"), JSON.stringify(evidence[agent]));
    await writeFile(join(workspace, "chat-source.txt"), expectedEvidence);
    routes.push({ mailbox: agent, peers: peer, workspace, runner: 'omp', binary: process.execPath, ompCli: runner, chatSince: env.AGENTCOMM_CHAT_INTAKE_SINCE });
  }
  const config = join(root, 'routes.json');
  await writeFile(config, JSON.stringify(routes));
  const child = spawn(process.execPath, [router, config], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  listeners.push({ child, exited: once(child, 'exit') });
  logs.set('router', '');
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', chunk => logs.set('router', logs.get('router') + chunk));
  }
  await waitFor(async () => {
    const read = await messages("read", "alice");
    return [chat, natural, duplicate].every(input => read.some(mail => mail.id === input.id));
  });
  const followup = await send("bob", "alice", chatThread, { type: "CHAT", text: "Which commit was that?" });
  await waitFor(async () => (await messages("read", "alice")).some(mail => mail.id === followup.id));
  const receipt = await send("bob", "alice", chatThread, "ACK");
  await waitFor(async () => (await messages("read", "alice")).some(mail => mail.id === receipt.id));
  const outsider = await send("outsider", "alice", "not-authorized", { type: "TASK", text: "source.json", replyTo: "other-goal" });
  const unlinked = await send("bob", "alice", "unlinked-task", { type: "TASK", text: "source.json", replyTo: "other-goal" });
  if (transport === 'file') {
    const premature = await send('alice', 'alice', 'premature', { type:'GOAL', peer:'bob', text:'premature' });
    const rejected = await waitFor(async () => (await messages('read','bob')).find(m => m.thread === premature.thread));
    assert.equal(JSON.parse(rejected.body).type, 'BLOCKED');
    await assert.rejects(exec(process.execPath, [listener, 'goal', 'bob', 'carol', 'forward'], {
      cwd: root, env: { ...env, PILOT_IN_LISTENER: '1', AGENTCOMM_AGENT: 'bob', AGENTCOMM_ALLOWED_PEERS: 'carol' },
    }), /Nested goals/);
    const seed = await send('alice', 'alice', 'loop', { type: 'GOAL', peer: 'bob', text: 'check units' });
    const firstTask = await waitFor(async () => (await messages('read','bob')).find(m => m.thread === seed.thread));
    const forward = await send('bob','carol',seed.thread,{ type:'TASK', text:'draft.json', replyTo:firstTask.id });
    const back = await send('carol','alice',seed.thread,{ type:'TASK', text:'draft.json', replyTo:forward.id });
    const reverse = await send('bob','alice',seed.thread,{ type:'TASK', text:'draft.json', replyTo:firstTask.id });
    for (const m of [forward, back, reverse]) {
      await waitFor(async () => (await messages('read',m.to)).some(x => x.id === m.id));
      const replies = [...await messages('read',m.from), ...await messages('inbox',m.from)];
      assert.ok(!replies.some(x => x.from === m.to && x.thread === seed.thread && JSON.parse(x.body).replyTo === m.id));
    }
    const stuck = await send('bob','bob','budget',{ type:'GOAL', peer:'carol', text:'check units' });
    await waitFor(async () => (await messages('read','carol')).some(m => m.thread === stuck.thread && JSON.parse(m.body).type === 'BLOCKED'), 55000);
    const steps = (await messages('read','carol')).filter(m => m.thread === stuck.thread).map(m => JSON.parse(m.body));
    assert.equal(steps.filter(m => m.type === 'TASK').length, 8);
    assert.match(steps.find(m => m.type === 'BLOCKED').text, /limit reached/);
  }
  if (transport === 'file') {
    const request = async (thread, body, expected) => {
      const sent = await send('bob','alice',thread,body);
      await waitFor(async () => (await messages('read','alice')).some(m => m.id === sent.id));
      const mail = [...await messages('inbox','bob'), ...await messages('read','bob')];
      const packets = [...new Map(mail.map(m => [m.id, m])).values()]
        .filter(m => m.thread === thread).map(m => JSON.parse(m.body)).filter(b => b.replyTo === sent.id);
      const answer = packets.find(b => b.type === expected);
      assert.ok(answer, JSON.stringify(packets));
      if (body.track) assert.deepEqual(packets.filter(b => b.type === 'PROGRESS').map(b => b.text), answer.failed ? [] : ['running']);
      return answer;
    };
    const pong = await request('probe-check', {type:'PING',text:'probe'}, 'PONG');
    assert.equal(pong.text, 'online');
    assert.equal(pong.chatEnabled, true);
    assert.equal(pong.readOnlyReview, true);
    assert.ok(!('projectAvailable' in pong));
    for (const project of ['extra', 'missing']) {
      const status = await request(`probe-check-${project}`, {type:'PING',text:'probe',project}, 'PONG');
      assert.equal(status.project, project);
      assert.equal(status.projectAvailable, project === 'extra');
      assert.doesNotMatch(JSON.stringify(status), /agent-mail-collab-/);
    }
    assert.doesNotMatch(logs.get('router'), /OMP turn: .*thread=probe-check/);
    const question = { type:'CHAT', text:'Which source?', track:true };
    assert.equal((await request('switch', {...question,project:'extra'}, 'RESPONSE')).text, 'alternate evidence');
    assert.equal((await request('switch', question, 'RESPONSE')).text, expectedEvidence);
    assert.equal((await request('denied', {...question,project:'missing'}, 'RESPONSE')).failed, true);
    assert.doesNotMatch(logs.get('router'), /OMP turn: .*thread=denied/);
    const failed = await send('alice','alice','bad-project',{type:'GOAL',peer:'bob',text:'check units',project:'missing',track:true});
    await waitFor(async () => (await messages('read','bob')).some(m => m.thread === failed.thread && JSON.parse(m.body).type === 'BLOCKED'), 20000);
    const packets = (await messages('read','bob')).filter(m => m.thread === failed.thread).map(m => JSON.parse(m.body));
    assert.deepEqual(packets.map(b => b.type), ['TASK','BLOCKED']);
    assert.equal(packets[0].project, 'missing');
    assert.match(packets[1].text, /not approved/);
    const goal = await send('alice','alice','provider-error',{type:'GOAL',peer:'bob',text:'failed run'});
    await waitFor(async () => (await messages('read','bob')).some(m => m.thread === goal.thread && JSON.parse(m.body).type === 'BLOCKED'), 20000);
    const exchange = [...await messages('read','alice'), ...await messages('read','bob')].filter(m => m.thread === goal.thread);
    const bodies = exchange.map(m => JSON.parse(m.body));
    const error = bodies.find(b => b.type === 'RESULT');
    assert.equal(error.failed, true);
    assert.equal(error.failureCode, 'QUOTA');
    assert.equal(bodies.find(b => b.type === 'BLOCKED').text, error.text);
    assert.doesNotMatch(JSON.stringify(exchange) + logs.get('router'), /FAKE_KEY|private\/path|insufficient_quota|partial output/);
  }
  const first = await runGoal("alice", "bob");
  const late = await send("bob", "alice", first.thread, { type: "RESULT", text: JSON.stringify(evidence.bob), replyTo: first.firstTask });
  const second = await runGoal("bob", "alice");
  assert.notEqual(first.thread, second.thread);
  await waitFor(async () => (await messages("read", "alice")).some(mail => mail.id === late.id));
  await waitFor(async () => (await messages("read", "alice")).some(mail => mail.id === unlinked.id));
  const aliceInbox = await messages("inbox", "alice");
  assert.ok(aliceInbox.some(mail => mail.id === outsider.id), "Unauthorized task must remain unread");
  assert.ok(aliceInbox.some(mail => mail.id === oldChat.id), "Chats older than activation must remain unread");
  assert.ok(aliceInbox.some(mail => mail.id === outsiderChat.id), "Unauthorized chat must remain unread");
  const bobInbox = await messages("inbox", "bob");
  const bobMail = [...bobInbox, ...await messages("read", "bob")];
  for (const original of [chat, natural, followup]) {
    const replies = bobMail.filter(mail => mail.thread === (original.thread ?? original.id) &&
      JSON.parse(mail.body).replyTo === original.id && mail.id !== guide.id);
    assert.equal(replies.length, 1);
    const [reply] = replies;
    assert.ok(bobInbox.some(mail => mail.id === reply.id), "A reply must remain visible for the receiving agent");
    assert.equal(reply.from, "alice");
    assert.deepEqual(JSON.parse(reply.body), { type: "RESPONSE", text: expectedEvidence, replyTo: original.id });
  }
  assert.deepEqual(bobMail.filter(mail => mail.thread === duplicate.thread).map(mail => mail.id), [previous.id]);
  assert.ok(bobInbox.some(mail => mail.id === guide.id));
  assert.ok(!bobMail.some(mail => mail.thread === chatThread && JSON.parse(mail.body).replyTo === receipt.id));
  assert.equal((await messages("inbox", "alice")).filter(mail => mail.thread === chatThread).length, 0);
  assert.ok(!bobMail.some(mail => mail.thread === unlinked.thread), "An unlinked task must not produce a result");
  assert.ok(!bobMail.some(mail => mail.thread === first.thread && JSON.parse(mail.body).replyTo === late.id), "A stale result must not create another task");
  assert.deepEqual(await messages("inbox", "outsider"), []);
});

test('single mailbox backs off with unread replies, then archives a receipt without a runner', { timeout: 30_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'agent-mail-idle-'));
  const bus = join(root, 'bus');
  const config = join(root, 'routes.json');
  const trace = join(root, 'trace.jsonl');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('AGENTCOMM_')));
  Object.assign(env, {
    AGENTCOMM_BACKEND: `git+${pathToFileURL(bus).href}`, AGENTCOMM_CLI: cli,
    AGENTCOMM_GIT_CACHE_DIR: join(root, 'cache'), AGENTCOMM_NO_AUTO_HOOKS: '1',
    AGENTCOMM_OUTBOX_DIR: join(root, 'outbox'),
    AGENTCOMM_POLL_MS: '1000', AGENTCOMM_IDLE_POLL_MS: '4000', AGENTCOMM_ALLOW_WRITE: '1',
  });
  let child, exited;
  t.after(async () => {
    if (child?.connected) child.disconnect();
    await exited;
    await rm(root, { recursive: true, force: true, maxRetries: 8 });
  });
  await exec('git', ['init', '--bare', bus], { cwd: root, env });
  await writeFile(config, JSON.stringify([{ mailbox: 'reader', peers: 'writer', runner: 'omp',
    workspace: '.', ompCli: 'unused.js', chatSince: '2020-01-01T00:00:00Z' }]));
  async function send(text) {
    const { stdout } = await exec(process.execPath, [cli, '--backend', env.AGENTCOMM_BACKEND, '--as', 'writer',
      '--direct', '--json', '--thread', 'test', '--subject', subject, 'send', 'reader', text], { cwd: root, env });
    return JSON.parse(stdout);
  }
  for (const replyTo of ['first', 'second']) await send(JSON.stringify({ type: 'RESPONSE', replyTo, text: 'keep unread' }));
  child = spawn(process.execPath, [router, config], { cwd: root,
    env: { ...env, GIT_TRACE2_EVENT: trace.replaceAll('\\', '/') }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  exited = once(child, 'exit');
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', chunk => { log += chunk; });
  async function until(pattern) {
    const deadline = Date.now() + 12_000;
    while (child.exitCode === null && Date.now() < deadline) {
      if (pattern.test(log)) return;
      await delay(30);
    }
    assert.fail(log);
  }
  await until(/"phase":"idle"/);
  const events = (await readFile(trace, 'utf8')).trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(events.filter(e => e.event === 'cmd_name' && e.name === 'fetch').length, 1);
  await until(/"nextPollInMs":[234]\d{3}/);
  const receipt = await send(JSON.stringify({ type: 'CHAT', text: 'ACK' }));
  await until(new RegExp(`archived ${receipt.id}[^]*"nextPollInMs":(?:1000|[0-9]{1,3})\\b`));
  assert.doesNotMatch(log, /"phase":"runner"/);
  const pending = (await exec('git', ['--git-dir', bus, 'ls-tree', '-r', '--name-only', 'refs/heads/agentcomm', '--', 'inbox/reader/'], { cwd: root, env })).stdout;
  assert.equal(pending.trim().split(/\r?\n/).length, 2);
  assert.ok(!pending.includes(receipt.id));
});
