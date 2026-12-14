import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, rm, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
    assert.ok(managed.includes('Approved peers: other'));
    await run();
    assert.equal(await readFile(file,'utf8'),managed);
    const extra = original ? 'Later user edits' : '';
    if (extra) await appendFile(file,extra);
    await run('--off');
    if (original === undefined) await assert.rejects(readFile(file),{code:'ENOENT'});
    else assert.equal(await readFile(file,'utf8'),original + extra);
  });
}
