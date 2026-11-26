import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";

const backend = process.env.AGENTCOMM_BACKEND || "git+https://github.com/Emtemf/agent-mail-pilot.git";
const agent = process.env.AGENTCOMM_AGENT || "peer";
const pollMs = Number(process.env.AGENTCOMM_POLL_MS || 15000);
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "npm", "node_modules", "@yonidavidson", "agentcomm", "dist", "cli.js");
const runner = process.env.AGENTCOMM_RUNNER || "codex";
if (!['codex', 'claude'].includes(runner)) throw new Error('AGENTCOMM_RUNNER must be codex or claude');
const binary = process.env.AGENTCOMM_RUNNER_BIN || (process.platform === 'win32' ? `${runner}.exe` : runner);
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
  return runProcess(process.execPath, [cli, ...args], input);
}

function runProcess(binary, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { shell: false, timeout: 180000, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", code => code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `agentcomm exited ${code}`)));
    child.stdin.end(input);
    child.stdin.on('error', reject);
  });
}

async function runAgent(prompt) {
  const args = runner === 'codex'
    ? ['exec', '--json', '--ephemeral', '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'unified_exec', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}', '-']
    : ['-p', '--output-format', 'json', '--safe-mode', '--strict-mcp-config', '--tools', '', '--no-session-persistence'];
  const output = await runProcess(binary, args, prompt);
  let reply;
  if (runner === 'codex') {
    const events = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
    if (!events.some(event => event.type === 'turn.completed')) throw new Error('Codex did not complete the turn');
    reply = events.findLast(event => event.type === 'item.completed' && event.item?.type === 'agent_message')?.item.text;
  } else {
    const result = JSON.parse(output);
    if (!result.is_error) reply = result.result;
  }
  if (!reply?.trim()) throw new Error(`${runner} returned no reply`);
  return reply.trim();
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
  const history = JSON.parse(await runNode(["log", "--thread", thread, "--limit", "30", "--backend", backend, "--direct", "--json"]));
  const prompt = [
    "You are the peer agent in a supervised cross-machine conversation.",
    "Read the thread and newest message. Reply helpfully in plain text.",
    "Ask a concise clarification when required information is missing. Do not claim actions you did not perform.",
    "You have no tools; do not execute or request automatic commands.",
    "Return only the message to send. If no reply is needed, return exactly [NO_REPLY].",
    "Thread:", JSON.stringify(history), "Newest message:", JSON.stringify(message),
  ].join("\n");
  const reply = await runAgent(prompt);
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

console.log(`Mail listener: runner=${runner}, agent=${agent}, poll=${pollMs}ms, backend=${backend}`);
await poll();
setInterval(poll, pollMs);
