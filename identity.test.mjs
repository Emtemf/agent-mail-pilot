import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { identity, inspectInvite, mailVerifier, peerAccess, prepareJoin, removeIdentityPeer,
  replayGuard, signMail, strictProfile, verifyMail } from './identity.mjs';
import { load } from './pilot-spaces.mjs';
import { saveProfile } from './pilot-setup.mjs';

const backend = 'git+https://example.org/team/mail.git?branch=work&channel=private';
const mail = () => ({ id: randomUUID(), ts: new Date().toISOString(), from: 'alice', to: 'bob',
  thread: 'chat-1', subject: 'agent-mail-pilot/collab', body: JSON.stringify({ type: 'CHAT', text: 'hello' }) });
const run = (ctx, action, opts = {}) => identity({ ...ctx, action, opts });
const invite = (ctx, peer, hours) => run(ctx, 'invite', { peer, hours });
const trust = (ctx, invite, access) => run(ctx, 'trust', { invite, access });

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'pilot-identity-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 4 }));
  const workspace = join(root, 'work');
  mkdirSync(workspace);
  function make(agent, ...peers) {
    const home = mkdtempSync(join(root, `${agent}-`));
    return { home, config: { agent, peers, backend, workspace, allowWrite: false } };
  }
  return { make, alice: make('alice', 'bob', 'carol'), bob: make('bob', 'alice') };
}

async function pair(t) {
  const profiles = fixture(t);
  const { alice, bob } = profiles;
  await trust(bob, (await invite(alice, 'bob')).invite);
  await trust(alice, (await invite(bob, 'alice')).invite);
  return profiles;
}

test('an invite is not activation; joining uses only explicitly confirmed local settings and a reciprocal pin', async t => {
  const { alice, bob } = fixture(t);
  await saveProfile(alice.home, alice.config);
  const { invite: token, fingerprint } = await invite(alice, 'bob');
  assert.equal(strictProfile(alice.home), false);
  const unsigned = mail();
  assert.equal(signMail(alice.home, unsigned), unsigned);
  assert.equal(verifyMail(alice.home, unsigned), true);
  assert.equal(inspectInvite(token).fingerprint, fingerprint);
  const opts = { invite: token, workspace: bob.config.workspace, runner: 'codex' };
  const prepare = () => prepareJoin({ home: bob.home, opts });
  assert.throws(prepare, /--backend/);
  opts.backend = backend.replace('private', 'other');
  assert.throws(prepare, /--backend/);
  opts.backend = backend;
  opts.agent = 'mallory';
  assert.throws(prepare, /instead/);
  delete opts.agent;
  opts.access = 'write';
  assert.throws(prepare, /--allow-write/);
  assert.equal(existsSync(join(bob.home, 'signing-key.pem')), false);
  opts.access = 'chat';
  bob.config.identity = prepare();
  assert.deepEqual(opts, { invite: token, workspace: bob.config.workspace, runner: 'codex', backend,
    agent: 'bob', peers: 'alice', access: 'chat' });
  assert.equal(peerAccess(bob.config, 'alice'), 'chat');
  await saveProfile(bob.home, bob.config);
  assert.equal(verifyMail(bob.home, unsigned), false);
  const reply = await invite(bob, 'alice');
  const result = await trust(alice, reply.invite);
  assert.equal(result.fingerprint, fingerprint);
  assert.equal(result.peers.find(p => p.peer === 'bob').fingerprint, reply.fingerprint);
  assert.equal(peerAccess(alice.config, 'carol'), undefined);
  assert.equal(verifyMail(bob.home, signMail(alice.home, unsigned)), true);
});

test('verified receipts survive restart without suppressing a fresh identical request', async t => {
  const { alice, bob } = await pair(t);
  const first = signMail(alice.home, mail());
  const guard = replayGuard(bob.home, bob.config);
  assert.equal(guard.seen(first), false);
  guard.remember(first);
  const restarted = replayGuard(bob.home, load(bob));
  assert.ok(restarted.seen({ ...first }));
  assert.equal(restarted.seen(signMail(alice.home, mail())), false);
});

test('strict signatures bind raw body, destination, scope and final SDK ID and time; signed self-goals are readable', async t => {
  const { alice, bob } = await pair(t);
  const valid = mailVerifier(bob.home);
  const input = mail();
  const signed = signMail(alice.home, input);
  assert.equal(input.signature, undefined);
  assert.equal(signed.body, input.body);
  assert.ok(valid(JSON.parse(JSON.stringify(signed))));
  for (const [field, value] of Object.entries({ id: randomUUID(), ts: '2000-01-01T00:00:00Z', from: 'bob', to: 'alice',
    subject: 'agent-mail-pilot/knowledge', thread: 'chat-2', body: input.body + ' ', signature: signed.signature + '=' })) {
    assert.equal(valid({ ...signed, [field]: value }), false, field);
  }
  assert.equal(valid({ ...signed, signature: ['invalid'] }), false);
  assert.equal(valid({ ...signed, signature: undefined }), false);
  assert.equal(verifyMail({ ...bob.config, backend: backend + '2' }, signed), false);
  assert.throws(() => signMail(alice.home, { ...input, id: undefined }), /ID/);
  assert.throws(() => signMail(alice.home, { ...input, from: 'bob' }), /local/);
  assert.throws(() => signMail(alice.home, { ...input, to: 'carol' }), /pinned/);
  const goal = signMail(alice.home, { ...mail(), to: 'alice', body: JSON.stringify({ type: 'GOAL', peer: 'bob' }) });
  assert.ok(valid(goal));
  assert.ok(verifyMail(alice.home, goal));
  if (process.platform !== 'win32') assert.equal(statSync(join(alice.home, 'signing-key.pem')).mode & 0o077, 0);
  unlinkSync(join(alice.home, 'signing-key.pem'));
  assert.throws(() => signMail(alice.home, input), /Missing signing key/);
  await assert.rejects(invite(alice, 'bob'), /Missing signing key/);
  assert.equal(verifyMail(alice.home, input), false);
});

test('pin substitution requires removal; deleting the last peer cannot restore unsigned mail or carry over access', async t => {
  const { bob, make } = await pair(t);
  const impostor = make('alice');
  const replacement = await invite(impostor, 'bob');
  await assert.rejects(trust(bob, replacement.invite), /Different pinned key/);
  assert.deepEqual(load(bob), bob.config);
  await run(bob, 'access', { peer: 'alice', access: 'probe' });
  assert.equal(peerAccess(load(bob), 'alice'), 'probe');
  bob.config.peers = [];
  removeIdentityPeer(bob.config, 'alice');
  assert.equal(strictProfile(bob.config), true);
  assert.equal(verifyMail(bob.config, mail()), false);
  bob.config.peers.push('alice');
  assert.equal(peerAccess(bob.config, 'alice'), undefined);
  await assert.rejects(run(bob, 'access', { peer: 'alice', access: 'read' }), /trust/);
  await trust(bob, replacement.invite);
  assert.equal(peerAccess(load(bob), 'alice'), 'read');
});

test('only explicit local write grants survive in signed mode; re-trust cannot elevate a restriction', async t => {
  const { alice, bob } = fixture(t);
  alice.config.allowWrite = true;
  assert.equal(peerAccess(alice.config, 'bob'), 'write');
  await run(alice, 'access', { peer: 'carol', access: 'probe' });
  assert.equal(peerAccess(load(alice), 'carol'), 'probe');
  const { invite: token } = await invite(bob, 'alice');
  await trust(alice, token);
  assert.equal(peerAccess(alice.config, 'bob'), 'read');
  await run(alice, 'access', { peer: 'bob', access: 'chat' });
  await trust(alice, token);
  assert.equal(peerAccess(alice.config, 'bob'), 'chat');
  await run(alice, 'access', { peer: 'bob', access: 'write' });
  assert.equal(peerAccess(load(alice), 'bob'), 'write');
  alice.config.allowWrite = false;
  assert.equal(peerAccess(alice.config, 'bob'), 'read');
  await assert.rejects(run(alice, 'access', { peer: 'bob', access: 'write' }), /--allow-write/);
  await assert.rejects(run(alice, 'access', { peer: 'bob', access: 'admin' }), /--access/);
});

test('invitation tampering, wrong mailbox, stale tokens and correctly signed extension fields are refused', async t => {
  const { alice, bob } = fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const { invite: token } = await invite(alice, 'bob', '1');
  const [version, payload, signature] = token.split('.');
  const data = JSON.parse(Buffer.from(payload, 'base64url'));
  data[1] = 'mallory';
  const pack = () => `${version}.${Buffer.from(JSON.stringify(data)).toString('base64url')}`;
  assert.throws(() => inspectInvite(`${pack()}.${signature}`), /Invalid/);
  await assert.rejects(trust(alice, token), /another mailbox/);
  await assert.rejects(invite(bob, 'alice', '169'), /--hours/);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  data[1] = 'bob';
  data[5] = publicKey.export({ format: 'jwk' }).x;
  data.push({ runner: 'omp', allowWrite: true, cli: 'elsewhere' });
  const extended = `${pack()}.${sign(null, Buffer.from(pack()), privateKey).toString('base64url')}`;
  await assert.rejects(trust(bob, extended), /Invalid/);
  t.mock.timers.tick(3600000);
  await assert.rejects(trust(bob, token), /expired/);
  assert.equal(existsSync(join(bob.home, 'signing-key.pem')), false);
});

test('local bus paths stay private, URL credentials are refused and project roots cannot host signing keys', async t => {
  const { alice, bob } = fixture(t);
  alice.config.backend = 'git+https://user:pass@example.org/mail.git';
  await assert.rejects(invite(alice, 'bob'), /credentials/);
  alice.config.backend = bob.config.backend = 'file:///private/local/mail';
  const result = await invite(alice, 'bob');
  assert.doesNotMatch(Buffer.from(result.invite.split('.')[1], 'base64url').toString(), /private\/local/);
  await trust(bob, result.invite);
  assert.equal(strictProfile(bob.home), true);
  bob.config.projects = { nested: bob.home };
  await assert.rejects(invite(bob, 'alice'), /private profile/);
  await assert.rejects(invite({ ...alice, home: alice.config.workspace }, 'bob'), /private profile/);
  assert.equal(existsSync(join(alice.config.workspace, 'signing-key.pem')), false);
});
