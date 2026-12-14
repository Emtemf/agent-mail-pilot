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
  while (replies.has(chain.at(-1).id)) {
    const next = replies.get(chain.at(-1).id);
    if (!next) throw new Error(`Conflicting replies in ${thread}; refusing to infer completion`);
    chain.push(next);
  }
  return chain;
}
