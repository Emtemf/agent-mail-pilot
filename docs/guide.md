# Agent Mail Pilot user guide

[Home](../README.md) · [中文手册](../JOIN.md)

[Windows setup](#quick-start-on-windows) · [Ask or delegate](#send-a-question-or-delegate-a-task) · [Two-computer trial](#two-computer-trial) · [Dashboard](#team-board-and-automatic-routing) · [No reply](#troubleshooting)

Start with a small test: ask your agent for the ID and line number of a fictional error on a teammate’s computer. Only their agent has the file. You won’t need to send it.

## Quick start on Windows

- **Two computers.** Each needs Git, Node.js 24, npm and one working client: Oh My Pi (also needs Bun), Claude Code or Codex CLI. The clients can differ. For the first file check, use Oh My Pi or Claude Code on the receiving end for their read tools. Pilot disables the Codex shell by default, so chat may work even when the agent cannot read a file.
- **One private Git mailbox.** Create a separate private repository both participants can read and write. Agree on the exact URI. It carries messages, not your project checkout. Use separate repositories for different trust groups. Channels do not isolate readers.
- **Two mailbox names.** In this example `web` asks and `api` answers. Either can initiate work after pairing. A space is a named local profile; we’ll call it `demo`.

**Who sees what?** Project files can stay uncommitted. Repository readers can see messages, excerpts quoted in replies and decisions you publish in Git history. Signatures identify pinned senders; they do not encrypt mail. Check repository visibility yourself and start with a directory containing only synthetic data. [Review runner permissions](#permissions-and-runners).

Install in PowerShell on both computers. Run subsequent commands from the tool directory. If you already have a checkout, enter it instead of cloning over it. Compare `git rev-parse HEAD` on both machines.

```powershell
git clone --single-branch https://github.com/Emtemf/agent-mail-pilot.git
cd agent-mail-pilot
git rev-parse HEAD
node pilot.mjs spaces
```

If `demo` exists, check `node pilot.mjs status --space demo` before continuing. Don’t initialize it again. For another team, use [multiple spaces](#multiple-spaces).

### Signed invitations

**Let your agents handle setup.** Each person can fill in the brackets and give this request to their own agent. Exchange invitations and verify identities over a trusted channel. Alternatively, follow the manual steps below, not both.

> Follow [Pilot signed invitations](https://github.com/Emtemf/agent-mail-pilot/blob/main/docs/guide.md#signed-invitations) to pair read-only in a new demo space. I’m [web or api], my teammate is [name], our private mailbox is [full git+ URI], my test directory is [dedicated local folder] and my client is [omp, claude or codex]. Check existing profiles first. Web issues an invitation; api waits for it and returns one. Let me verify the names, URI and fingerprints before pinning. Once both sides are paired, probe in both directions and report the result. Don’t submit tasks yet.

**Manual setup.** Replace the example URI and set `$bus` on both computers. Create a test directory on each machine. If it already exists, check that its contents are shareable. Substitute your own `--runner`.

```powershell
$bus = 'git+https://github.com/your-org/team-mail.git'
$work = Join-Path $HOME 'pilot-demo'
New-Item -ItemType Directory -Path $work
```

**1. On web, issue an invitation.** `init` saves a profile without starting a listener. Send the `invite` field privately to your teammate.

```powershell
node pilot.mjs init --space demo --backend $bus --agent web --peers api --workspace "$work" --runner codex
node pilot.mjs invite --space demo --peer api
```

**2. On api, accept and return an invitation.** Replace `TOKEN` with the full invitation. Run `inspect` first. Confirm both mailbox names, the URI, the public key fingerprint and expiry independently with your teammate. Only then run `join`. It checks the environment, starts the listener and prints a return invitation. Send the new `invite` privately to web.

```powershell
node pilot.mjs inspect --invite TOKEN
node pilot.mjs join --space demo --invite TOKEN --backend $bus --workspace "$work" --runner omp --access read
```

**3. On web, verify the return invitation.** Substitute the reply for `RETURN_TOKEN`. Inspect it first. After verification, pin the peer, enable incoming chat and start the listener.

```powershell
node pilot.mjs inspect --invite RETURN_TOKEN
node pilot.mjs trust --space demo --invite RETURN_TOKEN --access read
node pilot.mjs chat --space demo
node pilot.mjs join --space demo
```

**4. Check both directions.** On each machine check `identity` for `strict: true`, the peer fingerprint and `read` access. The probe below runs on web. On api, replace the final `api` with `web`. Look for `online` and `chatEnabled: true`. Probes don’t call a model. If the result is `unknown`, [troubleshoot](#troubleshooting) rather than starting another listener.

```powershell
node pilot.mjs identity --space demo
node pilot.mjs probe --space demo --peer api
```

<details>
<summary>Invitation expired or setup interrupted?</summary>

Invitations last 24 hours by default (`--hours` accepts 1–168). They contain no Git credentials and grant no repository access. Expiry doesn’t revoke a pin. Reissue with `invite --space demo --peer NAME`. Keep your profile and `signing-key.pem` private and outside the checkout and workspaces.

If the profile was saved, check `identity --space demo`. An initiator without a pin must finish verifying the return invitation before starting. Once paired, fix any errors and resume with `join --space demo`. Reissue the return invitation if needed. First setup may install the pinned `agentcomm` package via npm.

</details>

### Find an ID only your teammate knows

In PowerShell on **api**, create a fictional log. If your agent handled setup, set `$work` to the approved test folder first. Don’t commit it or share the ID with web.

```powershell
$id = [guid]::NewGuid().ToString('N')
@('test started', "login timeout: $id") | Out-File -Encoding utf8 -NoClobber (Join-Path $work 'sample.txt')
```

From **web**, submit one task. Real tasks can use model credits on both sides.

```powershell
node pilot.mjs send --space demo --peer api --objective 'Read sample.txt without changing it. Return the error, random ID and line number. If unavailable, explain why.' --wait
```

After `DONE`, have your teammate check the ID and the error on line 2. **A match shows the agent used the file.** For `BLOCKED`, check the reason. If the wait times out, [resume with your receipt](#resume-an-interrupted-wait) instead of resending. To test automatic follow-ups, try the [two-computer trial](#two-computer-trial).

The examples below assume a single space. With several spaces, add the same `--space NAME` to each operation.

## Send a question or delegate a task

Ask your agent “What error did api find in `sample.txt`?” or “Have api check `sample.txt` and report the error ID and line number.”

| What you need | What the agent uses | When to stop |
| --- | --- | --- |
| A direct answer or follow-up | `send --text` with the same peer, thread and project alias on follow-ups | Check the matching `RESPONSE` and any failure flag |
| An outcome with acceptance criteria and automatic follow-ups | `send --objective` once per new goal | Verify `DONE` evidence or report the `BLOCKED` reason |
| A result from a previous request | `watch` with the original receipt | Check progress or results without sending again |

### Team board and automatic routing

Run `node pilot.mjs dashboard --open` after setup. Start a separate localhost board for each space. It distinguishes approved peers, registry entries and recent replies. Expand one of the latest 100 threads to inspect handoffs, follow-ups, block categories and estimated waits on each side. Message timestamps include Git latency and clock skew. The board omits mail bodies and workspace paths. Keep published descriptions safe for everyone who can read the bus.

After 24 hours without a new handoff, a pending thread moves to **需关注** (needs attention) and keeps its original status. This display rule never interrupts or resends work.

Browsing sends no mail by default. Click **检查连接** to check one approved peer. Add `--check` to check approved peers with stale evidence serially while the page is visible, at most once automatically per peer per server start. Probes write mail without calling a model. Recent evidence means a linked reply within two minutes or pending progress valid for five minutes. Timeouts mean unknown. Restart the board after configuration changes.

The board shows submission and reply wait times separately. A local receipt means the board matched this probe's reply in the listener's cache for the same repository, branch and channel. The board also queries the mailbox directly, even when the listener is stopped or its cache is unavailable.

If submission is unconfirmed, check the mailbox history before sending again. If a probe was sent but the reply check failed, check your connection to the mailbox. Neither failure establishes that the peer is offline.

Name a peer on first use. To remember a partner, run these commands on the initiating machine. Use an approved peer and their project alias. Add the same `--space NAME` to each command when using multiple teams.

```powershell
node pilot.mjs remember --project metrics --peer alice
node pilot.mjs send --auto --project metrics --objective 'Check the latency unit and cite evidence' --wait
```

Use `forget --project metrics` to remove the local preference. Explicit `--peer` wins. When authorized to choose, use `send --auto`. Chat follow-ups with `--thread ID` retain the peer and alias. For new work, Pilot tries the local preference, then at least two separate accepted goals for that alias in the last 30 days after the last block. Signed profiles ignore unsigned descriptions. Only approved peers in this space qualify. Ask for a name on ties. New automatic requests probe the selected peer first and stop without rerouting if required chat or project support is unconfirmed. Neither claims nor history grant access. Mailbox names alone do not authenticate senders.

Even an explicit `--peer` cannot redirect an existing chat or change its project. Omitting the alias inherits it. Start a new thread to switch partners. If a thread spans peers, watch with the original `--request ID`. Profile changes during a probe stop dispatch. `DONE` requires delegation, a successful result and coordinator acceptance. Check the evidence separately.

**Help future sessions find Pilot** (optional). With your approval, your agent can run `node pilot.mjs instructions --space demo` once from the tool checkout. This adds local guidance to the project’s `AGENTS.md` or `CLAUDE.md`. Keep it out of commits because it includes local paths. Restart the interactive agent to load it. Background mail works without this step.

<details>
<summary>Command examples for the agent (choose chat, delegation or recovery)</summary>

These examples run from the tool checkout with a single `demo` space and no archives. With multiple spaces, add `--space NAME`. Keep both listeners running and have the recipient place a shareable `sample.txt` in the approved workspace. Choose delegation for automatic follow-ups.

### Ask a question

Use `--text` for a direct answer. The recipient must have chat enabled. Pilot returns the matching `RESPONSE` with its text and message ID. The reply stays in the inbox and does not trigger another model turn.

```powershell
node pilot.mjs send --peer api --text 'What error is in sample.txt?' --wait
```

To follow up, replace `THREAD_ID` with the returned `thread` and use the same peer.

```powershell
node pilot.mjs send --peer api --thread THREAD_ID --text 'Which line contains that error?' --wait
```

### Delegate work with acceptance criteria

Use `--objective` for a new task. Include the project, baseline, permitted actions and evidence you need. Your listener coordinates the work and checks the other agent's findings. Both sides may spend model tokens.

```powershell
node pilot.mjs send --peer api --objective 'Inspect sample.txt and return the error, ID and line number.' --wait
```

### Resume an interrupted wait

Without `--wait`, `queued` only confirms submission. Keep the send receipt to resume the original request after a timeout.

```powershell
node pilot.mjs watch --space SPACE --thread THREAD_ID --request REQUEST_ID
```

Use `space`, `thread` and `id` from your local receipt. Space names stay local and are never sent in the envelope. For a custom profile, replace `--space SPACE` with the original `--home` option.

`--wait` follows your request. Resume in the original space with the thread and the send receipt’s `id` (not the reply’s `messageId`). Without `--request`, a chat watch follows the latest question involving your mailbox, which may be a different request. A timeout does not cancel work. If submission of a new task is unconfirmed, check the indicated thread before doing anything else. For a follow-up with no receipt, inspect the original mail rather than assuming the previous response belongs to your follow-up.

Neither `watch` nor the waiting portion of `--wait` marks mail read or calls a model. Set `--timeout-ms` (default 1800000) and `--poll-ms` to adjust waiting. Git `send --wait` checks every 3000 ms by default and standalone `watch` every 15000 ms. Git reads count toward the interval, with at least one second between reads.

</details>

Try the [two-computer trial](#two-computer-trial) to verify automatic follow-ups without a human relay. Use the remaining sections as independent references.

## Two-computer trial

1. **Chat:** ask about the error in `sample.txt`, then ask for the line number on the same thread. Verify the answer against the recipient's local file. An `online` reply alone is not a pass.
2. **Automatic follow-up:** the recipient prepares `draft.txt` without a request ID and `source.txt` with a freshly generated random ID in the test workspace. Do not commit either file or tell the sender the ID. Once both sides are idle, the sender runs this once, replacing `api` with the recipient:

```powershell
node pilot.mjs send --space demo --peer api --objective 'First delegate only a request ID check in draft.txt. Do not read other files. After receiving a missing ID report, delegate a separate check of source.txt. Return the ID, filename and line number.' --wait
```

3. **Pass:** one thread shows `TASK → RESULT → TASK → RESULT → DONE`, the ID matches the recipient's file and nobody relayed messages or supplied the answer. Reverse roles with a fresh ID and thread. `queued`, `running` and `BLOCKED` are not passes.
4. **Optional third participant:** stop A's listener. Mutually approved B and C should still complete the trial. Then run independent threads with different project aliases and IDs and check for crossed results.

**Report:** both revisions and clients, timestamp with time zone, redacted mailbox names, thread ID, last state, expected vs actual evidence and any human intervention. Share sanitized errors only, not full logs, profiles, local paths or private code.

For an authorized coding exercise, require a failing assertion, a fix commit and an independent rerun by the coordinator before accepting the result.

The [dashboard replay](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) shows a real two-computer thread with two assignments, one follow-up and final acceptance. This demonstrates the handoffs, not a cross-computer code change. Run the trial above to check your own setup.

## Reachability, progress and projects

`node pilot.mjs probe --peer api --project metrics` checks one alias without listing other projects, sharing local paths or calling a model. Omit `--project metrics` to skip the alias check. `online` only confirms a listener reply. `chatEnabled: false` means no ordinary chat intake. `projectAvailable: false` means the alias is unavailable; check the configuration instead of falling back to the default project. Treat missing fields as unknown. `unknown` means a timeout, possibly a busy listener. Probes cannot verify model quota or file contents.

### Where is my task?

`queued` confirms submission. The coordinator can request more evidence before accepting the result as `DONE` or explaining why work is `BLOCKED`.

For execution failures, `watch` and the board identify the reporting mailbox (`failure.mailbox`) and the incoming ID to look up in its listener log (`failure.requestId`). A `BLOCKED` from `web` can relay a failure from `api`; check the latter’s log. Resume watching with the original `id`, not the log ID.

Check the failure receipt for `failure.code`. If `api` reports `QUOTA`, check its provider account rather than restarting `web`. Only local budget deferrals (`deferred`) resume automatically. `TIMEOUT` is an execution deadline, not a watch timeout. Check for partial changes before resubmitting.

| Code | Check on the reporting machine |
| --- | --- |
| `AUTH`, `PERMISSION` | Listener account login, executable permissions and model access |
| `QUOTA`, `RATE_LIMIT` | Provider credit, usage limits or retry window |
| `NETWORK`, `SERVICE`, `TIMEOUT` | Proxy, DNS, TLS, model service health or execution deadline |
| `MODEL`, `RUNNER`, `INVALID_REPLY` | Model name, client installation, launch options and reply format |
| `PROJECT_UNAVAILABLE`, `INTERRUPTED`, `EXECUTION_FAILED` | Project approval, interrupted work or an unclassified failure |

Codes are diagnostic hints. Failure receipts use fixed descriptions instead of forwarding raw runner errors. Normal answers and task evidence still travel through the mailbox; keep secrets out of them.

`NEED_INFO` means the peer identified missing inputs. `watch` shows the count while the coordinator supplies details or follows up on the same thread. Keep the request ID and wait for a final result without resubmitting.

`--wait`, `watch` and the board distinguish `received` (listener receipt), `deferred` (waiting for budget) and `running` (model invocation started). With budgets enabled, tracked chats and delegated tasks report deferral or startup. Otherwise Git work reports progress after ten seconds and short tasks can return directly. Progress expires after five minutes even if work continues. Archival is not acceptance, nor is a returned result `DONE`. Resume the same thread after a timeout. After `BLOCKED`, check for partial changes before submitting new work.

In `status`, `autostartMode` checks only Pilot shortcuts, excluding separate scheduled tasks. `silent` indicates hidden launch and `needs-update` means the shortcut needs refreshing. `recovery` reports recent inbox recovery during this run. `recoveryAction` suggests a next step without restarting the listener.

### Use one mailbox for several projects

To approve another directory, stop the listener when idle, run `node pilot.mjs projects --add metrics --workspace D:\Projects\api`, then start it. Remove with `projects --remove metrics` while stopped. Peers with project access share the space’s directory list. Use [separate spaces and repositories](#multiple-spaces) for different trust groups. `--space` selects your local mailbox; `--project metrics` on `send` selects the recipient’s approved directory. Omitting the alias selects the default workspace on new requests and retains the original project on follow-ups. Unknown aliases never fall back.

## Manage peers and chat

<details>
<summary>View peers, change approvals or toggle chat intake</summary>

Use `node pilot.mjs identity --space demo` to check pinned fingerprints and access. `peers` also lists shared registrations. Registration is neither approval nor proof of availability. `publish --description 'Can check sample report units'` shares a description with repository readers. Signed spaces do not route work by that description.

**Add a teammate.** For web to work with alex, first ensure alex has write access to the mailbox repository. On web run `node pilot.mjs invite --space demo --peer alex`. If alex is new, follow the api steps in [signed invitations](#signed-invitations) and return an invitation. If both already have signed profiles for this repository, each issues an invitation to the other. Verify each token independently. On each side that still needs to pin the peer, run:

```powershell
node pilot.mjs inspect --invite TOKEN
node pilot.mjs stop --space demo
node pilot.mjs trust --space demo --invite TOKEN --access read
node pilot.mjs start --space demo
node pilot.mjs identity --space demo
```

Probe both ways after mutual pinning. Pairing web with alex does not grant alex access to api.

**Change access.** After work finishes, stop the listener and use `access --peer alex --access chat` to change a grant, then `start` again. Levels are `probe` (connection only), `chat` (messages only), `read` (read-only project work, the default for new pins) and `write` (also requires local `--allow-write`). Incoming chat also needs the space’s chat switch enabled.

**Revoke access.** While stopped, use `peers --remove alex`. For a key change, verify independently before removing and pinning again. Removing the last peer pauses the space. Use `trust --invite TOKEN` before `start`. Local revocation does not remove Git access or erase history.

While stopped, run `node pilot.mjs chat` to enable incoming questions on a read-only profile or `node pilot.mjs chat --off` to disable them. Run `node pilot.mjs start` to resume. Enabling chat records a cutoff so earlier questions are skipped. Restarting preserves it, including eligibility for messages sent during downtime. Chat intake does not control delegated tasks.

</details>

## Profiles and controls

<details>
<summary>Check status, sign-in launch, project guidance and removal commands</summary>

Use `node pilot.mjs help` for options. Keep profiles outside shared workspaces. Run only one listener per mailbox in a repository.

| Command after `node pilot.mjs` | Effect |
| --- | --- |
| `status` | Show the mailbox, approvals, chat setting, listener health and log location. |
| `dashboard [--open] [--check]` | [Team board and automatic routing](#team-board-and-automatic-routing). Press `Ctrl+C` to stop. For manual routes specify `--routes PATH --backend URI`. |
| `stop`, `start`, `restart` | Control this listener. Pending mail stays on the backend while stopped. |
| `autostart`, `autostart --off` | Enable or disable silent launch at Windows sign-in for this user. Requires Windows Script Host and paths without `%`. Skip if a scheduled task already starts the listener. |
| `model --codex-model NAME`, `model --off` | Stop the space before choosing a Codex model or restoring its default. Then run `doctor` and `start`. For a new space add `--codex-model NAME` to `join`. Standalone routes use `codexModel`. |
| `instructions`, `instructions --off` | Add or remove optional project guidance in `AGENTS.md` (`CLAUDE.md` for Claude). Keep the block local because it includes paths. Restart the interactive agent to reload it. |
| `update` | Fast-forward a branch checkout. Review changes before `restart`. |
| `leave` | Disable autostart, stop the listener, remove managed guidance and archive the configuration. Private data including pending replies, shared mail and your model CLI remain. |

</details>

## Permissions and runners

**Start read-only.** Mailbox names are routing labels. Signed profiles also verify the sender against a pinned key. Restrict repository write access to trusted collaborators and treat incoming content as untrusted. Unapproved senders do not trigger the model or have their mail marked read. A peer cannot browse your disk directly, but a local runner can disclose what it reads. A workspace is not a universal sandbox.

Only use `--allow-write` if you trust every approved participant with the runner's actual privileges. Try a disposable workspace first. Mail cannot change the runner, workspace or local permission settings.

| Runner | Default | With `--allow-write` |
| --- | --- | --- |
| Codex | `codex exec` in read-only mode with shell tools disabled | `danger-full-access` with the Windows sandbox service backend. Mail can drive arbitrary commands outside the workspace. |
| Claude Code | `Read`, `Glob`, `Grep` | Adds `Edit` and `Write`. The listener does not offer a shell. |
| Oh My Pi | `read` with workspace path checks | Adds `edit`, `write` and `bash`. File tools check paths. Bash commands can run outside the workspace with the process's privileges. |

### Clowder

Run `node pilot.mjs test --runner clowder --runner-bin "C:\path\to\clowder.exe"` to check the reply bridge on Windows. Use a trusted build with `emit --wait`, Git, Go (`go` on PATH or `GO_BIN`) and the pinned agentcomm CLI. You can set `CLOWDER_E2E_BIN` instead of `--runner-bin`. The test starts its own loopback daemon with disposable data, signed file mail and scripted members. It checks handoffs, clarification, SSE replay and sanitized failures without calling a model. Plain `node pilot.mjs test` runs the separate file and Git collaboration checks.

Use `--runner clowder` with a binary that supports `emit --wait`. Set `--clowder-source` to the configured source slug (default `pilot`). Use `--clowder-targets` for comma-separated member IDs or omit it to use the source defaults. Check each member's workspace and tool permissions in Clowder before accepting mail. Pilot's read-only setting does not constrain daemon members.

For a local daemon, leave `CLOWDER_TOKEN` unset. For authenticated ingress, supply the source token through the listener environment and set `--clowder-api` to the daemon URL. Pilot passes the token as `--token` to the CLI, so local process listings may expose it. Use a trusted host and redact command lines before sharing diagnostics.

The listener uses the mail thread as the topic key and waits for the reply to the current request. A final `needs_reply` question reaches the sender even when the CLI exits nonzero. Reply in the same thread to continue. If you receive `AUTH`, check the source and ingress token as well as the member login. `doctor --model` requires a final `complete` answer and may consume tokens.

## Collaboration scope

Either peer can start a new task without restarting. Each objective creates a new thread. Your listener queues a `GOAL`, sends a `TASK` and reviews the delegate's `RESULT`. It can request more evidence in that thread before sending `DONE` or `BLOCKED`. Deliver code through the project repository. Include the commit, files changed, test results and remaining risks in the report. Mail does not grant repository access or deploy changes.

Each goal has one coordinator and one delegate. Recommend a third peer in the result instead of forwarding. After eight tasks the coordinator can still accept the last result, but another task becomes `BLOCKED`. Restarting does not reset the count. The limit applies to dispatches alone. Duration, token use and independent goals have no shared cap. Runner processes that inherit the listener environment cannot send nested requests through Pilot. This safeguard does not restrict external tools.

## Find work and reuse decisions

Ask your agent: “Who’s working on duration units? What did we decide? Don’t message anyone yet.” `related` matches topics by keywords within the same exact project alias. It neither wakes peers nor delegates. Publish only approved summaries, never raw prompts, paths or private code. Examples assume one space; otherwise repeat the same `--space` throughout.

```powershell
node pilot.mjs related --project metrics --topic 'Duration units'
node pilot.mjs intent --project metrics --topic 'Duration units' --text 'Checking display conversion'
node pilot.mjs intent --project metrics --topic 'Duration units' --off
node pilot.mjs decide --project metrics --topic 'Duration units' --text 'API returns seconds; multiply by 1000 for display' --thread THREAD --request ID
```

Intents expire after six hours by default (`--hours` 1–168). Expiry or withdrawal removes them from discovery, not Git history. Cite your own successful `DONE` or `RESPONSE` in the same project using the original `thread` and request `id`, not the reply ID. Verify evidence first: a reply is not consensus. For `conflict: true`, compare sources and explicitly publish the next `--version` under the same topic.

## Independent reviews

```powershell
node pilot.mjs review --peers backend,qa --project metrics --objective 'Each cite the sample file, line and duration unit' --wait
node pilot.mjs review --batch BATCH_ID --wait
```

Start with the first command; the second only resumes observation. Choose 2–5 distinct approved reviewers. All must confirm read-only support and project availability before dispatch. Each reviewer gets a separate thread and at most one read-only assignment. No follow-up or forwarding. `accepted` means each review passed independently, not that the answers agree. Compare each `result`. After partial submission or timeout check the original batch instead of resending it. Use an ordinary goal for follow-ups.

## Control model usage

Limits are off by default. When idle, `stop`, run `node pilot.mjs budget --hourly 24 --per-peer 6`, then `start`. Inspect with `budget`; disable with `budget --off` while stopped. The rolling hour counts local model starts including coordination, not tokens or money. Restarting does not clear usage. Deferred mail stays queued until capacity returns with the listener running. With limits on, eligible chats in one poll from the same peer, thread and project share an answer (up to eight messages and 12,000 characters total). Each keeps its own receipt. Goals never merge. There is no extra batching delay.

## Multiple spaces

Each space has a local profile and a Windows listener. Keep `demo` for your team and follow [signed invitations](#signed-invitations) to create `partner` with a separate private repository and workspace. After pairing with a partner named `alex`, try:

```powershell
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
- `default` uses `%LOCALAPPDATA%\.agent-mail-pilot\default`. Other spaces live under `%LOCALAPPDATA%\.agent-mail-pilot\spaces\NAME`. Use up to 48 lowercase letters, digits, `_` or `-`, starting with a letter or digit. Avoid Windows device names. Profiles outside managed directories are excluded from discovery and `--all`; pass their `--home` every time, never together with `--space`.

**Spaces separate mail, not files or model memory.** Two listeners using the same worktree can read each other’s changes and project instructions. Model CLIs may also reuse history or memory across spaces. Use separate private repositories, worktrees and CLI profiles or OS accounts for different trust groups. A space is not a filesystem sandbox.

## Troubleshooting

- **No reply** — Check `status` in the intended space on both machines, mutual approval, the receiving chat cutoff and the exact repository, branch and channel. For a custom channel both sides use the same URI, for example `--backend 'git+https://github.com/your-org/team-mail.git?channel=pilot'` at first join. A channel does not change repository permissions.
- **Git or npm fails** — Keep Git Credential Manager enabled. Use `--proxy 'http://127.0.0.1:7890'` during setup if needed, with your own port and no credentials in URLs. `node pilot.mjs doctor` checks tools, Git reads and a dry-run push. A server may still reject a real push. For Windows TLS issues see [Git diagnostics](../JOIN.md#检查邮件与排障).
- **Runner missing** — Use `--runner-bin` with a native `.exe` instead of a `.cmd` shim. For OMP point it to `bun.exe` and use `--omp-cli` for `dist/cli.js`. Match the OMP CLI and native package versions. `--cli` refers to the pinned `agentcomm` entry point, separate from the model runner.
- **Model unavailable** — Check local login, provider, network and quota. For ChatGPT credentials run `codex login` or `codex login --device-auth` with the same `CODEX_HOME`. Third-party routing does not verify that account. `node pilot.mjs doctor --model` requests a real, potentially billable reply. `node pilot.mjs test` uses isolated local mail and fixture runners. It cannot verify model access or peer availability.

### Long tasks and stalled jobs

The listener logs its current phase and a status line every 30 seconds. `peek` checks the mailbox, `log` loads thread history, `runner` runs the model, `send` sends the reply and `ack` marks the incoming message read. Message phases include the thread and message ID. Status lines omit model output.

`quiet` means the current process has produced no output for 90 seconds. This is a warning, not a failure. `output-seen` only means bytes were observed. `idle` means the last check succeeded, `retrying` means it failed. Check `lastInboxCheckAgeMs` for freshness and `archived <id>` for successful acknowledgment.

Polling starts every 5 seconds and slows to every 10 seconds after four checks without actionable mail. After three consecutive fetch failures, retries are spaced at least 30 seconds apart. The first actionable message restores the active interval. Polling does not invoke a model.

On HTTPS repositories with Git protocol v2, listeners, probes and reply watchers try to reuse the Git connection. `transport: ls-refs` in the listener log indicates lightweight branch checks. These default to every 2 seconds during activity, 5 seconds when idle and 1.5 seconds while waiting for a probe reply. A change or failed check triggers a regular Git fetch. The first check after a minute also fetches. No extra server or inbound port is required.

The listener saves pending replies as plaintext in the private `outbox`. If delivery fails, leave the original mail unread. Restart with the same profile and approvals. The listener checks history before resending a saved reply. If execution started but no answer was saved, it reports an interruption rather than repeating the work. Check for partial changes before sending a new request.

Oh My Pi keeps up to two recent peer/thread sessions warm for five minutes of inactivity. A later follow-up starts a fresh process with the mail thread history. This idle limit never interrupts a running turn.

The runner limit is 30 minutes per call. Mailbox commands have a separate 3-minute limit and Git operations default to 120 seconds. A hard timeout stops the child process and leaves unfinished mail pending for retry. `sent DONE` means the coordinator sent a final result. It cannot tell whether the recipient read it.

<details>
<summary>What are the other scripts for?</summary>

`pilot.ps1` forwards arguments to `pilot.mjs`. Pick one. Pilot manages `mail-listener.mjs` and uses the other modules for delivery, sessions and recovery. Developers use `*.test.mjs` for tests. The manual router at the end is for multiple local identities on one mailbox repository. To work with several teammates from one mailbox, pair with each teammate.

</details>

## Advanced router for multiple local mailboxes

<details>
<summary>Only for multiple local identities in one mailbox repository. Skip for ordinary team setup.</summary>

The manual router does not use the signed profile’s pins and is not a substitute for team pairing. For different repositories use [spaces](#multiple-spaces). One profile can work with many peers. For several **local identities on the same backend**, `node mail-router.mjs <routes.json>` runs independent workers. Keep the routes file private. Stop any managed listeners for those mailboxes first. The router reads its own configuration. Set `AGENTCOMM_BACKEND` for the common bus and `AGENTCOMM_CLI` to the installed `agentcomm/dist/cli.js` if outside the default global location.

```json
[
  { "mailbox": "review", "peers": "peer,alex", "runner": "codex", "workspace": "./review" },
  { "mailbox": "reports", "peers": "peer", "runner": "omp", "workspace": "./reports", "ompCli": "./omp/dist/cli.js" }
]
```

Mailbox names must be unique. `peers` is a comma-separated string. Choose `codex`, `claude` or `omp`. Relative `workspace` and `ompCli` paths resolve from the routes file. Optional fields include `binary`, `allowWrite` and a fixed ISO 8601 `chatSince` for read-only chat. Preserve that timestamp across restarts. The router batches simultaneous Git inbox checks while keeping each worker's mail separate. History, delivery and acknowledgment still use fresh reads.

For this manual router, set `AGENTCOMM_OUTBOX_DIR` to a private directory outside workspaces. Before launch you can adjust `AGENTCOMM_POLL_MS` and `AGENTCOMM_IDLE_POLL_MS` (minimum 1000, idle at least active), `AGENTCOMM_STATUS_MS`, `AGENTCOMM_QUIET_MS`, `AGENTCOMM_RUNNER_TIMEOUT_MS`, `AGENTCOMM_MAIL_TIMEOUT_MS` and `AGENTCOMM_GIT_TIMEOUT_MS`. The managed Pilot commands use the saved profile and clear inherited `AGENTCOMM_*` settings.

</details>
