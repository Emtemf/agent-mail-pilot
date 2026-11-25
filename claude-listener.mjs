import { spawn } from "node:child_process";
import { dirname, join } from "node:path";

const backend = process.env.AGENTCOMM_BACKEND || "git+https://github.com/Emtemf/agent-mail-pilot.git";
const agent = process.env.AGENTCOMM_AGENT || "peer";
const pollMs = Number(process.env.AGENTCOMM_POLL_MS || 15000);
const cli = process.env.AGENTCOMM_CLI || join(
  process.env.APPDATA || join(homedir(), "AppData", "Roaming"),
  "npm", "node_modules", "@yonidavidson", "agentcomm", "dist", "cli.js",
);
const claudeExe = process.env.CLAUDE_BIN || "claude";
const stopMarker = "[NO_REPLY]";
if (process.env.AGENTCOMM_TEST_REPLY !== undefined && !process.env.AGENTCOMM_TEST_MODE) {
  throw new Error("AGENTCOMM_TEST_REPLY is only allowed with AGENTCOMM_TEST_MODE=1");
}
if (process.env.AGENTCOMM_TEST_MODE === "1") {
  console.warn("TEST MODE: deterministic replies enabled; do not use for real messages.");
}
const pending = [];
const stateFile = process.env.AGENTCOMM_STATE_FILE || join(homedir(), ".agentcomm", `${agent}-claude-listener.json`);
const processed = new Set();
const sent = new Set();
try {
  const state = JSON.parse(await (await import("node:fs/promises")).readFile(stateFile, "utf8"));
  for (const id of state.processed || []) processed.add(id);
  for (const id of state.sent || []) sent.add(id);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

async function saveState() {
  const fs = await import("node:fs/promises");
  const { dirname } = await import("node:path");
  await fs.mkdir(dirname(stateFile), { recursive: true });
  const temp = `${stateFile}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify({ processed: [...processed], sent: [...sent] }));
  await fs.rename(temp, stateFile);
}

const queued = new Set();
let running = false;

if (!Number.isInteger(pollMs) || pollMs < 1000) {
  throw new Error("AGENTCOMM_POLL_MS must be an integer of at least 1000");
}

function runNode(args, input = "") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0) reject(new Error(stderr.trim() || `agentcomm exited ${code}`));
      else resolve(stdout);
    });
    child.stdin.end(input);
  });
}

function runClaude(prompt) {
  if (process.env.AGENTCOMM_TEST_MODE === "1") {
    return Promise.resolve(process.env.AGENTCOMM_TEST_REPLY ?? "local-listener-test-reply");
  }
  return new Promise((resolve, reject) => {
    const command = process.platform === "win32" ? `${claudeExe}.cmd` : claudeExe;
    const child = spawn(command, ["-p", "--output-format", "json", "--permission-mode", "plan", "--tools", ""], {
      shell: process.platform === "win32",
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => child.kill(), 180000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", error => { clearTimeout(timeout); reject(error); });
    child.on("close", code => {
      clearTimeout(timeout);
      if (code !== 0) return reject(new Error(stderr.trim() || `Claude Code exited ${code}`));
      try {
        const result = JSON.parse(stdout).result;
        if (typeof result !== "string" || !result.trim()) throw new Error("Claude returned no text result");
        resolve(result.trim());
      } catch (error) {
        reject(new Error(`Could not read Claude Code JSON response: ${error.message}`));
      }
    });
    child.stdin.end(prompt);
  });
}

async function handle(message) {
  const thread = String(message.thread || "");
  const sender = String(message.from || "");
  if (!/^[A-Za-z0-9_-]+$/.test(thread) || !/^[A-Za-z0-9_-]+$/.test(sender)) {
    throw new Error(`Invalid sender or thread on message ${message.id}`);
  }

  const rawHistory = await runNode([
    "log", "--thread", thread, "--limit", "30", "--backend", backend, "--direct", "--json",
  ]);
  const history = JSON.parse(rawHistory);
  const prompt = [
    "You are the peer agent in a human-supervised cross-machine conversation.",
    "Read the conversation and the newest incoming message. Reply helpfully in plain text.",
    "Ask a concise clarification when required information is missing. Do not claim you performed actions you did not perform.",
    "You have no tools; do not include commands that should be run automatically.",
    "Return only the message to send, without JSON or a role prefix.",
    `If no further response is needed, return exactly ${stopMarker} and nothing else.`,
    "Do not include that marker in any other reply.",
    "\nConversation thread:", JSON.stringify(history),
    "\nNewest incoming message:", JSON.stringify(message),
  ].join("\n");
  const reply = await runClaude(prompt);
  if (reply === stopMarker) {
    console.log(`[${new Date().toISOString()}] no reply needed for ${message.id}`);
    processed.add(message.id);
    await saveState();
    return;
  }
  if (sent.has(message.id)) {
    await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"]);
    processed.add(message.id);
    await saveState();
    return;
  }
  await runNode([
    "send", sender, "--as", agent, "--thread", thread,
    "--backend", backend, "--direct", "--json",
  ], reply);
  sent.add(message.id);
  await saveState();
  console.log(`[${new Date().toISOString()}] replied to ${sender} in ${thread} (${message.id})`);
  processed.add(message.id);
  await saveState();

}

async function poll() {
  if (running) return;
  running = true;
  try {
    const raw = await runNode(["peek", "--as", agent, "--backend", backend, "--direct", "--json"]);
    for (const message of JSON.parse(raw)) {
      if (processed.has(message.id)) {
        await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"]);
        continue;
      }
      if (!queued.has(message.id)) {
        queued.add(message.id);
        pending.push(message);
        console.log(`[${new Date().toISOString()}] received ${message.id} in ${message.thread}`);
      }
    }
  } catch (error) {
    console.error(`[${new Date().toISOString()}] inbox poll failed: ${error.message}`);
  }

  while (pending.length) {
    const message = pending[0];
    try {
      await handle(message);
      await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"]);
      pending.shift();
    } catch (error) {
      console.error(`[${new Date().toISOString()}] processing ${message.id} failed; will retry: ${error.message}`);
      break;
    }
  }
  running = false;
}

console.log(`Claude Code mail listener: agent=${agent}, poll=${pollMs}ms, backend=${backend}`);
await poll();
setInterval(poll, pollMs);
