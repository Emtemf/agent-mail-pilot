import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

const idleMs = 5 * 60 * 1000;
const maxSessions = 2;

export function createOmpThreads(binary, args, timeoutMs) {
  const sessions = new Map();
  process.once('exit', () => { for (const session of sessions.values()) session.close(); });
  return async function run({ id, thread }, peer, prompt, progress, report, cwd, access) {
    const key = JSON.stringify([peer, thread, cwd, access]);
    let session = sessions.get(key);
    if (!session) {
      if (sessions.size === maxSessions) sessions.values().next().value.close();
      const env = { ...process.env, AGENTCOMM_WORKSPACE: cwd, AGENTCOMM_ALLOW_WRITE: access === 'write' ? '1' : '0' };
      delete env.AGENTCOMM_PROFILE_HOME;
      const child = spawn(binary, args(cwd, access), { windowsHide: true, cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
      let pending, idle, sessionId;
      function close(error = new Error("OMP session closed")) {
        if (sessions.get(key) === session) sessions.delete(key);
        clearTimeout(idle);
        pending?.finish(error);
        child.kill();
      }
      child.once("error", close);
      child.stdin.on("error", close);
      child.once("close", (code, signal) => close(new Error(`OMP session exited (${signal ?? code})`)));
      child.stderr.resume();
      createInterface({ input: child.stdout }).on("line", line => {
        if (!pending) return;
        let event;
        try { event = JSON.parse(line); } catch { return; }
        pending.progress.lastOutput = "stdout";
        pending.progress.outputAt = performance.now();
        if (event.type === "response" && event.id === pending.id) {
          if (!event.success) return close(new Error(`OMP rejected ${event.command}`));
          if (event.command === "negotiate_protocol") {
            if (event.data?.protocolVersion !== 2) return close(new Error("OMP RPC protocol 2 required"));
            child.stdin.write(JSON.stringify({ type: "get_state", id: pending.id }) + "\n");
          } else if (event.command === "get_state") {
            sessionId = event.data?.sessionId;
            if (!sessionId) return close(new Error("OMP returned no session ID"));
            pending.send();
          }
        } else if (event.type === "agent_end") {
          const answer = event.messages?.findLast(item => item.role === "assistant");
          pending.reply = answer?.content?.filter(item => item.type === "text").map(item => item.text).join("").trim();
        } else if (event.type === "prompt_result" && event.id === pending.id) {
          if (event.status !== "completed" || !event.sessionSettled || !pending.reply) {
            return close(new Error(`OMP turn did not settle with a reply (${event.status})`));
          }
          pending.finish(null, pending.reply);
        }
      });
      session = { close, run(messageId, text, state, onStart) {
        clearTimeout(idle);
        state.pid = child.pid;
        onStart();
        return new Promise((resolve, reject) => {
          const deadline = setTimeout(() => {
            state.timedOut = true;
            onStart();
            close(new Error(`runner timed out after ${timeoutMs}ms`));
          }, timeoutMs);
          pending = {
            id: messageId, progress: state,
            send() {
              console.log(`OMP turn: peer=${peer} thread=${thread} message=${messageId} session=${sessionId} pid=${child.pid}`);
              child.stdin.write(JSON.stringify({ type: "prompt", id: messageId, message: text }) + "\n");
            },
            finish(error, reply) {
              clearTimeout(deadline);
              pending = undefined;
              if (error) reject(error);
              else {
                idle = setTimeout(close, idleMs).unref();
                resolve(reply);
              }
            },
          };
          if (sessionId) pending.send();
          else child.stdin.write(JSON.stringify({ type: "negotiate_protocol", protocolVersion: 2, id: messageId }) + "\n");
        });
      } };
    }
    sessions.delete(key);
    sessions.set(key, session);
    return session.run(id, prompt, progress, report);
  };
}
