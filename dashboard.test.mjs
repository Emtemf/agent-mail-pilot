import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardSnapshot, startDashboard } from './dashboard.mjs';
import { cli } from './git-inbox.mjs';
import { identity, signMail } from './identity.mjs';
import { wakeBudget } from './wake-budget.mjs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

test('local dashboard renders and exposes only redacted pilot status', async t => {
  const home = await mkdtemp(join(tmpdir(), 'pilot-dashboard-'));
  t.after(() => rm(home, { force:true, recursive:true }));
  const { server, url } = await startDashboard({ profile:{home, routes:[]} });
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
      '[2026-12-18T12:00:03.000Z] status {"phase":"runner","state":"SECRET_BODY","elapsedMs":43000}',
      '[2026-12-18T12:00:04.000Z] status {"phase":"SECRET_BODY"}',
      '[2026-12-18T12:00:44.000Z] sent RESULT to alice in goal-test (m2) SECRET_BODY C:\\private\\workspace',
    ].join('\n'));
    const config = { agent: 'ztfn', peers: ['alice'], backend: 'same-bus' };
    await writeFile(join(home, 'config.json'), JSON.stringify(config));
    const data = await dashboardSnapshot({ name: 'test', home, config });
    assert.ok(data.events.some(event => event.includes('model · working · 42s')));
    assert.doesNotMatch(JSON.stringify(data), /SECRET_BODY|private|workspace/);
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
      `[${new Date(Date.now() - 120000).toISOString()}] status {"phase":"runner","elapsedMs":42000}`,
      '[2026-12-18T12:00:44.000Z] sent RESULT to alice in thread-1 (m2) SECRET_BODY C:\\private\\workspace',
    ].join('\n'));
    const data = await dashboardSnapshot({ home, routes: [
      { mailbox: 'ztfn', peers: 'alice', runner: 'omp', workspace: 'ignored', chatSince: '2026-12-01T00:00:00Z', backend: 'same-bus' },
      { mailbox: 'alice', peers: 'ztfn', workspace: 'ignored', backend: 'same-bus' },
    ] });
    assert.deepEqual(data.spaces.map(item => item.mailbox), ['ztfn', 'alice']);
    assert.equal(data.spaces[0].health, 'stale');
    assert.equal(data.spaces[1].health, 'legacy');
    assert.ok(data.events.some(event => event.includes('model · working · 42s')));
    assert.doesNotMatch(JSON.stringify(data), /SECRET_BODY|private|workspace/);
    await assert.rejects(dashboardSnapshot({ home, routes: [
      { mailbox: 'ztfn', peers: 'alice', backend: 'bus-a' }, { mailbox: 'alice', peers: 'ztfn', backend: 'bus-b' },
    ] }), /trust boundaries/);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test('a signed space ignores forged receipts, answers, archive claims and registry capabilities; budgets expose counts, not IDs', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pilot-signed-board-'));
  t.after(() => rm(root, { force: true, recursive: true, maxRetries: 5 }));
  const home = join(root, 'local'), other = join(root, 'other'), workspace = join(root, 'workspace');
  await Promise.all([home, other, workspace].map(dir => mkdir(dir)));
  const backend = `file://${join(root, 'bus').replaceAll('\\', '/')}`;
  const config = { agent: 'local', peers: ['bob'], workspace, cli, backend, runner: 'omp', budget: { hourly: 2, perPeer: 1 } };
  const { invite } = await identity({ action: 'invite', home: other, config: { agent: 'bob', peers: ['local'], workspace, backend }, opts: { peer: 'local' } });
  await identity({ action: 'trust', home, config, opts: { invite } });
  const budget = wakeBudget(home, config);
  budget.record('bob', 'first');
  budget.check('bob', 'PRIVATE_QUEUE_ID');
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const storage = await createBackend(backend);
  const bus = new Bus(storage);
  await bus.register('bob', undefined, 'UNSIGNED_CAPABILITY');
  const thread = 'signed-chat', subject = 'agent-mail-pilot/collab';
  const request = signMail(home, { id: 'question', from: 'local', to: 'bob', thread, subject,
    ts: new Date().toISOString(), body: JSON.stringify({ type: 'CHAT', text: 'PRIVATE_BODY' }) });
  await storage.put('inbox/bob/question.json', Buffer.from(JSON.stringify({ ...request, archived: true })));
  for (const type of ['PROGRESS', 'RESPONSE']) {
    await bus.send({ from: 'bob', to: 'local', thread, subject,
      body: JSON.stringify({ type, text: 'running', replyTo: request.id }) });
  }
  const { server, url } = await startDashboard({ profile: { home, config } });
  t.after(() => server.close());
  const html = await (await fetch(url)).text();
  const headers = { 'x-pilot-key': html.match(/const key='([\w-]+)'/)[1] };
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const data = await (await fetch(url + 'api', { headers })).json();
    const [space] = data.spaces;
    if (space.sync === 'loading') { await delay(50); continue; }
    assert.equal(space.sync, 'ok');
    assert.equal(space.members[0].state, 'unknown');
    assert.equal(space.threads[0].state, 'CHAT');
    assert.equal(space.threads[0].steps[0].archived, undefined);
    assert.deepEqual(space.budget, { used: 1, limit: 2, deferred: 1, peers: [{ peer: 'bob', used: 1, limit: 1 }] });
    assert.doesNotMatch(JSON.stringify(data), /UNSIGNED_CAPABILITY|PRIVATE_|pilot-signed-board-|signature|pins/);
    return;
  }
  assert.fail('Signed team snapshot not ready');
});

for (const check of [false, true]) test(`team discovery and scoped no-model checks (automatic=${check})`, async t => {
  const home = await mkdtemp(join(tmpdir(), 'pilot-team-'));
  t.after(() => rm(home, { force:true, recursive:true, maxRetries:5 }));
  const backend = `file://${join(home,'bus').replaceAll('\\','/')}`;
  const config = { agent:'local', peers:['bob'], workspace:home, cli, backend, runner:'omp',
    routing:{ agent:'local', backend, preferences:{api:'bob'} } };
  const save = c => writeFile(join(home,'config.json'), JSON.stringify(c));
  await save(config);
  const { Bus, createBackend } = await import(pathToFileURL(join(dirname(cli), 'index.js')).href);
  const bus = new Bus(await createBackend(backend));
  await bus.register('bob', undefined, '接口测试');
  await bus.register('other', undefined, 'database');
  const subject = 'agent-mail-pilot/collab';
  await bus.send({ from:'local', to:'bob', thread:'chat1', subject, body:JSON.stringify({type:'CHAT',text:'NO_BODY'}) });
  if (check) await bus.inbox('bob', { deliver() {} });
  const { server, url } = await startDashboard({ profile:{home, config}, check });
  t.after(() => server.close());
  const html = await (await fetch(url)).text();
  const headers = { 'x-pilot-key':html.match(/const key='([\w-]+)'/)[1], Origin:new URL(url).origin };
  const api = () => fetch(url+'api',{headers});
  const probe = (peer, requestHeaders = headers) => fetch(`${url}probe?agent=local&peer=${peer}`,{method:'POST',headers:requestHeaders});
  async function until(read, ok) {
    const deadline = Date.now()+10000;
    while (Date.now()<deadline) { const value=await read(); if(ok(value)) return value; await delay(50); }
    assert.fail('No matching dashboard or mailbox state');
  }
  const read = async () => (await (await api()).json()).spaces[0];
  const data = await until(read, d=>d.syncedAt);
  assert.equal(data.members.find(m=>m.name==='other').approved,false);
  const bob = data.members.find(m=>m.name==='bob');
  assert.equal(bob.status,'接口测试');
  assert.deepEqual(bob.projects,['api']);
  assert.equal(bob.state,'unknown');
  assert.equal(data.threads[0].state,'CHAT');
  assert.equal(Boolean(data.threads[0].steps[0].archived),check);
  assert.equal(data.git,false);
  assert.doesNotMatch(JSON.stringify(data),/NO_BODY|pilot-team-/);
  assert.equal((await probe('other')).status,409);
  assert.equal((await probe('bob',{...headers,Origin:'https://example.org'})).status,404);
  const requests = async () => (await bus.peek('bob')).filter(m=>JSON.parse(m.body).type==='PING');
  if (!check) {
    assert.deepEqual(await requests(),[]);
    assert.equal((await probe('bob')).status,202);
  }
  const [ping] = await until(requests, messages=>messages.length);
  const sent = await until(read, d=>d.members.some(m=>m.name==='bob' && m.probeTiming));
  const pending = sent.members.find(m=>m.name==='bob');
  assert.equal(pending.probe,'checking');
  assert.ok(pending.probeTiming.submitMs >= 0);
  assert.equal(pending.probeTiming.waitMs,undefined);
  assert.equal((await probe('bob')).status,409);
  await bus.send({ from:'bob', to:'local', thread:ping.thread, subject,
    body:JSON.stringify({type:'PONG',text:'online',replyTo:ping.id,chatEnabled:true}) });
  const recent = await until(read,d=>d.members.some(m=>m.probe==='online'));
  assert.equal(recent.members.find(m=>m.name==='bob').state,'recent');
  const { submitMs, waitMs } = recent.members.find(m=>m.name==='bob').probeTiming;
  assert.ok(submitMs >= 0 && waitMs >= 0);
  assert.equal(recent.members.find(m=>m.name==='other').probeTiming, undefined);
  assert.deepEqual((await requests()).map(m=>m.id),[ping.id]);
  assert.deepEqual(await bus.peek('other'),[]);
  await save({...config, peers:[]});
  assert.equal((await api()).status,503);
  assert.equal((await probe('bob')).status,503);
});

for (const delivered of [false, true]) test(`a probe failure distinguishes submission from reply lookup (sent=${delivered})`, async t => {
  const home = await mkdtemp(join(tmpdir(),'pilot-probe-'));
  t.after(() => rm(home, { force:true, recursive:true, maxRetries:5 }));
  // A CLI without a sibling SDK can submit mail but cannot observe replies.
  const command = join(home,'send-only.cjs');
  if (delivered) await writeFile(command, `import(${JSON.stringify(pathToFileURL(cli).href)})`);
  const config = { agent:'local', peers:['bob'], workspace:home, cli:command,
    backend:`file://${join(home,'bus').replaceAll('\\','/')}`, runner:'omp' };
  await writeFile(join(home,'config.json'),JSON.stringify(config));
  const { server, url } = await startDashboard({profile:{home,config}});
  t.after(() => server.close());
  const html = await (await fetch(url)).text();
  const headers = { 'x-pilot-key':html.match(/const key='([\w-]+)'/)[1], Origin:new URL(url).origin };
  assert.equal((await fetch(url+'probe?agent=local&peer=bob',{method:'POST',headers})).status,202);
  const deadline = Date.now()+10000;
  while (Date.now()<deadline) {
    const data = await (await fetch(url+'api',{headers})).json();
    const member = data.spaces[0].members[0];
    if (member.probe === 'checking') { await delay(50); continue; }
    assert.equal(member.probe,delivered?'read-error':'unconfirmed');
    assert.equal(member.state,'unknown');
    assert.equal(Boolean(member.probeTiming),delivered);
    assert.doesNotMatch(JSON.stringify(data),/pilot-probe-|send-only/);
    return;
  }
  assert.fail('Probe never completed');
});
