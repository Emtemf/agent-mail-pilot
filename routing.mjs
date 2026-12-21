import { saveProfile } from './pilot-setup.mjs';
import { peerAccess } from './identity.mjs';

const isName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
const approved = (config, peer) => isName(peer) && Boolean(peerAccess(config, peer)) && peer.toLowerCase() !== config.agent.toLowerCase();

export function requirePeer(config, peer) {
  if (!approved(config, peer)) throw new Error('Choose another approved mailbox with --peer NAME');
}

// The private profile is already per space. Also bind preferences to the
// mailbox and backend so an edited or copied profile cannot retarget them.
function preferences({ agent, backend, routing }) {
  if (!routing || routing.agent !== agent || routing.backend !== backend) return {};
  return routing.preferences;
}

export async function preference({ action, config, home, opts: { project, peer } }) {
  if (!isName(project)) throw new Error('Use --project ALIAS with mailbox name syntax');
  const { agent, backend } = config;
  const saved = preferences(config);
  if (action === 'remember') {
    requirePeer(config, peer);
    saved[project] = peer;
  } else {
    delete saved[project];
  }
  if (Object.keys(saved).length) config.routing = { agent, backend, preferences: saved };
  else delete config.routing;
  await saveProfile(home, config);
  console.log(action === 'remember' ? `Remembered ${project} -> ${peer} locally.` : `Cleared local preference for ${project}.`);
}

// Save revocation and its dependent preference changes in the same profile write.
export function removePeerPreferences(config, peer) {
  if (!config.routing) return;
  const saved = config.routing.preferences;
  for (const [project, name] of Object.entries(saved)) if (name === peer) delete saved[project];
  if (!Object.keys(saved).length) delete config.routing;
}

const historyWindow = 30 * 24 * 60 * 60 * 1000;
export const generic = new Set('the and you can for with from this that please check help review task verify project are how what which our your'.split(' '));
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
export const tokens = value => (value.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).flatMap(token =>
  /\p{Script=Han}/u.test(token) ? Array.from(segmenter.segment(token), part => part.segment) : [token]);
for (const word of ['帮忙','检查','这个','项目','验证','任务','一下','请问','可以','需要','我们','问题','分析','协作','负责','看看']) generic.add(word);

function unique(names, source) {
  if (names.size > 1) throw new Error(`Ambiguous ${source}. Specify --peer NAME.`);
  return names.values().next().value;
}

// teamSnapshot verifies causal links. Only successful outgoing goals teach a
// route. Count distinct threads after the last failure, independent of bus order.
export function inferPeer(config, { project, text, objective }, { members, threads }, now = Date.now()) {
  const failed = new Map();
  const successes = new Map();
  if (project) {
    for (const item of threads) {
      const { peer, updatedAt, state, thread } = item;
      if (!item.outgoing || item.project !== project || item.ambiguous || !approved(config, peer) ||
          !Number.isFinite(updatedAt) || updatedAt < now - historyWindow || updatedAt > now) continue;
      if (item.kind !== 'goal') continue;
      if (state === 'BLOCKED') failed.set(peer, Math.max(failed.get(peer) ?? 0, updatedAt));
      if (state !== 'DONE') continue;
      if (!successes.has(peer)) successes.set(peer, new Map());
      successes.get(peer).set(thread, updatedAt);
    }
    const proven = new Set();
    for (const [peer, done] of successes) {
      let count = 0;
      for (const date of done.values()) {
        if (date > (failed.get(peer) ?? 0) && ++count >= 2) { proven.add(peer); break; }
      }
    }
    const match = unique(proven, 'project history');
    if (match) return { peer: match, reason: 'project history' };
  }

  const wanted = new Set(tokens(text ?? objective).filter(t => !generic.has(t) &&
    (/\p{Script=Han}/u.test(t) ? t.length >= 2 : t.length >= 3 && /\p{L}/u.test(t))));
  if (project) wanted.add(project.toLowerCase());
  const matches = new Set();
  for (const { name, approved: allowed, registered, status } of members) {
    if (allowed && registered && approved(config, name) && typeof status === 'string' &&
        tokens(status).some(t => wanted.has(t))) matches.add(name);
  }
  const peer = unique(matches, 'capability match');
  if (!peer) throw new Error('No clear approved match. Specify --peer NAME.');
  if (failed.has(peer)) throw new Error('Recent project failure. Review the result and specify --peer NAME.');
  return { peer, reason: 'capability' };
}

export async function resolveRoute({ config, env, opts }) {
  const { project, thread } = opts;
  if (!thread && project) {
    const saved = preferences(config);
    if (Object.hasOwn(saved, project)) {
      requirePeer(config, saved[project]);
      return { peer: saved[project], project, reason: 'local preference' };
    }
  }
  const { teamSnapshot } = await import('./team.mjs');
  const snapshot = await teamSnapshot({ config, env, thread });
  if (!thread) return { ...inferPeer(config, opts, snapshot), project };

  const rows = snapshot.threads.filter(row => row.thread === thread);
  const [chat] = rows;
  // Generated IDs refer to a prior request. Missing history (e.g. revoked peer)
  // must not turn a follow-up into a new chat with a different partner.
  if (!rows.length && opts.peer !== undefined && !snapshot.threadSeen &&
      !/^(?:chat|goal|probe)-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(thread)) {
    return { peer: opts.peer, project, reason: 'new chat' };
  }
  if (rows.length !== 1 || chat.ambiguous || chat.state === 'AMBIGUOUS' || chat.kind !== 'chat') {
    throw new Error('Unknown or ambiguous chat thread. Check --thread ID and space.');
  }
  requirePeer(config, chat.peer);
  if (opts.peer !== undefined && opts.peer !== chat.peer) throw new Error('Cannot change --peer on an existing chat thread.');
  if ((chat.project !== undefined && !isName(chat.project)) || (project !== undefined && project !== chat.project)) {
    throw new Error('Cannot change --project on an existing chat thread.');
  }
  return { peer: chat.peer, project: chat.project, reason: 'chat thread' };
}
