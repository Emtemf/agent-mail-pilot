import { createHash, randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { assertPrivateHome, peerAccess } from './identity.mjs';
import { duration, observe, probePeer, sendDirect, validateProfile, validateSend } from './pilot-mail.mjs';
import { requirePeer } from './routing.mjs';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const hash = text => createHash('sha256').update(text).digest('hex');
const usage = 'Use review --peers A,B --objective TEXT [--project ALIAS] or review --batch ID, optionally with --wait --timeout-ms MS --poll-ms MS';

function approve(ctx, peers) {
  if (peers.length < 2 || peers.length > 5 || new Set(peers.map(peer => peer.toLowerCase())).size !== peers.length) {
    throw new Error('Choose 2 to 5 distinct approved reviewers with --peers A,B');
  }
  for (const peer of peers) {
    requirePeer(ctx.config, peer);
    if (!['read', 'write'].includes(peerAccess(ctx.config, peer))) throw new Error(`Read access not approved for ${peer}`);
  }
}

// Keep aliases, receipt IDs and the binding to the objective in the private
// profile. Never copy a reviewer list, batch ID or another review into a GOAL.
function scope({ home, config: { agent, workspace, backend, identity } }, requests) {
  const keys = identity && [identity.key, ...requests.map(({ peer }) => identity.pins?.[peer]?.key)];
  return hash(JSON.stringify([home, agent, workspace, backend, keys]));
}

async function save(file, manifest) {
  const temp = `${file}.tmp`;
  await writeFile(temp, JSON.stringify(manifest), { mode: 0o600, flag: 'wx', flush: true });
  try { await rename(temp, file); }
  finally { await rm(temp, { force: true }); }
}

async function load(ctx, file) {
  let saved;
  try {
    if (!lstatSync(file).isFile()) throw new Error();
    saved = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    throw new Error('Review batch missing or unreadable. Check --batch and the local profile.');
  }
  const requests = saved?.requests;
  if (saved?.batch !== ctx.opts.batch || typeof saved.objectiveHash !== 'string' || !/^[a-f0-9]{64}$/.test(saved.objectiveHash) ||
      !Array.isArray(requests) || !requests.every(r => typeof r?.peer === 'string' && typeof r.thread === 'string' &&
        r.thread.startsWith('goal-') && uuid.test(r.thread.slice(5)) &&
        (r.id == null || (typeof r.id === 'string' && /^[a-zA-Z0-9][\w-]*$/.test(r.id)))) ||
      new Set(requests.map(r => r.thread)).size !== requests.length || saved.scope !== scope(ctx, requests)) {
    throw new Error('Invalid review batch or different mailbox. Use the original profile.');
  }
  validateSend(ctx, saved.project);
  approve(ctx, requests.map(r => r.peer));
  return saved;
}

async function start(ctx, lanes, batch, file, peers) {
  const { objective, project } = ctx.opts;
  // Every target must pass before even the first model-bearing request.
  const probes = await Promise.allSettled(peers.map((peer, i) => probePeer(lanes[i], peer, project)));
  for (const [i, { value }] of probes.entries()) {
    if (value?.state !== 'online' || value.readOnlyReview !== true || (project && value.projectAvailable !== true)) {
      throw new Error(`Read-only review${project ? ' or project availability' : ''} unconfirmed for ${peers[i]}. No work sent.`);
    }
  }
  const requests = peers.map(peer => ({ peer, thread: `goal-${randomUUID()}` }));
  const manifest = { batch, scope: scope(ctx, requests), project, objectiveHash: hash(objective), requests };
  await save(file, manifest);
  const selector = ctx.name ? ` --space ${ctx.name}` : ' (same --home)';
  console.error(`Resume with review --batch ${batch}${selector}; do not resubmit.`);

  // Serialize pushes to the shared branch, not execution or collection. An
  // absent ID means never attempted; null means a push may have landed. A
  // recovery only reads the original threads, even after a lost receipt.
  for (const [i, request] of requests.entries()) {
    const { peer, thread } = request;
    request.id = null;
    await save(file, manifest);
    try {
      const sent = await sendDirect(lanes[i], peer, thread,
        { type: 'GOAL', peer, text: objective, project, track: true, readOnly: true });
      request.id = sent.id;
    } catch (error) {
      if (/^(Profile changed during routing|No local permission)/.test(error.message)) {
        delete request.id;
        await save(file, manifest);
        console.error('Review approval changed. Stopped submitting; check the original profile.');
        break;
      }
      if (!/^(Goal submission unconfirmed|Unexpected Goal receipt)/.test(error.message)) throw error;
      console.error(`Review submission unconfirmed for ${peer}; check the batch instead of resending.`);
      continue;
    }
    await save(file, manifest);
  }
  return manifest;
}

async function collect(ctx, manifest, { peer, thread, id }, timeoutMs, pollMs) {
  if (id === undefined) return { peer, thread, state: 'not sent' };
  const request = { peer, thread, id: id ?? undefined };
  const pending = id ? 'queued' : 'unconfirmed';
  const { wait, batch } = ctx.opts;
  if (!batch && !wait) return { ...request, state: pending };
  const seed = { ...request, coordinator: ctx.config.agent, readOnly: true,
    project: manifest.project, objectiveHash: manifest.objectiveHash };
  try {
    const receipt = await observe(ctx, { thread, seed, timeoutMs, pollMs, quiet: true, once: !wait });
    if (!receipt?.id) return { ...request, state: id ? 'unseen' : 'unconfirmed' };
    return receipt;
  } catch (error) {
    // Raw backend diagnostics and private mail do not belong in errors.
    const conflict = /^(Conflicting |Invalid goal chain |Ambiguous )/.test(error.message);
    const timeout = /^Mailbox watch timed out/.test(error.message);
    if (!conflict && !timeout && !/^Mailbox (offline|reader)/.test(error.message)) throw error;
    return { ...request, state: conflict ? 'conflict' : timeout ? 'timed out' : 'unavailable' };
  }
}

function report(ctx, { batch, project }, reviews) {
  const states = new Set(reviews.map(r => r.state));
  const blocked = states.has('BLOCKED');
  const conflict = states.has('conflict') || (blocked && states.has('DONE'));
  const accepted = states.size === 1 && states.has('DONE');
  const state = conflict ? 'conflict' : blocked ? 'blocked' : accepted ? 'accepted' : 'pending';
  if (conflict || blocked) process.exitCode = 2;
  else if (['timed out', 'unavailable', 'unseen', 'unconfirmed', 'not sent'].some(s => states.has(s))) process.exitCode = 1;
  console.log(JSON.stringify({ space: ctx.name, batch, project, state, reviews,
    note: 'DONE means the coordinator accepted that review. Compare the evidence; agreement is not inferred.' }, null, 2));
}

export async function review(ctx) {
  const { opts, config, home } = ctx;
  const resume = opts.batch !== undefined;
  const allowed = ['home', 'space', 'wait', 'timeoutMs', 'pollMs', ...(resume ? ['batch'] : ['peers', 'objective', 'project'])];
  if (ctx.args?.length || Object.keys(opts).some(k => !allowed.includes(k)) ||
      (resume ? !uuid.test(opts.batch) : !opts.peers || !opts.objective?.trim() || opts.objective.length > 12000)) {
    throw new Error(usage);
  }
  validateProfile(ctx);
  validateSend(ctx, opts.project);
  const git = config.backend.startsWith('git+');
  const timeoutMs = duration(opts.timeoutMs ?? (opts.wait ? 1800000 : 60000), '--timeout-ms', 1);
  const pollMs = duration(opts.pollMs ?? (git ? 3000 : 15000), '--poll-ms', 1000);
  const peers = opts.peers?.split(',').map(peer => peer.trim());
  if (!resume) approve(ctx, peers);
  assertPrivateHome(home, config);
  const dir = join(home, 'reviews');
  if (!resume) await mkdir(dir, { recursive: true, mode: 0o700 });
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Missing or linked private review directory. Check the local profile.');
  }
  if (!git) {
    const mailbox = resolve(config.workspace, config.backend.slice('file://'.length));
    if (lstatSync(mailbox, { throwIfNoEntry: false })) assertPrivateHome(dir, { workspace: mailbox });
  }
  const batch = opts.batch ?? randomUUID();
  const file = join(dir, batch + '.json');
  const saved = resume ? await load(ctx, file) : undefined;
  // A Git worker mutates its cache even for a read. Isolate simultaneous
  // probes/watches from each other, the listener and concurrent recoveries.
  const cache = git ? await mkdtemp(join(home, 'review-cache-')) : undefined;
  try {
    const lanes = (saved?.requests ?? peers).map((_, i) => cache ? { ...ctx,
      env: { ...ctx.env, AGENTCOMM_GIT_CACHE_DIR: join(cache, String(i)) } } : ctx);
    const manifest = saved ?? await start(ctx, lanes, batch, file, peers);
    const reviews = await Promise.allSettled(manifest.requests.map((r, i) => collect(lanes[i], manifest, r, timeoutMs, pollMs)));
    const failed = reviews.find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
    report(ctx, manifest, reviews.map(r => r.value));
  } finally {
    if (cache) await rm(cache, { recursive: true, force: true, maxRetries: 5 });
  }
}
