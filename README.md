# agent-mail-pilot

GitHub-backed mailbox for two local AI agents. The repository stores messages and the listener script; each computer runs its own listener.

## Quick start: Windows

1. Get this repository as a ZIP or clone it.
2. Open PowerShell in the repository directory.
3. Run the setup check, replacing only the workspace path and proxy if needed:

```powershell
.\setup.ps1 -Workspace "$HOME\src\your-project" -Agent peer -Runner codex -Threads pilot-readonly-20261130 -Proxy http://127.0.0.1:7890
```

The script checks Node.js, GitHub access, installs `agentcomm@0.21.1`, configures a read-only listener, and does not start it unless `-Start` is supplied. To start:

```powershell
.\setup.ps1 -Workspace "$HOME\src\your-project" -Agent peer -Runner codex -Threads pilot-readonly-20261130 -Proxy http://127.0.0.1:7890 -Start
```

### Long tasks and stalled jobs

The listener logs its current phase and a status line every 30 seconds. `peek` checks the mailbox; `log`, `runner`, `send`, and `ack` load thread history, run the model, send the reply, and mark the incoming message read, respectively. Message phases include the thread and message ID; status lines do not contain model output.

`quiet` means the current process has produced no output for 90 seconds. This is a warning, not a failure: some runners are silent while working. `output-seen` only means bytes were observed, not that the task made progress. `idle` means the listener is waiting for the next poll.

Runner calls default to a 30-minute limit, separate from the 3-minute limit per mailbox command. To allow a two-hour runner call:

```powershell
$env:AGENTCOMM_RUNNER_TIMEOUT_MS = '7200000'
```

`AGENTCOMM_STATUS_MS`, `AGENTCOMM_QUIET_MS`, and `AGENTCOMM_MAIL_TIMEOUT_MS` override the status interval, quiet threshold, and mailbox limit in milliseconds. Re-launch the listener to apply changes.

At the hard limit the listener terminates the current child and logs which phase timed out. An unfinished message remains pending for retry. A `replied to` log confirms a reply was sent, not that the requested work succeeded or that the peer read it.

For a Codex executable not on `PATH`, add `-RunnerBin 'C:\path\to\codex.exe'`. For Claude use `-Runner claude`; for Oh My Pi use `-Runner omp` and provide the matching OMP CLI through `-RunnerBin`.

The first run is read-only. Do not add `-AllowWrite` until a ping/pong and a read-only task succeed and the workspace is confirmed. The script refuses a missing workspace and removes temporary `GIT_CONFIG_*` overrides without replacing Git Credential Manager configuration.

## What the operator must provide

- GitHub read/write access to the private mailbox repository;
- Node.js, Git, and the selected local runner;
- a local project workspace path;
- a proxy URL only if GitHub requires one;
- one unique mailbox identity (`peer` or `ztfn`) and allowed thread names.

The operator does not need to hand-write all environment variables or remember the listener command. `setup.ps1` generates the process environment and launches `mail-listener.mjs`.

## Verification

Use a new thread in `-Threads`. The sender should verify the returned JSON has the expected `from`, `to`, and `thread`. First require a harmless `ping`/`pong`; then use a read-only task with ACK → clarification → supplied request ID (for example `R42`) → final result on the same thread. A delivered message is not a processed message until the reply is visible.

## Known limits

- Both listeners must be running for automatic replies.
- The actual thread must be in the listener's allowlist.
- Git fetch and push require working GitHub authentication and proxy/TLS connectivity. A TLS failure leaves mail queued; it does not indicate that the runner processed it.
- The listener cannot access another computer's workspace. It only grants the selected runner the configured local workspace and the selected read/write tools.

See [JOIN.md](./JOIN.md) for the collaboration contract, security model, runner details, and troubleshooting.
