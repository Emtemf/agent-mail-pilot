import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const pilot = fileURLToPath(new URL('./pilot.mjs', import.meta.url));
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'pilot controls-')));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(AGENTCOMM_|PILOT_|LOCALAPPDATA$|GIT_)/i.test(key)));
  Object.assign(env, { LOCALAPPDATA: root, GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'gitconfig') });
  const options = { cwd: root, env, timeout: 30000, windowsHide: true };
  const run = (...args) => exec(process.execPath, [pilot, ...args], options);
  const file = name => join(root, '.agent-mail-pilot', 'spaces', name, 'config.json');
  t.after(async () => {
    if (process.platform === 'win32') await run('stop', '--all');
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
  });
  for (const name of ['a', 'b']) {
    const repo = join(root, `${name}.git`);
    const workspace = join(root, name);
    await mkdir(workspace);
    await exec('git', ['init', '--bare', repo], options);
    await run('init', '--space', name, '--workspace', workspace, '--agent', 'local', '--peers', `peer,${name}only`,
      '--backend', `git+${pathToFileURL(repo).href}`, '--runner', 'codex', '--runner-bin', process.execPath);
  }
  return { run, root, file, options };
}

test('an ambiguous directory, unknown member or stale home never selects another space', async t => {
  const { run, root, file, options } = await fixture(t);
  const send = ['send', '--peer', 'bonly', '--text', 'not for a'];
  await assert.rejects(run(...send), /No unique space/);
  await assert.rejects(run(...send, '--all'), /Unknown option/);
  await assert.rejects(run('status', '--space', 'a', '--all'), /Do not combine/);
  await assert.rejects(run('status', '--space', 'a', '--home', root), /not both/);
  await assert.rejects(run('status', '--space', '../a'), /Invalid --space/);
  await assert.rejects(run('status', '--space', 'missing'), /No configuration/);
  options.cwd = join(root, 'a');
  await assert.rejects(run(...send), /approved|approval/i);
  await run('projects', '--space', 'b', '--add', 'shared', '--workspace', options.cwd);
  await assert.rejects(run(...send), /No unique space/);
  await assert.rejects(run('projects', '--space', 'b', '--add', 'private', '--workspace', root), /Pilot state/);
  await run('projects', '--space', 'b', '--remove', 'shared');
  const a = JSON.parse(await readFile(file('a'), 'utf8'));
  await assert.rejects(run('init', '--space', 'c', '--workspace', options.cwd, '--agent', a.agent, '--peers', 'peer', '--backend', a.backend + '?branch=agentcomm'), /already configured in --space a/);
  await rename(file('a'), join(file('a'), '..', 'config.removed-1.json'));
  await assert.rejects(run(...send), /No unique space/);
  await assert.rejects(run('init', '--space', 'a'), /Archived space/);
  assert.doesNotMatch((await run('spaces')).stdout, /^a\t/m);
});

test('the tool repository is never a mailbox, even with saved consent or a different branch', async t => {
  const { run, file } = await fixture(t);
  const config = JSON.parse(await readFile(file('a'), 'utf8'));
  config.backend = 'git+https://github.com/Emtemf/agent-mail-pilot.git';
  const probe = () => run('probe', '--space', 'a', '--peer', 'peer');
  await writeFile(file('a'), JSON.stringify(config));
  await assert.rejects(probe(), /Backend changed/);
  delete config.confirmedBackend;
  await writeFile(file('a'), JSON.stringify(config));
  await assert.rejects(probe(), /public Pilot repository/);
  config.confirmedBackend = config.backend;
  await writeFile(file('a'), JSON.stringify(config));
  await assert.rejects(probe(), /public Pilot repository/);
  await assert.rejects(run('join', '--space', 'a', '--backend', config.backend), /public Pilot repository/);
  for (const uri of ['git+ssh://git@github.com/EMTEMF/Agent-Mail-Pilot?branch=team',
    'git+https://github.com/Emtemf/agent-mail-pilot.git/?channel=private']) {
    await assert.rejects(run('init', '--space', 'other', '--backend', uri), /public Pilot repository/);
  }
  await run('instructions', '--off', '--space', 'a');
});

test('Windows bulk lifecycle keeps jobs distinct and reports partial failures', { skip: process.platform !== 'win32', timeout: 100000 }, async t => {
  const { run, file } = await fixture(t);
  const pid = async name => JSON.parse((await run('status', '--space', name)).stdout.match(/\{"running":true,.*\}/)[0]).pid;
  await run('start', '--all');
  const a = await pid('a'), b = await pid('b');
  assert.notEqual(a, b);
  await run('stop', '--space', 'a');
  assert.equal(await pid('b'), b);
  assert.match((await run('status', '--space', 'a')).stdout, /Listener stopped/);
  await run('restart', '--all');
  assert.notEqual(await pid('b'), b);
  await writeFile(file('a'), '{');
  await assert.rejects(run('status', '--all'), { stdout: /\[b\] status[\s\S]*Listener running/, stderr: /failed for: a/ });
  await run('stop', '--all');
  assert.match((await run('status', '--space', 'b')).stdout, /Listener stopped/);
});
