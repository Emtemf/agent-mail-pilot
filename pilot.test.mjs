import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, readFile, rm, appendFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
const exec = promisify(execFile);

test('dedicated Clowder test rejects missing binaries instead of reporting a skipped run as success', async t => {
  const home = await mkdtemp(join(tmpdir(), 'pilot test '));
  t.after(() => rm(home, { recursive: true, force: true }));
  const run = (...args) => exec(process.execPath, [pilot, 'test', '--home', home, ...args], {
    windowsHide: true, env: { ...process.env, CLOWDER_E2E_BIN: '', CLOWDER_BIN: process.execPath },
  });
  await assert.rejects(run('--runner', 'clowder'), /existing Clowder binary/);
  await assert.rejects(run('--runner', 'clowder', '--runner-bin', join(home, 'missing')), /existing Clowder binary/);
  await assert.rejects(run('--runner-bin', process.execPath), /requires --runner clowder/);
  await assert.rejects(run('--runner', 'other'), /Only --runner clowder/);
});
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
    assert.match(managed,/probe .*--peer/);
    assert.match(managed,/--project ALIAS .*recipient/);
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

test('project approvals are local, leave the default profile intact and can be revoked after deletion', async t => {
  const home = await mkdtemp(join(tmpdir(), 'pilot projects '));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(home, 'config.json');
  const workspace = join(home, 'default');
  const project = join(home, 'private directory');
  await mkdir(workspace);
  await mkdir(project);
  const original = { workspace, agent: 'alice', peers: [], runner: 'codex', allowWrite: false, chatSince: '2026-01-01T00:00:00Z' };
  const saved = () => readFile(file, 'utf8').then(JSON.parse);
  await writeFile(file, JSON.stringify(original));
  const run = (...args) => exec(process.execPath, [pilot, 'projects', '--home', home, ...args], { cwd: home });
  await run('--add', 'Sales_2', '--workspace', 'private directory');
  const expected = { ...original, projects: { Sales_2: await realpath(project) } };
  assert.deepEqual(await saved(), expected);
  const { stdout } = await run();
  assert.match(stdout, /Sales_2/);
  assert.doesNotMatch(stdout, /private directory/);
  await assert.rejects(run('--add', 'sales_2', '--workspace', workspace), /already exists/);
  await assert.rejects(run('--remove', 'sales_2'), /exact name/);
  await assert.rejects(run('--workspace', workspace), /projects --add/);
  assert.deepEqual(await saved(), expected);
  await rm(project, { recursive: true });
  await run('--remove', 'Sales_2');
  assert.deepEqual(await saved(), { ...original, projects: {} });
});

test('changing a stopped space model preserves approvals and isolates runtime settings from other spaces', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pilot model '));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const env = { ...process.env, LOCALAPPDATA: root, AGENTCOMM_CODEX_MODEL: 'ambient', HTTP_PROXY: 'ambient' };
  const cli = join(root, 'publish.cjs');
  await writeFile(cli, `
    const { AGENTCOMM_AGENT: name, AGENTCOMM_CODEX_MODEL: model, HTTP_PROXY: proxy } = process.env;
    if (process.argv.at(-1) !== [model || 'default', proxy].join(',')) process.exit(1);
    console.log(JSON.stringify({ name, status: process.argv.at(-1) }));
  `);
  const original = { workspace: root, agent: 'alice', peers: ['bob'], projects: { qa: root }, runner: 'codex',
    cli, backend: 'git+' + pathToFileURL(join(root, 'unused.git')).href, allowWrite: false, proxy: 'http://127.0.0.1:7890' };
  const directory = space => join(root, '.agent-mail-pilot', 'spaces', space);
  const file = space => join(directory(space), 'config.json');
  const saved = async space => JSON.parse(await readFile(file(space), 'utf8'));
  const run = (space, action, ...args) => exec(process.execPath, [pilot, action, '--space', space, ...args], { env });
  for (const space of ['first', 'second']) {
    await mkdir(directory(space), { recursive: true });
    await writeFile(file(space), JSON.stringify(original));
  }
  const publish = async (space, model) => {
    const description = `${model},${original.proxy}`;
    const { stdout } = await run(space, 'publish', '--description', description);
    assert.equal(JSON.parse(stdout).status, description);
  };
  await run('first', 'model', '--codex-model', 'gpt-5.1-codex');
  await publish('first', 'gpt-5.1-codex');
  await publish('second', 'default');
  await assert.rejects(run('first', 'model', '--codex-model', 'invalid id'), /--codex-model/);
  await assert.rejects(run('first', 'model', '--codex-model', 'other', '--off'), /--codex-model/);
  assert.deepEqual(await saved('first'), { ...original, codexModel: 'gpt-5.1-codex' });
  assert.deepEqual(await saved('second'), original);
  await run('first', 'model', '--off');
  await publish('first', 'default');
  assert.deepEqual(await saved('first'), original);
  await writeFile(file('first'), JSON.stringify({ ...original, codexModel: 'invalid id' }));
  await assert.rejects(run('first', 'start'), /--codex-model/);
  await run('first', 'model', '--codex-model', 'repaired');
  await publish('first', 'repaired');
});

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
  await assert.rejects(run('model','--codex-model','gpt-5.1'),/Stop the listener/);
  await assert.rejects(run('join','--codex-model','gpt-5.1'),/Stop the listener/);
  await assert.rejects(run('peers','--add','carol'),/Stop the listener/);
  await assert.rejects(run('projects'),/Stop the listener/);
  await assert.rejects(run('projects','--add','reports','--workspace',dir),/Stop the listener/);
  assert.deepEqual(await saved(),original);
  await run('stop');
  await run('join','--codex-model','gpt-5.1');
  assert.deepEqual(await saved(), { ...original, codexModel: 'gpt-5.1' });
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
