import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardSnapshot, startDashboard } from './dashboard.mjs';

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

test('dashboard timing events exclude mail bodies and workspace paths', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const home = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
  try {
    await writeFile(join(home, 'service.log'), [
      '[2026-12-18T12:00:00.000Z] received TASK to alice in goal-test (m1)',
      '[2026-12-18T12:00:02.000Z] status {"phase":"runner","elapsedMs":42000}',
      '[2026-12-18T12:00:44.000Z] sent RESULT to alice in goal-test (m2) SECRET_BODY C:\\private\\workspace',
    ].join('\n'));
    const { events } = await dashboardSnapshot({ name: 'test', home, config: { agent: 'ztfn', peers: ['alice'], backend: 'same-bus' } });
    assert.ok(events.some(event => event.includes('model · working · 42s')));
    assert.doesNotMatch(JSON.stringify(events), /SECRET_BODY|private|workspace/);
  } finally { await rm(home, { recursive: true, force: true }); }
});
test('legacy routes render the real mailbox and activity log without combining teams', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const home = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
  try {
    await writeFile(join(home, 'listener-listen.log'), [
      '[2026-12-18T12:00:00.000Z] received alice TASK task-1 thread-1',
      '[2026-12-18T12:00:02.000Z] status {"phase":"runner","elapsedMs":42000}',
      '[2026-12-18T12:00:44.000Z] sent RESULT to alice in thread-1 (m2) SECRET_BODY C:\\private\\workspace',
    ].join('\n'));
    const data = await dashboardSnapshot({ home, routes: [
      { mailbox: 'ztfn', peers: 'alice', runner: 'omp', workspace: 'ignored', chatSince: '2026-12-01T00:00:00Z', backend: 'same-bus' },
      { mailbox: 'alice', peers: 'ztfn', workspace: 'ignored', backend: 'same-bus' },
    ] });
    assert.deepEqual(data.spaces.map(item => item.mailbox), ['ztfn', 'alice']);
    assert.equal(data.spaces[0].health, 'legacy');
    assert.ok(data.events.some(event => event.includes('model · working · 42s')));
    assert.doesNotMatch(JSON.stringify(data), /SECRET_BODY|private|workspace/);
    await assert.rejects(dashboardSnapshot({ home, routes: [
      { mailbox: 'ztfn', peers: 'alice', backend: 'bus-a' }, { mailbox: 'alice', peers: 'ztfn', backend: 'bus-b' },
    ] }), /trust boundaries/);
  } finally { await rm(home, { recursive: true, force: true }); }
});
