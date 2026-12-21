import { failureInfo } from './execution-failure.mjs';

export const taskLimit = goal => goal.readOnly === true ? 1 : 8;

export function canAccept(result) {
  return result.type === 'RESULT' && (result.failed === undefined || result.failed === false) && result.needInfo === undefined;
}

// A coordinator echoes a failed RESULT as BLOCKED. Point at the original
// worker and the incoming message ID it logged, not the final sender.
export function failureSource(chain) {
  const failed = chain.find(item => item.envelope.failed === true &&
    (item.envelope.type === 'RESULT' || item.envelope.type === 'BLOCKED'));
  if (failed) return failureInfo(failed);
}

// Follow causal links, not mailbox order or clocks on other machines.
export function goalChain(messages, goal, thread) {
  const { from: coordinator, envelope: { peer } } = goal;
  const replies = new Map();
  for (const message of messages.values()) {
    const { from, to, envelope: { type, replyTo } } = message;
    const parent = messages.get(replyTo)?.envelope.type;
    if (type === 'RESULT') {
      if (from !== peer || to !== coordinator || parent !== 'TASK') continue;
    } else if (type === 'GOAL' || from !== coordinator || to !== peer || (parent !== 'GOAL' && parent !== 'RESULT')) continue;
    replies.set(replyTo, replies.has(replyTo) ? null : message);
  }
  const chain = [goal];
  let tasks = 0;
  while (replies.has(chain.at(-1).id)) {
    const next = replies.get(chain.at(-1).id);
    if (!next) throw new Error(`Conflicting replies in ${thread}; refusing to infer completion`);
    const previous = chain.at(-1).envelope;
    const { type, project, failed, needInfo } = next.envelope;
    if ((goal.envelope.readOnly === true) !== (next.envelope.readOnly === true) ||
        ((type === 'TASK' || project !== undefined) && project !== goal.envelope.project) ||
        (type === 'TASK' && ++tasks > taskLimit(goal.envelope)) || (type === 'DONE' && !canAccept(previous)) ||
        (previous.failed && type !== 'BLOCKED') ||
        (failed !== undefined && (typeof failed !== 'boolean' || !['RESULT','BLOCKED'].includes(type))) ||
        (needInfo !== undefined && (type !== 'RESULT' || !Array.isArray(needInfo?.missing) ||
          !needInfo.missing.length || !needInfo.missing.every(s => typeof s === 'string' && s.trim())))) {
      throw new Error(`Invalid goal chain in ${thread}; refusing to infer completion`);
    }
    chain.push(next);
  }
  return chain;
}
