import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, rm, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
const exec = promisify(execFile);
for (const [runner, original] of [['omp',undefined], ['claude',''], ['codex','My original instructions\r\n']]) {
  test(`project guidance preserves ${runner} workspace contents`, async t => {
    const home = await mkdtemp(join(tmpdir(), 'pilot profile '));
    t.after(() => rm(home,{recursive:true,force:true}));
    const workspace = join(home,'sample project');
    await mkdir(workspace);
    const file = join(workspace, runner === 'claude' ? 'CLAUDE.md' : 'AGENTS.md');
    if (original !== undefined) await writeFile(file,original);
    await writeFile(join(home,'config.json'),JSON.stringify({runner,workspace,agent:'local',peers:['other']}));
    const run = (...args) => exec(process.execPath,[pilot,'instructions','--home',home,...args]);
    await run();
    const managed = await readFile(file,'utf8');
    assert.match(managed,/watch .*--thread/);
    assert.match(managed,/peers .*current approvals/);
    assert.doesNotMatch(managed,/Approved peers: other/);
    await run();
    assert.equal(await readFile(file,'utf8'),managed);
    const extra = original ? 'Later user edits' : '';
    if (extra) await appendFile(file,extra);
    await run('--off');
    if (original === undefined) await assert.rejects(readFile(file),{code:'ENOENT'});
    else assert.equal(await readFile(file,'utf8'),original + extra);
  });
}

test('join reuses a listener, preserves approvals and pauses without peers', {skip: process.platform !== 'win32', timeout: 90000}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pilot join '));
  const home = join(dir, 'profile');
  const repo = join(dir, 'bus.git');
  const run = (...args) => exec(process.execPath, [pilot, ...args, '--home', home], {timeout: 30000});
  const saved = async () => JSON.parse(await readFile(join(home,'config.json'),'utf8'));
  t.after(async () => {
    if (await saved().catch(() => false)) await run('stop');
    await rm(dir,{recursive:true,force:true,maxRetries:5});
  });
  await exec('git',['init','--bare',repo]);
  const args = ['join','--agent','alice','--peers','bob','--runner','codex','--runner-bin',process.execPath,'--workspace',dir,'--backend','git+'+pathToFileURL(repo).href];
  const pid = async () => JSON.parse((await run(...args)).stdout.match(/\{"running":true,.*\}/)[0]).pid;
  const first = await pid();
  assert.ok(first > 0);
  const original = await saved();
  assert.ok(Date.parse(original.chatSince));
  assert.equal(await pid(),first);
  await assert.rejects(run('join','--agent','other'),/differs/);
  await assert.rejects(run('peers','--add','carol'),/Stop the listener/);
  assert.deepEqual(await saved(),original);
  await run('stop');
  await run('peers','--remove','bob');
  await assert.rejects(run('start'),/Paused/);
  await run('peers','--add','carol');
  await run('chat','--off');
  assert.deepEqual((await saved()).peers,['carol']);
  assert.equal((await saved()).chatSince,undefined);
  await run('chat');
  assert.ok(Date.parse((await saved()).chatSince));
  await run('leave');
  await assert.rejects(saved(),{code:'ENOENT'});
});
