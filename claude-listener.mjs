import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";

const backend = process.env.AGENTCOMM_BACKEND || "git+https://github.com/Emtemf/agent-mail-pilot.git";
const agent = process.env.AGENTCOMM_AGENT || "peer";
const pollMs = Number(process.env.AGENTCOMM_POLL_MS || 15000);
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "npm", "node_modules", "@yonidavidson", "agentcomm", "dist", "cli.js");
const claudeBin = process.env.CLAUDE_BIN || join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "npm", "claude.cmd");
const stopMarker = "[NO_REPLY]";
const pending = [];
const queued = new Set();
const processed = new Set();
const sent = new Set();
const stateFile = process.env.AGENTCOMM_STATE_FILE || join(homedir(), ".agentcomm", `${agent}-claude-listener.json`);
let running = false;

if (!Number.isInteger(pollMs) || pollMs < 1000) throw new Error("AGENTCOMM_POLL_MS must be an integer of at least 1000");
try {
  const state = JSON.parse(await (await import("node:fs/promises")).readFile(stateFile, "utf8"));
  for (const id of state.processed || []) processed.add(id);
  for (const id of state.sent || []) sent.add(id);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

function runNode(args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `agentcomm exited ${code}`)));
    child.stdin.end(input);
  });
}

function runClaude(prompt) {
  if (process.env.AGENTCOMM_TEST_MODE === "1") return Promise.resolve(process.env.AGENTCOMM_TEST_REPLY || "local-listener-test-reply");
  return new Promise((resolve, reject) => {
    const command = process.platform === "win32" ? claudeBin : "claude";
    const child = spawn(command, ["-p", "--output-format", "json", "--no-session-persistence", "--", prompt], { shell: process.platform === "win32", stdio: ["ignore", "pipe", "pipe"], env: process.env });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill(), 180000);
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("close", code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(stderr.trim() || `Claude Code exited ${code}`));
      try {
        const result = JSON.parse(stdout).result;
        if (typeof result !== "string" || !result.trim()) throw new Error("Claude returned no text result");
        resolve(result.trim());
      } catch (error) { reject(new Error(`Could not read Claude Code JSON response: ${error.message}`)); }
    });
  });
}

async function saveState() {
  const fs = await import("node:fs/promises");
  await fs.mkdir(dirname(stateFile), { recursive: true });
  const temp = `${stateFile}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify({ processed: [...processed], sent: [...sent] }));
  await fs.rename(temp, stateFile);
}

async function handle(message) {
  const thread = String(message.thread || "");
  const sender = String(message.from || "");
  if (!/^[A-Za-z0-9_-]+$/.test(thread) || !/^[A-Za-z0-9_-]+$/.test(sender)) throw new Error(`Invalid sender or thread on message ${message.id}`);
  if (sent.has(message.id)) { processed.add(message.id); await saveState(); return; }
  const history = process.env.AGENTCOMM_TEST_MODE === "1" ? [] : JSON.parse(await runNode(["log", "--thread", thread, "--limit", "30", "--backend", backend, "--direct", "--json"]));
  const prompt = [
    "You are the peer agent in a supervised cross-machine conversation.",
    "Read the thread and newest message. Reply helpfully in plain text.",
    "Ask a concise clarification when required information is missing. Do not claim actions you did not perform.",
    "You have no tools; do not execute or request automatic commands.",
    "Return only the message to send. If no reply is needed, return exactly [NO_REPLY].",
    "Thread:", JSON.stringify(history), "Newest message:", JSON.stringify(message),
  ].join("\n");
  const reply = await runClaude(prompt);
  if (reply === stopMarker) { processed.add(message.id); await saveState(); return; }
  await runNode(["send", sender, "--as", agent, "--thread", thread, "--backend", backend, "--direct", "--json"], reply);
  sent.add(message.id);
  processed.add(message.id);
  await saveState();
  console.log(`[${new Date().toISOString()}] replied to ${sender} in ${thread} (${message.id})`);
}

async function poll() {
  if (running) return;
  running = true;
  try {
    const messages = JSON.parse(await runNode(["peek", "--as", agent, "--backend", backend, "--direct", "--json"]));
    for (const message of messages) {
      if (processed.has(message.id)) { await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"]); continue; }
      if (!queued.has(message.id)) { queued.add(message.id); pending.push(message); console.log(`[${new Date().toISOString()}] received ${message.id} in ${message.thread}`); }
    }
    while (pending.length) {
      const message = pending[0];
      try {
        await handle(message);
        await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"]);
        pending.shift();
        queued.delete(message.id);
      } catch (error) { console.error(`[${new Date().toISOString()}] processing ${message.id} failed; will retry: ${error.message}`); break; }
    }
  } catch (error) { console.error(`[${new Date().toISOString()}] inbox poll failed: ${error.message}`); }
  finally { running = false; }
}

console.log(`Claude Code mail listener: agent=${agent}, poll=${pollMs}ms, backend=${backend}`);
await poll();
setInterval(poll, pollMs);
