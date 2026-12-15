import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { configureProjects, doctor, init } from './pilot-setup.mjs';

async function profile(t) {
  const root = await mkdtemp(join(tmpdir(), 'pilot setup-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const home = join(root, 'profile');
  const workspace = join(root, 'work');
  const pkg = join(home, 'tools/node_modules/@yonidavidson/agentcomm');
  const cli = join(pkg, 'dist/cli.js');
  await mkdir(dirname(cli), { recursive: true });
  await mkdir(workspace);
  await writeFile(join(pkg, 'package.json'), JSON.stringify({ name: '@yonidavidson/agentcomm', version: '0.21.1' }));
  await writeFile(join(pkg, 'dist/index.js'), 'exports.commands = ["--help"];');
  await writeFile(cli, 'if (!require("./index.js").commands.includes(process.argv[2])) process.exit(1);');
  const env = {
    PATH: process.env.PATH, HOME: root, USERPROFILE: root, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(root, 'unused'), GIT_ALLOW_PROTOCOL: 'file',
    GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@localhost', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@localhost',
  };
  if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
  const opts = { agent: 'local', peers: 'first, second', workspace, runner: 'codex', runnerBin: process.execPath };
  opts.backend = 'git+' + pathToFileURL(join(root, 'mail.git')).href;
  return { root, home, opts, env, cli };
}

test('failed reconfiguration preserves the complete profile, including write policy and the pinned CLI', async t => {
  const ctx = await profile(t);
  const file = join(ctx.home, 'config.json');
  const config = await init(ctx);
  assert.equal(config.cli, ctx.cli);
  assert.deepEqual(config.peers, ['first', 'second']);
  assert.equal(config.allowWrite, false);
  for (const patch of [
    { backend: undefined },
    { peers: 'local' }, { peers: 'first,,second' }, { peers: ['First', 'first'] }, { agent: '../local' },
    { workspace: ctx.cli }, { allowWrite: 'yes' }, { runner: 'unknown' }, { runnerBin: ctx.root },
    { runner: 'omp', ompCli: join(ctx.root, 'missing.js') }, { proxy: 'http://name:pass@localhost' },
    { backend: 'git+https://example.org/mail?branch=../bad' }, { backend: 'git+https://example.org/mail?token=private' },
  ]) await assert.rejects(init({ ...ctx, opts: { ...ctx.opts, ...patch } }));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), config);
  const next = await init({ ...ctx, opts: { ...ctx.opts, peers: ['other'], allowWrite: true, cli: ctx.cli } });
  assert.equal(next.allowWrite, true);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), next);
  assert.deepEqual((await readdir(ctx.home)).sort(), ['config.json', 'tools']);
});

test('doctor checks the installed package and configured runner rather than finding replacements', async t => {
  const ctx = await profile(t);
  const config = await init(ctx);
  await assert.rejects(doctor({ ...ctx, config: { ...config, binary: join(ctx.root, 'gone') } }), /runner-bin/);
  await assert.rejects(doctor({ ...ctx, config: { ...config, allowWrite: 'false' } }), /allowWrite/);
  await writeFile(join(dirname(config.cli), '../package.json'), JSON.stringify({ name: '@yonidavidson/agentcomm', version: '0.21.2' }));
  await assert.rejects(doctor({ ...ctx, config }), /0\.21\.1/);
  await assert.rejects(init({ ...ctx, opts: { ...ctx.opts, cli: ctx.cli } }), /0\.21\.1/);
});

test('project approval rejects ambiguous edits, path aliases and invalid directories without replacing approvals', async t => {
  const ctx = await profile(t);
  const workspace = ctx.opts.workspace;
  const config = { projects: { Docs: await realpath(workspace) } };
  for (const change of [
    { add: '../outside', workspace }, { add: 'C:\\work', workspace }, { add: '__proto__', workspace },
    { add: 'Docs', workspace: ctx.root }, { add: 'new', remove: 'Docs', workspace }, { remove: 'Docs', workspace },
    { add: 'new' }, { add: 'new', workspace: '  ' }, { add: 'new', workspace: ctx.cli },
    { add: 'new', workspace: join(ctx.root, 'missing') }, { remove: 'constructor' },
  ]) assert.throws(() => configureProjects(config, change));
  assert.deepEqual(config.projects, { Docs: await realpath(workspace) });
});

test('approval pins the target directory and doctor detects a redirected project before contacting Git', async t => {
  const ctx = await profile(t);
  const config = await init(ctx);
  const target = join(ctx.root, 'approved');
  const link = join(ctx.root, 'alias');
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  await mkdir(target);
  await symlink(target, link, type);
  configureProjects(config, { add: 'reports', workspace: link });
  assert.equal(config.projects.reports, await realpath(target));
  for (const projects of [null, [], { '../bad': target }, { qa: target, QA: target }, { qa: ctx.cli }, { qa: link }]) {
    await assert.rejects(doctor({ ...ctx, config: { ...config, projects } }), /project/i);
  }
  await rename(target, join(ctx.root, 'moved'));
  await symlink(ctx.opts.workspace, target, type);
  await assert.rejects(doctor({ ...ctx, config }), /canonical directory/);
});

test('doctor dry-runs first and subsequent deliveries without updating refs or implicitly running a model', async t => {
  const ctx = await profile(t);
  const repo = join(ctx.root, 'test.git');
  await mkdir(repo);
  const git = (...args) => execFileSync('git', args, { cwd: repo, env: ctx.env, encoding: 'utf8', input: '' }).trim();
  git('init', '--bare', '--quiet', '--template=');
  ctx.opts.backend = `git+${pathToFileURL(repo).href}?channel=qa&branch=custom/mail`;
  const config = await init(ctx);
  // Node handles --version, but cannot complete a Codex turn. The opt-in must be explicit.
  await doctor({ ...ctx, config, opts: { model: 'false' } });
  assert.equal(git('for-each-ref'), '');
  const tip = git('commit-tree', git('mktree'), '-m', 'seed');
  git('update-ref', 'refs/heads/custom/mail', tip);
  const before = git('for-each-ref');
  await doctor({ ...ctx, config, opts: {} });
  await assert.rejects(doctor({ ...ctx, config, opts: { model: true } }), /model probe/);
  assert.equal(git('for-each-ref'), before);
  assert.deepEqual((await readdir(ctx.home)).sort(), ['config.json', 'tools']);
  await rm(repo, { recursive: true, force: true });
  await assert.rejects(doctor({ ...ctx, config, opts: {} }), /Git read/);
  assert.deepEqual((await readdir(ctx.home)).sort(), ['config.json', 'tools']);
});
