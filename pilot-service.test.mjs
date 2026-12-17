import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { service } from './pilot-service.mjs';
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
    const run = action => service({ action, home, root: home, config: { agent: 'fixture' }, env });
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
    const status = await run('status');
    assert.equal(status.pid, a.pid);
    assert.equal(status.health, 'healthy');
    assert.ok(status.lastInboxCheckAgeMs >= 42);
    env.STALE = '1';
    await run('restart');
    const [, second] = await launches(2);
    assert.ok(first[0].every(pid => !alive(pid)));
    assert.ok(second.every(alive));
    assert.equal((await run('status')).health, 'stale');
    await writeFile(join(home, 'service.json'), JSON.stringify({ pid: process.pid }));
    assert.equal((await run('status')).health, 'unknown');
    await run('stop');
    assert.ok(second.every(pid => !alive(pid)));
    assert.equal((await run('stop')).running, false);
    assert.equal((await run('status')).health, 'stopped');
  });
