import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, open, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Profile files: service.log is append-only listener stdout/stderr (keep private).
// service.json describes the latest launch: pid, agent, startedAt, statusMs and
// log offset. It can outlive a crash. Neither PID nor file is used for control.
// The only logon artifact is a per-profile shortcut in the user's Startup folder.

// The detached listener joins its profile job before importing any mail code.
// Its non-inheritable job handle closes on exit and reaps the entire tree.
const lifecycle = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Threading;
public static class PilotJob {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] data, int size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool QueryInformationJobObject(IntPtr job, int kind, out Accounting data, int size, IntPtr returned);
    [StructLayout(LayoutKind.Sequential)]
    struct Accounting {
        public long user, kernel, periodUser, periodKernel;
        public uint faults, total, active, terminated;
    }
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool DuplicateHandle(IntPtr source, IntPtr handle, IntPtr target, out IntPtr copy, uint access, bool inherit, uint options);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool TerminateJobObject(IntPtr job, uint code);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);
    static void Check(bool ok) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    static bool Active(IntPtr job) {
        Accounting data;
        Check(QueryInformationJobObject(job, 1, out data, Marshal.SizeOf(typeof(Accounting)), IntPtr.Zero));
        return data.active != 0;
    }
    public static bool Existing(string name, bool stop) {
        // JOB_OBJECT_QUERY, plus JOB_OBJECT_TERMINATE only when requested.
        IntPtr job = OpenJobObject(stop ? 12u : 4u, false, name);
        if (job == IntPtr.Zero) {
            int error = Marshal.GetLastWin32Error();
            if (error == 2) return false;
            throw new Win32Exception(error);
        }
        try {
            if (!Active(job)) return false;
            if (stop) {
                Check(TerminateJobObject(job, 1));
                for (int i = 0; Active(job); i++) {
                    if (i >= 500) throw new TimeoutException("Listener tree did not stop");
                    Thread.Sleep(20);
                }
            }
            return true;
        } finally { CloseHandle(job); }
    }
    static readonly IntPtr self = new IntPtr(-1); // GetCurrentProcess pseudo-handle
    public static IntPtr Enter(string name, IntPtr listener) {
        IntPtr job = CreateJobObject(IntPtr.Zero, name);
        int error = Marshal.GetLastWin32Error();
        if (job == IntPtr.Zero) throw new Win32Exception(error);
        if (error == 183) throw new InvalidOperationException("Profile job already exists");
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION: BasicLimitInformation.LimitFlags
        byte[] limits = new byte[IntPtr.Size == 8 ? 144 : 112];
        BitConverter.GetBytes(0x2000).CopyTo(limits, 16); // KILL_ON_JOB_CLOSE
        Check(SetInformationJobObject(job, 9, limits, limits.Length));
        Check(AssignProcessToJobObject(job, listener));
        return job;
    }
    public static void KeepAlive(IntPtr job, IntPtr child) {
        IntPtr copy;
        Check(DuplicateHandle(self, job, child, out copy, 0, false, 0));
    }
}
'@
$key = $env:PILOT_JOB
$action = $env:PILOT_ACTION
$mutex = [Threading.Mutex]::new($false, $key + '-control')
try {
    try { $locked = $mutex.WaitOne(30000) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another pilot operation is still in progress' }
    $exists = [PilotJob]::Existing($key, ($action -in 'stop','restart'))
    if ($action -eq 'stop') { exit 0 }
    if ($action -eq 'status') {
        if ($exists) { exit 10 }
        exit 0
    }
    if ($action -eq 'start' -and $exists) { exit 10 }
    $child = [Diagnostics.Process]::GetProcessById([int]$env:PILOT_OWNER)
    $job = [PilotJob]::Enter($key, $child.Handle)
    $state = $env:PILOT_STATE
    $meta = @{
        agent = $env:AGENTCOMM_AGENT
        startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        statusMs = if ($env:AGENTCOMM_STATUS_MS) { [long]$env:AGENTCOMM_STATUS_MS } else { 30000 }
        offset = (Get-Item -LiteralPath $env:PILOT_LOG).Length
    }
    if ($action -eq 'restart') {
        $meta.restartContext = @{ replacedRunning = $exists; restartedAt = $meta.startedAt }
        # Launch history is optional. Missing or corrupt metadata must never prevent a restart.
        if ([IO.File]::Exists($state)) {
            try {
                $previous = [IO.File]::ReadAllText($state) | ConvertFrom-Json
                if ($previous.pid -gt 0 -and $previous.startedAt -gt 0) {
                    $meta.restartContext.previousPid = [long]$previous.pid
                    $meta.restartContext.previousStartedAt = [long]$previous.startedAt
                }
            } catch { }
        }
    }
    $meta.pid = $child.Id
    [IO.File]::WriteAllText($state, ($meta | ConvertTo-Json -Compress))
    [PilotJob]::KeepAlive($job, $child.Handle)
    exit 0
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
`;

// No task credentials, administrator rights or shell command expansion. Pass
// paths as data, not interpolated PowerShell, even for spaces and apostrophes.
const shortcut = String.raw`
$ErrorActionPreference = 'Stop'
$startup = if ($env:PILOT_ACTION -eq 'status' -and $env:PILOT_STARTUP) { $env:PILOT_STARTUP } else { [Environment]::GetFolderPath('Startup') }
if (!$startup) { throw 'Cannot locate the current user Startup folder' }
$link = Join-Path $startup ($env:PILOT_KEY + '.lnk')
$present = Test-Path -LiteralPath $link
$hostPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$launcher = Join-Path $env:PILOT_ROOT 'pilot-logon.js'
$arguments = '//B //NoLogo "' + $launcher + '" "' + $env:PILOT_NODE + '" "' + $env:PILOT_CLI + '" "' + $env:PILOT_HOME + '"'
`;

const logon = shortcut + String.raw`
if (!$present -and $env:PILOT_OFF -eq '1') { exit 0 }
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
if ($present -and $shortcut.Description -ne $env:PILOT_KEY) {
    throw "Refusing to change an unrelated shortcut: $link"
}
if ($env:PILOT_OFF -eq '1') {
    Remove-Item -LiteralPath $link
} else {
    if (($env:PILOT_NODE + $env:PILOT_CLI + $env:PILOT_HOME) -match '%') { throw 'Sign-in paths cannot contain %' }
    if (!(Test-Path -LiteralPath $hostPath)) { throw 'Windows Script Host required for sign-in' }
    $shortcut.Description = $env:PILOT_KEY
    $shortcut.TargetPath = $hostPath
    $shortcut.Arguments = $arguments
    $shortcut.WorkingDirectory = $env:PILOT_ROOT
    $shortcut.WindowStyle = 1
    $shortcut.Save()
}
`;

// CreateShortcut loads an existing .lnk. Never save, repair or run it on status.
const logonStatus = shortcut + String.raw`
if (!$present) { exit 0 }
$shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
if ($shortcut.Description -ne $env:PILOT_KEY) { exit 12 }
if ($shortcut.TargetPath -ne $hostPath -or $shortcut.Arguments -ne $arguments) { exit 11 }
foreach ($file in $hostPath, $launcher, $env:PILOT_NODE, $env:PILOT_CLI) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { exit 11 }
}
exit 10
`;

function shortcutEnv(root, profile, key, startup = '') {
  return { ...process.env, PILOT_KEY: key, PILOT_NODE: process.execPath, PILOT_CLI: join(root, 'pilot.mjs'),
    PILOT_HOME: profile, PILOT_ROOT: root, PILOT_STARTUP: startup };
}

const lifecycleCodes = new Set([0, 10]);
const modes = new Map([[0, 'off'], [10, 'silent'], [11, 'needs-update'], [12, 'conflict']]);

export async function autostartStatus({ root, profile, key, startup }) {
  const env = { ...shortcutEnv(root, profile, key, startup), PILOT_ACTION: 'status' };
  try {
    const code = await powershell(logonStatus, env, undefined, modes);
    return { autostart: code === 10 || code === 11, autostartMode: modes.get(code) };
  } catch {
    // Failure to inspect Startup or COM must not obscure the job's health.
    return { autostart: null, autostartMode: 'unknown' };
  }
}

async function powershell(script, env, log, success = lifecycleCodes) {
  const exe = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const file = log && await open(log, 'a');
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
        env, windowsHide: true,
        stdio: file ? ['ignore', file.fd, file.fd] : ['ignore', 'ignore', 'pipe'],
      });
      let error = '';
      child.stderr?.on('data', chunk => { error += chunk; });
      child.once('error', reject);
      child.once('close', code => {
        if (success.has(code)) resolve(code);
        else reject(new Error(`Pilot ${env.PILOT_ACTION} failed (${code}): ${log ? `see ${log}` : error.trim()}`));
      });
    });
  } finally { await file?.close(); }
}

async function launchListener(env, log) {
  const file = await open(log, 'a');
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'listener'], {
        env, detached: true, windowsHide: true, stdio: ['ignore', file.fd, file.fd, 'ipc'],
      });
      const deadline = setTimeout(() => child.kill(), 45000);
      child.once('error', error => { clearTimeout(deadline); reject(error); });
      child.once('exit', code => {
        clearTimeout(deadline);
        reject(new Error(`Listener exited during launch (${code}); see ${log}`));
      });
      child.once('message', code => {
        clearTimeout(deadline);
        child.disconnect();
        child.unref();
        resolve(code);
      });
    });
  } finally { await file.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === 'listener' && process.send) {
  const { PILOT_LOG: log, PILOT_LISTENER: listener } = process.env;
  const code = await powershell(lifecycle, { ...process.env, PILOT_OWNER: String(process.pid) }, log);
  // Disconnect the launch handshake before installing the router's disconnect handler.
  await new Promise(resolve => { process.once('disconnect', resolve); process.send(code); });
  if (code === 0) {
    for (const name of ['JOB','ACTION','NODE','LISTENER','STATE','LOG']) delete process.env['PILOT_' + name];
    process.argv = [process.execPath, listener];
    await import(pathToFileURL(listener).href);
  }
}

async function latestStatus(log, offset) {
  const file = await open(log, 'r');
  try {
    const { size } = await file.stat();
    const begin = Math.max(offset, size - 65536);
    const buffer = Buffer.alloc(Math.max(0, size - begin));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, begin);
    const lines = buffer.toString('utf8', 0, bytesRead).split('\n');
    // Recovery and heartbeat records are independent and can arrive in either order.
    let latest, recovery = null;
    for (let i = lines.length - 1; i >= 0 && (!latest || !recovery); i--) {
      if (!recovery) {
        const recovered = /^\[([^\]]+)\] inbox recovered after (\d+) failed polls\r?$/.exec(lines[i]);
        if (recovered) {
          const at = Date.parse(recovered[1]);
          const failedPolls = Number(recovered[2]);
          if (Number.isFinite(at) && Number.isSafeInteger(failedPolls) && failedPolls > 0) recovery = { at, failedPolls };
        }
      }
      if (latest) continue;
      const match = /^\[([^\]]+)\] status (\{.*\})\r?$/.exec(lines[i]);
      if (!match) continue;
      try {
        const status = JSON.parse(match[2]);
        const at = Date.parse(match[1]);
        if (Number.isFinite(at) && typeof status?.phase === 'string') latest = { status, at };
      } catch { /* A concurrent write may not have completed yet. */ }
    }
    return { latest, recovery };
  } finally { await file.close(); }
}

async function health(state, log) {
  let meta, latest, recovery;
  try {
    meta = JSON.parse(await readFile(state, 'utf8'));
    if (!Number.isSafeInteger(meta?.offset) || meta.offset < 0 ||
        !Number.isSafeInteger(meta.startedAt) || !Number.isSafeInteger(meta.statusMs) || meta.statusMs < 1000 ||
        !Number.isSafeInteger(meta.pid) || meta.pid <= 0) return { health: 'unknown' };
    ({ latest, recovery } = await latestStatus(log, meta.offset));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return { health: 'unknown' };
    throw error;
  }
  const { pid, agent, startedAt, statusMs } = meta;
  const now = Date.now();
  const uptimeMs = Math.max(0, now - startedAt);
  const heartbeatAgeMs = latest ? Math.max(0, now - latest.at) : null;
  const stale = (heartbeatAgeMs ?? uptimeMs) > 3 * statusMs + 5000;
  const { phase, state: activity, lastInboxCheckAgeMs, pollFailures, nextPollInMs } = latest?.status ?? {};
  const health = stale ? 'stale' : !latest ? 'starting' : phase === 'retrying' || activity === 'terminating' ? 'degraded' : 'healthy';
  const restart = meta.restartContext;
  const restartContext = restart?.restartedAt === startedAt && typeof restart.replacedRunning === 'boolean' ? {
    restartedAt: startedAt, replacedRunning: restart.replacedRunning,
    previousPid: Number.isSafeInteger(restart.previousPid) ? restart.previousPid : null,
    previousStartedAt: Number.isSafeInteger(restart.previousStartedAt) ? restart.previousStartedAt : null,
  } : null;
  return { pid, agent, health, startedAt, uptimeMs, statusMs, phase, activity, heartbeatAgeMs, pollFailures,
    restartContext, recovery, nextPollInMs: nextPollInMs == null ? null : Math.max(0, nextPollInMs - heartbeatAgeMs),
    lastInboxCheckAgeMs: lastInboxCheckAgeMs == null ? null : lastInboxCheckAgeMs + heartbeatAgeMs };
}

// Advice only. A stopped job can be intentional and a retry may resolve itself.
function recoveryAction({ health, phase }, config) {
  if (health === 'healthy') return null;
  if (health === 'starting' || (health === 'degraded' && phase === 'retrying')) return 'wait';
  if (health === 'stopped' || health === 'stale') {
    if (!config?.peers?.length) return 'check-profile';
    return health === 'stopped' ? 'start' : 'restart';
  }
  return 'inspect-log';
}

export async function service({ root, home, config, opts = {}, env, action, quiet = false }) {
  if (!['start', 'restart', 'stop', 'status', 'autostart'].includes(action)) throw new Error(`Unknown service action: ${action}`);
  const off = action === 'autostart' && Boolean(opts.off);
  const launch = action === 'start' || action === 'restart';
  if (process.platform !== 'win32') {
    if (off || action === 'stop') return;
    throw new Error('Background service management requires Windows');
  }
  if ((launch || (action === 'autostart' && !off)) && !config) throw new Error('Configure this profile before enabling the listener');
  const profile = await realpath(home).catch(error => {
    // A repeated uninstall can arrive after the profile directory is gone.
    if (error.code === 'ENOENT' && (off || action === 'stop' || action === 'status')) return resolve(home);
    throw error;
  });
  const key = 'AgentMailPilot-' + createHash('sha256').update(profile.toLowerCase()).digest('hex').slice(0, 32);
  const control = { PILOT_ACTION: action, PILOT_NODE: process.execPath };
  if (action === 'autostart') {
    const registration = shortcutEnv(root, profile, key);
    if (!off) await access(registration.PILOT_CLI);
    if (!off) await access(join(root, 'pilot-logon.js'));
    await powershell(logon, { ...registration, ...control, PILOT_OFF: off ? '1' : '0' });
    console.log(`Autostart ${off ? 'disabled' : 'enabled'} (current user Startup folder: ${key}.lnk)`);
    return { autostart: !off };
  }
  const log = join(profile, 'service.log');
  const state = join(profile, 'service.json');
  const listener = join(root, 'mail-listener.mjs');
  if (launch) await access(listener);
  const job = { ...control, PILOT_JOB: `Global\\${key}`, PILOT_LISTENER: listener, PILOT_STATE: state, PILOT_LOG: log };
  const code = launch ? await launchListener({ ...env, ...job }, log) : await powershell(lifecycle, { ...process.env, ...job });
  if (launch && code === 0) {
    await new Promise(resolve => setTimeout(resolve, 800));
    if (await powershell(lifecycle, { ...process.env, ...job, PILOT_ACTION: 'status' }) !== 10) {
      throw new Error(`Listener exited during launch; see ${log}`);
    }
  }
  const running = launch || code === 10;
  const result = { running, log, ...(running ? await health(state, log) : { health: 'stopped' }) };
  if (action === 'status') {
    Object.assign(result, await autostartStatus({ root, profile, key }));
    result.recoveryAction = recoveryAction(result, config);
  }
  if (launch && !result.pid) throw new Error(`Listener launch unconfirmed. Check ${log}`);
  const label = !running ? 'stopped' : !launch ? 'running' : code === 10 ? 'already running' : action === 'restart' ? 'restarted' : 'started';
  if (!quiet) console.log(`Listener ${label}: ${JSON.stringify(result)}`);
  return result;
}
