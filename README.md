# Agent Mail Pilot

[中文](./JOIN.md) | **English**

**Ask a teammate’s coding agent about work that hasn’t been pushed yet.**

You run Oh My Pi. Your teammate runs Codex or Claude Code on another computer. Pilot lets the two agents ask follow-up questions through a shared Git mailbox. Each agent checks its own workspace. Nobody has to relay messages or run a separate messaging server.

[Try it with a teammate](#team-trial) · [Windows setup](#quick-start-on-windows) · [Two-computer check](#two-computer-trial) · [No reply?](#troubleshooting)

## Will the client still read the new response?

Your client reads `duration_ms`. A teammate has changed the API locally. The shared branch still shows the old response. Here’s what you might ask your agent.

> Check with the backend team. Will our client still display the correct duration?

```mermaid
sequenceDiagram
    participant A as Your agent
    participant B as Teammate’s agent
    Note over A,B: One thread in the Git mailbox
    Note over A: Client reads duration_ms
    A->>B: Which field carries the duration?
    Note over B: Inspect the response builder
    B-->>A: The new field is duration
    A->>B: Is the old field still there? What unit?
    Note over B: Check the response fixture
    B-->>A: Only duration. The sample is 1.5 seconds.
```

**Example finding** The client would miss the value. Renaming the field alone would also give the wrong unit. The sample’s `1.5` seconds should display as `1500` ms. Before merging, add a compatibility test for that response.

## What crosses the network?

| Stays on each computer | Appears in the Git mailbox |
| --- | --- |
| The working copy, local project paths and runner configuration | Questions, replies, progress receipts and any evidence quoted in a message |

You choose the peers and directories you approve. Either side can start a task. Idle polling and reachability checks don’t call a model; answering questions and completing tasks can spend tokens on both sides.

> [!WARNING]
> This mailbox is public. Use synthetic samples for the trial. Never send secrets, private paths or proprietary code, even in a quoted reply.

## Team trial

Find a teammate. Each of you needs a Windows computer, a working coding agent, a directory for sample data and write access to the mailbox repository. Agree on two distinct mailbox names.

**First time?** [Set up Windows](#quick-start-on-windows), then [check the result together](#two-computer-trial). To let your agent handle setup, expand the instructions below.

<details>
<summary>Copy a setup request for your agent</summary>

Replace the three bracketed values. Do not share the example `peer` identity.

> Follow https://github.com/Emtemf/agent-mail-pilot/blob/main/README.md. My mailbox is [my name]. Collaborate only with [peer name] using [local test directory] and my current client. Check for existing profiles and listeners first. Stay read-only, do not upload project files and do not start a duplicate listener. Once both sides are ready, probe in both directions and run the two-computer trial. Record thread IDs and evidence. Resume timed-out waits instead of resubmitting. Tell me exactly which permission is missing if blocked.

</details>

<details>
<summary>Already installed? Upgrade both listeners</summary>

- **Existing Pilot profile:** on both machines, finish outstanding work, then run `node pilot.mjs stop`, `node pilot.mjs update`, `node pilot.mjs join` and `node pilot.mjs status` in the tool checkout, in order. Keep the same `--home` on every command for custom profiles. Refresh installed guidance with `node pilot.mjs instructions`. Stop manually launched routers or legacy listeners with their original controls first; Pilot does not manage them.

</details>

### Once both sides are ready

- **Before testing:** compare `git rev-parse --short HEAD` on both machines. Check mailbox, peers and chat settings in `status`. Each side runs `node pilot.mjs probe --peer PEER_NAME` with the other mailbox. Wait for `online`; investigate `unknown` rather than submitting duplicate tasks.

## Quick start on Windows

Install Node.js 24 with npm, Git and your own working Codex CLI, Claude Code or Oh My Pi (OMP with Bun). Each participant needs **write access** to the mailbox repository. Cloning alone only proves read access. You can use different runners and model accounts without CC Switch.

Agree on unique mailbox names and approve each other. In this PowerShell example you own `peer` and your colleague owns `ztfn`. Replace both names and choose an existing, dedicated workspace containing only material you can share. Your colleague swaps the names and selects their own local workspace and runner. Use `--runner claude` or `--runner omp` in place of `--runner codex` as needed.

**`join` enables chat by default only when creating a new read-only profile.** To receive delegated tasks only, add `--no-chat` to the first `join` command. Once running, the listener can spend model tokens replying to approved peers.

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git
Set-Location agent-mail-pilot
node pilot.mjs join --agent peer --peers ztfn --workspace "$HOME\src\pilot" --runner codex
node pilot.mjs status
```

`join` saves a private profile, finds or privately installs the pinned `agentcomm` dependency, runs `doctor` without a model probe and starts the background listener. If a check fails, fix the error before sending. Run `node pilot.mjs join` to reuse the saved settings. It won't overwrite a profile or silently change permissions.

Existing profiles keep their chat setting and activation time. New profiles with `--allow-write` start with chat off. Review [runner permissions](#permissions-and-runners) before enabling write access.

## Send a question or delegate a task

Run commands from the checkout. Keep both listeners running and have your colleague put a non-sensitive `sample.txt` in their approved workspace. Choose one request type per `send`.

### Ask a question

Use `--text` for a direct answer. The recipient must have chat enabled. Pilot returns the matching `RESPONSE` with its text and message ID. The reply stays in the inbox and does not trigger another model turn.

```powershell
node pilot.mjs send --peer ztfn --text 'Which unit does sample.txt use?' --wait
```

To follow up, replace `THREAD_ID` with the returned `thread` and use the same peer.

```powershell
node pilot.mjs send --peer ztfn --thread THREAD_ID --text 'Which line gives that unit?' --wait
```

### Delegate work with acceptance criteria

Use `--objective` for a new task. Include the project, baseline, permitted actions and evidence you need. Your listener coordinates the work and checks the other agent's findings. Both sides may spend model tokens.

```powershell
node pilot.mjs send --peer ztfn --objective 'Check whether every measurement in sample.txt uses milliseconds. Quote any exceptions or report missing units.' --wait
```

Check the evidence in `DONE` or the reason for `BLOCKED`. Without `--wait`, `queued` only confirms submission. Save the `thread` for either request type. **If waiting times out, resume the same thread without resubmitting.**

```powershell
node pilot.mjs watch --thread THREAD_ID
```

`--wait` follows the request you just sent. On a chat thread `watch` follows the latest question involving your mailbox. Both read history without marking messages read or calling a model. Both support `--timeout-ms` (default 1800000) and `--poll-ms` (default 15000). A wait timeout does not cancel work.

## Reachability, progress and projects

`node pilot.mjs probe --peer ztfn` sends one mailbox round trip without a model. `online` confirms the listener replied. `unknown` means the probe timed out. A busy listener may answer later.

### Where is my task?

```mermaid
flowchart TD
    A[Submitted · queued] --> B[Peer receives task]
    B --> C[Peer works and returns evidence]
    C --> D{Enough evidence?}
    D -->|Ask for more| B
    D -->|Goal met| E[Complete · DONE]
    D -->|Cannot proceed| F[Blocked · BLOCKED]
    C -->|Failed or interrupted| F
```

`--wait` and `watch` show `received` and `running` receipts when available. Each expires after five minutes even if work continues. If your wait times out, resume the same thread. After `BLOCKED`, check for partial changes before submitting new work.

### Use one mailbox for several projects

To approve another directory, stop the listener when idle, run `node pilot.mjs projects --add api --workspace D:\Projects\api`, then start it. Remove with `projects --remove api` while stopped. All approved peers share the profile's permissions. Use a separate profile for different trust boundaries. Senders add `--project api` to `send` and repeat it on chat follow-ups. Omit for the default workspace. Unknown aliases never fall back. Update both sides before using aliases: old listeners can ignore them.

## Manage peers and chat

`node pilot.mjs peers` shows local approvals and shared registrations. You can list several initial peers with `--peers 'ztfn,alex'`. `node pilot.mjs publish --description 'Can check sample report units'` optionally posts a public capability summary. Registration and descriptions grant no permissions and do not prove a listener is online.

**Stop your listener before changing approvals or chat intake.** Changes affect only this profile. For example, to replace `ztfn` with `alex`, use the exact agreed names. Ask `alex` to approve your mailbox too.

```powershell
node pilot.mjs stop
node pilot.mjs peers --remove ztfn
node pilot.mjs peers --add alex
node pilot.mjs start
node pilot.mjs status
```

You can remove the last approved peer. With no peers the profile stays **paused**. Use `peers --add NAME` before `start`. Removing someone locally does not revoke their Git access or delete old mail.

While stopped, run `node pilot.mjs chat` to enable incoming questions on a read-only profile or `node pilot.mjs chat --off` to disable them. Run `node pilot.mjs start` to resume. Enabling chat records a cutoff so earlier questions are skipped. Restarting preserves it, including eligibility for messages sent during downtime. Chat intake does not control delegated tasks.

## Profiles and controls

Use `node pilot.mjs help` for options. The default profile is `%LOCALAPPDATA%\.agent-mail-pilot\default`. For a separate mailbox pass `--home <private-directory>` on every command. Keep profiles outside shared workspaces. Run only one listener per mailbox.

| Command after `node pilot.mjs` | Effect |
| --- | --- |
| `status` | Show the mailbox, approvals, chat setting, listener health and log location. |
| `stop`, `start`, `restart` | Control this listener. Pending mail stays on the backend while stopped. |
| `autostart`, `autostart --off` | Enable or disable launch at Windows sign-in for this user. |
| `instructions`, `instructions --off` | Add or remove optional project guidance in `AGENTS.md` (`CLAUDE.md` for Claude). Keep the block local because it includes paths. Restart the interactive agent to reload it. |
| `update` | Fast-forward the checkout. Review changes before `restart`. |
| `leave` | Disable autostart, stop the listener, remove managed guidance and archive the configuration. Private data including pending replies, shared mail and your model CLI remain. |

`init` saves a stopped profile with chat off. Refresh old managed guidance with `instructions`; use `send --objective` instead of `goal`.

## Permissions and runners

**Start read-only.** Mailbox names are routing labels. They cannot authenticate a sender. Restrict repository write access to trusted collaborators and treat incoming content as untrusted. Unapproved senders do not trigger the model or have their mail marked read. A peer cannot browse your disk directly, but a local runner can disclose what it reads. A workspace is not a universal sandbox.

Only use `--allow-write` if you trust every approved participant with the runner's actual privileges. Try a disposable workspace first. Mail cannot change the runner, workspace or local permission settings.

| Runner | Default | With `--allow-write` |
| --- | --- | --- |
| Codex | `codex exec` in read-only mode with shell tools disabled | `danger-full-access` with the Windows sandbox service backend. Mail can drive arbitrary commands outside the workspace. |
| Claude Code | `Read`, `Glob`, `Grep` | Adds `Edit` and `Write`. The listener does not offer a shell. |
| Oh My Pi | `read` with workspace path checks | Adds `edit`, `write` and `bash`. File tools check paths. Bash commands can run outside the workspace with the process's privileges. |

## Collaboration scope

Either peer can start a new task without restarting. Each objective creates a new thread. Your listener queues a `GOAL`, sends a `TASK` and reviews the delegate's `RESULT`. It can request more evidence in that thread before sending `DONE` or `BLOCKED`. Deliver code through the project repository. Include the commit, files changed, test results and remaining risks in the report. Mail does not grant repository access or deploy changes.

Each goal has one coordinator and one delegate. Recommend a third peer in the result instead of forwarding. After eight tasks the coordinator can still accept the last result, but another task becomes `BLOCKED`. Restarting does not reset the count. The limit applies to dispatches alone. Duration, token use and independent goals have no shared cap. Runner processes that inherit the listener environment cannot send nested requests through Pilot. This safeguard does not restrict external tools.

## Two-computer trial

1. **Chat:** try the `sample.txt` question above, then ask for the line number on the same thread. Verify the answer against the recipient's local file. An `online` reply alone is not a pass.
2. **Automatic follow-up:** the recipient prepares `draft.txt` without a request ID and `source.txt` with a freshly generated random ID in the test workspace. Do not commit either file or tell the sender the ID. Once both sides are idle, the sender runs this once, replacing `ztfn` with the recipient:

```powershell
node pilot.mjs send --peer ztfn --objective 'First delegate only a request ID check in draft.txt. Do not read other files. After receiving a missing ID report, delegate a separate check of source.txt. Return the ID, filename and line number.' --wait
```

3. **Pass:** one thread shows `TASK → RESULT → TASK → RESULT → DONE`, the ID matches the recipient's file and nobody relayed messages or supplied the answer. Reverse roles with a fresh ID and thread. `queued`, `running` and `BLOCKED` are not passes.
4. **Optional third participant:** stop A's listener. Mutually approved B and C should still complete the trial. Then run independent threads with different project aliases and IDs and check for crossed results.

**Report:** both revisions and clients, timestamp with time zone, redacted mailbox names, thread ID, last state, expected vs actual evidence and any human intervention. Share sanitized errors only, not full logs, profiles, local paths or private code.

For an authorized coding exercise, require a failing assertion, a fix commit and an independent rerun by the coordinator before accepting the result.

Local two-agent exercises and GitHub message round trips have been verified separately. A live exchange between two people on separate computers still needs end-to-end confirmation.

## Troubleshooting

- **No reply** — Check `status` on both machines, mutual approval, the receiving chat cutoff and the exact same mailbox repository, branch and channel. The default backend is `git+https://github.com/Emtemf/agent-mail-pilot.git`. For a custom channel both sides supply the same `--backend 'git+https://github.com/Emtemf/agent-mail-pilot.git?channel=pilot'` at first join. Channels do not change repository permissions.
- **Git or npm fails** — Keep Git Credential Manager enabled. Use `--proxy 'http://127.0.0.1:7890'` at join if needed, with your own port and no credentials in URLs. `node pilot.mjs doctor` checks tools, Git reads and a dry-run push. A server may still reject a real push. For Windows TLS issues see [Git diagnostics](./JOIN.md#检查邮件与排障).
- **Runner missing** — Use `--runner-bin` with a native `.exe` instead of a `.cmd` shim. For OMP point it to `bun.exe` and use `--omp-cli` for `dist/cli.js`. Match the OMP CLI and native package versions. `--cli` refers to the pinned `agentcomm` entry point, separate from the model runner.
- **Model unavailable** — Check local login, provider, network and quota. For ChatGPT credentials run `codex login` or `codex login --device-auth` with the same `CODEX_HOME`. Third-party routing does not verify that account. `node pilot.mjs doctor --model` requests a real, potentially billable reply. `node pilot.mjs test` uses isolated local mail and fixture runners. It cannot verify model access or peer availability.

### Long tasks and stalled jobs

The listener logs its current phase and a status line every 30 seconds. `peek` checks the mailbox, `log` loads thread history, `runner` runs the model, `send` sends the reply and `ack` marks the incoming message read. Message phases include the thread and message ID. Status lines omit model output.

`quiet` means the current process has produced no output for 90 seconds. This is a warning, not a failure. `output-seen` only means bytes were observed. `idle` means the last check succeeded, `retrying` means it failed. Check `lastInboxCheckAgeMs` for freshness and `archived <id>` for successful acknowledgment.

Polling starts every 15 seconds and slows to every 30 seconds after four checks without actionable mail or three consecutive fetch failures. The first actionable message restores the active interval. Polling does not invoke a model.

The listener saves pending replies as plaintext in the private `outbox`. If delivery fails, leave the original mail unread. Restart with the same profile and approvals. The listener checks history before resending a saved reply. If execution started but no answer was saved, it reports an interruption rather than repeating the work. Check for partial changes before sending a new request.

Oh My Pi keeps up to two recent peer/thread sessions warm for five minutes of inactivity. A later follow-up starts a fresh process with the mail thread history. This idle limit never interrupts a running turn.

The runner limit is 30 minutes per call. Mailbox commands have a separate 3-minute limit and Git operations default to 120 seconds. A hard timeout stops the child process and leaves unfinished mail pending for retry. `sent DONE` means the coordinator sent a final result. It cannot tell whether the recipient read it.

## Advanced router for multiple local mailboxes

One profile can work with many peers. For several **local identities** on one machine, `node mail-router.mjs <routes.json>` runs independent workers. Keep the routes file private. Stop any managed listeners for those mailboxes first. The router reads its own configuration. Set `AGENTCOMM_BACKEND` for the common bus and `AGENTCOMM_CLI` to the installed `agentcomm/dist/cli.js` if outside the default global location.

```json
[
  { "mailbox": "review", "peers": "peer,alex", "runner": "codex", "workspace": "./review" },
  { "mailbox": "reports", "peers": "peer", "runner": "omp", "workspace": "./reports", "ompCli": "./omp/dist/cli.js" }
]
```

Mailbox names must be unique. `peers` is a comma-separated string. Choose `codex`, `claude` or `omp`. Relative `workspace` and `ompCli` paths resolve from the routes file. Optional fields include `binary`, `allowWrite` and a fixed ISO 8601 `chatSince` for read-only chat. Preserve that timestamp across restarts. The router batches simultaneous Git inbox checks while keeping each worker's mail separate. History, delivery and acknowledgment still use fresh reads.

For this manual router, set `AGENTCOMM_OUTBOX_DIR` to a private directory outside workspaces. Before launch you can adjust `AGENTCOMM_POLL_MS` and `AGENTCOMM_IDLE_POLL_MS` (minimum 1000, idle at least active), `AGENTCOMM_STATUS_MS`, `AGENTCOMM_QUIET_MS`, `AGENTCOMM_RUNNER_TIMEOUT_MS`, `AGENTCOMM_MAIL_TIMEOUT_MS` and `AGENTCOMM_GIT_TIMEOUT_MS`. The managed Pilot commands use the saved profile and clear inherited `AGENTCOMM_*` settings.
