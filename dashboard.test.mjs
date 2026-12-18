import test from 'node:test';
import assert from 'node:assert/strict';
import { startDashboard } from './dashboard.mjs';

test('local dashboard renders and exposes only redacted pilot status', async t => {
  const { server, url } = await startDashboard();
  t.after(() => server.close());
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /本机只读状态/);
  assert.match(html, /3 秒刷新/);
  assert.doesNotMatch(html, /dangerouslySetInnerHTML/);
  const unauthorized = await fetch(new URL('/api', url));
  assert.equal(unauthorized.status, 404);
});
