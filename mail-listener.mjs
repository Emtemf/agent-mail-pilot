import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const backend = process.env.AGENTCOMM_BACKEND || "git+https://github.com/Emtemf/agent-mail-pilot.git";
const agent = process.env.AGENTCOMM_AGENT || "peer";
const pollMs = readDuration("AGENTCOMM_POLL_MS", 15_000);
const runnerTimeoutMs = readDuration("AGENTCOMM_RUNNER_TIMEOUT_MS", 1_800_000);
const mailTimeoutMs = readDuration("AGENTCOMM_MAIL_TIMEOUT_MS", 180_000);
const statusMs = readDuration("AGENTCOMM_STATUS_MS", 30_000);
const quietMs = readDuration("AGENTCOMM_QUIET_MS", 90_000);
const cli = process.env.AGENTCOMM_CLI || join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "npm", "node_modules", "@yonidavidson", "agentcomm", "dist", "cli.js");
const runner = process.env.AGENTCOMM_RUNNER || "codex";
if (!['codex', 'claude', 'omp'].includes(runner)) throw new Error('AGENTCOMM_RUNNER must be codex, claude or omp');
const ompCli = process.env.AGENTCOMM_OMP_CLI;
if (runner === 'omp' && !ompCli) throw new Error('Set AGENTCOMM_OMP_CLI to the Oh My Pi CLI JavaScript entry point');
const workspace = process.env.AGENTCOMM_WORKSPACE;
const allowWrite = process.env.AGENTCOMM_ALLOW_WRITE === '1';
const allowedThreads = new Set((process.env.AGENTCOMM_ALLOWED_THREADS || '').split(',').map(value => value.trim()).filter(Boolean));
const threadFilter = process.env.AGENTCOMM_THREAD;
const binary = process.env.AGENTCOMM_RUNNER_BIN || (runner === 'omp' ? 'bun' : process.platform === 'win32' ? `${runner}.exe` : runner);
const stopMarker = "[NO_REPLY]";
if (workspace) console.log(`Workspace: ${workspace} (${allowWrite ? 'write enabled' : 'read-only'})`);
if (threadFilter) allowedThreads.add(threadFilter);
if (allowedThreads.size === 0 && !process.env.AGENTCOMM_ALLOW_ALL_THREADS) throw new Error('Set AGENTCOMM_ALLOWED_THREADS or AGENTCOMM_ALLOW_ALL_THREADS=1');
const pending = [];
const queued = new Set();
const processed = new Set();
const sent = new Set();
const stateFile = process.env.AGENTCOMM_STATE_FILE || join(homedir(), ".agentcomm", `${agent}-claude-listener.json`);
let running = false;
let activeProcess;
let lastInboxCheck;

try {
  const state = JSON.parse(await (await import("node:fs/promises")).readFile(stateFile, "utf8"));
  for (const id of state.processed || []) processed.add(id);
  for (const id of state.sent || []) sent.add(id);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

function readDuration(name, fallback) {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 1000 || value > 2_147_483_647) {
    throw new Error(`${name} must be an integer from 1000 to 2147483647 milliseconds`);
  }
  return value;
}

function reportStatus() {
  const now = performance.now();
  let status;
  if (activeProcess) {
    const { phase, message, pid, startedAt, lastOutput, outputAt, timeoutMs, timedOut } = activeProcess;
    const silentMs = Math.floor(now - (outputAt ?? startedAt));
    status = {
      phase, messageId: message?.id, thread: message?.thread, pid,
      state: timedOut ? "terminating" : silentMs >= quietMs ? "quiet" : lastOutput ? "output-seen" : "waiting",
      elapsedMs: Math.floor(now - startedAt), silentMs, lastOutput: lastOutput ?? null, timeoutMs,
    };
  } else {
    status = {
      phase: running ? "between-stages" : "idle",
      queued: pending.length,
      lastInboxCheckAgeMs: lastInboxCheck === undefined ? null : Math.floor(now - lastInboxCheck),
    };
  }
  console.log(`[${new Date().toISOString()}] status ${JSON.stringify(status)}`);
}

function runNode(args, message, input = "") {
  return runProcess(process.execPath, [cli, ...args], input, args[0], mailTimeoutMs, message);
}

function runProcess(binary, args, input, phase, timeoutMs, message) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { cwd: workspace, stdio: ["pipe", "pipe", "pipe"] });
    const progress = { phase, message, pid: child.pid, startedAt: performance.now(), timeoutMs };
    activeProcess = progress;
    if (message) reportStatus();
    let stdout = "";
    let stderr = "";
    let processError;
    function recordOutput(stream) {
      progress.lastOutput = stream;
      progress.outputAt = performance.now();
    }
    child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; recordOutput("stdout"); });
    child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; recordOutput("stderr"); });
    const deadline = setTimeout(() => {
      progress.timedOut = true;
      reportStatus();
      child.kill("SIGKILL");
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);
    child.once("error", error => { processError = error; });
    child.stdin.on("error", error => { processError ??= error; });
    child.once("close", (code, signal) => {
      clearTimeout(deadline);
      activeProcess = undefined;
      if (progress.timedOut) reject(new Error(`${phase} timed out after ${timeoutMs}ms`));
      else if (code !== 0 || processError) reject(new Error(`${phase} failed: ${stderr.trim() || processError?.message || `exit ${signal ?? code}`}`));
      else resolve(stdout);
    });
    child.stdin.end(input);
  });
}

async function runAgent(prompt, message) {
  const hook = join(dirname(fileURLToPath(import.meta.url)), 'workspace-guard.mjs');
  const args = runner === 'codex'
    ? ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', allowWrite ? 'workspace-write' : 'read-only', '--disable', 'shell_tool', '--disable', 'unified_exec', '-c', 'web_search="disabled"', '-c', 'mcp_servers={}', '-']
    : runner === 'omp'
      ? [ompCli, '-p', '--offline', '--no-extensions', '--no-context-files', '--no-session', '--cwd', workspace || process.cwd(), '--hook', hook, '--tools', allowWrite ? 'read,edit,write' : 'read', ...(allowWrite ? ['--approval-mode', 'write', '--auto-approve'] : []), prompt]
      : ['-p', '--output-format', 'json', '--safe-mode', '--strict-mcp-config', ...(process.env.AGENTCOMM_CLAUDE_SETTINGS ? ['--settings', process.env.AGENTCOMM_CLAUDE_SETTINGS] : []), ...(process.env.AGENTCOMM_CLAUDE_MODEL ? ['--model', process.env.AGENTCOMM_CLAUDE_MODEL] : []), '--permission-mode', allowWrite ? 'acceptEdits' : 'plan', '--add-dir', workspace || process.cwd(), '--tools', allowWrite ? 'Read,Glob,Grep,Edit,Write' : 'Read,Glob,Grep', '--no-session-persistence'];
  const output = await runProcess(binary, args, runner === 'omp' ? '' : prompt, "runner", runnerTimeoutMs, message);
  let reply;
  if (runner === 'codex') {
    const events = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
    if (!events.some(event => event.type === 'turn.completed')) throw new Error('Codex did not complete the turn');
    reply = events.findLast(event => event.type === 'item.completed' && event.item?.type === 'agent_message')?.item.text;
  } else if (runner === 'omp') {
    reply = output;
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
  if (!allowedThreads.has(thread) && !process.env.AGENTCOMM_ALLOW_ALL_THREADS) { console.log(`[${new Date().toISOString()}] ignored unauthorized thread ${thread}`); return; }
  if (sent.has(message.id)) { processed.add(message.id); await saveState(); return; }
  const history = JSON.parse(await runNode(["log", "--thread", thread, "--limit", "30", "--backend", backend, "--direct", "--json"], message));
  const prompt = [
    "You are an agent participating in a supervised multi-agent project conversation.",
    "Read the thread and newest message. Reply helpfully in plain text; do not claim actions you did not perform.",
    "You may inspect and modify files only inside the configured workspace. Do not access other projects, credentials, mailboxes, or unrelated threads.",
    `Workspace: ${workspace || '(not configured; do not inspect files)'}`,
    `Write access: ${allowWrite ? 'enabled for this workspace' : 'disabled; propose changes only'}`,
    "Return only the message to send. If no reply is needed, return exactly [NO_REPLY].",
    process.env.AGENTCOMM_REPLY_INSTRUCTIONS || '',
    "Thread:", JSON.stringify(history), "Newest message:", JSON.stringify(message),
  ].join("\n");
  const reply = await runAgent(prompt, message);
  if (reply === stopMarker) { processed.add(message.id); await saveState(); return; }
  await runNode(["send", sender, "--as", agent, "--thread", thread, "--backend", backend, "--direct", "--json"], message, reply);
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
    lastInboxCheck = performance.now();
    for (const message of messages) {
      if (threadFilter && message.thread !== threadFilter) continue;
      if (processed.has(message.id)) { await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"], message); continue; }
      if (!queued.has(message.id)) { queued.add(message.id); pending.push(message); console.log(`[${new Date().toISOString()}] received ${message.id} in ${message.thread}`); }
    }
    while (pending.length) {
      const message = pending[0];
      try {
        await handle(message);
        await runNode(["ack", message.id, "--as", agent, "--backend", backend, "--direct"], message);
        pending.shift();
        queued.delete(message.id);
      } catch (error) { console.error(`[${new Date().toISOString()}] processing ${message.id} failed; will retry: ${error.message}`); break; }
    }
  } catch (error) { console.error(`[${new Date().toISOString()}] inbox poll failed: ${error.message}`); }
  finally { running = false; }
}

console.log(`Mail listener: runner=${runner}, agent=${agent}, poll=${pollMs}ms, backend=${backend}`);
setInterval(reportStatus, statusMs).unref();
await poll();
setInterval(poll, pollMs);
