# Agent Mail Pilot user guide

[Home](../README.md) · [中文手册](../JOIN.md)

[First connection](#quick-start-on-windows) · [Already connected](#send-a-question-or-delegate-a-task) · [Two-computer trial](#two-computer-trial) · [Upgrade](#upgrade-an-existing-profile) · [No reply](#troubleshooting)

## What crosses the network?

| Stays on each computer | Appears in the Git mailbox |
| --- | --- |
| The working copy, local project paths and runner configuration | Questions, replies, progress receipts and any evidence quoted in a message |

You choose the peers and directories you approve. Either side can start a task. Idle polling and reachability checks don’t call a model; answering questions and completing tasks can spend tokens on both sides.

> [!IMPORTANT]
> **Use a separate private mailbox repository per trust group** with `--backend`. Since v0.2.0, Pilot rejects this project’s public GitHub URL as a mailbox. It does not check the visibility of other repositories. Signatures do not encrypt messages. Repository readers can see mail, published intents and decisions; writers can change or delete history. Peers and channels are not repository access controls.

## Quick start on Windows

Each computer needs Node.js 24 with npm, Git and one working coding client. Choose Codex CLI, Claude Code or Oh My Pi. Only Oh My Pi needs Bun. Each person can use their own client and model account.

Agree on a private mailbox repository, grant both participants **write access** and exchange its exact `git+` URI. Cloning alone only proves read access. Choose two distinct mailbox names and a dedicated test directory on each computer. Keep secrets and private paths out of mail, including quoted evidence.

Install the same version in PowerShell on both computers. For existing checkouts, see [upgrade](#upgrade-an-existing-profile) instead of overwriting a directory.

```powershell
git clone --branch v0.2.0 --single-branch https://github.com/Emtemf/agent-mail-pilot.git
cd agent-mail-pilot
node pilot.mjs spaces
```

Optional: run `node pilot.mjs test` before pairing. It may install the pinned `agentcomm` package via npm. It uses temporary local mailboxes and fixture runners, not team mail or model calls.

### Signed invitations

Recommended for new teams. Fill in the brackets and give this to your agent:

> Pair read-only using https://github.com/Emtemf/agent-mail-pilot/blob/main/docs/guide.md#signed-invitations. I am [web], my teammate is [api], our mailbox is [full git+ URI], my workspace is [existing test directory]. Use my current client. Check existing spaces first; don’t overwrite them. If given an invitation, let me verify the source and fingerprint first. Otherwise issue one. Probe both ways after pairing; don’t submit work.

Use the same Pilot revision on both computers. Run from the tool directory with a new `demo` space. Set `$bus` on **both** computers and substitute your directories, runners and tokens. For an existing space use `trust`, not another `init`. **Finish pending work before migration:** the first `trust` makes the entire profile reject unsigned mail and unpinned peers. Old mail remains in Git but no longer counts as signed evidence.

```powershell
$bus = 'git+https://github.com/your-org/team-mail.git'
# web: save a stopped profile. Send the invite field privately over a trusted channel.
node pilot.mjs init --space demo --backend $bus --agent web --peers api --workspace D:\demo\web --runner omp
node pilot.mjs invite --space demo --peer api

# api: verify both names, URI, fingerprint and expiry. Send the returned invite back privately.
node pilot.mjs inspect --invite TOKEN
node pilot.mjs join --space demo --invite TOKEN --backend $bus --workspace D:\demo\api --runner codex

# web: check the return invitation, pin the key, enable chat, check and start.
node pilot.mjs inspect --invite RETURN_TOKEN
node pilot.mjs trust --space demo --invite RETURN_TOKEN
node pilot.mjs chat --space demo
node pilot.mjs join --space demo
node pilot.mjs identity --space demo
node pilot.mjs probe --space demo --peer api
```

On `api` also run `probe --space demo --peer web`. Check `strict: true`, the peer fingerprint, `online` and `chatEnabled: true` on both sides. Invitations last 24 hours by default (`--hours` 1–168). They contain no Git credentials and grant no repository access. A self-signature alone does not identify a person. Verify independently; don’t trust a token solely because it arrived in the mailbox. Expiration doesn’t revoke a pin. Protect the local profile and `signing-key.pem` outside Pilot and all workspaces. Never share it. If interrupted after saving, resume with `join --space demo` and regenerate the return token with `invite` if needed.

Stop before the first invitation, pinning or changing access; start again afterwards. Issuing a token alone does not switch modes. `access --peer api --access probe` allows probes only; `chat` allows questions without project or file authorization; `read` (default for new pins) adds read-only project work; `write` also requires a local `--allow-write` profile. This is not separate approval for commands or deployments. Chat still requires intake enabled. Check `identity` for the local policy. For a changed key, verify independently, then `peers --remove` and `trust` again. Removing the last peer never restores unsigned mode. Manual routers do not replace signed profiles.

The next two sections describe **legacy name-only setup**. Repository writers can impersonate mailboxes in this mode. Skip both sections if paired above.

### Give this request to your agent

Each person fills this in once. Swap the mailbox names on the other computer and use a directory on that computer. `default` is the local name for your first space.

```text
Set up read-only Pilot following https://github.com/Emtemf/agent-mail-pilot/blob/main/docs/guide.md.
Use [agreed full git+ mailbox URI]. My mailbox is [name]. Approve only [peer name].
Use [existing local test directory], my current client and space default.
Check existing profiles first. Ask me about missing details, mismatches or public mailboxes.
Once both sides are ready, probe my peer and report chat readiness. Do not register
on my peer’s behalf or send a work request during setup.
```

### Setup steps for the agent

1. Reuse the tool checkout or clone it as shown below. Run `node pilot.mjs spaces` there. Check an existing profile with `node pilot.mjs status --space default` for the mailbox, peers, backend and listener state. See [upgrade](#upgrade-an-existing-profile) for older versions. Custom profiles require the original `--home` and do not appear in `spaces`.
2. **For a new profile, run `join` once.** It finds or installs `agentcomm`, runs `doctor` and starts the listener after checks pass. Skip separate `init`, `start` and manual inbox commands. Skip this step if the matching listener is running. If stopped, check the reason and authorization before resuming.
3. Once both sides are ready, each runs `node pilot.mjs probe --space default --peer PEER` with the other mailbox name. For chat look for `online` and `chatEnabled: true`. Report the result and end setup. For `unknown`, [troubleshoot](#troubleshooting) without starting another listener. A probe uses no model and cannot establish model readiness.

<details>
<summary>Manual setup and full PowerShell commands (skip if your agent handled setup)</summary>

**PowerShell:** replace `your-org/team-mail` with the agreed repository and `peer` and `ztfn` with your names. Your colleague swaps the names and chooses their own existing workspace and runner (`codex`, `claude` or `omp`). Both use the same backend. The space name is local.

**`join` enables chat by default only when creating a new read-only profile.** To receive delegated tasks only, add `--no-chat` to the first `join` command. Once running, the listener can spend model tokens replying to approved peers.

```powershell
git clone --branch v0.2.0 --single-branch https://github.com/Emtemf/agent-mail-pilot.git
Set-Location agent-mail-pilot
node pilot.mjs join --space default --backend 'git+https://github.com/your-org/team-mail.git' --agent peer --peers ztfn --workspace "$HOME\src\pilot" --runner codex
node pilot.mjs status --space default
```

Every new profile needs an explicit `--backend`. If checks fail after saving the profile, fix the error and retry `node pilot.mjs join --space default`. Rejoining preserves the repository, permissions and chat setting. Use `init` only to save a stopped profile with chat off. Review [runner permissions](#permissions-and-runners) before enabling writes.

**Public trial only:** if both of you explicitly opt in and have write access, replace the private backend in the first `join` with `--backend 'git+https://github.com/Emtemf/agent-mail-pilot.git'`. Anyone can read this mail. Use only synthetic data in a dedicated workspace, including in replies. Never send secrets, private paths or unapproved code.

Compare `git rev-parse --short HEAD` on both machines and probe each other as described in step 3.

</details>

<details>
<summary>What are the other scripts for?</summary>

`pilot.ps1` forwards arguments to `pilot.mjs`. Pick one. Pilot manages `mail-listener.mjs` and uses the other modules for delivery, sessions and recovery. Developers use `*.test.mjs` for tests. The manual router at the end is for multiple local identities on one mailbox repository. To work with several teammates from one mailbox, use the peer list.

</details>

## Find work and reuse decisions

Ask your agent: “Who’s working on duration units? What did we decide? Don’t message anyone yet.” `related` matches topics by keywords within the same exact project alias. It neither wakes peers nor delegates. Publish only approved summaries, never raw prompts, paths or private code. Examples assume one space; otherwise repeat the same `--space` throughout.

```powershell
node pilot.mjs related --project api --topic 'Duration units'
node pilot.mjs intent --project api --topic 'Duration units' --text 'Checking display conversion'
node pilot.mjs intent --project api --topic 'Duration units' --off
node pilot.mjs decide --project api --topic 'Duration units' --text 'API returns seconds; multiply by 1000 for display' --thread THREAD --request ID
```

Intents expire after six hours by default (`--hours` 1–168). Expiry or withdrawal removes them from discovery, not Git history. Cite your own successful `DONE` or `RESPONSE` in the same project using the original `thread` and request `id`, not the reply ID. Verify evidence first: a reply is not consensus. For `conflict: true`, compare sources and explicitly publish the next `--version` under the same topic.

## Independent reviews

```powershell
node pilot.mjs review --peers backend,qa --project api --objective 'Each cite the sample file, line and duration unit' --wait
node pilot.mjs review --batch BATCH_ID --wait
```

Start with the first command; the second only resumes observation. Choose 2–5 distinct approved reviewers. All must confirm read-only support and project availability before dispatch. Each reviewer gets a separate thread and at most one read-only assignment. No follow-up or forwarding. `accepted` means each review passed independently, not that the answers agree. Compare each `result`. After partial submission or timeout check the original batch instead of resending it. Use an ordinary goal for follow-ups.

## Control model usage

Limits are off by default. When idle, `stop`, run `node pilot.mjs budget --hourly 24 --per-peer 6`, then `start`. Inspect with `budget`; disable with `budget --off` while stopped. The rolling hour counts local model starts including coordination, not tokens or money. Restarting does not clear usage. Deferred mail stays queued until capacity returns with the listener running. With limits on, eligible chats in one poll from the same peer, thread and project share an answer (up to eight messages and 12,000 characters total). Each keeps its own receipt. Goals never merge. There is no extra batching delay.

## Send a question or delegate a task

Once connected, ask your agent “Which unit does ztfn use in `sample.txt`?” or “Have ztfn review every measurement and identify each line with a unit mismatch.”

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
node pilot.mjs remember --project api --peer alice
node pilot.mjs send --auto --project api --objective 'Check the latency unit and cite evidence' --wait
```

Use `forget --project api` to remove the local preference. Explicit `--peer` wins. When authorized to choose, use `send --auto`. Chat follow-ups with `--thread ID` retain the peer and alias. For new work, Pilot tries the local preference, then at least two separate accepted goals for that alias in the last 30 days after the last block, then capability keywords in name-only mode. Signed profiles ignore unsigned descriptions. Only approved peers in this space qualify. Ask for a name on ties. New automatic requests probe the selected peer first and stop without rerouting if required chat or project support is unconfirmed. Neither claims nor history grant access. Mailbox names alone do not authenticate senders.

Even an explicit `--peer` cannot redirect an existing chat or change its project. Omitting the alias inherits it. Start a new thread to switch partners. If a thread spans peers, watch with the original `--request ID`. Profile changes during a probe stop dispatch. `DONE` requires delegation, a successful result and coordinator acceptance. Check the evidence separately.

**Help future sessions find Pilot** (optional). With your approval, your agent can run `node pilot.mjs instructions --space default` once from the tool checkout. This adds local guidance to the project’s `AGENTS.md` or `CLAUDE.md`. Keep it out of commits because it includes local paths. Restart the interactive agent to load it. Background mail works without this step.

<details>
<summary>Command examples for the agent (choose chat, delegation or recovery)</summary>

These examples run from the tool checkout with a single `default` space and no archives. With multiple spaces, add `--space NAME`. Keep both listeners running and have the recipient place a shareable `sample.txt` in the approved workspace. Choose delegation for automatic follow-ups.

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

## Reachability, progress and projects

`node pilot.mjs probe --peer ztfn --project api` checks one alias without listing other projects, sharing local paths or calling a model. Omit `--project api` to skip the alias check. `online` only confirms a listener reply. `chatEnabled: false` means no ordinary chat intake. `projectAvailable: false` means the alias is unavailable; check the configuration instead of falling back to the default project. Treat missing fields from older listeners as unknown. `unknown` means a timeout, possibly a busy listener. Probes cannot verify model quota or file contents.

### Where is my task?

`queued` confirms submission. The coordinator can request more evidence before accepting the result as `DONE` or explaining why work is `BLOCKED`.

For execution failures, `watch` and the board identify the reporting mailbox (`failure.mailbox`) and the incoming ID to look up in its listener log (`failure.requestId`). A `BLOCKED` from `web` can relay a failure from `api`; check the latter’s log. Resume watching with the original `id`, not the log ID.

Updated listeners also provide `failure.code`. If `api` reports `QUOTA`, check its provider account rather than restarting `web`. Only local budget deferrals (`deferred`) resume automatically. `TIMEOUT` is an execution deadline, not a watch timeout. Check for partial changes before resubmitting.

| Code | Check on the reporting machine |
| --- | --- |
| `AUTH`, `PERMISSION` | Listener account login, executable permissions and model access |
| `QUOTA`, `RATE_LIMIT` | Provider credit, usage limits or retry window |
| `NETWORK`, `SERVICE`, `TIMEOUT` | Proxy, DNS, TLS, model service health or execution deadline |
| `MODEL`, `RUNNER`, `INVALID_REPLY` | Model name, client installation, launch options and reply format |
| `PROJECT_UNAVAILABLE`, `INTERRUPTED`, `EXECUTION_FAILED` | Project approval, interrupted work or an unclassified failure |

Codes are diagnostic hints. Failure receipts use fixed descriptions instead of forwarding raw runner errors. Older replies may lack a code. Normal answers and task evidence still travel through the mailbox; keep secrets out of them.

`NEED_INFO` means the peer identified missing inputs. `watch` shows the count while the coordinator supplies details or follows up on the same thread. Keep the request ID and wait for a final result without resubmitting.

`--wait`, `watch` and the board distinguish `received` (listener receipt), `deferred` (waiting for budget) and `running` (model invocation started). With budgets enabled, tracked chats and delegated tasks report deferral or startup. Otherwise Git work reports progress after ten seconds and short tasks can return directly. Progress expires after five minutes even if work continues. Archival is not acceptance, nor is a returned result `DONE`. Resume the same thread after a timeout. After `BLOCKED`, check for partial changes before submitting new work.

In `status`, `autostartMode` checks only Pilot shortcuts, excluding separate scheduled tasks. `silent` indicates hidden launch and `needs-update` means the shortcut needs refreshing. `recovery` reports recent inbox recovery during this run. `recoveryAction` suggests a next step without restarting the listener.

### Use one mailbox for several projects

To approve another directory, stop the listener when idle, run `node pilot.mjs projects --add api --workspace D:\Projects\api`, then start it. Remove with `projects --remove api` while stopped. Peers with project access share the space’s directory list. Use [separate spaces and repositories](#multiple-spaces) for different trust groups. `--space` selects your local mailbox; `--project api` on `send` selects the recipient’s approved directory. Omitting the alias selects the default workspace on new requests and retains the original project on follow-ups. Unknown aliases never fall back. Update both sides first: old listeners can ignore aliases.

## Manage peers and chat

<details>
<summary>View peers, change approvals or toggle chat intake</summary>

`node pilot.mjs peers` shows local approvals and shared registrations. You can list several initial peers with `--peers 'ztfn,alex'`. `node pilot.mjs publish --description 'Can check sample report units'` optionally shares a capability summary with repository readers. Registration and descriptions grant no permissions and do not prove a listener is online.

**Stop your listener before changing approvals or chat intake.** Changes affect only this profile. For example, to replace `ztfn` with `alex`, use the exact agreed names. Ask `alex` to approve your mailbox too.

```powershell
node pilot.mjs stop
node pilot.mjs peers --remove ztfn
node pilot.mjs peers --add alex
node pilot.mjs start
node pilot.mjs status
```

You can remove the last approved peer. With no peers the profile stays **paused**. Use `trust --invite TOKEN` (`peers --add NAME` in name-only mode) before `start`. Removing someone locally does not revoke their Git access or delete old mail.

While stopped, run `node pilot.mjs chat` to enable incoming questions on a read-only profile or `node pilot.mjs chat --off` to disable them. Run `node pilot.mjs start` to resume. Enabling chat records a cutoff so earlier questions are skipped. Restarting preserves it, including eligibility for messages sent during downtime. Chat intake does not control delegated tasks.

</details>

## Profiles and controls

<details>
<summary>Check status, sign-in launch, project guidance and removal commands</summary>

Use `node pilot.mjs help` for options. Keep profiles outside shared workspaces. Run only one listener per mailbox in a repository.

| Command after `node pilot.mjs` | Effect |
| --- | --- |
| `status` | Show the mailbox, approvals, chat setting, listener health and log location. |
| `dashboard [--open] [--check]` | [Team board and automatic routing](#team-board-and-automatic-routing). Press `Ctrl+C` to stop. For legacy routes specify `--routes PATH --backend URI`. |
| `stop`, `start`, `restart` | Control this listener. Pending mail stays on the backend while stopped. |
| `autostart`, `autostart --off` | Enable or disable silent launch at Windows sign-in for this user. Run `autostart` again to update an old shortcut. Requires Windows Script Host and paths without `%`. Skip if a scheduled task already starts the listener. |
| `model --codex-model NAME`, `model --off` | Stop the space before choosing a Codex model or restoring its default. Then run `doctor` and `start`. For a new space add `--codex-model NAME` to `join`. Standalone routes use `codexModel`. |
| `instructions`, `instructions --off` | Add or remove optional project guidance in `AGENTS.md` (`CLAUDE.md` for Claude). Keep the block local because it includes paths. Restart the interactive agent to reload it. |
| `update` | Fast-forward the checkout. Review changes before `restart`. |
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

The [dashboard replay](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) shows a real two-computer thread with two assignments, one follow-up and final acceptance. This demonstrates the handoffs, not a cross-computer code change. Run the trial above to check your own setup.

## Upgrade an existing profile

1. Finish outstanding work on both sides. Stop manual routers and old scripts with their original controls. For the original default profile, run `node pilot.mjs stop --space default` from the old checkout. Custom profiles use the original `--home` instead of `--space` throughout. Use `node pilot.mjs update` for a checkout tracking main. For a pinned tag, [clone the new version](#quick-start-on-windows) into a fresh directory and reinstall any sign-in shortcuts from there.
2. Check the saved backend before restarting. Choose **one** path:
   - **Keep a private repository:** run `node pilot.mjs join --space default`.
   - **Move from the retired public trial:** leave the old listener stopped. Run `node pilot.mjs autostart --off --space default` and, if you installed guidance, `node pilot.mjs instructions --off --space default`. Use [signed invitations](#signed-invitations) with a new space and a separate private mailbox. Do not copy old mail. Switching repositories or deleting a branch cannot revoke already distributed copies.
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

## Troubleshooting

- **No reply** — Check `status` in the intended space on both machines, mutual approval, the receiving chat cutoff and the exact repository, branch and channel. For a custom channel both sides use the same URI, for example `--backend 'git+https://github.com/your-org/team-mail.git?channel=pilot'` at first join. A channel does not change repository permissions.
- **Git or npm fails** — Keep Git Credential Manager enabled. Use `--proxy 'http://127.0.0.1:7890'` at join if needed, with your own port and no credentials in URLs. `node pilot.mjs doctor` checks tools, Git reads and a dry-run push. A server may still reject a real push. For Windows TLS issues see [Git diagnostics](../JOIN.md#检查邮件与排障).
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

## Advanced router for multiple local mailboxes

<details>
<summary>Only for multiple local identities in one mailbox repository. Skip for ordinary team setup.</summary>

For different repositories use [spaces](#multiple-spaces). One profile can work with many peers. For several **local identities on the same backend**, `node mail-router.mjs <routes.json>` runs independent workers. Keep the routes file private. Stop any managed listeners for those mailboxes first. The router reads its own configuration. Set `AGENTCOMM_BACKEND` for the common bus and `AGENTCOMM_CLI` to the installed `agentcomm/dist/cli.js` if outside the default global location.

```json
[
  { "mailbox": "review", "peers": "peer,alex", "runner": "codex", "workspace": "./review" },
  { "mailbox": "reports", "peers": "peer", "runner": "omp", "workspace": "./reports", "ompCli": "./omp/dist/cli.js" }
]
```

Mailbox names must be unique. `peers` is a comma-separated string. Choose `codex`, `claude` or `omp`. Relative `workspace` and `ompCli` paths resolve from the routes file. Optional fields include `binary`, `allowWrite` and a fixed ISO 8601 `chatSince` for read-only chat. Preserve that timestamp across restarts. The router batches simultaneous Git inbox checks while keeping each worker's mail separate. History, delivery and acknowledgment still use fresh reads.

For this manual router, set `AGENTCOMM_OUTBOX_DIR` to a private directory outside workspaces. Before launch you can adjust `AGENTCOMM_POLL_MS` and `AGENTCOMM_IDLE_POLL_MS` (minimum 1000, idle at least active), `AGENTCOMM_STATUS_MS`, `AGENTCOMM_QUIET_MS`, `AGENTCOMM_RUNNER_TIMEOUT_MS`, `AGENTCOMM_MAIL_TIMEOUT_MS` and `AGENTCOMM_GIT_TIMEOUT_MS`. The managed Pilot commands use the saved profile and clear inherited `AGENTCOMM_*` settings.

</details>
