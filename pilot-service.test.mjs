import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { autostartStatus, service } from './pilot-service.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('hidden Windows sign-in preserves profile paths and propagates startup errors',
  { skip: process.platform !== 'win32' }, async t => {
    const home = await mkdtemp(join(tmpdir(), "pilot user's [sign in] "));
    t.after(() => rm(home, { recursive: true, force: true }));
    const entry = join(home, 'pilot.mjs');
    await writeFile(entry, `import { writeFileSync } from 'node:fs';
      writeFileSync(new URL('argv', import.meta.url), JSON.stringify(process.argv.slice(2)));
      process.exitCode = 17;`);
    const host = join(process.env.SystemRoot, 'System32', 'wscript.exe');
    await assert.rejects(promisify(execFile)(host, ['//B', '//NoLogo', join(import.meta.dirname, 'pilot-logon.js'),
      process.execPath, entry, home], { windowsHide: true, timeout: 10000 }), { code: 17 });
    assert.deepEqual(JSON.parse(await readFile(join(home, 'argv'), 'utf8')), ['start', '--home', home]);
  });

test('status distinguishes silent, outdated and unrelated shortcuts without changing them',
  { skip: process.platform !== 'win32' }, async t => {
    // Use a private directory, never register anything in the real Startup folder.
    const root = await mkdtemp(join(tmpdir(), "pilot user's [shortcut] "));
    t.after(() => rm(root, { recursive: true, force: true }));
    const key = 'AgentMailPilot-fixture';
    const link = join(root, key + '.lnk');
    const cli = join(root, 'pilot.mjs');
    const launcher = join(root, 'pilot-logon.js');
    await writeFile(cli, 'throw new Error("unexpected launch");');
    await writeFile(launcher, 'WScript.Quit(17);');
    const inspect = () => autostartStatus({ root, profile: root, key, startup: root });
    assert.deepEqual(await inspect(), { autostart: false, autostartMode: 'off' });
    await assert.rejects(stat(link), { code: 'ENOENT' });

    const host = join(process.env.SystemRoot, 'System32', 'wscript.exe');
    const exe = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const save = async (description, target, args) => {
      await promisify(execFile)(exe, ['-NoProfile', '-NonInteractive', '-Command', `
        $ErrorActionPreference = 'Stop'
        $s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:LINK_FILE)
        $s.Description = $env:LINK_DESCRIPTION
        $s.TargetPath = $env:LINK_TARGET
        $s.Arguments = $env:LINK_ARGS
        $s.Save()`], { windowsHide: true, env: { ...process.env, LINK_FILE: link,
          LINK_DESCRIPTION: description, LINK_TARGET: target, LINK_ARGS: args } });
    };
    const check = async (autostart, autostartMode) => {
      const before = await readFile(link);
      const { mtimeMs } = await stat(link);
      assert.deepEqual(await inspect(), { autostart, autostartMode });
      assert.deepEqual(await readFile(link), before);
      assert.equal((await stat(link)).mtimeMs, mtimeMs);
    };
    const args = `//B //NoLogo "${launcher}" "${process.execPath}" "${cli}" "${root}"`;
    await save('another application', host, args);
    await check(false, 'conflict');
    await save(key, process.execPath, `"${cli}" start --home "${root}"`);
    await check(true, 'needs-update');
    await save(key, host, args + ' wrong-profile');
    await check(true, 'needs-update');
    await save(key, host, args);
    await check(true, 'silent');
    await rm(launcher);
    await check(true, 'needs-update');
  });

test('status of a missing profile leaves it absent', { skip: process.platform !== 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'pilot-unconfigured-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const status = await service({ action: 'status', root, home: join(root, 'missing') });
  assert.equal(status.running, false);
  assert.equal(status.health, 'stopped');
  assert.equal(status.recoveryAction, 'check-profile');
  assert.equal(status.autostart, false);
  assert.equal(status.autostartMode, 'off');
  assert.deepEqual(await readdir(root), []);
});

// No mailbox, runner, network access or logon registration. The middle
// process exits before stop so a simple recursive PID walk would miss its child.
const fixture = `
import { appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
const middle = spawn(process.execPath, ['-e',
  "const p = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {detached: true, windowsHide: true, stdio: 'ignore'}); console.log(p.pid); p.unref()"], {stdio: ['ignore', 'pipe', 'inherit']});
let pid = '';
middle.stdout.on('data', s => { pid += s; });
middle.on('close', () => {
  appendFileSync(join(import.meta.dirname, 'launches'), JSON.stringify([process.pid, Number(pid)]) + '\\n');
  const at = process.env.STALE ? new Date(0) : new Date();
  console.log('[' + at.toISOString() + '] status {"phase":"idle","lastInboxCheckAgeMs":42}');
});
setInterval(() => {}, 1000);
`;

function alive(pid) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  try { return process.kill(pid, 0); }
  catch (error) { if (error.code === 'ESRCH') return false; throw error; }
}

test('profile owns one listener and stops orphaned descendants without trusting PID files',
  { skip: process.platform !== 'win32' }, async t => {
    const home = await mkdtemp(join(tmpdir(), "pilot user's [profile] "));
    const env = { ...process.env, AGENTCOMM_AGENT: 'fixture', AGENTCOMM_STATUS_MS: '30000', STALE: '' };
    const run = action => service({ action, home, root: home, config: { agent: 'fixture', peers: ['peer'] }, env });
    t.after(async () => {
      await run('stop');
      await rm(home, { recursive: true, force: true, maxRetries: 5 });
    });
    await writeFile(join(home, 'mail-listener.mjs'), fixture);
    const launches = async count => {
      const deadline = Date.now() + 5000;
      do {
        const text = await readFile(join(home, 'launches'), 'utf8').catch(error => {
          if (error.code !== 'ENOENT') throw error;
          return '';
        });
        if (text.trim().split('\n').filter(Boolean).length >= count) return text.trim().split('\n').map(line => JSON.parse(line));
        await delay(50);
      } while (Date.now() < deadline);
      assert.fail(await readFile(join(home, 'service.log'), 'utf8'));
    };
    const start = async () => {
      const script = `import {service} from ${JSON.stringify(new URL('./pilot-service.mjs', import.meta.url).href)};
        const home = process.argv[1];
        await service({action:'start',home,root:home,config:{agent:'fixture'},env:process.env});`;
      const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script, home], { env, timeout: 20000 });
      return JSON.parse(stdout.slice(stdout.indexOf('{')));
    };
    const [a, b] = await Promise.all([start(), start()]);
    assert.ok(a.pid > 0);
    assert.equal(a.pid, b.pid);
    const first = await launches(1);
    assert.equal(first.length, 1);
    assert.equal(first[0][0], a.pid);
    assert.ok(first[0].every(alive));
    const state = join(home, 'service.json');
    const log = join(home, 'service.log');
    const before = await readFile(state);
    const recovered = new Date();
    await appendFile(log, `[${recovered.toISOString()}] inbox recovered after 3 failed polls\r\n` +
      `[${new Date().toISOString()}] status {"phase":"idle","lastInboxCheckAgeMs":42,"pollFailures":0}\n`);
    const originalLog = await readFile(log);
    const status = await run('status');
    assert.equal(status.pid, a.pid);
    assert.equal(status.health, 'healthy');
    assert.ok(status.lastInboxCheckAgeMs >= 42);
    assert.equal(status.autostartMode, 'off');
    assert.equal(status.startedAt, JSON.parse(before).startedAt);
    assert.equal(status.statusMs, 30000);
    assert.ok(status.uptimeMs >= status.heartbeatAgeMs);
    assert.equal(status.restartContext, null);
    assert.equal(status.recoveryAction, null);
    assert.deepEqual(status.recovery, { at: recovered.getTime(), failedPolls: 3 });
    assert.deepEqual(await readFile(state), before);
    assert.deepEqual(await readFile(log), originalLog);
    await appendFile(log, `[${new Date().toISOString()}] status {"phase":"retrying","pollFailures":2,"nextPollInMs":30000}\n`);
    const retry = await run('status');
    assert.equal(retry.health, 'degraded');
    assert.equal(retry.recoveryAction, 'wait');
    assert.equal(retry.pollFailures, 2);
    assert.equal(retry.nextPollInMs, Math.max(0, 30000 - retry.heartbeatAgeMs));
    assert.deepEqual(retry.recovery, status.recovery);
    env.STALE = '1';
    await run('restart');
    const [, second] = await launches(2);
    assert.ok(first[0].every(pid => !alive(pid)));
    assert.ok(second.every(alive));
    const stale = await run('status');
    assert.equal(stale.health, 'stale');
    assert.equal(stale.recoveryAction, 'restart');
    assert.deepEqual(stale.restartContext, { previousPid: a.pid, previousStartedAt: status.startedAt,
      restartedAt: stale.startedAt, replacedRunning: true });
    assert.equal(stale.recovery, null);
    assert.ok(second.every(alive));
    await writeFile(join(home, 'service.json'), JSON.stringify({ pid: process.pid }));
    assert.equal((await run('status')).health, 'unknown');
    await run('stop');
    assert.ok(second.every(pid => !alive(pid)));
    assert.equal((await run('stop')).running, false);
    await writeFile(state, before);
    const stopped = await run('status');
    assert.equal(stopped.health, 'stopped');
    assert.equal(stopped.recoveryAction, 'start');
    assert.equal(stopped.running, false);
    assert.equal(stopped.pid, undefined);
    assert.deepEqual(await readFile(state), before);
  });
