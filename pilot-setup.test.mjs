import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkVersion, configureProjects, doctor, init, runnerPermissions } from './pilot-setup.mjs';

test('Clowder member permissions are independent of the Pilot write flag', () => {
  for (const allowWrite of [false, true]) {
    assert.equal(runnerPermissions('clowder', allowWrite), 'member permissions managed by Clowder');
  }
  assert.equal(runnerPermissions('codex', false), 'read-only');
});

test('checkVersion accepts clowder dev builds and rejects unknown versions', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pilot version-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const options = { cwd: root, env: { PATH: process.env.PATH } };
  await checkVersion('clowder', process.execPath, ['-e', 'process.stdout.write("clowder dev (windows/amd64)\\n")', '--'], options);
  await checkVersion('clowder', process.execPath, ['-e', 'process.stdout.write("clowder v2.1.2\\n")', '--'], options);
  await assert.rejects(checkVersion('codex', process.execPath, ['-e', 'process.stdout.write("dev\\n")', '--'], options), /Could not determine codex version/);
});
import { gitHint, networkEnv } from './git-network.mjs';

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

test('an explicit proxy replaces all inherited variants without disabling Git configuration or credentials', () => {
  const env = Object.freeze({ GIT_TERMINAL_PROMPT: '1', Gcm_Interactive: 'Always', GIT_DIR: 'foreign',
    GIT_INDEX_FILE: 'foreign', Git_Work_Tree: 'foreign', GIT_CONFIG_SYSTEM: 'system', GIT_CONFIG_GLOBAL: 'global',
    http_proxy: 'old', Https_Proxy: 'old', ALL_PROXY: 'old', no_proxy: '*', GIT_SSL_CAINFO: 'trust-store' });
  const proxy = 'http://127.0.0.1:7890';
  const actual = networkEnv(env, proxy);
  assert.deepEqual(actual, { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never', GIT_CONFIG_SYSTEM: 'system',
    GIT_CONFIG_GLOBAL: 'global', GIT_SSL_CAINFO: 'trust-store', HTTP_PROXY: proxy, HTTPS_PROXY: proxy,
    http_proxy: proxy, https_proxy: proxy, NO_PROXY: 'localhost,127.0.0.1', no_proxy: 'localhost,127.0.0.1' });
  const inherited = networkEnv(env);
  assert.equal(inherited.http_proxy, 'old');
  assert.equal(inherited.no_proxy, '*');
  assert.equal(inherited.GIT_DIR, undefined);
});

test('Git diagnostics give specific remedies without printing untrusted child output', () => {
  const privateData = 'https://user:SECRET@host.invalid/repo?token=PRIVATE\nAuthorization: Bearer TOKEN';
  for (const [reason, remedy] of [
    ['schannel: failed to initialize security context', /OpenSSL.*verification enabled/],
    ['SSL certificate problem', /trusted CA/], ['Failed to connect to proxy', /proxy address/],
    ['Authentication failed', /Credential Manager/], ['protected branch hook declined', /branch protection/],
    ['Could not resolve host', /DNS/], ['Connection timed out', /firewall/], ['unknown', /doctor/],
  ]) {
    const hint = gitHint({ message: privateData, stderr: Buffer.from(`${reason} ${privateData}`) });
    assert.match(hint, remedy);
    assert.doesNotMatch(hint, /SECRET|host\.invalid|PRIVATE|TOKEN|Bearer|https:|\n/);
  }
  assert.match(gitHint(new Error('Permission denied (publickey)')), /SSH key/);
  assert.match(gitHint('HTTP/2 stream was not closed cleanly'), /HTTP\/1\.1/);
});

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
    { codexModel: 'model --unsafe' }, { codexModel: '--flag' }, { codexModel: null }, { codexModel: 'model\n' },
    { codexModel: 'a'.repeat(129) }, { codexModel: 'gpt-5.1', runner: 'claude' },
    { runner: 'clowder', clowderSource: 'Bad Source' }, { runner: 'clowder', clowderSource: '-lead' },
    { runner: 'clowder', clowderSource: 'a'.repeat(49) }, { runner: 'clowder', clowderApi: 'http://user:pw@127.0.0.1:3030' },
    { runner: 'clowder', clowderApi: 'ftp://127.0.0.1:3030' }, { runner: 'clowder', clowderApi: 'http://127.0.0.1:3030/api' },
    { runner: 'clowder', clowderTargets: 'codex,,claude' }, { runner: 'clowder', clowderTargets: 'bad name' },
    { clowderSource: 'pilot' }, { clowderApi: 'http://127.0.0.1:3030' }, { clowderTargets: 'codex' },
  ]) await assert.rejects(init({ ...ctx, opts: { ...ctx.opts, ...patch } }));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), config);
  const next = await init({ ...ctx, opts: { ...ctx.opts, peers: ['other'], allowWrite: true, cli: ctx.cli } });
  assert.equal(next.allowWrite, true);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), next);
  assert.deepEqual((await readdir(ctx.home)).sort(), ['config.json', 'tools']);
});

test('clowder runner saves validated source, API and targets without joining auto detection', async t => {
  const ctx = await profile(t);
  const selected = await init({ ...ctx, opts: { ...ctx.opts, runner: 'clowder', clowderSource: 'Pilot',
    clowderApi: 'http://127.0.0.1:3030/', clowderTargets: 'codex, claude' } });
  assert.equal(selected.runner, 'clowder');
  assert.equal(selected.clowderSource, 'pilot');
  assert.equal(selected.clowderApi, 'http://127.0.0.1:3030');
  assert.equal(selected.clowderTargets, 'codex,claude');
  assert.deepEqual(JSON.parse(await readFile(join(ctx.home, 'config.json'), 'utf8')), selected);
  await assert.rejects(init({ ...ctx, opts: { ...ctx.opts, runner: 'clowder', clowderSource: 'bad source' } }));

  // Auto detection must not pick clowder even when CLOWDER_BIN and PATH expose it.
  const autoDir = join(ctx.root, 'auto-bin');
  await mkdir(autoDir);
  const shim = process.platform === 'win32' ? 'clowder.exe' : 'clowder';
  await writeFile(join(autoDir, shim), 'exit 99');
  const autoCtx = { ...ctx, home: join(ctx.root, 'auto-profile') };
  await assert.rejects(init({ ...autoCtx, opts: { ...ctx.opts, runner: 'auto', runnerBin: undefined },
    env: { ...ctx.env, CLOWDER_BIN: process.execPath, PATH: autoDir } }), /No runner found/);
});

test('Windows setup follows the npm OMP launcher before a second Bun installation and respects --omp-cli', { skip: process.platform !== 'win32' }, async t => {
  const ctx = await profile(t);
  const bin = join(ctx.root, 'npm');
  const entry = 'node_modules/@oh-my-pi/pi-coding-agent/dist/cli.js';
  const active = join(bin, entry);
  const other = join(ctx.root, '.bun/install/global', entry);
  for (const cli of [active, other]) {
    await mkdir(dirname(cli), { recursive: true });
    await writeFile(cli, 'console.log("omp/1.0.0");');
  }
  await writeFile(join(bin, 'omp.cmd'), '@bun "%~dp0\\node_modules\\@oh-my-pi\\pi-coding-agent\\dist\\cli.js" %*');
  ctx.env.PATH = bin;
  ctx.opts.runner = 'omp';
  assert.equal((await init(ctx)).ompCli, active);
  ctx.opts.ompCli = other;
  assert.equal((await init(ctx)).ompCli, other);
});

test('doctor checks the installed package and configured runner rather than finding replacements', async t => {
  const ctx = await profile(t);
  const config = await init(ctx);
  await assert.rejects(doctor({ ...ctx, config: { ...config, binary: join(ctx.root, 'gone') } }), /runner-bin/);
  await assert.rejects(doctor({ ...ctx, config: { ...config, allowWrite: 'false' } }), /allowWrite/);
  await assert.rejects(doctor({ ...ctx, config: { ...config, codexModel: 'invalid model' } }), /--codex-model/);
  await assert.rejects(doctor({ ...ctx, config: { ...config, runner: 'claude', codexModel: 'gpt-5' } }), /--runner codex/);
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

test('doctor requires a final Clowder answer, even when interim content matches PILOT_OK', async t => {
  const ctx = await profile(t);
  execFileSync('git', ['init', '--bare', '--quiet', '--template=', join(ctx.root, 'mail.git')], { env: ctx.env });
  const config = await init({ ...ctx, opts: { ...ctx.opts, runner: 'clowder' } });
  await writeFile(join(config.workspace, 'emit'), 'process.stdout.write(process.env.REPLY);');
  const probe = (status, final) => doctor({
    ...ctx, config, opts: { model: true },
    env: { ...ctx.env, REPLY: JSON.stringify({ status, final, content: 'PILOT_OK' }) },
  });
  await probe('complete', true);
  await assert.rejects(probe('complete', false), /Invalid clowder model response/);
  await assert.rejects(probe('needs_reply', true), /Invalid clowder model response/);
});

test('doctor probes the saved Codex model and falls back to the CLI default without inheriting another model', async t => {
  const ctx = await profile(t);
  execFileSync('git', ['init', '--bare', '--quiet', '--template=', join(ctx.root, 'mail.git')], { env: ctx.env });
  ctx.opts.codexModel = 'gpt-5.1-codex';
  ctx.opts.proxy = 'http://127.0.0.1:7890';
  const config = await init(ctx);
  assert.equal(JSON.parse(await readFile(join(ctx.home, 'config.json'), 'utf8')).codexModel, ctx.opts.codexModel);
  // Node runs the workspace's `exec` script as a local Codex fixture.
  await writeFile(join(config.workspace, 'exec'), `
    const args = process.argv.slice(2);
    const { AGENTCOMM_CODEX_MODEL, EXPECT_MODEL, HTTPS_PROXY, GIT_DIR } = process.env;
    if (AGENTCOMM_CODEX_MODEL !== EXPECT_MODEL || HTTPS_PROXY !== 'http://127.0.0.1:7890' || GIT_DIR) process.exit(1);
    if (args.filter(a => a === '--model').length !== Number(!!EXPECT_MODEL)) process.exit(2);
    if (EXPECT_MODEL && args[args.indexOf('--model') + 1] !== EXPECT_MODEL) process.exit(3);
    if (!args.includes('read-only') || args.at(-1) !== '-') process.exit(4);
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'PILOT_OK' } }));
    console.log(JSON.stringify({ type: 'turn.completed' }));
  `);
  const env = { ...ctx.env, AGENTCOMM_CODEX_MODEL: 'ambient', GIT_DIR: join(ctx.root, 'wrong'), HTTPS_PROXY: 'wrong' };
  const opts = { model: true };
  await doctor({ ...ctx, opts, config, env: { ...env, EXPECT_MODEL: ctx.opts.codexModel } });
  delete config.codexModel;
  await doctor({ ...ctx, opts, config, env });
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
  await assert.rejects(doctor({ ...ctx, config, opts: {} }), error => {
    assert.match(error.message, /Git read failed.*repository URL/i);
    assert.doesNotMatch(error.message, /test\.git|file:\/\/|fatal:/);
    return true;
  });
  assert.deepEqual((await readdir(ctx.home)).sort(), ['config.json', 'tools']);
});
