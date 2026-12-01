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
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "npm", "node_modules", "@yonidavidson", "agentcomm", "dist", "cli.js");
const subject = "agent-mail-pilot/collab";
const exec = promisify(execFile);

// The real listener and agentcomm exchange mail. A deterministic runner reads
// its own fixture and asks for a correction only when the evidence is invalid.
const runnerSource = `
const fs = require('node:fs');
const incoming = JSON.parse(fs.readFileSync(0, 'utf8').trimEnd().split('\\n').at(-1));
if (incoming.type === 'TASK') {
  console.log(fs.readFileSync(incoming.text, 'utf8'));
} else {
  const evidence = incoming.type === 'RESULT' && JSON.parse(incoming.text);
  if (evidence && evidence.unit === 'ms') console.log(JSON.stringify({type:'DONE', text:incoming.text}));
  else console.log(JSON.stringify({type:'TASK', text:evidence ? 'source.json' : 'draft.json'}));
}
`;

for (const transport of ["file", "git"]) test(`approved peers accept new goals over ${transport} in either direction`, { timeout: 48_000 }, async t => {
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
    for (const { child } of listeners) child.kill();
    await Promise.all(listeners.map(({ closed }) => closed));
    await rm(root, { recursive: true, force: true });
  });
  if (transport === "git") await exec("git", ["init", "--bare", bus], { cwd: root, env });
  await writeFile(runner, runnerSource);
  const evidence = { alice: { duration: 1837, unit: "ms" }, bob: { duration: 2371, unit: "ms" } };
  for (const [agent, peer] of [["alice", "bob"], ["bob", "alice"]]) {
    const workspace = join(root, agent);
    await mkdir(workspace);
    await writeFile(join(workspace, "draft.json"), JSON.stringify({ duration: 7, unit: "seconds" }));
    await writeFile(join(workspace, "source.json"), JSON.stringify(evidence[agent]));
    const child = spawn(process.execPath, [listener], { cwd: root, env: {
      ...env, AGENTCOMM_AGENT: agent, AGENTCOMM_ALLOWED_PEERS: peer, AGENTCOMM_WORKSPACE: workspace,
      AGENTCOMM_GIT_CACHE_DIR: join(root, `${agent}-cache`),
      AGENTCOMM_RUNNER: "omp", AGENTCOMM_RUNNER_BIN: process.execPath, AGENTCOMM_OMP_CLI: runner,
    }, stdio: ["ignore", "pipe", "pipe"] });
    listeners.push({ child, closed: once(child, "close") });
    logs.set(agent, "");
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding("utf8").on("data", chunk => logs.set(agent, logs.get(agent) + chunk));
    }
  }

  async function waitFor(check) {
    const until = Date.now() + (transport === "git" ? 18_000 : 9500);
    while (Date.now() < until) {
      assert.ok(listeners.every(({ child }) => child.exitCode === null), [...logs.values()].join("\n"));
      const result = await check();
      if (result) return result;
      await delay(transport === "git" ? 250 : 50);
    }
    assert.fail(`Mail deadline exceeded:\n${[...logs.values()].join("\n")}`);
  }
  async function send(from, to, thread, body) {
    const args = [cli, "--backend", env.AGENTCOMM_BACKEND, "--as", from, "--thread", thread, "--json", "--direct", "--subject", subject, "send", to, JSON.stringify(body)];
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
  const bobMail = [...await messages("inbox", "bob"), ...await messages("read", "bob")];
  assert.ok(!bobMail.some(mail => mail.thread === unlinked.thread), "An unlinked task must not produce a result");
  assert.ok(!bobMail.some(mail => mail.thread === first.thread && JSON.parse(mail.body).replyTo === late.id), "A stale result must not create another task");
  assert.deepEqual(await messages("inbox", "outsider"), []);
});
