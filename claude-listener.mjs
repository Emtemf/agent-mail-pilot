import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const backend = process.env.AGENTCOMM_BACKEND || "git+https://github.com/Emtemf/agent-mail-pilot.git";
const agent = process.env.AGENTCOMM_AGENT || "peer";
const pollMs = Number(process.env.AGENTCOMM_POLL_MS || 15000);
const cli = process.env.AGENTCOMM_CLI || join(
  process.env.APPDATA || join(homedir(), "AppData", "Roaming"),
  "npm", "node_modules", "@yonidavidson", "agentcomm", "dist", "cli.js",
);
const credentialHelper = process.env.CANNBOT_CREDENTIAL_HELPER || join(homedir(), ".omp", "cannbot-cred.cjs");
const baseUrl = process.env.CANNBOT_BASE_URL || "https://cannbot.hicann.cn/gateway/compatible-mode/v1";
const model = process.env.CANNBOT_MODEL || "deepseek-v4.1-flash";
const stopMarker = "[NO_REPLY]";
if (process.env.AGENTCOMM_TEST_REPLY !== undefined && process.env.AGENTCOMM_TEST_MODE !== "1") {
  throw new Error("AGENTCOMM_TEST_REPLY is only allowed with AGENTCOMM_TEST_MODE=1");
}
if (process.env.AGENTCOMM_TEST_MODE === "1") console.warn("TEST MODE: deterministic replies enabled; do not use for real messages.");
const pending = [];
const stateFile = process.env.AGENTCOMM_STATE_FILE || join(homedir(), ".agentcomm", `${agent}-cannlab-listener.json`);
const processed = new Set();
const sent = new Set();
try {
  const state = JSON.parse(await (await import("node:fs/promises")).readFile(stateFile, "utf8"));
  for (const id of state.processed || []) processed.add(id);
  for (const id of state.sent || []) sent.add(id);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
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
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `agentcomm exited ${code}`)));
    child.stdin.end(input);
  });
}

async function runCannLab(prompt) {
  if (process.env.AGENTCOMM_TEST_MODE === "1") {
    return process.env.AGENTCOMM_TEST_REPLY ?? "local-listener-test-reply";
  }

  const [tokenResult, keyResult] = await Promise.all([
    execFileAsync(process.execPath, [credentialHelper, "jwt"], { timeout: 20000, windowsHide: true }),
    execFileAsync(process.execPath, [credentialHelper, "vk", model], { timeout: 20000, windowsHide: true }),
  ]);
  const token = tokenResult.stdout.trim();
  const virtualKey = keyResult.stdout.trim();
  if (!token || !virtualKey) throw new Error("CannLab credential helper returned an empty credential");

  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-api-vkey": virtualKey,
      "api-key": virtualKey,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      max_tokens: 2048,
      stream: false,
    }),
    signal: AbortSignal.timeout(180000),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`CannLab request failed (${response.status}): ${payload.message || payload.error?.message || "request rejected"}`);
  const text = payload.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new Error("CannLab returned no text response");
  return text.trim();
}
async function handle(message) {
  const thread = String(message.thread || "");
  const sender = String(message.from || "");
  if (!/^[A-Za-z0-9_-]+$/.test(thread) || !/^[A-Za-z0-9_-]+$/.test(sender)) {
    throw new Error(`Invalid sender or thread on message ${message.id}`);
  }

  const history = process.env.AGENTCOMM_TEST_MODE === "1"
    ? []
    : JSON.parse(await runNode([
      "log", "--thread", thread, "--limit", "30", "--backend", backend, "--direct", "--json",
    ]));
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
  const reply = await runCannLab(prompt);
  if (sent.has(message.id)) {
    processed.add(message.id);
    await saveState();
    return;
  }
  if (reply === stopMarker) {
    console.log(`[${new Date().toISOString()}] no reply needed for ${message.id}`);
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

async function saveState() {
  const fs = await import("node:fs/promises");
  await fs.mkdir(dirname(stateFile), { recursive: true });
  const temp = `${stateFile}.${process.pid}.tmp`;
  await fs.writeFile(temp, JSON.stringify({ processed: [...processed], sent: [...sent] }));
  await fs.rename(temp, stateFile);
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

  try {
    while (pending.length) {
      const message = pending[0];
      try {
        await handle(message);
        await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"]);
        pending.shift();
        queued.delete(message.id);
      } catch (error) {
        console.error(`[${new Date().toISOString()}] processing ${message.id} failed; will retry: ${error.message}`);
        break;
      }
    }
  } finally {
    running = false;
  }
}

console.log(`CannLab mail listener: agent=${agent}, model=${model}, poll=${pollMs}ms, backend=${backend}`);
await poll();
setInterval(poll, pollMs);
