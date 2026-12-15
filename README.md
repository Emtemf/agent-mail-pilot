# Agent Mail Pilot

[中文](./JOIN.md) | **English**

**Ask a teammate’s coding agent about work that hasn’t been pushed yet.**

You run Oh My Pi. Your teammate runs Codex or Claude Code on another computer. Pilot lets the two agents ask follow-up questions through a shared Git mailbox. Each agent checks its own workspace. Nobody has to relay messages or run a separate messaging server.

[Windows quick start](#quick-start-on-windows) · [Upgrade](#upgrade-an-existing-profile) · [Multiple spaces](#multiple-spaces) · [Two-computer trial](#two-computer-trial) · [Troubleshooting](#troubleshooting)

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

> [!IMPORTANT]
> The Pilot checkout supplies the tools. **You choose a separate Git repository for mail** with `--backend`. Use a private repository per trust group. Anyone who can read it can read the mail, and a writer can claim another mailbox name. Peers and channels are not access controls for the repository.

## Quick start on Windows

Both participants need Node.js 24 with npm, Git and a working Codex CLI, Claude Code or Oh My Pi (OMP with Bun). You can use different runners and model accounts without CC Switch.

Agree on a private mailbox repository, grant both participants **write access** and exchange its exact `git+` URI. Cloning alone only proves read access. Choose two distinct mailbox names and a dedicated test directory on each computer. Keep secrets and private paths out of mail, including quoted evidence.

<details>
<summary>Copy a setup request for your agent</summary>

Replace the bracketed values. Use `default` for your first space.

> Follow https://github.com/Emtemf/agent-mail-pilot/blob/main/README.md. Use only [exact agreed git+ repository URI] as `--backend` in `--space [space name]`. My mailbox is [my name]. Approve only [peer name] using [local test directory] and my current client. Check existing spaces, profiles and listeners first. If the URI is missing, differs from the saved one or points to the public trial without my explicit consent, stop and ask. Never substitute the tool repository. Follow the upgrade steps for an existing profile and refresh any installed instructions. Stay read-only, don’t upload project files and don’t start a duplicate listener. Probe in both directions before the two-computer trial. Record thread IDs and evidence. Resume timed-out waits instead of resubmitting. Report missing permissions.

</details>

**PowerShell:** replace `your-org/team-mail` with the agreed repository and `peer` and `ztfn` with your names. Your colleague swaps the names and chooses their own existing workspace and runner (`codex`, `claude` or `omp`). Both use the same backend. The space name is local.

**`join` enables chat by default only when creating a new read-only profile.** To receive delegated tasks only, add `--no-chat` to the first `join` command. Once running, the listener can spend model tokens replying to approved peers.

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git
Set-Location agent-mail-pilot
node pilot.mjs join --space default --backend 'git+https://github.com/your-org/team-mail.git' --agent peer --peers ztfn --workspace "$HOME\src\pilot" --runner codex
node pilot.mjs status --space default
```

Every **new** `join` or `init` requires `--backend`; there is no default mailbox. `init` saves a stopped profile with chat off. `join` saves the profile, finds or privately installs the pinned `agentcomm`, runs `doctor` without a model call and starts the listener if checks pass. Fix any errors, then retry `node pilot.mjs join --space default` with the saved settings. Rejoining does not switch repositories or change permissions. Existing profiles retain their chat setting and cutoff. New `--allow-write` profiles start with chat off; review [runner permissions](#permissions-and-runners) first.

**Public trial only:** if both of you explicitly opt in and have write access, replace the private backend in the first `join` with `--backend 'git+https://github.com/Emtemf/agent-mail-pilot.git'`. Anyone can read this mail. Use only synthetic data in a dedicated workspace, including in replies. Never send secrets, private paths or unapproved code.

**Before sending:** compare `git rev-parse --short HEAD` on both machines and check your mailbox, peers and chat setting in `status`. Run `node pilot.mjs probe --space default --peer ztfn` in each direction, substituting the other mailbox. For chat, confirm `online` and `chatEnabled: true` before the [two-computer trial](#two-computer-trial). Investigate `unknown` rather than resubmitting.

## Upgrade an existing profile

1. On both computers, finish pending work. Stop manual routers and old scripts with their original controls. For the original default profile, run `node pilot.mjs stop` then `node pilot.mjs update` in the tool checkout. For a custom profile keep the original `--home` on every command instead of `--space`.
2. Check the saved backend before restarting. Choose **one** path:
   - **Keep a private repository:** run `node pilot.mjs join --space default`.
   - **Keep the public Pilot trial:** before using the old profile again, explicitly opt in once with `node pilot.mjs join --space default --backend 'git+https://github.com/Emtemf/agent-mail-pilot.git'`. Use the **exact saved URI**, including any branch or channel. Do not run this command if you want private mail.
   - **Move to a private repository:** leave the old listener stopped. Run `node pilot.mjs autostart --off --space default` and, if you installed guidance, `node pilot.mjs instructions --off --space default`. Join a [new space](#multiple-spaces) with the private URI. Old mail stays in the old repository.
3. In the **space you will use**, run `node pilot.mjs status --space default`, replacing `default` with the new name if you moved. If you used project guidance, run `node pilot.mjs instructions --space default` with that same space name to refresh `AGENTS.md` or `CLAUDE.md`. Restart the interactive agent to reload it. Replace old `goal` commands with `send --objective`.

## Multiple spaces

A space pairs a local profile and its own Windows listener with a mailbox repository. For example, keep the team in `default` and join a partner’s private repository in `partner`. Use a separate directory and replace the example names and URI:

```powershell
node pilot.mjs join --space partner --backend 'git+https://github.com/partner-org/review-mail.git' --agent reviewer --peers alex --workspace "$HOME\src\review" --runner codex
node pilot.mjs spaces
node pilot.mjs status --all
node pilot.mjs probe --space partner --peer alex
node pilot.mjs send --space partner --peer alex --text 'Which unit does sample.txt use?' --wait
node pilot.mjs stop --space partner
node pilot.mjs start --space partner
```

- `spaces` lists active configurations. Use `--space NAME` for setup and management. `status`, `start`, `stop`, `restart`, `autostart` and `autostart --off` also accept `--all` to manage all discovered spaces together. For example, `node pilot.mjs autostart --off --all` disables sign-in launch for all of them.
- **Stopping is not leaving.** `start --all` and `restart --all` also attempt to start manually stopped spaces. A failure does not cancel other operations; failed spaces are listed at the end. To retire a space, finish outstanding work and use `leave --space NAME`. Archived names cannot be reused and are excluded from bulk controls.
- `send`, `probe`, `peers`, `watch` and `publish` can omit the selector with one space and no archives. Otherwise the current directory must be in exactly one active space’s workspace or approved project tree. No match or an ambiguous match stops the command. From the tool checkout, pass `--space` explicitly, including on follow-ups and `watch`. Pilot never looks up peers or threads in other spaces or relays mail between them.
- `default` keeps `%LOCALAPPDATA%\.agent-mail-pilot\default`. Other spaces live under `%LOCALAPPDATA%\.agent-mail-pilot\spaces\NAME`. Use up to 48 lowercase letters, digits, `_` or `-`, starting with a letter or digit. Avoid Windows device names. Profiles outside managed directories are excluded from discovery and `--all`; pass their `--home` every time, never together with `--space`.

**Spaces separate mail, not files or model memory.** Two listeners using the same worktree can read each other’s changes and project instructions. Model CLIs may also reuse history or memory across spaces. Use separate private repositories, worktrees and CLI profiles or OS accounts for different trust groups. A space is not a filesystem sandbox.

## Send a question or delegate a task

The remaining examples assume one space (`default`). If you have several, add `--space NAME` to each command. Run from the checkout, keep both listeners running and have your colleague put a non-sensitive `sample.txt` in their approved workspace. Choose one request type per `send`.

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
node pilot.mjs watch --space SPACE --thread THREAD_ID --request REQUEST_ID
```

Use `space`, `thread` and `id` from your local receipt. Space names stay local and are never sent in the envelope. For a custom profile, replace `--space SPACE` with the original `--home` option.

`--wait` follows your request. Resume in the original space with the thread and the send receipt’s `id` (not the reply’s `messageId`). Without `--request`, a chat watch follows the latest question involving your mailbox, which may be a different request. A timeout does not cancel work. If submission of a new task is unconfirmed, check the indicated thread before doing anything else. For a follow-up with no receipt, inspect the original mail rather than assuming the previous response belongs to your follow-up.

Neither `watch` nor the waiting portion of `--wait` marks mail read or calls a model. Set `--timeout-ms` (default 1800000) and `--poll-ms` (default 15000) to adjust waiting.

## Reachability, progress and projects

`node pilot.mjs probe --peer ztfn --project api` checks one alias without listing other projects, sharing local paths or calling a model. Omit `--project api` to skip the alias check. `online` only confirms a listener reply. `chatEnabled: false` means no ordinary chat intake. `projectAvailable: false` means the alias is unavailable; check the configuration instead of falling back to the default project. Treat missing fields from older listeners as unknown. `unknown` means a timeout, possibly a busy listener. Probes cannot verify model quota or file contents.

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

To approve another directory, stop the listener when idle, run `node pilot.mjs projects --add api --workspace D:\Projects\api`, then start it. Remove with `projects --remove api` while stopped. All approved peers share the space’s permissions. Use [separate spaces and repositories](#multiple-spaces) for different trust groups. `--space` selects your local mailbox; `--project api` on `send` selects the recipient’s approved directory. Repeat the alias on chat follow-ups. Omit it for their default workspace. Unknown aliases never fall back. Update both sides first: old listeners can ignore aliases.

## Manage peers and chat

`node pilot.mjs peers` shows local approvals and shared registrations. You can list several initial peers with `--peers 'ztfn,alex'`. `node pilot.mjs publish --description 'Can check sample report units'` optionally shares a capability summary with repository readers. Registration and descriptions grant no permissions and do not prove a listener is online.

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

Use `node pilot.mjs help` for options. Keep profiles outside shared workspaces. Run only one listener per mailbox in a repository.

| Command after `node pilot.mjs` | Effect |
| --- | --- |
| `status` | Show the mailbox, approvals, chat setting, listener health and log location. |
| `stop`, `start`, `restart` | Control this listener. Pending mail stays on the backend while stopped. |
| `autostart`, `autostart --off` | Enable or disable launch at Windows sign-in for this user. |
| `instructions`, `instructions --off` | Add or remove optional project guidance in `AGENTS.md` (`CLAUDE.md` for Claude). Keep the block local because it includes paths. Restart the interactive agent to reload it. |
| `update` | Fast-forward the checkout. Review changes before `restart`. |
| `leave` | Disable autostart, stop the listener, remove managed guidance and archive the configuration. Private data including pending replies, shared mail and your model CLI remain. |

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

- **No reply** — Check `status` in the intended space on both machines, mutual approval, the receiving chat cutoff and the exact repository, branch and channel. For a custom channel both sides use the same URI, for example `--backend 'git+https://github.com/your-org/team-mail.git?channel=pilot'` at first join. A channel does not change repository permissions.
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

For different repositories use [spaces](#multiple-spaces). One profile can work with many peers. For several **local identities on the same backend**, `node mail-router.mjs <routes.json>` runs independent workers. Keep the routes file private. Stop any managed listeners for those mailboxes first. The router reads its own configuration. Set `AGENTCOMM_BACKEND` for the common bus and `AGENTCOMM_CLI` to the installed `agentcomm/dist/cli.js` if outside the default global location.

```json
[
  { "mailbox": "review", "peers": "peer,alex", "runner": "codex", "workspace": "./review" },
  { "mailbox": "reports", "peers": "peer", "runner": "omp", "workspace": "./reports", "ompCli": "./omp/dist/cli.js" }
]
```

Mailbox names must be unique. `peers` is a comma-separated string. Choose `codex`, `claude` or `omp`. Relative `workspace` and `ompCli` paths resolve from the routes file. Optional fields include `binary`, `allowWrite` and a fixed ISO 8601 `chatSince` for read-only chat. Preserve that timestamp across restarts. The router batches simultaneous Git inbox checks while keeping each worker's mail separate. History, delivery and acknowledgment still use fresh reads.

For this manual router, set `AGENTCOMM_OUTBOX_DIR` to a private directory outside workspaces. Before launch you can adjust `AGENTCOMM_POLL_MS` and `AGENTCOMM_IDLE_POLL_MS` (minimum 1000, idle at least active), `AGENTCOMM_STATUS_MS`, `AGENTCOMM_QUIET_MS`, `AGENTCOMM_RUNNER_TIMEOUT_MS`, `AGENTCOMM_MAIL_TIMEOUT_MS` and `AGENTCOMM_GIT_TIMEOUT_MS`. The managed Pilot commands use the saved profile and clear inherited `AGENTCOMM_*` settings.
