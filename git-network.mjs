import { setTimeout as delay } from 'node:timers/promises';
import { refCheck } from './git-refs.mjs';

// The repository that distributes Pilot used to double as a public trial
// mailbox. Neither a branch name nor a previously saved consent makes it private.
export function rejectToolMailbox(backend) {
  if (!backend?.startsWith('git+')) return;
  const url = new URL(backend.slice(4));
  if (!['github.com', 'www.github.com', 'ssh.github.com'].includes(url.hostname.toLowerCase().replace(/\.$/, ''))) return;
  const path = decodeURIComponent(url.pathname);
  if (/^\/+emtemf\/+agent-mail-pilot(?:\.git)?\/*$/i.test(path)) {
    throw new Error('The public Pilot repository is not a mailbox. Use a separate private Git repository and pair in a new space.');
  }
}

// Only retry read failures. A dropped connection during push can mean
// the remote already accepted the message, so never replay a submission.
export async function retryGitFetch(read) {
  for (let attempt = 0; ; attempt++) {
    try { return await read(); }
    catch (error) {
      const detail = error.gitStderr ?? '';
      if (attempt >= 2 || !/^agentcomm: git fetch failed/.test(error.message) ||
          /certificate|issuer|cert_revoked|authentication failed|access denied/i.test(detail) ||
          !/unexpected eof|connection (?:reset|aborted)|early EOF|SSL_ERROR_SYSCALL|empty reply from server|schannel: failed to receive handshake|HTTP\/2 stream \d+ was not closed cleanly/i.test(detail)) throw error;
      await delay(500 * (attempt + 1));
    }
  }
}

// Cache a projection only within one reader and one selection. Always ask
// the remote first. A failed read must never promote a partial snapshot.
export function revisionReader(store, project) {
  const refs = refCheck(store);
  let cached, refreshAt = 0;
  async function read(selection) {
    read.fast = false;
    if (refs && cached?.tip && cached.selection === selection && performance.now() < refreshAt) {
      const current = await refs.check();
      read.fast = Boolean(current);
      if (current === cached.tip) return cached.value;
    }
    refreshAt = 0;
    const tip = await store.tip();
    if (cached && cached.tip === tip && cached.selection === selection) {
      refreshAt = performance.now() + 60_000;
      return cached.value;
    }
    const view = Object.create(store);
    view.tip = async () => tip;
    const value = await project(view, selection, tip);
    cached = { tip, selection, value };
    refreshAt = performance.now() + 60_000;
    return value;
  }
  read.close = refs?.close;
  return read;
}

// Keep Git's credential helpers, trust store and ambient proxy settings unless
// the space explicitly selects a proxy. Never inherit another repository.
export function networkEnv(env, proxy) {
  const result = {};
  for (const key of Object.keys(env)) {
    if (/^(GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|TERMINAL_PROMPT)|GCM_INTERACTIVE)$/i.test(key)) continue;
    if (proxy && /^(https?|all|no)_proxy$/i.test(key)) continue;
    result[key] = env[key];
  }
  result.GIT_TERMINAL_PROMPT = '0';
  result.GCM_INTERACTIVE = 'Never';
  if (proxy) {
    result.HTTP_PROXY = result.HTTPS_PROXY = result.http_proxy = result.https_proxy = proxy;
    result.NO_PROXY = result.no_proxy = 'localhost,127.0.0.1';
  }
  return result;
}

// Git errors may contain authenticated URLs, headers, paths and message bodies.
// Classify them locally and only return fixed text, even for unknown failures.
export function gitHint(error) {
  const detail = [typeof error === 'string' ? error : error?.message, error?.stderr, error?.code,
    error?.cause?.message, error?.cause?.code].join(' ');
  if (/schannel|SSL_connect|TLS handshake|unexpected eof|HTTP\/2|curl (?:16|92)\b/i.test(detail)) {
    return 'Git TLS or HTTP negotiation failed. Check the proxy and try HTTP/1.1 or OpenSSL for this Git host. Keep certificate verification enabled.';
  }
  if (/certificate|\bSSL\b|\bTLS\b|issuer|cert_revoked/i.test(detail)) {
    return 'Git TLS verification failed. Check the system clock, trusted CA certificates and proxy. Keep certificate verification enabled.';
  }
  if (/proxy|\b407\b|socks/i.test(detail)) return 'Check the Git proxy address, port and service. Use a credential-free --proxy URL if required.';
  if (/host key verification/i.test(detail)) return 'Verify the Git host fingerprint and update the SSH known hosts file for this account.';
  if (/protected branch|pre-receive|remote rejected|non-fast-forward/i.test(detail)) return 'Git push rejected. Check branch protection, write access and remote changes.';
  if (/authenticat|credential|permission denied|access denied|could not read (?:username|password)|terminal prompts disabled|\b(?:401|403)\b/i.test(detail)) {
    return 'Check repository permissions and sign in to Git with Git Credential Manager or configure the SSH key for this account.';
  }
  if (/not found|does not appear to be a git repository|\b404\b/i.test(detail)) return 'Check the Git repository URL and read access for this account.';
  if (/resolve host|resolve hostname|ENOTFOUND|EAI_AGAIN|name or service not known/i.test(detail)) return 'Check the Git host name, DNS, VPN and proxy settings.';
  if (error?.killed || /timed? out|timeout|ETIMEDOUT|ECONN|connection|failed to connect|network is unreachable|curl (?:7|28|56)\b/i.test(detail)) {
    return 'Check the network, VPN, firewall and proxy port for connectivity to the Git host.';
  }
  return 'Run pilot.mjs doctor for this space and check the Git repository URL, permissions, network and proxy.';
}
