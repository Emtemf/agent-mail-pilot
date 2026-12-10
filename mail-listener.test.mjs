import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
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
  const incoming = JSON.parse(prompt.trimEnd().split('\\n').at(-1));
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
  emit({ type:'agent_end', messages:[{ role:'assistant', content:[{ type:'text', text }] }] });
  emit({ type:'prompt_result', id:command.id, status:'completed', sessionSettled:true });
});
`;

for (const transport of ["file", "git"]) test(`approved peers exchange chat replies and goals over ${transport}`, { timeout: 145_000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), "agent-mail-collab-"));
  const bus = join(root, "mail");
  const runner = join(root, "runner.cjs");
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AGENTCOMM_")));
  env.AGENTCOMM_GIT_CACHE_DIR = join(root, "goal-cache");
  Object.assign(env, {
    AGENTCOMM_BACKEND: transport === "git" ? `git+${pathToFileURL(bus).href}` : `file://${bus.replaceAll("\\", "/")}`,
    AGENTCOMM_CLI: cli, AGENTCOMM_NO_AUTO_HOOKS: "1",
    AGENTCOMM_POLL_MS: "1000", AGENTCOMM_STATUS_MS: "1000", AGENTCOMM_MAIL_TIMEOUT_MS: "5000", AGENTCOMM_RUNNER_TIMEOUT_MS: "5000",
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
  const evidence = { alice: { duration: 1837, unit: "ms" }, bob: { duration: 2371, unit: "ms" } };

  async function waitFor(check) {
    const until = Date.now() + (transport === "git" ? 48_000 : 9500);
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
    return JSON.parse((await exec(process.execPath, args, { cwd: root, env, timeout: 5000 })).stdout);
  }
  async function messages(state, agent) {
    if (transport === "git") {
      const git = async args => (await exec("git", ["--git-dir", bus, ...args], { cwd: root, env })).stdout.trim();
      const rev = await git(["rev-parse", "refs/heads/agentcomm"]);
      const paths = await git(["ls-tree", "-r", "--name-only", rev, "--", `${state}/${agent}/`]);
      return paths ? Promise.all(paths.split(/\r?\n/).map(async path => JSON.parse(await git(["show", `${rev}:${path}`])))) : [];
    }
    const dir = join(bus, state, agent);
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
    const { stdout } = await exec(process.execPath, [listener, "goal", from, peer, "Verify that the report uses milliseconds."], { cwd: root, env: goalEnv, timeout: 5000 });
    const goal = JSON.parse(stdout);
    const chain = await waitFor(async () => {
      const mails = [...await messages("read", from), ...await messages("read", peer)]
        .filter(mail => mail.thread === goal.thread).map(mail => ({ ...mail, body: JSON.parse(mail.body) }));
      return mails.some(mail => mail.body.type === "DONE") && mails;
    });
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
    assert.equal(JSON.parse(replies[1].body.text).unit, "seconds");
    assert.deepEqual(JSON.parse(replies[4].body.text), evidence[peer]);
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
  for (const [agent, peer] of [["alice", "bob"], ["bob", "alice"]]) {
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
