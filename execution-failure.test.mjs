import test from 'node:test';
import assert from 'node:assert/strict';
import { failureCode, runnerError, runnerReply } from './execution-failure.mjs';

const privateDetail = 'FAKE_KEY /private/path';
function classified(code) {
  return error => {
    assert.equal(error.code, code);
    assert.doesNotMatch(error.message + JSON.stringify(error), /FAKE_KEY|private|path/);
    return true;
  };
}

test('a failed Codex turn discards partial output, including on exit zero', () => {
  const partial = { type: 'item.completed', item: { type: 'agent_message', text: privateDetail } };
  const failure = { type: 'turn.failed', error: { message: `HTTP 429 insufficient_quota ${privateDetail}` } };
  const output = [partial, failure].map(e => JSON.stringify(e)).join('\n');
  for (const failed of [true, false]) assert.throws(() => runnerReply('codex', output, failed), classified('QUOTA'));
  assert.throws(() => runnerReply('codex', JSON.stringify(partial)), classified('INVALID_REPLY'));
});

test('Claude error results and process diagnostics become fixed hints, never evidence', () => {
  for (const [detail, code] of [
    ['API Error: 401', 'AUTH'], ['HTTP 403', 'PERMISSION'], ['429 Too Many Requests', 'RATE_LIMIT'],
    ['model_not_found', 'MODEL'], ['status code: 503', 'SERVICE'], ['ETIMEDOUT', 'TIMEOUT'],
    ['ECONNRESET', 'NETWORK'], ['unknown option', 'RUNNER'], ['unknown', 'EXECUTION_FAILED'],
  ]) {
    const result = `${detail} ${privateDetail}`;
    assert.throws(() => runnerReply('claude', JSON.stringify({ is_error: true, errors: [], result })), classified(code));
    assert.throws(() => runnerReply('claude', '', true, result), classified(code));
  }
  assert.throws(() => runnerReply('claude', privateDetail), classified('INVALID_REPLY'));
  assert.equal(runnerError({ status: 429 }).code, 'RATE_LIMIT');
  assert.equal(failureCode('ENOENT'), 'RUNNER');
  assert.equal(failureCode('constructor'), 'EXECUTION_FAILED');
});

test('successful replies can discuss errors and follow a recoverable Codex error', () => {
  const text = 'The service returned HTTP 401 and then timed out.';
  const events = [{ type: 'error', message: 'retrying' },
    { type: 'item.completed', item: { type: 'agent_message', text } }, { type: 'turn.completed' }];
  assert.equal(runnerReply('codex', events.map(e => JSON.stringify(e)).join('\n')), text);
  assert.equal(runnerReply('claude', JSON.stringify({ is_error: false, result: text })), text);
});

test('Clowder wait replies return terminal content or clarifying questions and never leak failure detail', () => {
  const reply = (value) => JSON.stringify(value, null, 2);
  assert.equal(runnerReply('clowder', reply({ status: 'complete', final: true, content: '  consolidated answer  ' })), 'consolidated answer');
  assert.equal(runnerReply('clowder', reply({ status: 'complete', final: true, content: 'Discussing HTTP 401 and timeout.' })), 'Discussing HTTP 401 and timeout.');
  assert.equal(runnerReply('clowder', reply({ status: 'needs_reply', final: true, content: 'Which branch should I patch?' }), true,
    'emit --wait: agent codex needs a human reply in the topic before this can finish'), 'Which branch should I patch?');
  for (const [value, failed, stderr, code] of [
    [{ status: 'error', final: true, content: '', error: `HTTP 401 unauthorized ${privateDetail}` }, true, 'emit --wait: failed', 'AUTH'],
    [{ status: 'error', final: true, content: `partial ${privateDetail}`, error: 'quota exceeded' }, true, '', 'QUOTA'],
    [{ status: 'complete', final: true, content: '' }, false, '', 'INVALID_REPLY'],
    [{ status: 'progress', final: false, content: privateDetail }, false, '', 'INVALID_REPLY'],
    [{ status: 'complete', final: false, content: privateDetail }, false, '', 'INVALID_REPLY'],
    [{ status: 'needs_reply', content: privateDetail }, true, '', 'EXECUTION_FAILED'],
    [null, true, `emit rejected: invalid or missing ingress credentials ${privateDetail}`, 'AUTH'],
    [{ status: 'complete', final: true, content: privateDetail }, true, `request failed ${privateDetail}`, 'EXECUTION_FAILED'],
  ]) {
    assert.throws(() => runnerReply('clowder', reply(value), failed, stderr), classified(code));
  }
  assert.throws(() => runnerReply('clowder', `emit --wait: timed out after 30s waiting for a reply ${privateDetail}`, true,
    'emit --wait: timed out after 30s waiting for a reply to message msg-1'), classified('TIMEOUT'));
  assert.throws(() => runnerReply('clowder', '已投递事件（rate_limited）→ 话题 t1（消息 m1）'), classified('INVALID_REPLY'));
  assert.throws(() => runnerReply('clowder', 'not json', true, `401 ${privateDetail}`), classified('AUTH'));
});
