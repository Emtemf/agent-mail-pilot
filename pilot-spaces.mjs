import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const base = resolve(process.env.LOCALAPPDATA || homedir(), '.agent-mail-pilot');
const spaces = join(base, 'spaces');
const routed = new Set(['send', 'probe', 'watch', 'peers', 'publish', 'review', 'related', 'intent', 'decide']);

function contains(parent, child) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}

function directory(path) {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (entry && !entry.isDirectory()) throw new Error(`Expected an unlinked space directory: ${path}`);
  return path;
}

function managed(name) {
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)$/.test(name)) {
    throw new Error('Invalid --space. Use 1-48 lowercase letters, digits, _ or -, starting with a letter or digit.');
  }
  const home = directory(join(name === 'default' ? base : directory(spaces), name));
  return { name, home };
}

export function discover(includeArchived = false) {
  const names = existsSync(directory(spaces)) ? readdirSync(spaces).filter(name => name !== 'default').sort() : [];
  const result = [];
  for (const name of ['default', ...names]) {
    const item = managed(name);
    if (existsSync(join(item.home, 'config.json')) || (includeArchived && existsSync(item.home) &&
        readdirSync(item.home).some(path => path.startsWith('config.removed-')))) result.push(item);
  }
  return result;
}

export function load({ home }) {
  const file = join(home, 'config.json');
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if (!entry) return;
  if (!entry.isFile()) throw new Error(`Expected an unlinked profile: ${file}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function select(action, opts) {
  if (opts.home && opts.space) throw new Error('Choose --space or --home, not both.');
  if (opts.home) {
    const home = resolve(opts.home);
    // Windows Startup shortcuts pass the absolute home, even for managed spaces.
    if (!relative(join(base, 'default'), home)) return managed('default');
    if (contains(spaces, home)) return managed(relative(spaces, home));
    return { home };
  }
  if (opts.space) return managed(opts.space);
  const active = discover(true);
  if (!active.length) return managed('default');
  if (active.length === 1) return active[0];
  // Do not use a peer, project alias, thread ID or last selection as a tie-breaker.
  if (routed.has(action) && !opts.add && !opts.remove) {
    const cwd = realpathSync.native(process.cwd());
    const matches = active.filter(item => {
      const config = load(item);
      if (!config) return false;
      return [config.workspace, ...Object.values(config.projects ?? {})].some(path => contains(path, cwd));
    });
    if (matches.length === 1) return matches[0];
  }
  throw new Error('No unique space. Run spaces and specify --space NAME.');
}

export function checkDirectory(path, home) {
  const root = realpathSync.native(path);
  const privateRoot = realpathSync.native(base);
  if (contains(root, privateRoot) || contains(privateRoot, root)) {
    throw new Error(`Keep workspace and Pilot state separate (${home}).`);
  }
  return root;
}

// Local labels are not a transport namespace. Compare effective destinations,
// including GitHub SSH/HTTPS spellings, before starting a second consumer.
function destination(value) {
  const url = new URL(value.replace(/^git\+/, ''));
  const path = url.pathname.replace(/\/$/, '');
  const repo = url.hostname === 'github.com' ? 'github.com' + path.toLowerCase().replace(/\.git$/, '')
    : `${url.protocol}//${url.host}${process.platform === 'win32' && url.protocol === 'file:' ? path.toLowerCase() : path}`;
  return JSON.stringify([repo, url.searchParams.get('branch') ?? 'agentcomm', url.searchParams.get('channel')]);
}

export function checkSpace(item, config) {
  if (!item.name) return;
  const key = destination(config.backend);
  for (const other of discover()) {
    if (other.name === item.name) continue;
    const saved = load(other);
    if (saved.agent === config.agent && destination(saved.backend) === key) {
      throw new Error(`Mailbox already configured in --space ${other.name}. Use a different repository or mailbox.`);
    }
  }
}
