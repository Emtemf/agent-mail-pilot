import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize } from './timeline.mjs';

const start = Date.parse('2026-01-01T00:00:00Z');
const now = start + 600_000;
const secret = 'private C:\\work\\file.txt\n';
function mail(id, type, from, to, ms, fields = {}, thread = 'discussion') {
  return { thread, id, from, to, ts: new Date(start + ms).toISOString(), subject: 'agent-mail-pilot/collab',
    body: JSON.stringify({ type, text: secret, ...fields }) };
}
const view = (messages, agent = 'alice') => summarize(messages, agent, ['alice', 'bob', 'carol'], now);
const goal = mail('g', 'GOAL', 'alice', 'alice', 0, { peer: 'bob', project: 'web' });
const task = mail('t', 'TASK', 'alice', 'bob', 10, { replyTo: 'g', project: 'web' });
const result = mail('r', 'RESULT', 'bob', 'alice', 30, { replyTo: 't' });
const done = mail('d', 'DONE', 'alice', 'bob', 40, { replyTo: 'r' });
const missing = mail('r', 'RESULT', 'bob', 'alice', 30, { replyTo: 't', needInfo: { missing: [secret] } });
const question = mail('q', 'CHAT', 'alice', 'bob', 20);
const response = mail('a', 'RESPONSE', 'bob', 'alice', 40, { replyTo: 'q' });

test('causal goal timing, duplicate inbox/read mail, follow-up and safe projection from either side', () => {
  const messages = [goal, task, missing,
    mail('next', 'TASK', 'alice', 'bob', 50, { replyTo: 'r', project: 'web' }),
    mail('answer', 'RESULT', 'bob', 'alice', 60, { replyTo: 'next' }),
    mail('finish', 'DONE', 'alice', 'bob', 100, { replyTo: 'answer' }),
    { ...goal, path: secret }, { ...task },
    mail('fake', 'DONE', 'alice', 'carol', 200, { replyTo: 'answer' }),
    mail('stray', 'RESULT', 'bob', 'alice', 500, { replyTo: 'unknown' })].reverse();
  const { threads, presence } = view(messages);
  assert.deepEqual(threads, [{ thread: 'discussion', peer: 'bob', project: 'web', kind: 'goal', outgoing: true,
    startedAt: start, updatedAt: start + 100, state: 'DONE', followUps: 1, localMs: 70, remoteMs: 30,
    steps: [['GOAL', 0, 'alice'], ['TASK', 10, 'alice'], ['RESULT', 30, 'bob'], ['TASK', 50, 'alice'],
      ['RESULT', 60, 'bob'], ['DONE', 100, 'alice']].map(([type, ms, from]) => ({ type, at: start + ms, from })) }]);
  assert.deepEqual(presence, new Map([['bob', { at: start + 60, source: 'RESULT' }]]));
  const incoming = view(messages, 'bob');
  assert.deepEqual(incoming.threads, [{ ...threads[0], peer: 'alice', outgoing: false, localMs: 30, remoteMs: 70 }]);
  assert.equal(incoming.presence.size, 0);
});

test('pending turns charge the expected actor, preserving causal order under clock skew', () => {
  const skew = { ...result, ts: new Date(start + 5).toISOString() };
  const [pending] = view([skew, task, goal]).threads;
  assert.equal(pending.state, 'RESULT');
  assert.equal(pending.updatedAt, start + 10);
  assert.equal(pending.localMs, 600_000);
  assert.equal(pending.remoteMs, 0);
  assert.equal(view([task, goal]).threads[0].remoteMs, 599_990);
  assert.equal(view([goal]).threads[0].localMs, 600_000);
});

test('requires a real, unambiguous linked success before crediting DONE', () => {
  const failed = mail('r', 'RESULT', 'bob', 'alice', 30, { replyTo: 't', failed: true });
  for (const messages of [
    [goal, mail('claim', 'DONE', 'alice', 'bob', 1, { replyTo: 'g' })],
    [goal, task, missing, done], [goal, task, failed, done],
    [goal, task, result, done, { ...result, id: 'r2' }],
    [goal, task, result, done, { ...result, body: failed.body }],
    [goal, task, result, done, { ...goal, id: 'g2' }],
    [goal, task, result, done, question],
    [goal, task, result, done, { ...done, id: 'fork' }],
    [goal, task, result, { ...done, ts: new Date(now + 1).toISOString() }],
    [goal, task, { ...result, thread: 'elsewhere' }, done],
    [goal, task, { ...result, from: 'carol' }, done],
    [goal, task, result, { ...done, from: 'bob', to: 'alice' }],
    [goal, { ...task, body: JSON.stringify({ type: 'TASK', text: secret, replyTo: 'g', project: 'other' }) }, result, done],
    [goal, task, { ...result, body: JSON.stringify({ type: 'RESULT', text: secret, replyTo: 't', failed: 'no' }) }, done],
  ]) {
    assert.equal(view(messages).threads.some(row => row.state === 'DONE'), false);
  }
});

test('missing inputs, execution failures and explicit blocks expose only fixed reason codes', () => {
  const block = mail('b', 'BLOCKED', 'alice', 'bob', 35, { replyTo: 'r' });
  const failed = mail('r', 'RESULT', 'bob', 'alice', 30, { replyTo: 't', failed: true });
  const project = mail('a', 'RESPONSE', 'bob', 'alice', 40, { replyTo: 'q', failed: true,
    text: 'Requested project unavailable or not approved. ' + secret });
  for (const [messages, state, reason] of [
    [[goal, task, missing], 'RESULT', 'NEED_INFO'],
    [[goal, task, missing, block], 'BLOCKED', 'NEED_INFO'],
    [[goal, task, result, block], 'BLOCKED', 'BLOCKED'],
    [[goal, task, failed, block], 'BLOCKED', 'EXECUTION_FAILED'],
    [[goal, task, mail('r', 'RESULT', 'bob', 'alice', 30, { replyTo: 't', failed: true, failureCode: 'AUTH' }), block], 'BLOCKED', 'AUTH'],
    [[question, mail('a', 'RESPONSE', 'bob', 'alice', 40, { replyTo: 'q', failed: true, failureCode: secret })], 'BLOCKED', 'EXECUTION_FAILED'],
    [[question, project], 'BLOCKED', 'PROJECT_UNAVAILABLE'],
  ]) {
    const [row] = view(messages).threads;
    assert.equal(row.state, state);
    assert.equal(row.reason, reason);
    assert.doesNotMatch(JSON.stringify(row), /private|file\.txt/);
  }
});

test('both sides can find the failed listener input even after the coordinator echoes the failure', () => {
  const failed = mail('r', 'RESULT', 'bob', 'alice', 30, { replyTo: 't', failed: true });
  const blocked = mail('b', 'BLOCKED', 'alice', 'bob', 40, { replyTo: 'r', failed: true });
  for (const viewer of ['alice', 'bob']) {
    const source = (...tail) => view([goal, task, ...tail], viewer).threads[0].failure;
    assert.deepEqual(source(failed, blocked), { mailbox: 'bob', requestId: 't' });
    assert.deepEqual(source(result, blocked), { mailbox: 'alice', requestId: 'r' });
    assert.equal(source(result, done), undefined);
  }
});

test('chat follows the latest question, excludes idle gaps and never treats a question as presence', () => {
  const next = mail('next', 'CHAT', 'bob', 'alice', 500_000);
  const { threads: [row], presence } = view([next, response, question, { ...response }]);
  assert.equal(row.state, 'CHAT');
  assert.equal(row.outgoing, true);
  assert.equal(row.followUps, 1);
  assert.equal(row.localMs, 100_000);
  assert.equal(row.remoteMs, 20);
  assert.deepEqual(presence.get('bob'), { at: start + 40, source: 'RESPONSE' });
  const answer = mail('reply', 'RESPONSE', 'alice', 'bob', 510_000, { replyTo: 'next' });
  const completed = view([question, next, answer, response]);
  assert.equal(completed.threads[0].state, 'RESPONSE');
  assert.equal(completed.threads[0].localMs, 10_000);
  assert.equal(view([next, answer]).presence.size, 0);
});

test('thread reuse across peers, projects and competing answers fails closed for routing', () => {
  const other = mail('other', 'CHAT', 'carol', 'alice', 30);
  const { threads } = view([question, other, response]);
  assert.deepEqual(threads.map(row => [row.peer, row.followUps, row.state]),
    [['bob', 0, 'AMBIGUOUS'], ['carol', 0, 'AMBIGUOUS']]);
  assert.equal(view([question, other, response]).presence.size, 0);
  const switched = mail('switch', 'CHAT', 'alice', 'bob', 30, { project: 'other' });
  assert.equal(view([question, switched]).threads[0].ambiguous, true);
  const conflict = view([question, response, { ...response, id: 'duplicate' }]);
  assert.equal(conflict.threads[0].state, 'AMBIGUOUS');
  assert.equal(conflict.presence.size, 0);
});

test('presence requires a linked probe or reply and expires busy status at exactly five minutes', () => {
  const ping = mail('p', 'PING', 'alice', 'bob', 5, { text: 'probe' }, 'probe');
  const pong = mail('online', 'PONG', 'bob', 'alice', 10, { text: 'online', replyTo: 'p', chatEnabled: false }, 'probe');
  const live = mail('work', 'PROGRESS', 'bob', 'alice', 300_001, { text: 'running', replyTo: 't' });
  const history = [pong, ping, goal, task, live];
  const snapshot = view(history);
  assert.deepEqual(snapshot.presence.get('bob'), { at: start + 300_001, source: 'PROGRESS', chatEnabled: false, busyUntil: now + 1 });
  assert.equal(snapshot.threads.length, 1);
  assert.deepEqual(summarize(history, 'alice', ['bob'], now + 1).presence.get('bob'),
    { at: start + 10, source: 'PONG', chatEnabled: false });
  assert.deepEqual(view([...history, result]).presence.get('bob'), { at: start + 30, source: 'RESULT', chatEnabled: false });
  const chatProgress = mail('work', 'PROGRESS', 'bob', 'alice', 500_000, { text: 'received', replyTo: 'q' });
  assert.deepEqual(view([question, chatProgress]).presence.get('bob'), { at: start + 500_000, source: 'PROGRESS' });
  assert.equal(view([question, chatProgress, response]).presence.get('bob').source, 'RESPONSE');
  assert.equal(view([goal, task, { ...live, from: 'carol' }, { ...live, ts: new Date(now + 1).toISOString() },
    pong, { ...ping, thread: 'wrong' }, { ...response, id: 'random' }]).presence.size, 0);
});

test('archiving and probes do not certify acceptance or execution of a business request', () => {
  const ping = mail('ping', 'PING', 'alice', 'bob', 500_000, { text: 'probe' });
  const pong = mail('pong', 'PONG', 'bob', 'alice', 500_001, { text: 'online', replyTo: 'ping' });
  const invalid = [
    mail('wrong', 'PROGRESS', 'bob', 'alice', 500_002, { text: 'running', replyTo: 'ping' }),
    mail('other', 'PROGRESS', 'carol', 'alice', 500_003, { text: 'received', replyTo: 'q' }),
    mail('reverse', 'PROGRESS', 'alice', 'bob', 500_004, { text: 'running', replyTo: 'q' }),
    mail('alias', 'PROGRESS', 'bob', 'alice', 500_005, { text: 'deferred', replyTo: 'q', project: 'web' }),
    mail('late', 'PROGRESS', 'bob', 'alice', 600_001, { text: 'received', replyTo: 'q' }),
  ];
  const archived = { ...question, archived: true };
  for (const copies of [[archived, question], [question, archived]]) {
    const { threads, presence } = view([...copies, ...invalid, ping, pong]);
    assert.deepEqual(threads.map(t => t.state), ['CHAT']);
    assert.deepEqual(threads[0].steps, [{ type: 'CHAT', at: start + 20, from: 'alice', archived: true }]);
    assert.deepEqual(presence.get('bob'), { at: start + 500_001, source: 'PONG' });
  }
  assert.deepEqual(view([ping, pong, ...invalid]).threads, []);
});

test('accepted, deferred and started receipts do not change wait accounting, survive TTL, and yield to results', () => {
  const signal = (text, ms) => mail(text, 'PROGRESS', 'bob', 'alice', ms, { replyTo: 't', text, note: secret });
  const received = signal('received', 350_000), deferred = signal('deferred', 400_000), running = signal('running', 400_000);
  const held = [goal, task, deferred, received];
  assert.equal(view([goal, task, received]).threads[0].state, 'RECEIVED');
  const { threads: [row], presence } = view(held);
  assert.equal(row.state, 'DEFERRED');
  assert.equal(row.updatedAt, start + 400_000);
  assert.equal(row.remoteMs, 599_990);
  assert.equal(presence.get('bob').busyUntil, undefined);
  const started = [running, ...held];
  assert.equal(view(started).threads[0].state, 'STARTED');
  assert.equal(view(started).presence.get('bob').busyUntil, start + 700_000);
  const expired = summarize(started.toReversed(), 'alice', ['bob'], start + 700_000);
  assert.equal(expired.presence.size, 0);
  assert.equal(expired.threads[0].state, 'STARTED');
  assert.deepEqual(expired.threads[0].steps.at(-1).receipts, [
    { stage: 'received', at: start + 350_000 }, { stage: 'deferred', at: start + 400_000 }, { stage: 'running', at: start + 400_000 },
  ]);
  assert.equal(view([...started, result]).threads[0].state, 'RESULT');
  const completed = view([...started, result, done]);
  assert.equal(completed.threads[0].state, 'DONE');
  assert.equal(completed.threads[0].updatedAt, start + 40);
  assert.doesNotMatch(JSON.stringify(completed.threads), /private|file\.txt/);
  const next = mail('next', 'TASK', 'alice', 'bob', 50, { replyTo: 'r', project: 'web' });
  assert.equal(view([...started, result, next]).threads[0].state, 'TASK');
});

test('the coordinator can defer a result, but only a linked successful DONE accepts it', () => {
  const hold = mail('hold', 'PROGRESS', 'alice', 'bob', 500_000, { replyTo: 'r', text: 'deferred' });
  const history = [goal, task, result, hold];
  const { threads: [row], presence } = view(history, 'bob');
  assert.equal(row.state, 'DEFERRED');
  assert.equal(row.steps.at(-1).type, 'RESULT');
  assert.equal(row.remoteMs, 599_980);
  assert.deepEqual(presence.get('alice'), { at: start + 500_000, source: 'PROGRESS' });
  assert.equal(view([goal, task, missing, hold]).threads[0].reason, 'NEED_INFO');
  assert.equal(view([...history, done], 'bob').threads[0].state, 'DONE');
  assert.equal(view([...history, done], 'bob').presence.size, 0);
});

test('a reversed chat follow-up uses its own receipts, not the earlier question or a stale deferral', () => {
  const deferred = mail('d', 'PROGRESS', 'bob', 'alice', 500_000, { replyTo: 'q', text: 'deferred' });
  assert.equal(view([question, deferred]).threads[0].state, 'DEFERRED');
  const follow = mail('next', 'CHAT', 'bob', 'alice', 500_010);
  const received = mail('ok', 'PROGRESS', 'alice', 'bob', 500_020, { replyTo: 'next', text: 'received' });
  const history = [question, deferred, response, follow, received];
  const { threads: [row], presence } = view(history);
  assert.equal(row.state, 'RECEIVED');
  assert.equal(row.localMs, 99_990);
  assert.equal(presence.get('bob').source, 'RESPONSE');
  assert.equal(view(history, 'bob').presence.get('alice').busyUntil, undefined);
});

test('review subject is restricted to read-only GOAL and follows ordinary linked business replies', () => {
  const subject = 'agent-mail-pilot/review';
  const readOnly = item => ({ ...item, body: JSON.stringify({ ...JSON.parse(item.body), readOnly: true }) });
  const review = { ...readOnly(goal), subject };
  const [row] = view([review, readOnly(task), readOnly(result), readOnly(done)]).threads;
  assert.equal(row.state, 'DONE');
  assert.equal(row.readOnly, true);
  assert.deepEqual(view([{ ...goal, subject }, { ...question, subject }]).threads, []);
  assert.equal(view([review, { ...readOnly(task), subject }, readOnly(result), readOnly(done)]).threads[0].state, 'GOAL');
  assert.equal(view([review, task, result, done]).threads[0].state, 'AMBIGUOUS');
});

test('malformed, unrelated, future and unapproved mail cannot seed a thread or presence', () => {
  assert.deepEqual(view([null, { name: 'bob', status: 'online' }, { ...question, subject: 'other' },
    { ...question, thread: '../path' }, { ...question, body: '{' }, { ...question, body: 'null' },
    { ...question, body: { type: 'CHAT', text: secret } }, { ...question, ts: '5' },
    { ...question, ts: new Date(now + 1).toISOString() }, { ...question, to: 'unknown' },
    { ...question, from: 'carol' }, { ...goal, to: 'bob' }, { ...goal, from: 'carol', to: 'carol' },
    mail('bad', 'CHAT', 'alice', 'bob', 1, { project: secret }), task, result, done, response]),
  { threads: [], presence: new Map() });
});
