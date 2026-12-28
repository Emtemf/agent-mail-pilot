// Only these codes and locally authored messages may cross the failure boundary.
// Never use a runner's error text, paths or response body as a public fallback.
const messages = {
  AUTH: 'Check the runner login and credentials.',
  PERMISSION: 'Check the runner and model access permissions.',
  QUOTA: 'Check the model usage limit and remaining credit.',
  RATE_LIMIT: 'The model service is rate limiting requests. Check its retry window.',
  NETWORK: 'Check connectivity to the model service, DNS, proxy and TLS.',
  TIMEOUT: 'Check the runner deadline and model service latency.',
  SERVICE: 'Check model service availability.',
  MODEL: 'Check the configured model name and availability.',
  RUNNER: 'Check the runner executable, installation and startup options.',
  INVALID_REPLY: 'Check the runner protocol and response format.',
  PROJECT_UNAVAILABLE: 'Requested project unavailable or not approved. Check the project alias.',
  INTERRUPTED: 'Execution interrupted. Verify any partial changes before submitting new work.',
  EXECUTION_FAILED: 'Execution failed. Verify any partial changes before submitting new work.',
};

export function failureCode(code) {
  if (code === 'ENOENT' || code === 'ENOEXEC') return 'RUNNER';
  if (code === 'EACCES' || code === 'EPERM') return 'PERMISSION';
  return typeof code === 'string' && Object.hasOwn(messages, code) ? code : 'EXECUTION_FAILED';
}

export function failureText(code) {
  return messages[failureCode(code)];
}

export function failureInfo({ from, envelope }) {
  let code = envelope.failureCode;
  if (typeof code !== 'string' || !Object.hasOwn(messages, code)) {
    // These two legacy messages predate structured diagnostics.
    if (envelope.text.startsWith('Requested project unavailable or not approved.')) code = 'PROJECT_UNAVAILABLE';
    else if (envelope.text.startsWith('Execution interrupted.')) code = 'INTERRUPTED';
    else code = undefined;
  }
  return { mailbox: from, requestId: envelope.replyTo, ...(code && { code }) };
}

// More specific provider errors take precedence over a generic HTTP status.
const signals = [
  ['QUOTA', /insufficient_quota|quota (?:exceeded|exhausted)|exceeded your current quota|usage[_ ]limit[_ ](?:reached|exceeded)|hit your usage limit|credit balance|insufficient (?:funds|credits|balance)|billing_hard_limit|额度不足|余额不足|额度已用完/i],
  ['AUTH', /authentication[_ ](?:error|failed)|invalid[_ ](?:api[_ ]?key|token)|invalid or missing ingress credentials|incorrect api key|not logged in|login required|please (?:log|sign) in|unauthorized|token (?:has )?expired|未登录|认证失败/i],
  ['MODEL', /model_not_found|unknown model|model .{0,120}(?:does not exist|not found|not supported)|模型不存在/i],
  ['RATE_LIMIT', /rate[_ -]?limit|too many requests|请求过于频繁/i],
  ['TIMEOUT', /\b(?:ETIMEDOUT|ESOCKETTIMEDOUT|timeout|timed out)\b|请求超时/i],
  ['NETWORK', /\b(?:ECONN\w+|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|TLS|SSL|DNS)\b|certificate verification|certificate verify failed|fetch failed|network error|connection (?:refused|reset)|failed to connect|网络错误/i],
  ['PERMISSION', /permission[_ ](?:denied|error)|forbidden|access denied|无权限/i],
  ['SERVICE', /overloaded_error|service unavailable|bad gateway|internal server error/i],
  ['RUNNER', /cannot find module|module_not_found|unknown option|unexpected argument|unrecognized option/i],
];
const statuses = { 401: 'AUTH', 402: 'QUOTA', 403: 'PERMISSION', 408: 'TIMEOUT', 429: 'RATE_LIMIT',
  500: 'SERVICE', 502: 'SERVICE', 503: 'SERVICE', 504: 'TIMEOUT' };

export function runnerError(detail, fallback = 'EXECUTION_FAILED') {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail) ?? '';
  const signal = signals.find(([, pattern]) => pattern.test(text));
  const status = text.match(/(?:^|\b(?:http(?:\/\d[.\d]*)?|status(?:[_ ]?code)?|api error|code)["\s:=]+"?)([45]\d\d)\b/im)?.[1];
  const code = signal?.[0] ?? statuses[status] ?? fallback;
  return Object.assign(new Error(failureText(code)), { code });
}

// Codex can emit a failed turn on stdout even when stderr is empty. Do not
// search successful assistant messages or tool results for diagnostic words.
export function clowderReplyContent(result, failed = false) {
  if (result?.final !== true || typeof result.content !== 'string') return '';
  if (result.status === 'needs_reply' || (result.status === 'complete' && !failed)) {
    return result.content.trim();
  }
  return '';
}

export function runnerReply(runner, output, failed = false, stderr = '') {
  let reply, diagnostic, reportedFailure = failed;
  try {
    if (runner === 'codex') {
      const events = output.trim().split(/\r?\n/).map(line => JSON.parse(line));
      const end = events.findLast(e => e?.type === 'turn.failed' || e?.type === 'turn.completed');
      if (end?.type === 'turn.completed' && !failed) {
        reply = events.findLast(e => e?.type === 'item.completed' && e.item?.type === 'agent_message')?.item.text;
      } else {
        reportedFailure ||= end?.type === 'turn.failed';
        diagnostic = end?.error ?? events.findLast(e => e?.type === 'error')?.message;
      }
    } else if (runner === 'clowder') {
      const result = JSON.parse(output);
      const content = clowderReplyContent(result, failed);
      if (content) {
        reply = content;
      } else {
        diagnostic = typeof result?.error === 'string' ? result.error : undefined;
        if (failed || result?.status === 'error') {
          reportedFailure = true;
          diagnostic ??= result?.status;
        }
      }
    } else {
      const result = JSON.parse(output);
      reportedFailure ||= result?.is_error === true || result?.type === 'error' || !!result?.error;
      if (reportedFailure) {
        diagnostic = [result?.is_error && result.result, result?.error, result?.errors].filter(Boolean)
          .map(value => typeof value === 'string' ? value : JSON.stringify(value)).join('\n');
      } else reply = result?.result;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (typeof reply !== 'string' || !reply.trim()) {
    const detail = typeof diagnostic === 'string' ? diagnostic : JSON.stringify(diagnostic);
    throw runnerError([detail, stderr].filter(Boolean).join('\n'), reportedFailure || diagnostic ? 'EXECUTION_FAILED' : 'INVALID_REPLY');
  }
  return reply.trim();
}
