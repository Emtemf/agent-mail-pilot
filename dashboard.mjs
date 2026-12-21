import { randomBytes } from 'node:crypto';
import { open as openFile, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { discover, load } from './pilot-spaces.mjs';
import { service } from './pilot-service.mjs';
import { backendInfo, profileEnv } from './pilot-setup.mjs';
import { cli } from './git-inbox.mjs';
import { teamSnapshot } from './team.mjs';
import { probePeer } from './pilot-mail.mjs';
import { budgetSummary } from './wake-budget.mjs';
import { peerAccess, strictProfile } from './identity.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const valid = value => typeof value === 'string' && /^[a-z0-9][\w-]*$/i.test(value);
const fresh = (e, now) => e && (e.at > now - 120000 || e.busyUntil > now);
const phases = new Set(['runner', 'peek', 'log', 'send', 'ack', 'between-stages', 'retrying', 'idle']);
const runnerStates = new Set(['terminating', 'quiet', 'output-seen', 'waiting']);

function profiles(profile) {
  if (profile?.routes && profile.backend && profile.routes.some(r => r.backend && r.backend !== profile.backend)) {
    throw new Error('Conflicting dashboard backend');
  }
  const items = profile?.routes ? profile.routes.map(r => ({ name: r.mailbox, home: profile.home, legacy: true,
    config: { agent: r.mailbox, peers: r.peers.split(',').map(p => p.trim()).filter(Boolean), runner: r.runner,
      chatSince: r.chatSince, backend: profile.backend ?? r.backend,
      workspace: r.workspace ? resolve(profile.home, r.workspace) : undefined, cli } }))
    : profile ? [profile] : discover().map(item => ({ ...item, config: load(item) }));
  if (new Set(items.map(item => item.config?.backend)).size > 1) {
    throw new Error('Start one dashboard per communication space; multiple trust boundaries cannot be combined.');
  }
  return items.filter(item => item.config);
}

async function tail(path) {
  const file = await openFile(path, 'r');
  try {
    const { size } = await file.stat();
    const bytes = Buffer.alloc(Math.min(65536, size));
    const { bytesRead } = await file.read(bytes, 0, bytes.length, size - bytes.length);
    return bytes.toString('utf8', 0, bytesRead).split(/\r?\n/).slice(-100);
  } finally { await file.close(); }
}

// Allowlist structured events. Neither raw logs nor service metadata (paths)
// should reach the browser, even if a runner printed arbitrary text.
async function localStatus({ name, home, config, legacy }, events, shared) {
  const row = { name: name ?? 'custom', mailbox: config.agent, peers: config.peers, runner: config.runner,
    chat: Boolean(config.chatSince), health: legacy ? 'legacy' : 'unknown', git: config.backend?.startsWith('git+') === true };
  if (strictProfile(config)) row.strict = true;
  if (shared) return row;
  const lines = await tail(join(home, legacy ? 'listener-listen.log' : 'service.log')).catch(() => []);
  for (const line of lines) {
    const match = /^\[([\dTZ:.+-]+)\] (.+)$/.exec(line);
    if (!match || !Number.isFinite(Date.parse(match[1]))) continue;
    const [, stamp, text] = match;
    if (text.startsWith('status ')) {
      let s;
      try { s = JSON.parse(text.slice(7)); } catch { continue; }
      if (!phases.has(s?.phase)) continue;
      row.latestActivityAt = stamp;
      row.phase = s.phase;
      row.pollFailures = Number.isSafeInteger(s.pollFailures) ? s.pollFailures : 0;
      row.nextPollInMs = Number.isFinite(s.nextPollInMs) ? Math.max(0, s.nextPollInMs - (Date.now() - Date.parse(stamp))) : null;
      if (s.phase === 'runner') events.push(`${stamp} · model · ${runnerStates.has(s.state) ? s.state : 'working'} · ${Math.round(Number(s.elapsedMs ?? 0) / 1000)}s`);
      if (s.phase === 'retrying') events.push(`${stamp} · network · retry ${row.pollFailures}`);
    }
    const event = /^(received|sent) (CHAT|RESPONSE|GOAL|TASK|RESULT|DONE|BLOCKED|PROGRESS|PING|PONG) (?:to )?([\w-]+) in ([\w-]+)/.exec(text);
    if (event) events.push(`${stamp} · ${event[1]} ${event[2]} · ${event[3]} · ${event[4]}`);
  }
  if (!legacy) {
    if (config.budget) row.budget = budgetSummary(home);
    const status = await service({ root, home, config, env: process.env, action: 'status' }).catch(() => null);
    if (status) Object.assign(row, { health: status.health, uptimeMs: status.uptimeMs, recovery: status.recovery });
  } else if (row.latestActivityAt) {
    row.health = Date.now() - Date.parse(row.latestActivityAt) > 100000 ? 'stale' : row.phase === 'retrying' ? 'degraded' : 'healthy';
  }
  return row;
}

function context({ config, home, legacy }, shared = false) {
  const env = profileEnv(Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^AGENTCOMM_/i.test(key))), config);
  Object.assign(env, { AGENTCOMM_AGENT: config.agent, AGENTCOMM_WORKSPACE: config.workspace,
    AGENTCOMM_CLI: config.cli, AGENTCOMM_BACKEND: config.backend, AGENTCOMM_NO_AUTO_HOOKS: '1',
    AGENTCOMM_GIT_CACHE_DIR: join(home, 'dashboard-cache', config.agent), AGENTCOMM_GIT_TIMEOUT_MS: '35000' });
  const listenerCache = legacy && !shared ? join(home, 'git-cache', config.agent) : join(home, 'git-cache');
  if (!legacy) env.AGENTCOMM_PROFILE_HOME = home;
  return { config, env, home: legacy ? undefined : home, listenerCache, opts: { timeoutMs: 60000 } };
}

export async function dashboardSnapshot(profile) {
  const events = [], spaces = [];
  for (const item of profiles(profile)) {
    spaces.push(await localStatus(item, events, item.legacy && (profile.routes.length > 1 && spaces.length > 0)));
  }
  return { spaces, events: events.slice(-40).reverse() };
}

// State belongs to a single server, not a process-wide cache. Revoke stale
// views on profile changes before doing any more reads or sending a probe.
function monitor(profile, check) {
  const items = profiles(profile);
  for (const { config, legacy } of items) {
    if (!valid(config.agent) || !config.peers.every(valid)) throw new Error('Invalid team mailbox');
    if (legacy && config.backend) backendInfo(config.backend);
    if (config.confirmedBackend && config.backend !== config.confirmedBackend) throw new Error('Backend changed');
  }
  const slots = items.map(item => ({ item, probes: new Map(), lastRead: 0 }));
  const identity = JSON.stringify(profile?.routes ?? profile?.config ?? items);
  async function verify() {
    const actual = !profile ? profiles() : profile.routesPath ? JSON.parse(await readFile(profile.routesPath, 'utf8'))
      : profile.routes ?? load(profile);
    if (JSON.stringify(actual) !== identity) throw new Error('Profile changed');
  }
  let probing = false, local, lastLocal = 0;
  async function run(slot, peer) {
    const probe = { started: Date.now(), state: 'checking' };
    slot.probes.set(peer, probe);
    probing = true;
    try {
      const ctx = context(slot.item, items.length > 1);
      ctx.onProbeSubmitted = submitMs => { probe.timing = { submitMs }; };
      ctx.onProbeLocalOnly = () => { probe.timing.localOnly = true; };
      const result = await probePeer(ctx, peer);
      probe.state = result.state;
      if (result.state === 'online') {
        probe.timing = result.timing;
        probe.evidence = { source: 'PONG', at: Date.now(), chatEnabled: result.chatEnabled };
        slot.lastRead = 0;
      }
    } catch { probe.state = probe.timing ? 'read-error' : 'unconfirmed'; }
    finally { probing = false; }
  }
  function sync(slot) {
    if (slot.loading || Date.now() - slot.lastRead < 15000 || probing) return;
    const { config } = slot.item;
    if (!config.backend || !config.cli || !config.workspace) return;
    slot.loading = true;
    Promise.resolve().then(() => teamSnapshot(context(slot.item))).then(data => {
      slot.data = data;
      slot.error = false;
    }).catch(() => { slot.error = true; }).finally(() => {
      slot.loading = false;
      slot.lastRead = Date.now();
    });
  }
  function decorate(slot, row, now) {
    const { config } = slot.item;
    const { members, threads, syncedAt } = slot.data ?? { members: config.peers.map(name => ({ name, approved: true })), threads: [] };
    row.sync = slot.error ? 'error' : slot.loading ? 'loading' : syncedAt ? 'ok' : 'local';
    row.syncedAt = syncedAt;
    row.threads = threads.slice(0, 100);
    const routing = config.routing;
    const preferred = routing?.agent === config.agent && routing.backend === config.backend
      ? Object.entries(routing.preferences) : [];
    row.members = members.map(member => {
      const access = member.approved && peerAccess(config, member.name);
      if (member.approved && !access) return { name: member.name, approved: false, unpinned: true };
      const probe = slot.probes.get(member.name);
      const evidence = probe?.evidence && !(member.evidence?.at > probe.evidence.at)
        ? { ...member.evidence, ...probe.evidence } : member.evidence;
      const recent = fresh(evidence, now);
      const busy = evidence?.busyUntil > now;
      const state = busy ? 'busy' : recent ? 'recent' : !member.approved ? 'discovered' : 'unknown';
      const canProbe = Boolean(config.backend && config.cli && config.workspace && member.approved && !probing &&
        !slot.loading && !recent && (!probe || now - probe.started >= 120000));
      const projects = preferred.filter(([alias, peer]) => valid(alias) && peer === member.name && member.approved).map(([alias]) => alias);
      return { ...member, access, evidence, state, canProbe, projects, probe: probe?.state, probeTiming: probe?.timing };
    });
  }
  return {
    async read() {
      await verify();
      const now = Date.now();
      if (!local || now - lastLocal >= (profile?.routes ? 2500 : 10000)) {
        lastLocal = now;
        local = dashboardSnapshot(profile);
      }
      const { spaces, events } = await local;
      await verify();
      const rows = spaces.map((space, i) => {
        const slot = slots[i], row = { ...space };
        sync(slot);
        decorate(slot, row, now);
        // Auto-check is opt-in, once per approved stale member, serialized
        // and driven by a visible page. No timers left after a tab closes.
        if (check && slot.data && !slot.error) {
          const next = row.members.find(m => m.canProbe && !m.probe);
          if (next) { void run(slot, next.name); decorate(slot, row, now); }
        }
        return row;
      });
      return { spaces: rows, events, check };
    },
    async probe(agent, peer) {
      await verify();
      const slot = slots.find(s => s.item.config.agent === agent);
      if (!slot || !valid(peer) || !slot.item.config.peers.includes(peer) || peer.toLowerCase() === agent.toLowerCase()) return false;
      const row = {};
      decorate(slot, row, Date.now());
      if (!row.members.some(m => m.name === peer && m.canProbe)) return false;
      void run(slot, peer);
      return true;
    },
  };
}

export async function startDashboard({ port = 0, open = false, profile, check = false } = {}) {
  const key = randomBytes(24).toString('base64url');
  const board = monitor(profile, check);
  const page = (await readFile(join(root, 'dashboard.html'), 'utf8')).replace('PILOT_KEY', key);
  const server = createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-security-policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    const address = `127.0.0.1:${server.address().port}`;
    if (req.headers.host !== address) { res.writeHead(403).end(); return; }
    if (req.url === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
      return;
    }
    if (req.headers['x-pilot-key'] === key) {
      try {
        const url = new URL(req.url, `http://${address}`);
        if (req.method === 'GET' && url.pathname === '/api') {
          const data = await board.read();
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
          return;
        }
        if (req.method === 'POST' && url.pathname === '/probe' && req.headers.origin === `http://${address}`) {
          const ok = await board.probe(url.searchParams.get('agent'), url.searchParams.get('peer'));
          res.writeHead(ok ? 202 : 409).end();
          return;
        }
      } catch { res.writeHead(503).end(); return; }
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${server.address().port}/`;
  console.log(`Dashboard: ${url}\nLocal access only. Press Ctrl+C to stop.`);
  if (open && process.platform === 'win32') {
    const { spawn } = await import('node:child_process');
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  return { server, url };
}

if (process.argv[1] && basename(process.argv[1]) === 'dashboard.mjs') await startDashboard({ open: process.argv.includes('--open') });
