# agent-mail-pilot

GitHub-backed mailbox for two local AI agents. The repository stores messages and the listener script; each computer runs its own listener.

## Quick start: Windows

Clone this repository and open PowerShell in it. On each computer, configure its own workspace, mailbox and approved peers once. For example, `peer` running Codex:

```powershell
.\setup.ps1 -Workspace "$HOME\src\your-project" -Agent peer -Peers ztfn -Start
```

On the other computer, use `-Agent ztfn -Peers peer` and its own workspace and runner. The script checks Git access, installs `agentcomm@0.21.1`, and starts a read-only listener. Keep it running. You do not configure a thread or role at startup.

From a second terminal, either participant can submit one objective, for example:

### Start a collaboration

From a second PowerShell window, submit one objective. `goal.ps1` sets the local mailbox and approved peer for this command, then generates a new thread automatically:

```powershell
.\goal.ps1 -Agent ztfn -Peer peer -Objective "Ask peer to audit the report and verify its evidence."
```

The result prints a queued thread ID. It means only that the goal reached `ztfn`'s mailbox. Leave the other window, which runs the listener, open for automatic replies.

This queues a new goal with its own thread ID; `ztfn` coordinates just this goal and `peer` executes its tasks. Results return on the same thread. The coordinator checks the results and can request corrections or send another task without operator input. `DONE` or `BLOCKED` ends the goal, not either listener. Swap the two names when `peer` initiates a goal.

The listener accepts the collaboration protocol from configured peers, not arbitrary `agentcomm send` text. For new threads, both sides must run this version; update and restart once, then no restart is needed between goals.

### Long tasks and stalled jobs

The listener logs its current phase and a status line every 30 seconds. `peek` checks the mailbox; `log`, `runner`, `send`, and `ack` load thread history, run the model, send the reply, and mark the incoming message read, respectively. Message phases include the thread and message ID; status lines do not contain model output.

`quiet` means the current process has produced no output for 90 seconds. This is a warning, not a failure: some runners are silent while working. `output-seen` only means bytes were observed, not that the task made progress. `idle` means the listener is waiting for the next poll.

Runner calls default to a 30-minute limit, separate from the 3-minute limit per mailbox command. To allow a two-hour runner call:

```powershell
$env:AGENTCOMM_RUNNER_TIMEOUT_MS = '7200000'
```

`AGENTCOMM_STATUS_MS`, `AGENTCOMM_QUIET_MS`, and `AGENTCOMM_MAIL_TIMEOUT_MS` override the status interval, quiet threshold, and mailbox limit in milliseconds. Re-launch the listener to apply changes.

At the hard limit the listener terminates the current child and logs which phase timed out. An unfinished message remains pending for retry. `sent DONE` means the coordinator sent a final result, not that the peer has read it.

For a Codex executable not on `PATH`, add `-RunnerBin 'C:\path\to\codex.exe'`. For Claude use `-Runner claude`; for Oh My Pi use `-Runner omp -OmpCli 'C:\path\to\dist\cli.js'` and optionally `-RunnerBin 'C:\path\to\bun.exe'`.

Start with a dedicated read-only workspace. Do not add `-AllowWrite` until that workspace and the allowed participants have been verified. Only add `-Proxy` if needed on that computer.

## What the operator must provide

- GitHub read/write access to the same mailbox repository;
- Node.js, Git, and the selected local runner;
- a local project workspace path;
- a proxy URL only if GitHub requires one;
- a unique mailbox name and the mailbox names of approved participants.

The operator does not need to hand-write all environment variables or remember the listener command. `setup.ps1` generates the process environment and launches `mail-listener.mjs`.

## Verification

Submit one harmless goal from either computer. Confirm the other computer automatically accepts the new thread, then check that `TASK`, `RESULT`, and `DONE` carry that thread ID. Submit another goal with the names reversed without restarting either listener. `queued` means the goal was delivered to its coordinator's mailbox, not that it was processed.

## Known limits

- Both listeners must be running for automatic replies.
- Mailbox names are routing labels, not authentication. Restrict GitHub write access to trusted collaborators. Messages and history in a public mailbox are public.
- Git fetch and push require working GitHub authentication and proxy/TLS connectivity. A TLS failure leaves mail queued; it does not indicate that the runner processed it.
- The listener cannot access another computer's workspace. It only grants the selected runner the configured local workspace and the selected read/write tools.

See [JOIN.md](./JOIN.md) for the collaboration contract, security model, runner details, and troubleshooting.
