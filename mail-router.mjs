import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInbox } from './git-inbox.mjs';

const configPath = resolve(process.argv[2]);
const routes = JSON.parse(await readFile(configPath, 'utf8'));
if (!Array.isArray(routes) || !routes.length) throw new Error('Configure at least one mailbox route');
const listener = fileURLToPath(new URL('./mail-listener.mjs', import.meta.url));
const fields = { peers: 'ALLOWED_PEERS', runner: 'RUNNER', workspace: 'WORKSPACE', binary: 'RUNNER_BIN', ompCli: 'OMP_CLI', codexModel: 'CODEX_MODEL', chatSince: 'CHAT_INTAKE_SINCE', clowderSource: 'CLOWDER_SOURCE', clowderApi: 'CLOWDER_API', clowderTargets: 'CLOWDER_TARGETS' };
const inherited = { ...process.env };
delete inherited.AGENTCOMM_SHARED_INBOX;
const routeKeys = [...Object.values(fields), 'AGENT', 'ALLOW_WRITE'];
for (const suffix of routeKeys) delete inherited[`AGENTCOMM_${suffix}`];
const names = new Set();
const environments = routes.map(route => {
  const { mailbox, peers, runner, workspace } = route;
  if (typeof mailbox !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(mailbox) || names.has(mailbox.toLowerCase())) throw new Error(`Invalid or duplicate mailbox: ${mailbox}`);
  names.add(mailbox.toLowerCase());
  if (!['omp', 'codex', 'claude', 'clowder'].includes(runner) || typeof workspace !== 'string' || !workspace || typeof peers !== 'string' || !peers) throw new Error(`Invalid route: ${mailbox}`);
  if (route.codexModel !== undefined && runner !== 'codex') throw new Error(`codexModel requires codex for ${mailbox}`);
  if ((route.clowderSource !== undefined || route.clowderApi !== undefined || route.clowderTargets !== undefined) && runner !== 'clowder') {
    throw new Error(`clowder options require clowder for ${mailbox}`);
  }
  const env = { ...inherited, AGENTCOMM_AGENT: mailbox, AGENTCOMM_ALLOW_WRITE: route.allowWrite === true ? '1' : '0' };
  for (const [key, suffix] of Object.entries(fields)) {
    if (route[key] === undefined) continue;
    if (typeof route[key] !== 'string' || !route[key]) throw new Error(`Invalid ${key} for ${mailbox}`);
    env[`AGENTCOMM_${suffix}`] = ['workspace', 'ompCli'].includes(key) ? resolve(dirname(configPath), route[key]) : route[key];
  }
  if (inherited.AGENTCOMM_GIT_CACHE_DIR) env.AGENTCOMM_GIT_CACHE_DIR = join(inherited.AGENTCOMM_GIT_CACHE_DIR, mailbox);
  return env;
});

// A single mailbox needs no supervisor process. Use the same sanitized route
// environment and listener entry point as an isolated multi-mailbox worker.
if (environments.length === 1) {
  const [env] = environments;
  for (const suffix of [...routeKeys, 'GIT_CACHE_DIR']) {
    const name = `AGENTCOMM_${suffix}`;
    if (env[name] === undefined) delete process.env[name];
    else process.env[name] = env[name];
  }
  process.argv = [process.execPath, listener];
  await import('./mail-listener.mjs');
} else {
  await supervise();
}

async function supervise() {
  const children = [];
  const inbox = createInbox();
  const waiting = new Map();
  let timer;
  async function dispatch() {
    const batch = [...waiting];
    waiting.clear();
    let mail, failure;
    try { mail = await inbox(batch.map(([, agent]) => agent)); }
    catch (error) { failure = error.message; }
    for (const [child, agent] of batch) {
      if (!stopping && child.connected) child.send({ type: 'snapshot', failure, fast: inbox.fast, messages: mail?.get(agent) }, error => {
        if (error && !stopping) child.kill();
      });
    }
    timer = undefined;
    if (waiting.size && !stopping) timer = setTimeout(dispatch, 50);
  }
  let stopping = false;
  function stop() {
    clearTimeout(timer);
    stopping = true;
    inbox?.close();
    for (const child of children) if (child.connected) child.disconnect();
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('disconnect', stop);
  await Promise.all(environments.map(env => new Promise(resolve => {
    if (inbox) env.AGENTCOMM_SHARED_INBOX = '1';
    const child = spawn(process.execPath, [listener], { windowsHide: true, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    children.push(child);
    if (inbox) child.on('message', request => {
      if (request !== 'peek' || stopping) return;
      waiting.set(child, env.AGENTCOMM_AGENT);
      timer ??= setTimeout(dispatch, 150);
    });
    child.once('error', error => console.error(`${env.AGENTCOMM_AGENT}: ${error.message}`));
    child.once('close', (code, signal) => {
      if (!stopping) {
        console.error(`Mailbox ${env.AGENTCOMM_AGENT} worker stopped (${signal ?? code})`);
        process.exitCode = 1;
        stop();
      }
      resolve();
    });
  })));
}
