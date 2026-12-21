import { failureSource, goalChain } from './goal-chain.mjs';

const isName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
const hasText = value => typeof value === 'string' && value.trim().length > 0;
const progressTtl = 5 * 60_000;
const progressStates = new Map([['received', 'RECEIVED'], ['deferred', 'DEFERRED'], ['running', 'STARTED']]);
const goalTypes = new Set(['GOAL', 'TASK', 'RESULT', 'DONE', 'BLOCKED']);

// Accept only Pilot envelopes. The caller has already checked the recipient
// against the mailbox path. A GOAL lives in the coordinator's own mailbox.
function parse(mail, agent, approved, now) {
  const review = mail?.subject === 'agent-mail-pilot/review';
  if ((!review && mail?.subject !== 'agent-mail-pilot/collab') || !isName(mail.thread) || !isName(mail.id) ||
      typeof mail.body !== 'string' || typeof mail.ts !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(mail.ts)) return;
  const at = Date.parse(mail.ts);
  if (!(at <= now)) return;
  const { thread, id, from, to } = mail;
  let envelope;
  try { envelope = JSON.parse(mail.body); } catch { return; }
  if (!hasText(envelope?.text)) return;
  const { type, text, replyTo, project, failed, needInfo } = envelope;
  if (review !== (type === 'GOAL' && envelope.readOnly === true)) return;
  if (project !== undefined && !isName(project)) return;
  if (failed !== undefined && (typeof failed !== 'boolean' || !['RESULT', 'RESPONSE', 'BLOCKED'].includes(type))) return;
  if (needInfo !== undefined && (type !== 'RESULT' || !Array.isArray(needInfo?.missing) ||
      !needInfo.missing.length || !needInfo.missing.every(hasText))) return;
  const root = type === 'GOAL' || type === 'CHAT' || type === 'PING';
  if (root ? replyTo !== undefined : !isName(replyTo)) return;
  if (type === 'GOAL') {
    if (from !== to) return;
  } else {
    if (from === to) return;
    if (type === 'PING' && text !== 'probe') return;
    if (type === 'PONG' && text !== 'online') return;
    if (type === 'PROGRESS' && !progressStates.has(text)) return;
    if (!goalTypes.has(type) && !['PING', 'PONG', 'CHAT', 'RESPONSE', 'PROGRESS'].includes(type)) return;
  }
  const target = type === 'GOAL' ? envelope.peer : to;
  const peer = from === agent ? target : from;
  if ((from !== agent && target !== agent) || !approved.has(peer)) return;
  return { thread, id, from, to, peer, at, envelope, body: mail.body, archived: mail.archived === true };
}

function index(messages, agent, approved, now) {
  const ids = new Map(), groups = new Map();
  for (const mail of messages) {
    const item = parse(mail, agent, approved, now);
    if (!item) continue;
    const { id, thread, from, to, at, body } = item;
    if (!groups.has(thread)) groups.set(thread, { items: [], conflict: false });
    const group = groups.get(thread);
    const previous = ids.get(id);
    if (previous) {
      // An inbox/read copy is harmless. Never let a reused ID vote twice.
      if (previous.thread === thread && previous.from === from && previous.to === to &&
          previous.at === at && previous.body === body) {
        previous.archived ||= item.archived;
        continue;
      }
      groups.get(previous.thread).conflict = group.conflict = true;
    } else ids.set(id, item);
    group.items.push(item);
  }
  return groups.values();
}

function summary(root, agent, kind) {
  const { thread, peer, at, from, envelope: { project, type } } = root;
  return { thread, peer, ...(project && { project }), kind, outgoing: from === agent,
    ...(type === 'GOAL' && root.envelope.readOnly === true && { readOnly: true }),
    startedAt: at, updatedAt: at, state: type, followUps: 0, localMs: 0, remoteMs: 0, steps: [] };
}

function ambiguous(row) {
  row.ambiguous = true;
  row.state = 'AMBIGUOUS';
  return row;
}

function step(row, item) {
  const entry = { type: item.envelope.type, at: item.at, from: item.from };
  if (item.archived) entry.archived = true;
  if (item.progress) {
    // Keep one observation per stage. For equal timestamps prefer invocation
    // over deferral over acceptance, independently of mailbox enumeration.
    entry.receipts = [];
    for (const stage of progressStates.keys()) {
      const receipt = item.progress.get(stage);
      if (receipt) entry.receipts.push({ stage, at: receipt.at });
    }
    entry.receipts.sort((a, b) => a.at - b.at);
  }
  row.steps.push(entry);
  row.updatedAt = Math.max(row.updatedAt, item.at);
}

// Receipts describe the request, not the entire thread. Preserve historical
// evidence after the busy TTL, but never revive a completed or previous turn.
function pending(row, request, now, activity) {
  const latest = row.steps.at(-1).receipts?.at(-1);
  if (!latest) return;
  row.state = progressStates.get(latest.stage);
  row.updatedAt = Math.max(row.updatedAt, latest.at);
  if (latest.at > now - progressTtl) activity(request.progress.get(latest.stage));
}

function charge(row, actor, ms) {
  if (actor === row.peer) row.remoteMs += Math.max(0, ms);
  else row.localMs += Math.max(0, ms);
}

function failure({ text }) {
  if (text.startsWith('Requested project unavailable or not approved.')) return 'PROJECT_UNAVAILABLE';
  if (text.startsWith('Execution interrupted.')) return 'INTERRUPTED';
  return 'EXECUTION_FAILED';
}

function goalSummary(goal, business, agent, now, activity) {
  const row = summary(goal, agent, 'goal');
  step(row, goal);
  if (!business) return ambiguous(row);
  let chain;
  try { chain = goalChain(business, goal, row.thread); }
  catch { return ambiguous(row); }
  const source = failureSource(chain);
  if (source) row.failure = source;
  let tasks = 0, actor = goal.from;
  for (let i = 1; i < chain.length; i++) {
    const item = chain[i];
    const { type, failed, needInfo, text } = item.envelope;
    const previous = chain[i - 1].envelope;
    if (type === 'TASK') tasks++;
    // Preserve causal order across skewed clocks. Never charge the same
    // elapsed interval twice when a later step has an earlier timestamp.
    charge(row, actor, item.at - row.updatedAt);
    step(row, item);
    row.followUps = Math.max(0, tasks - 1);
    row.state = type;
    actor = item.to;
    if (type === 'RESULT') activity(item);
    if (type === 'BLOCKED' || failed) {
      row.state = 'BLOCKED';
      if (previous.failed) row.reason = failure(previous);
      else if (failed) row.reason = failure(item.envelope);
      else if (previous.needInfo) row.reason = 'NEED_INFO';
      else row.reason = text.startsWith('Task limit reached (') ? 'TASK_LIMIT' : 'BLOCKED';
    } else if (needInfo) row.reason = 'NEED_INFO';
    else delete row.reason;
  }
  if (row.state !== 'DONE' && row.state !== 'BLOCKED') {
    charge(row, actor, now - row.updatedAt);
    if (row.state === 'TASK' || row.state === 'RESULT') pending(row, chain.at(-1), now, activity);
  }
  return row;
}

function chatSummary(questions, replies, agent, now, activity) {
  questions.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const row = summary(questions[0], agent, 'chat');
  row.followUps = questions.length - 1;
  for (const question of questions) {
    step(row, question);
    if (question.envelope.project !== row.project) row.ambiguous = true;
    const response = replies.get(question.id);
    if (response === null) {
      row.ambiguous = true;
      continue;
    }
    // Match each answer to its own turn. Idle time between turns is excluded.
    row.state = 'CHAT';
    delete row.reason;
    if (!response) {
      if (question === questions.at(-1)) {
        charge(row, question.to, now - question.at);
        pending(row, question, now, activity);
      }
      continue;
    }
    step(row, response);
    charge(row, question.to, response.at - question.at);
    activity(response);
    row.state = response.envelope.failed ? 'BLOCKED' : 'RESPONSE';
    if (response.envelope.failed) row.reason = failure(response.envelope);
  }
  return row.ambiguous ? ambiguous(row) : row;
}

export function summarize(messages, agent, peers, now = Date.now()) {
  const threads = [], presence = new Map(), probes = new Map();
  const approved = new Set(peers.filter(name => isName(name) && name.toLowerCase() !== agent.toLowerCase()));
  for (const { items, conflict } of index(messages, agent, approved, now)) {
    const business = new Map(), goals = [], chats = new Map(), requests = new Map();
    const replies = new Map();
    for (const item of items) {
      const { id, peer, envelope: { type } } = item;
      if (goalTypes.has(type)) business.set(id, item);
      if (type === 'GOAL') goals.push(item);
      if (type === 'CHAT') {
        if (!chats.has(peer)) chats.set(peer, []);
        chats.get(peer).push(item);
      }
      if (type === 'CHAT' || type === 'PING' || type === 'TASK' || type === 'RESULT') requests.set(id, item);
    }
    for (const item of items) {
      const { type, replyTo, project } = item.envelope;
      const request = requests.get(replyTo);
      if (!request || request.from !== item.to || request.to !== item.from ||
          (project !== undefined && project !== request.envelope.project)) continue;
      const parent = request.envelope.type;
      if (type === 'PROGRESS' && (parent === 'TASK' || parent === 'CHAT' ||
          (parent === 'RESULT' && item.envelope.text === 'deferred'))) {
        const stage = item.envelope.text;
        request.progress ??= new Map();
        const previous = request.progress.get(stage);
        if (!previous || previous.at < item.at) request.progress.set(stage, item);
      } else if ((type === 'PONG' && parent === 'PING') || (type === 'RESPONSE' && parent === 'CHAT')) {
        replies.set(replyTo, replies.has(replyTo) ? null : item);
      }
    }
    const reused = conflict || goals.length + chats.size > 1;

    // Only a reachable, pending request can confer busy status. Keep the
    // latest probe setting and active work independent of newer evidence.
    function activity(item) {
      if (reused || item.from === agent) return;
      const { from, at, envelope: { type: source, chatEnabled } } = item;
      const seen = presence.get(from) ?? { at, source };
      if (at > seen.at || (at === seen.at && source > seen.source)) Object.assign(seen, { at, source });
      if (source === 'PROGRESS' && item.envelope.text === 'running') {
        seen.busyUntil = Math.max(seen.busyUntil ?? 0, at + progressTtl);
      }
      if (source === 'PONG' && typeof chatEnabled === 'boolean' &&
          (!probes.has(from) || at > probes.get(from) || (at === probes.get(from) && !chatEnabled))) {
        probes.set(from, at);
        seen.chatEnabled = chatEnabled;
      }
      presence.set(from, seen);
    }
    for (const reply of replies.values()) if (reply?.envelope.type === 'PONG') activity(reply);

    for (const goal of goals) {
      const row = goalSummary(goal, conflict || goals.length > 1 ? undefined : business, agent, now, activity);
      threads.push(reused ? ambiguous(row) : row);
    }
    for (const questions of chats.values()) {
      const row = chatSummary(questions, replies, agent, now, activity);
      threads.push(reused ? ambiguous(row) : row);
    }
  }
  threads.sort((a, b) => b.updatedAt - a.updatedAt || a.thread.localeCompare(b.thread) || a.peer.localeCompare(b.peer));
  return { threads, presence };
}
