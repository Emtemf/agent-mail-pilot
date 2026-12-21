import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { load } from './pilot-spaces.mjs';
import { saveProfile } from './pilot-setup.mjs';

const hour = 3600000;
function limits(hourly, perPeer) {
  const valid = n => /^[1-9]\d{0,4}$/.test(n) && Number(n) <= 10000;
  if (!valid(hourly) || !valid(perPeer) || Number(perPeer) > Number(hourly)) {
    throw new Error('Use --hourly N --per-peer N (1..10000, per-peer no greater than hourly)');
  }
  return { hourly: Number(hourly), perPeer: Number(perPeer) };
}

// A managed home has a single listener. Store timestamps, peer names and
// pending IDs only. A restart or budget change must not reset recent usage.
export function wakeBudget(home, config, now = Date.now) {
  if (!config?.budget) return;
  const { hourly, perPeer } = limits(config.budget.hourly, config.budget.perPeer);
  const file = join(home, 'wakes.json');
  let state;
  try { state = JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = { starts: [], deferred: [] };
  }
  const pending = new Set(state.deferred);
  function save() {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      state.deferred = [...pending];
      writeFileSync(temp, JSON.stringify(state), { flag: 'wx', mode: 0o600, flush: true });
      renameSync(temp, file);
    } finally { rmSync(temp, { force: true }); }
  }
  function usage() {
    const cutoff = now() - hour;
    while (state.starts.length && state.starts[0].at <= cutoff) state.starts.shift();
    const counts = new Map();
    for (const { peer } of state.starts) counts.set(peer, (counts.get(peer) ?? 0) + 1);
    return counts;
  }
  return {
    summary() {
      const counts = usage();
      return { used: state.starts.length, limit: hourly, deferred: pending.size,
        peers: config.peers.map(peer => ({ peer, used: counts.get(peer) ?? 0, limit: perPeer })) };
    },
    waiting(peer, id) {
      if (!pending.has(id)) return false;
      const used = usage().get(peer) ?? 0;
      return used >= perPeer || state.starts.length >= hourly;
    },
    check(peer, id) {
      const used = usage().get(peer) ?? 0;
      if (used < perPeer && state.starts.length < hourly) return 'ready';
      if (pending.has(id)) return 'waiting';
      pending.add(id);
      save();
      return 'deferred';
    },
    record(peer, id) {
      pending.delete(id);
      state.starts.push({ peer, at: now() });
      save();
    },
    reconcile(ids) {
      let changed = false;
      for (const id of pending) if (!ids.has(id)) { pending.delete(id); changed = true; }
      if (changed) save();
    },
  };
}

export function budgetSummary(home) {
  return home ? wakeBudget(home, load({ home }))?.summary() ?? null : null;
}

export async function configureBudget({ home, config, opts }) {
  if (opts.off && (opts.hourly || opts.perPeer)) throw new Error('Choose limits or --off');
  if (opts.off || opts.hourly || opts.perPeer) {
    if (opts.off) delete config.budget;
    else config.budget = limits(opts.hourly, opts.perPeer);
    await saveProfile(home, config);
  }
  console.log(JSON.stringify(budgetSummary(home) ?? { enabled: false }, null, 2));
}
