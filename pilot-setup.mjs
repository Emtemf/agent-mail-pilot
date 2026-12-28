import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, accessSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { checkSpace } from './pilot-spaces.mjs';
import { clowderReplyContent } from './execution-failure.mjs';
import { gitHint, networkEnv, rejectToolMailbox } from './git-network.mjs';

const agentcomm = '@yonidavidson/agentcomm';
const pin = '0.21.1';
const windows = process.platform === 'win32';
const runners = ['codex', 'claude', 'omp', 'clowder'];
const autoRunners = ['codex', 'claude', 'omp'];
const executable = name => windows ? `${name}.exe` : name;

// No shell, interactive prompts or raw child output in diagnostics (URLs, mail, model text).
function run(label, file, args, { env, cwd, timeout = 30_000, input, codex = false }) {
  return new Promise((resolve, reject) => {
    let completed = false;
    const child = execFile(file, args, { env, cwd, timeout, killSignal: 'SIGKILL', windowsHide: true }, (error, stdout, stderr) => {
      if (error && !completed) {
        const reason = error.killed ? 'timed out' : `code ${error.code ?? error.signal}`;
        const hint = file === 'git' ? ` ${gitHint({ stderr, code: error.code, killed: error.killed })}` : '';
        reject(new Error(`${label} failed (${reason}).${hint}`));
      } else resolve(stdout.trim());
    });
    // Like the listener, don't wait for Codex builds that linger after the final event.
    if (codex) createInterface({ input: child.stdout }).on('line', line => {
      if (/"type"\s*:\s*"turn\.completed"/.test(line)) {
        completed = true;
        child.kill('SIGKILL');
      }
    });
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error); });
    child.stdin.end(input);
  });
}

function text(value, name) {
  if (typeof value !== 'string' || !value.trim() || /[\0\r\n]/.test(value)) throw new Error(`Provide a value for ${name}`);
  return value.trim();
}

function flag(value, name) {
  if (value === undefined || value === false || value === 'false' || value === '0') return false;
  if (value === true || value === 'true' || value === '1') return true;
  throw new Error(`${name} is a boolean switch`);
}

export function backendInfo(value) {
  const invalid = new Error('Use a git+https, git+http, git+ssh or git+file repository URL without credentials; only branch and channel are supported');
  if (typeof value !== 'string' || !/^git\+(https?|ssh|file):\/\//.test(value) || /[\s#\\]/.test(value)) throw invalid;
  const remote = value.slice(4).split('?')[0];
  let url;
  try { url = new URL(value.slice(4)); } catch { throw invalid; }
  if (!url.pathname || url.pathname === '/' || url.password || (url.username && url.protocol !== 'ssh:')) throw invalid;
  rejectToolMailbox(value);
  const params = url.searchParams;
  for (const key of params.keys()) {
    if (!['branch', 'channel'].includes(key) || params.getAll(key).length !== 1) throw invalid;
  }
  const channel = params.get('channel');
  if (channel !== null && (!/^[\w.-]+$/.test(channel) || channel === '.' || channel === '..')) throw new Error('Invalid backend channel');
  const branch = params.get('branch') ?? 'agentcomm';
  if (!/^[\w][\w./-]*$/.test(branch) || branch.includes('..') || branch.endsWith('.') ||
      branch.split('/').some(part => !part || part.startsWith('.') || part.endsWith('.lock'))) throw new Error('Invalid backend branch');
  return { remote, ref: `refs/heads/${branch}` };
}

const projectName = name => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name);

function projectAliases(projects) {
  if (!projects || typeof projects !== 'object' || Array.isArray(projects)) throw new Error('Expected a projects object in config.json');
  const names = Object.keys(projects);
  if (!names.every(projectName) || new Set(names.map(name => name.toLowerCase())).size !== names.length) {
    throw new Error('Invalid or duplicate project alias in config.json');
  }
  return names;
}

function projectDirectory(path) {
  if (typeof path !== 'string' || !path.trim() || /[\0\r\n]/.test(path) || !statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Select an existing project directory with --workspace');
  }
  return realpathSync.native(path);
}

export function validateProjects(projects = {}) {
  for (const name of projectAliases(projects)) {
    if (projectDirectory(projects[name]) !== projects[name]) {
      throw new Error(`Project ${name} requires a canonical directory. Remove and approve it again.`);
    }
  }
  return projects;
}

export function configureProjects(config, { add, remove, workspace }) {
  const { projects = {} } = config;
  const names = projectAliases(projects);
  if (!add && !remove && workspace === undefined) return;
  const name = add ?? remove;
  if (!projectName(name) || (add && remove) || Boolean(add) !== (workspace !== undefined)) {
    throw new Error('Use projects --add ALIAS --workspace DIR or projects --remove ALIAS. Use letters, digits, _ and -, starting with a letter or digit.');
  }
  if (add) {
    const existing = names.find(alias => alias.toLowerCase() === add.toLowerCase());
    if (existing) throw new Error(`Project alias ${existing} already exists. Remove it before reassignment.`);
    projects[add] = projectDirectory(workspace);
  } else {
    // Revocation must still work after a directory has been moved or deleted.
    if (!Object.hasOwn(projects, remove)) throw new Error('Use the exact name of an approved project alias');
    delete projects[remove];
  }
  config.projects = projects;
}

function validateBase({ agent, peers, workspace, backend, proxy, allowWrite }) {
  const mailbox = name => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name);
  if (!mailbox(agent)) throw new Error('Invalid --agent mailbox; use letters, digits, _ and -, starting with a letter or digit');
  if (!Array.isArray(peers) || !peers.length || !peers.every(mailbox)) throw new Error('Provide --peers as comma-separated mailbox names');
  if (new Set([agent, ...peers].map(name => name.toLowerCase())).size !== peers.length + 1) throw new Error('--peers must be unique and exclude your own mailbox');
  if (typeof workspace !== 'string' || !isAbsolute(workspace) || !statSync(workspace, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Select an existing directory with --workspace');
  }
  if (typeof allowWrite !== 'boolean') throw new Error('Expected a boolean allowWrite in config.json');
  if (proxy !== undefined) {
    let url;
    try { url = new URL(proxy); } catch { /* handled below */ }
    if (typeof proxy !== 'string' || !url || !/^(https?|socks5h?):\/\//.test(proxy) || !url.hostname ||
        url.username || url.password || url.search || url.hash || /[\s\\]/.test(proxy) || !['', '/'].includes(url.pathname)) {
      throw new Error('Use a proxy URL such as http://127.0.0.1:7890 without credentials');
    }
  }
  return backendInfo(backend);
}

function file(path, binary = false) {
  if (typeof path !== 'string' || !isAbsolute(path) || (binary && windows && !/\.exe$/i.test(path))) return false;
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, binary ? constants.X_OK : constants.R_OK);
    return true;
  } catch { return false; }
}

function validateClowderApi(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Use an http(s) URL for --clowder-api without credentials'); }
  if (typeof value !== 'string' || !/^https?:\/\//.test(value) || !url.hostname || url.username || url.password ||
      url.search || url.hash || /[\s\\]/.test(value) || !['', '/'].includes(url.pathname)) {
    throw new Error('Use an http(s) URL such as http://127.0.0.1:3030 for --clowder-api without credentials or path');
  }
  return url.origin;
}

function validateClowderTargets(value) {
  const items = typeof value === 'string' ? value.split(',').map(name => name.trim()) : [];
  if (!items.length || items.some(name => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name))) {
    throw new Error('Use comma-separated member IDs for --clowder-targets');
  }
  return items.join(',');
}

function validateRunner({ runner, binary, ompCli, clowderSource, clowderApi, clowderTargets }) {
  if (!runners.includes(runner)) throw new Error('Choose --runner codex, claude, omp or clowder');
  if (!file(binary, true)) throw new Error(`Set --runner-bin to the native ${runner === 'omp' ? 'bun' : runner} executable, not a Windows command shim`);
  if (runner === 'omp') {
    if (!file(ompCli) || !/\.[cm]?js$/i.test(ompCli)) throw new Error('Set --omp-cli to the installed Oh My Pi dist/cli.js');
  } else if (ompCli !== undefined) throw new Error('--omp-cli requires --runner omp');
  if (runner !== 'clowder') {
    if (clowderSource !== undefined) throw new Error('--clowder-source requires --runner clowder');
    if (clowderApi !== undefined) throw new Error('--clowder-api requires --runner clowder');
    if (clowderTargets !== undefined) throw new Error('--clowder-targets requires --runner clowder');
    return;
  }
  if (clowderSource !== undefined && (typeof clowderSource !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(clowderSource))) {
    throw new Error('--clowder-source must be 1-48 lowercase letters, digits, _ or -, starting with a letter or digit');
  }
  if (clowderApi !== undefined) validateClowderApi(clowderApi);
  if (clowderTargets !== undefined) validateClowderTargets(clowderTargets);
}

function pinned(cli) {
  if (!file(cli) || basename(cli) !== 'cli.js' || basename(dirname(cli)) !== 'dist' || !file(join(dirname(cli), 'index.js'))) return false;
  try {
    const pkg = JSON.parse(readFileSync(join(dirname(cli), '..', 'package.json'), 'utf8'));
    return pkg.name === agentcomm && pkg.version === pin;
  } catch { return false; }
}

function validateCli(cli) {
  if (!pinned(cli)) throw new Error(`Set --cli to ${agentcomm}@${pin}/dist/cli.js with its matching dist/index.js, or omit --cli to install privately`);
}

function locations({ root, env }) {
  const user = env.USERPROFILE || env.HOME || homedir();
  const roaming = env.APPDATA || join(user, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || join(user, 'AppData', 'Local');
  const dirs = (env.PATH || env.Path || '').split(delimiter).map(p => p.replace(/^"|"$/g, '')).filter(isAbsolute);
  dirs.push(join(user, '.local', 'bin'), join(user, '.bun', 'bin'), dirname(process.execPath));
  if (windows) dirs.push(join(roaming, 'npm'));
  const prefix = env.npm_config_prefix || env.NPM_CONFIG_PREFIX;
  if (prefix) dirs.push(windows ? prefix : join(prefix, 'bin'));
  const modules = new Set([join(root, 'node_modules'), join(user, '.bun', 'install', 'global', 'node_modules')]);
  for (const dir of dirs) {
    if (basename(dir) === '.bin') modules.add(dirname(dir));
    modules.add(windows ? join(dir, 'node_modules') : join(dirname(dir), 'lib', 'node_modules'));
  }
  return { dirs: [...new Set(dirs)], modules: [...modules], local, roaming, user };
}

function* binaries(name, { dirs, modules, local, roaming, user }) {
  const exe = executable(name);
  for (const dir of dirs) yield join(dir, exe);
  if (!windows) {
    if (process.platform === 'darwin' && name === 'codex') {
      for (const dir of ['/Applications', join(user, 'Applications')]) yield join(dir, 'Codex.app/Contents/Resources/codex');
    }
    return;
  }
  const arch = process.arch;
  const target = `${arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc`;
  for (const dir of modules) {
    if (name === 'codex') {
      const platform = `@openai/codex-win32-${arch}`;
      for (const pkg of [`@openai/codex/node_modules/${platform}`, platform, '@openai/codex']) {
        yield join(dir, pkg, 'vendor', target, 'codex', exe);
      }
    } else if (name === 'claude') {
      const platform = `@anthropic-ai/claude-code-win32-${arch}`;
      yield join(dir, '@anthropic-ai/claude-code/bin', exe);
      yield join(dir, '@anthropic-ai/claude-code/node_modules', platform, exe);
      yield join(dir, platform, exe);
    } else yield join(dir, `@oven/bun-windows-${arch}/bin`, exe);
  }
  if (name === 'codex') {
    yield join(local, 'Programs/Codex/resources', exe);
    yield join(local, 'OpenAI/Codex/resources', exe);
  } else if (name === 'claude') {
    const desktop = join(roaming, 'Claude', 'claude-code');
    let versions;
    try { versions = readdirSync(desktop); } catch { return; }
    for (const v of versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))) yield join(desktop, v, exe);
  }
}

async function findBinary(name, paths, env) {
  if (name === 'clowder' && env?.CLOWDER_BIN && file(env.CLOWDER_BIN, true)) return env.CLOWDER_BIN;
  for (const candidate of binaries(name, paths)) if (file(candidate, true)) return candidate;
  if (windows && name === 'codex') {
    // WindowsApps often denies directory enumeration. Ask Windows for the registered package.
    const command = '[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-AppxPackage -Name OpenAI.Codex | Select-Object -ExpandProperty InstallLocation';
    const location = await run('Codex desktop discovery', 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
      { env, timeout: 10_000 }).catch(() => '');
    for (const dir of location.split(/\r?\n/).filter(isAbsolute)) {
      const cli = join(dir, 'app/resources/codex.exe');
      if (file(cli, true)) return cli;
    }
  }
}

function findOmp(paths) {
  const entry = '@oh-my-pi/pi-coding-agent/dist/cli.js';
  // Prefer the installation exposed by the user's launcher over an unrelated global copy.
  for (const dir of paths.dirs) {
    if (windows && file(join(dir, 'omp.cmd'))) {
      const modules = basename(dir) === '.bin' ? dirname(dir) : join(dir, 'node_modules');
      const cli = join(modules, entry);
      if (file(cli)) return cli;
    }
    const link = join(dir, 'omp');
    if (file(link)) {
      const target = realpathSync(link);
      if (/[/\\]dist[/\\]cli\.js$/.test(target)) return target;
    }
  }
  for (const dir of paths.modules) {
    const cli = join(dir, entry);
    if (file(cli)) return cli;
  }
}

async function selectRunner(opts, paths, env) {
  const explicit = opts.runnerBin === undefined ? undefined : text(opts.runnerBin, '--runner-bin');
  let choice = opts.runner === undefined ? 'auto' : text(opts.runner, '--runner').toLowerCase();
  if (choice === 'auto' && opts.ompCli !== undefined) choice = 'omp';
  if (choice === 'auto' && opts.codexModel !== undefined) choice = 'codex';
  if (choice === 'auto' && explicit) {
    const name = basename(explicit).replace(/\.exe$/i, '').toLowerCase();
    choice = name === 'bun' ? 'omp' : name;
  }
  if (choice !== 'auto' && !runners.includes(choice)) throw new Error('Specify --runner codex, claude, omp or clowder');
  if (opts.ompCli !== undefined && choice !== 'omp') throw new Error('--omp-cli requires --runner omp');
  if (choice !== 'clowder') {
    for (const [key, flag] of [['clowderSource', '--clowder-source'], ['clowderApi', '--clowder-api'], ['clowderTargets', '--clowder-targets']]) {
      if (opts[key] !== undefined) throw new Error(`${flag} requires --runner clowder`);
    }
  }
  for (const runner of choice === 'auto' ? autoRunners : [choice]) {
    const binary = explicit ? resolve(explicit) : await findBinary(runner === 'omp' ? 'bun' : runner, paths, env);
    const selected = { runner, binary };
    if (opts.codexModel !== undefined) selected.codexModel = validateCodexModel(runner, opts.codexModel);
    if (runner === 'omp') selected.ompCli = opts.ompCli === undefined ? findOmp(paths) : resolve(text(opts.ompCli, '--omp-cli'));
    if (runner === 'clowder') {
      if (opts.clowderSource !== undefined) selected.clowderSource = text(opts.clowderSource, '--clowder-source').toLowerCase();
      if (opts.clowderApi !== undefined) selected.clowderApi = validateClowderApi(text(opts.clowderApi, '--clowder-api'));
      if (opts.clowderTargets !== undefined) selected.clowderTargets = validateClowderTargets(text(opts.clowderTargets, '--clowder-targets'));
    }
    if (choice === 'auto' && (!binary || (runner === 'omp' && !selected.ompCli))) continue;
    validateRunner(selected);
    return selected;
  }
  throw new Error('No runner found. Install Codex, Claude Code or Bun + Oh My Pi, or specify --runner and --runner-bin');
}

export async function selectCli(ctx, paths = locations(ctx), env = ctx.env) {
  const { home, opts } = ctx;
  if (opts.cli !== undefined) {
    const cli = resolve(text(opts.cli, '--cli'));
    validateCli(cli);
    return cli;
  }
  const prefix = join(home, 'tools');
  const entry = modules => join(modules, agentcomm, 'dist/cli.js');
  const privateCli = entry(join(prefix, 'node_modules'));
  const existing = [privateCli, ...paths.modules.map(entry)].find(pinned);
  if (existing) return existing;

  // Use npm's JS entry on Windows rather than passing a profile path through cmd.exe.
  const npmJs = paths.modules.map(dir => join(dir, 'npm/bin/npm-cli.js')).find(path => file(path));
  if (windows && !npmJs) throw new Error(`Install npm alongside Node or supply --cli for ${agentcomm}@${pin}`);
  const npm = npmJs ? process.execPath : 'npm';
  const args = npmJs ? [npmJs] : [];
  await mkdir(prefix, { recursive: true, mode: 0o700 });
  const options = { env, cwd: prefix, timeout: 120_000 };
  const globalRoot = await run('npm root', npm, [...args, 'root', '-g'], options).catch(() => '');
  if (isAbsolute(globalRoot) && pinned(entry(globalRoot))) return entry(globalRoot);
  console.log(`Installing ${agentcomm}@${pin} privately in ${prefix}`);
  await run('Private agentcomm installation; check npm, registry and proxy', npm, [...args, 'install', '--global=false', '--prefix', prefix,
    '--ignore-scripts', '--no-audit', '--no-fund', '--no-save', '--package-lock=false', `${agentcomm}@${pin}`], options);
  validateCli(privateCli);
  return privateCli;
}

export function validateCodexModel(runner, model) {
  if (runner !== 'codex') throw new Error('--codex-model requires --runner codex');
  if (typeof model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(model)) {
    throw new Error('Invalid --codex-model. Use a model ID of 1–128 letters, digits, dots, underscores, colons or hyphens starting with a letter or digit.');
  }
  return model;
}

export function profileEnv(env, { proxy, runner, codexModel } = {}) {
  const result = networkEnv(env, proxy);
  for (const key of Object.keys(result)) if (key.toUpperCase() === 'AGENTCOMM_CODEX_MODEL') delete result[key];
  if (codexModel !== undefined) result.AGENTCOMM_CODEX_MODEL = validateCodexModel(runner, codexModel);
  return result;
}

export function runnerPermissions(runner, allowWrite) {
  if (runner === 'clowder') return 'member permissions managed by Clowder';
  return allowWrite ? 'WRITE ENABLED' : 'read-only';
}

export async function init(ctx) {
  const { home, opts } = ctx;
  const peers = Array.isArray(opts.peers) ? opts.peers : [opts.peers];
  const config = {
    ...(ctx.identity ? { identity: ctx.identity } : {}),
    agent: text(opts.agent, '--agent'),
    peers: peers.flatMap(value => text(value, '--peers').split(',').map(name => name.trim())),
    workspace: resolve(text(opts.workspace, '--workspace')),
    backend: text(opts.backend, '--backend'),
    allowWrite: flag(opts.allowWrite, '--allow-write'),
  };
  if (ctx.action === 'join' && !config.allowWrite && !opts.noChat) config.chatSince = new Date().toISOString();
  if (opts.proxy !== undefined) config.proxy = text(opts.proxy, '--proxy');
  validateBase(config);
  checkSpace(ctx, config);
  config.confirmedBackend = config.backend;
  const paths = locations(ctx);
  const env = profileEnv(ctx.env, config);
  Object.assign(config, await selectRunner(opts, paths, env));
  config.cli = await selectCli(ctx, paths, env);

  await saveProfile(home, config);
  const permissions = runnerPermissions(config.runner, config.allowWrite);
  console.log(`Saved ${join(home, 'config.json')}: ${config.agent} peers=${config.peers.join(',')} runner=${config.runner} workspace=${config.workspace} (${permissions})`);
  if (config.codexModel) console.log(`Codex model: ${config.codexModel}`);
  console.log(`Runner: ${config.binary}${config.ompCli ? ` ${config.ompCli}` : ''}\nagentcomm ${pin}: ${config.cli}`);
  if (config.runner === 'clowder') console.log(`Clowder: source=${config.clowderSource ?? 'pilot'} api=${config.clowderApi ?? 'local'} targets=${config.clowderTargets ?? 'source default'}`);
  if (config.allowWrite) console.log('Trust all approved peers: write mode may allow commands outside the workspace.');
  return config;
}

export async function saveProfile(home, config) {
  const target = join(home, 'config.json');
  const temp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await rename(temp, target);
  } finally { await rm(temp, { force: true }); }
}

async function checkGit(home, env, { remote, ref }) {
  const cwd = await mkdtemp(join(home, 'doctor-'));
  const git = (label, ...args) => run(label, 'git', args, { env, cwd, timeout: 60_000 });
  try {
    await git('Temporary Git repository', 'init', '--bare', '--quiet', '--template=');
    const read = 'Git read';
    const exists = await git(read, 'ls-remote', '--refs', '--', remote, ref);
    if (exists) await git(read, 'fetch', '--quiet', '--no-tags', '--depth=1', '--', remote, ref);
    console.log(`Git read OK: ${ref}${exists ? '' : ' (not created yet)'}`);
    // Simulate an actual fast-forward (or first commit), not an up-to-date no-op.
    const tree = exists ? 'FETCH_HEAD^{tree}' : await git('Empty Git tree', 'mktree');
    const commit = await git('Local probe commit', '-c', 'user.name=pilot-doctor', '-c', 'user.email=doctor@localhost',
      'commit-tree', tree, ...(exists ? ['-p', 'FETCH_HEAD'] : []), '-m', 'Local permission check');
    console.log('Git push --dry-run: no remote changes; success cannot prove write permission, branch protection or server hook acceptance.');
    await git('Git push dry-run; check write access and branch policy', 'push', '--dry-run', '--no-verify', '--porcelain', '--', remote, `${commit}:${ref}`);
    console.log('Git push dry-run OK');
  } finally { await rm(cwd, { recursive: true, force: true, maxRetries: 3 }); }
}

export async function checkVersion(label, file, args, options) {
  const output = await run(`${label} --version; check the configured installation`, file, [...args, '--version'], options);
  const version = output.match(/\d+\.\d+(?:\.\d+)*(?:-[\w.-]+)?/)?.[0] || (label === 'clowder' && /\bdev\b/.test(output) ? 'dev' : undefined);
  if (!version) throw new Error(`Could not determine ${label} version`);
  console.log(`${label} ${version}`);
}

async function probe({ runner, binary, ompCli, clowderSource, clowderApi, clowderTargets }, options) {
  const prompt = 'Do not use tools. Reply with exactly PILOT_OK and nothing else.';
  const { env } = options;
  const args = runner === 'codex'
    ? ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only', '--disable', 'shell_tool', '--disable', 'unified_exec',
      ...(env.AGENTCOMM_CODEX_MODEL ? ['--model', env.AGENTCOMM_CODEX_MODEL] : []), '-c', 'web_search="disabled"', '-c', 'mcp_servers={}', '-']
    : runner === 'claude'
      ? ['-p', '--output-format', 'json', '--safe-mode', '--strict-mcp-config', '--tools', '', '--no-session-persistence',
        ...(env.AGENTCOMM_CLAUDE_SETTINGS ? ['--settings', env.AGENTCOMM_CLAUDE_SETTINGS] : []),
        ...(env.AGENTCOMM_CLAUDE_MODEL ? ['--model', env.AGENTCOMM_CLAUDE_MODEL] : [])]
      : runner === 'clowder'
        ? ['emit', '--source', clowderSource || 'pilot', '--mode', 'wake', '--wait', '--timeout', '115s',
          ...(clowderApi ? ['--api', clowderApi] : []), ...(clowderTargets ? ['--targets', clowderTargets] : []),
          ...(env.CLOWDER_TOKEN ? ['--token', env.CLOWDER_TOKEN] : []), '-']
        : [ompCli, '--print', '--no-session', '--offline', '--no-tools', '--no-context-files', '--no-extensions', '--no-skills', prompt];
  console.log(`Requesting one ${runner} model reply (may consume tokens)`);
  const output = await run(`${runner} model probe; check runner login, model and network`, binary, args,
    { ...options, timeout: 120_000, input: runner === 'omp' ? undefined : prompt, codex: runner === 'codex' });
  let reply;
  try {
    if (runner === 'codex') {
      const events = output.split(/\r?\n/).map(line => JSON.parse(line));
      if (events.some(e => e.type === 'turn.completed')) reply = events.findLast(e => e.type === 'item.completed' && e.item?.type === 'agent_message')?.item.text;
    } else if (runner === 'claude') {
      const result = JSON.parse(output);
      if (!result.is_error) reply = result.result;
    } else if (runner === 'clowder') {
      const result = JSON.parse(output);
      if (result?.status !== 'complete') throw new Error('Clowder probe did not complete');
      reply = clowderReplyContent(result);
      if (!reply) throw new Error('Clowder probe returned no final answer');
    } else reply = output;
  } catch { throw new Error(`Invalid ${runner} model response; check CLI compatibility`); }
  if (typeof reply !== 'string' || reply.trim().replace(/^["']+|["']+$/g, '') !== 'PILOT_OK') throw new Error(`${runner} model did not return the requested reply; check login and model settings`);
  console.log(`${runner} model reply OK`);
}

export async function doctor({ config, opts, home, env }) {
  if (!config) throw new Error(`Run init first to create ${join(home, 'config.json')}`);
  const model = flag(opts.model, '--model');
  const backend = validateBase(config);
  validateProjects(config.projects);
  validateRunner(config);
  validateCli(config.cli);
  const options = { cwd: home, env: profileEnv(env, config) };
  const permissions = config.runner === 'clowder' ? runnerPermissions(config.runner, config.allowWrite) : `write=${config.allowWrite}`;
  console.log(`Config OK: ${config.agent} peers=${config.peers.join(',')} runner=${config.runner} workspace=${config.workspace} ${permissions}`);
  if (config.runner === 'codex') console.log(`Codex model: ${config.codexModel ?? 'CLI default'}`);
  console.log(`Node ${process.version}`);
  if (Number(process.versions.node.split('.')[0]) < 18) throw new Error('Install Node.js 18 or newer');
  await checkVersion('Git', 'git', [], options);
  // agentcomm --version contacts GitHub. Read its installed version above and exercise the CLI locally.
  await run('agentcomm startup; reinstall the pinned package', process.execPath, [config.cli, '--help'], options);
  console.log(`agentcomm ${pin}: ${config.cli}`);
  if (config.runner === 'omp') await checkVersion('Bun', config.binary, [], options);
  await checkVersion(config.runner, config.binary, config.ompCli ? [config.ompCli] : [], options);
  await checkGit(home, options.env, backend);
  if (model) await probe(config, { ...options, cwd: config.workspace });
  else console.log('Model not contacted. Use doctor --model for a real, potentially billable reply.');
}
