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
