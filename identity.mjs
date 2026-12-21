import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backendInfo, saveProfile } from './pilot-setup.mjs';
import { load } from './pilot-spaces.mjs';

const levels = ['probe', 'chat', 'read', 'write'];
const hour = 3600000;
const name = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
const own = (map, key) => map && Object.hasOwn(map, key) ? map[key] : undefined;
const digest = value => createHash('sha256').update(value).digest('base64url');
export const backendScope = backend => digest(backend);
const fingerprint = key => `SHA256:${digest(Buffer.from(key, 'base64url'))}`;

// Buffer.from also accepts padded, noncanonical and standard base64. Keep one
// spelling for each key, invitation and signature, including unused end bits.
function decode(text, size) {
  if (typeof text !== 'string' || (size && text.length !== Math.ceil(size * 4 / 3))) return;
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.toString('base64url') === text && (!size || bytes.length === size)) return bytes;
}

function publicKey(x) {
  if (!decode(x, 32)) throw new Error('Invalid Ed25519 public key');
  return createPublicKey({ format: 'jwk', key: { kty: 'OKP', crv: 'Ed25519', x } });
}

export function assertPrivateHome(home, config) {
  const directory = realpathSync.native(home);
  for (const project of [config.workspace, ...Object.values(config.projects ?? {}), fileURLToPath(new URL('.', import.meta.url))]) {
    if (!project) throw new Error('Choose a workspace with --workspace DIR');
    const path = relative(realpathSync.native(project), directory);
    if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) {
      throw new Error('Keep your private profile outside Pilot and all project workspaces. Choose another --home.');
    }
  }
}

// The public pin is part of the atomic profile. Never regenerate a missing
// signing key for an activated identity, or send the private key to children.
function localKey(home, config) {
  assertPrivateHome(home, config);
  const file = join(home, 'signing-key.pem');
  const entry = lstatSync(file, { throwIfNoEntry: false });
  let secret;
  if (entry) {
    if (!entry.isFile() || entry.nlink !== 1 || (process.platform !== 'win32' && (entry.mode & 0o077))) {
      throw new Error('Expected a private, unlinked signing key in the profile.');
    }
    secret = createPrivateKey(readFileSync(file));
  } else {
    if (strictProfile(config)) throw new Error('Missing signing key. Restore your private profile.');
    secret = generateKeyPairSync('ed25519').privateKey;
    writeFileSync(file, secret.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx', flush: true });
  }
  const key = createPublicKey(secret).export({ format: 'jwk' }).x;
  if (secret.asymmetricKeyType !== 'ed25519' || (strictProfile(config) && config.identity?.key !== key)) {
    throw new Error('Signing key does not match the pinned local identity.');
  }
  return { secret, key };
}

function profile(source) {
  if (typeof source !== 'string') return source;
  const config = load({ home: source });
  if (!config) throw new Error('Missing mail profile. Cannot determine signing policy.');
  return config;
}

export function strictProfile(source) {
  return profile(source)?.identity !== undefined;
}

function checkAccess(config, level) {
  if (!levels.includes(level)) throw new Error('Choose --access probe, chat, read or write.');
  if (level === 'write' && config.allowWrite !== true) throw new Error('Write access requires a local --allow-write profile.');
  return level;
}

export function peerAccess(config, peer) {
  if (!config.peers.includes(peer)) return;
  let level;
  if (strictProfile(config)) {
    const pin = own(config.identity?.pins, peer);
    if (!pin?.key) return;
    level = pin.access;
  } else {
    level = own(config.peerAccess, peer) ?? (config.allowWrite === true ? 'write' : 'read');
  }
  if (level === 'write' && config.allowWrite !== true) return 'read';
  if (levels.includes(level)) return level;
}

export function removeIdentityPeer(config, peer) {
  delete config.identity?.pins?.[peer];
  delete config.peerAccess?.[peer];
}

// Sign the final AgentComm record at the storage boundary, after the transport
// has assigned its random ID and timestamp. A replay cannot acquire a new ID
// (replyTo, request receipts and outbox recovery all use this same ID).
function mailBytes(scope, mail) {
  const { id, ts, from, to, thread, subject, body } = mail;
  if (!name(id) || typeof ts !== 'string' || !Number.isFinite(Date.parse(ts)) || !name(thread) ||
      typeof subject !== 'string' || typeof body !== 'string') return;
  return Buffer.from(JSON.stringify(['pilot/mail/1', scope, id, ts, from, to, thread, subject, body]));
}

export function signMail(home, mail) {
  const config = profile(home);
  if (!strictProfile(config)) return mail;
  const { agent, backend } = config;
  if (mail.from !== agent || (mail.to !== agent && !peerAccess(config, mail.to))) {
    throw new Error('Sign only local mail addressed to self or a pinned peer.');
  }
  const bytes = mailBytes(backendScope(backend), mail);
  if (!bytes) throw new Error('Expected final mail with ID, timestamp, thread, subject and body.');
  const { secret } = localKey(home, config);
  return { ...mail, signature: sign(null, bytes, secret).toString('base64url') };
}

// Snapshot keys once for an inbox/history scan. Team evidence can involve two
// approved peers; both endpoints must be pinned, and only the author signs.
export function mailVerifier(source) {
  const config = profile(source);
  if (!strictProfile(config)) return () => true;
  const scope = backendScope(config.backend);
  const keys = new Map([[config.agent, publicKey(config.identity?.key)]]);
  for (const peer of config.peers) {
    if (peerAccess(config, peer)) keys.set(peer, publicKey(config.identity.pins[peer].key));
  }
  return mail => {
    const key = keys.get(mail?.from);
    if (!key || !keys.has(mail.to)) return false;
    const signature = decode(mail.signature, 64);
    const bytes = signature && mailBytes(scope, mail);
    return !!bytes && verify(null, bytes, key, signature);
  };
}

export function verifyMail(source, mail) {
  return mailVerifier(source)(mail);
}

// Only call after verification. Keep receipts locally across listener restarts
// even if a Git writer removes the original reply and restores the request.
export function replayGuard(home, config) {
  if (!strictProfile(config)) return;
  const dir = join(home, 'receipts');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = mail => join(dir, digest(mail.signature));
  return {
    seen: mail => Boolean(lstatSync(path(mail), { throwIfNoEntry: false })),
    remember(mail) {
      try { writeFileSync(path(mail), '', { flag: 'wx', mode: 0o600 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    },
  };
}

// Local paths must not travel with an invitation. The recipient confirms
// their own exact backend, including the branch/channel, before any network IO.
function invitationBackend(backend) {
  if (typeof backend !== 'string' || /[\p{Cc}\p{Cf}]/u.test(backend)) throw new Error('Invalid invitation backend.');
  if (/^(?:git\+)?file:\/\//.test(backend)) return `sha256:${backendScope(backend)}`;
  backendInfo(backend);
  const url = new URL(backend.slice(4));
  if (url.username && url.username !== 'git') throw new Error('Do not include credentials in an invitation.');
  return backend;
}

function checkNames(agent, peer) {
  if (!name(agent) || !name(peer) || agent.toLowerCase() === peer.toLowerCase()) {
    throw new Error('Specify two distinct mailbox names for the invitation.');
  }
}

function issue({ home, config, opts }) {
  const { agent } = config;
  const { peer, hours = '24' } = opts;
  checkNames(agent, peer);
  if (!/^[1-9]\d{0,2}$/.test(hours) || Number(hours) > 168) throw new Error('Choose --hours 1 to 168.');
  const backend = invitationBackend(config.backend);
  const { key, secret } = localKey(home, config);
  const issued = Date.now();
  const expires = issued + Number(hours) * hour;
  const data = JSON.stringify([agent, peer, backend, issued, expires, key]);
  const payload = `pilot1.${Buffer.from(data).toString('base64url')}`;
  const invite = `${payload}.${sign(null, Buffer.from(payload), secret).toString('base64url')}`;
  if (invite.length > 8192) throw new Error('Invitation too long. Use shorter names and a shorter backend.');
  return { agent, peer, backend, expires: new Date(expires).toISOString(), fingerprint: fingerprint(key), invite };
}

// Self-signature proves integrity, not ownership of the advertised name. Only
// a local trust/join command with an out-of-band token may create a pin.
function parseInvite(token) {
  const invalid = new Error('Invalid or damaged Pilot invitation.');
  if (typeof token !== 'string' || token.length > 8192) throw invalid;
  const fields = token.split('.');
  const [version, payload, signature] = fields;
  if (fields.length !== 3 || version !== 'pilot1') throw invalid;
  const bytes = decode(payload);
  const sig = decode(signature, 64);
  if (!bytes || !sig) throw invalid;
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { throw invalid; }
  if (!Array.isArray(data) || data.length !== 6) throw invalid;
  const [agent, peer, backend, issued, expires, key] = data;
  if (!verify(null, Buffer.from(`${version}.${payload}`), publicKey(key), sig)) throw invalid;
  checkNames(agent, peer);
  if (typeof backend !== 'string' || (!/^sha256:[A-Za-z0-9_-]{43}$/.test(backend) && invitationBackend(backend) !== backend)) throw invalid;
  const now = Date.now();
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(expires) || issued > now + 300000 ||
      expires <= issued || expires - issued > 168 * hour) throw invalid;
  if (expires <= now) throw new Error('Invitation expired. Ask for a new invitation.');
  return { agent, peer, backend, expires: new Date(expires).toISOString(), key };
}

export function inspectInvite(token) {
  const { key, ...info } = parseInvite(token);
  return { ...info, fingerprint: fingerprint(key) };
}

function approve(home, config, invitation, access) {
  const { agent: peer, peer: recipient, backend, key } = invitation;
  if (recipient !== config.agent) throw new Error('Invitation is addressed to another mailbox.');
  if (!config.backend || invitationBackend(config.backend) !== backend) {
    throw new Error('Confirm the exact invitation --backend URI, including branch and channel.');
  }
  const existing = config.peers.find(item => item.toLowerCase() === peer.toLowerCase());
  if (existing && peer !== existing) throw new Error(`Use the exact mailbox name: ${existing}`);
  const pin = own(config.identity?.pins, peer);
  if (pin && pin.key !== key) throw new Error('Different pinned key. Verify out of band and explicitly remove the old peer first.');
  const previous = own(config.peerAccess, peer);
  const level = checkAccess(config, access ?? pin?.access ?? (previous === 'write' ? 'read' : previous ?? 'read'));
  const local = localKey(home, config);
  const identity = config.identity ?? { key: local.key, pins: {} };
  if (key === local.key || Object.entries(identity.pins).some(([other, pin]) => other !== peer && pin.key === key)) {
    throw new Error('That key already identifies a different mailbox.');
  }
  identity.pins[peer] = { key, access: level };
  config.identity = identity;
  if (!existing) config.peers.push(peer);
  delete config.peerAccess?.[peer];
}

export function prepareJoin({ home, config, opts }) {
  if (config || opts.agent !== undefined || opts.peers !== undefined) {
    throw new Error('Use --invite instead of --agent and --peers on a new profile, or trust on an existing profile.');
  }
  const invitation = parseInvite(opts.invite);
  const local = { agent: invitation.peer, peers: [], workspace: opts.workspace, backend: opts.backend, allowWrite: opts.allowWrite === true };
  approve(home, local, invitation, opts.access);
  opts.agent = local.agent;
  opts.peers = invitation.agent;
  return local.identity;
}

function status(config) {
  const strict = strictProfile(config);
  return { agent: config.agent, strict, fingerprint: strict ? fingerprint(config.identity.key) : undefined,
    peers: config.peers.map(peer => {
      const pin = own(config.identity?.pins, peer);
      return { peer, access: peerAccess(config, peer) ?? null, fingerprint: pin ? fingerprint(pin.key) : null };
    }) };
}

export async function identity(ctx) {
  const { action, home, config, opts } = ctx;
  const print = result => { console.log(JSON.stringify(result, null, 2)); return result; };
  if (action === 'invite') return print(issue(ctx));
  if (action === 'identity') return print(status(config));
  if (action === 'trust') approve(home, config, parseInvite(opts.invite), opts.access);
  else if (action === 'access') {
    if (!peerAccess(config, opts.peer)) throw new Error('Select an approved peer. Strict profiles require trust --invite first.');
    const level = checkAccess(config, opts.access);
    if (strictProfile(config)) config.identity.pins[opts.peer].access = level;
    else (config.peerAccess ??= {})[opts.peer] = level;
  } else throw new Error('Choose invite, identity, trust or access.');
  await saveProfile(home, config);
  return print(status(config));
}
