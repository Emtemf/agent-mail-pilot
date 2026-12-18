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
    [[question, project], 'BLOCKED', 'PROJECT_UNAVAILABLE'],
  ]) {
    const [row] = view(messages).threads;
    assert.equal(row.state, state);
    assert.equal(row.reason, reason);
    assert.doesNotMatch(JSON.stringify(row), /private|file\.txt/);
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
  assert.equal(view([question, chatProgress]).presence.get('bob').busyUntil, start + 800_000);
  assert.equal(view([question, chatProgress, response]).presence.get('bob').source, 'RESPONSE');
  assert.equal(view([goal, task, { ...live, from: 'carol' }, { ...live, ts: new Date(now + 1).toISOString() },
    pong, { ...ping, thread: 'wrong' }, { ...response, id: 'random' }]).presence.size, 0);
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
