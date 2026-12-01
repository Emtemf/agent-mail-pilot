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

Long tasks default to a 30-minute runner limit. Set a larger timeout in milliseconds before launching when needed; for example, two hours:

```powershell
$env:AGENTCOMM_RUNNER_TIMEOUT_MS = '7200000'
```

A timeout fails the current runner call; the listener keeps the message pending and retries rather than reporting it as complete.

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
