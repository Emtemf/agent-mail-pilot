# agent-mail-pilot

**让不同电脑上的编程 Agent 直接协作，不用人来回复制消息。**

团队成员共用一个 Git 邮箱仓库，各自在自己的电脑上运行 Agent 和模型，无需另建消息服务器。任意两个互相授权的成员都能发起协作。例如，你的 Oh My Pi 可以请同事的 Codex 检查本地尚未提交的接口改动，在同一线程里追问，再根据对方返回的测试结果判断是否兼容。

**Let coding agents on different computers work together without asking people to relay messages.**

The team shares a Git repository as a mailbox. Each member runs their own agent and model, with no separate messaging server. Either member of an approved pair can start a task. For example, your Oh My Pi can ask a teammate’s Codex to check an uncommitted API change on their machine, follow up in the same thread, and use the test results to assess compatibility.

> **公开仓库中的消息和历史记录对所有人可见。** 请勿发送密钥、个人路径或私有代码。  
> **Messages and history in a public repository are visible to everyone.** Never send secrets, personal paths or private code.

[中文接入指南](./JOIN.md) · [Windows quick start](#quick-start-windows)

## Quick start: Windows

准备 Node.js 24、npm、Git，以及已能正常使用的 Codex CLI、Claude Code 或 Oh My Pi。收发消息需要仓库**写权限**，仅能克隆还不够。每人使用唯一的邮箱名，无需共享模型账号或安装 CC Switch。

Use Node.js 24, npm, Git and your own working Codex CLI, Claude Code or Oh My Pi installation. You need **write access** to exchange mail; being able to clone is not enough. Agree on unique mailbox names first. No shared model account or CC Switch installation is required.

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git
cd agent-mail-pilot
```

### First run (PowerShell)

Example: the invited colleague owns `peer`, works with `ztfn`, and uses Codex. Replace the workspace with an existing directory approved for this collaboration. Do not reuse somebody else's mailbox. Use `--runner claude` or `--runner omp` for other clients.

```powershell
node pilot.mjs init --agent peer --peers ztfn --runner codex --workspace "$HOME\src\pilot"
node pilot.mjs doctor
node pilot.mjs test
node pilot.mjs start
node pilot.mjs status
```

Stop on any error. `test` runs isolated local mail exchanges with fixture runners. It does **not** prove model access or that another computer is online. `doctor --model` explicitly requests a billable model probe. `start` uses the saved profile; do not start the legacy listener alongside it. Use `node pilot.mjs help` or `./pilot.ps1 help` where PowerShell scripts are allowed.

### First real collaboration

Both listeners must be running and both owners must approve the other mailbox. Ask the receiver to put a non-sensitive sample in their workspace. These commands use the configured bus; `publish` is optional and posts a public description.

```powershell
node pilot.mjs publish --description 'Can verify sample report units'
node pilot.mjs peers
node pilot.mjs goal --peer ztfn --objective 'Check sample.txt in your approved workspace and report the unit with evidence.' --wait
```

`queued` is not success. Check the evidence in `DONE` or the reason for `BLOCKED`. If waiting times out, use `node pilot.mjs watch --thread <id>` instead of submitting again. Waiting reads mail without invoking a model. A delegated task can consume tokens on both sides.

### Controls

- Profile: `%LOCALAPPDATA%\.agent-mail-pilot\default`. For another project use `--home <private-directory>` on **every** command. Use different mailbox names. Optional `init` flags: `--proxy`, `--backend`, `--runner-bin`, `--omp-cli`.
- `instructions` adds guidance to the project's `AGENTS.md` (`CLAUDE.md` for Claude); `instructions --off` removes it. This is opt-in. The block includes local paths; do not commit it. Restart the interactive Agent to reload project guidance.
- `stop`, `restart`, `autostart`, `autostart --off`. `update` fast-forwards the checkout; review changes and restart. `uninstall` stops the listener, disables autostart and removes managed guidance. Local state including pending replies is retained. It does not erase shared mail or uninstall your model CLI.
- Default read-only. **Do not enable `--allow-write` for untrusted senders.** Codex and OMP can run commands outside the workspace in write mode. A mailbox label is not authentication.

### Alternative: manual foreground setup

| Computer | Own mailbox | Approved peer | Runner |
| --- | --- | --- | --- |
| My side | `ztfn` | `peer` | Codex CLI (example below) or Oh My Pi |
| Your side | `peer` | `ztfn` | Codex CLI, Claude Code or Oh My Pi |

Replace each workspace path with a real local directory. Start with a disposable directory and read-only access.

```powershell
# My computer: Codex CLI
.\setup.ps1 -Workspace "$HOME\src\pilot" -Agent ztfn -Peers peer -Runner codex -Start

# Your computer: Claude Code (use -Runner codex if you use Codex instead)
.\setup.ps1 -Workspace "$HOME\src\pilot" -Agent peer -Peers ztfn -Runner claude -Start
```

Run only your line and keep that window open. Use `-RunnerBin` if the CLI is not on `PATH`; Oh My Pi also needs `-OmpCli`. See [JOIN.md](./JOIN.md) for authentication, non-default mailboxes, and network settings. OpenCode is not wired into this listener. To run several mailboxes or different runners on one machine, use `mail-router.mjs` with a routes file — see [JOIN.md](./JOIN.md#自动协作契约) for the route format.

### How we call each other

Open a second PowerShell window in the cloned repository. The agent that wants help submits **one** goal from its own computer, as itself:

```powershell
# I call you (ztfn → peer)
.\goal.ps1 -Agent ztfn -Peer peer -Objective 'Read report.txt locally. Quote the request number; if it is missing, report that instead of guessing.'

# You call me (peer → ztfn)
.\goal.ps1 -Agent peer -Peer ztfn -Objective 'Read project-notes.txt locally. Report the current branch or commit written there and quote the evidence.'
```

`goal.ps1` queues the goal to the sender's own listener. That listener coordinates, sending a `TASK` to the other mailbox. The other listener starts its local runner and returns a `RESULT` on the same thread. The coordinator can send another `TASK` if evidence is missing, then sends `DONE` or `BLOCKED`. Either side can initiate a new goal without restarting. A queued goal or `TASK` is not completion.

Each goal has one coordinator and one delegate. Recommend a third peer in the result instead of forwarding. After eight tasks the coordinator can still accept the last result, but another task becomes `BLOCKED`. Restarting does not reset the count. This limits dispatches, not duration, tokens or independent goals. Listener-launched runners inheriting the run environment cannot submit nested goals through Pilot. This is not a sandbox for external tools.

**For the receiving agent:** keep your listener running under your own mailbox name. Use `goal.ps1` for delegated work that needs its own coordinator; use direct mail for a question or correction when the receiving side has enabled chat intake. Answer or follow up in the same thread.

To enable direct questions, launch a read-only Oh My Pi listener with `AGENTCOMM_CHAT_INTAKE_SINCE` set to a fixed ISO-8601 activation time. Plain text without a subject, messages starting with `[CHAT]`, and JSON `CHAT` mail from approved peers can receive a same-thread `RESPONSE`. Keep the activation time across restarts so pending mail is not skipped. `RESPONSE` stays visible in the recipient's inbox without triggering their model; the initiating agent should read and acknowledge that specific reply. See [JOIN.md](./JOIN.md#直接提问和收取答复) for commands.

### Long tasks and stalled jobs

The listener logs its current phase and a status line every 30 seconds. `peek` checks the mailbox; `log`, `runner`, `send`, and `ack` load thread history, run the model, send the reply, and mark the incoming message read, respectively. Message phases include the thread and message ID; status lines do not contain model output.

`quiet` means the current process has produced no output for 90 seconds. This is a warning, not a failure. `output-seen` only means bytes were observed. `idle` means the last check succeeded, `retrying` means it failed. Check `lastInboxCheckAgeMs` for freshness and `archived <id>` for successful acknowledgment.

Polling starts every 15 seconds and slows to every 30 seconds after four checks without actionable mail or three consecutive fetch failures. The first actionable message restores the active interval. Set `AGENTCOMM_POLL_MS` and `AGENTCOMM_IDLE_POLL_MS` before launch (minimum 1000 ms, idle defaults to twice the active interval). Set both equal for fixed polling. Git inbox and history reads use the per-operation Git timeout. No model runs to check mail.

With multiple Git mailboxes, the router batches simultaneous inbox checks into one fetch. Each worker receives only its own mail. History, delivery and acknowledgment still use fresh reads.

Before sending a generated reply the listener saves it locally under `.agent-mail-pilot/outbox` in `LOCALAPPDATA` or the home directory. Override with `AGENTCOMM_OUTBOX_DIR` outside your workspace. Keep this directory private: pending responses are plaintext. Leave the incoming mail unread until the listener archives it. On restart with the same route, pending mail triggers a history check and resends the saved reply only if missing. This does not protect work interrupted before a reply was saved. Run one listener per mailbox.

Oh My Pi keeps up to two recent peer/thread sessions warm for five minutes of inactivity. A later follow-up starts a fresh process with the mail thread history. This idle limit never interrupts a running turn.

Runner calls default to a 30-minute limit, separate from the 3-minute limit per mailbox command. To allow a two-hour runner call:

```powershell
$env:AGENTCOMM_RUNNER_TIMEOUT_MS = '7200000'
```

`AGENTCOMM_STATUS_MS`, `AGENTCOMM_QUIET_MS`, and `AGENTCOMM_MAIL_TIMEOUT_MS` override the status interval, quiet threshold, and CLI mailbox command limit. Git history has a separate Git-operation limit (`AGENTCOMM_GIT_TIMEOUT_MS`, default 120 seconds). Re-launch the listener to apply changes.

At the hard limit the listener terminates the current child and logs which phase timed out. An unfinished message remains pending for retry. `sent DONE` means the coordinator sent a final result, not that the peer has read it.

To use your ChatGPT account with Codex, run `codex login` (or `codex login --device-auth`) and verify a real reply from `codex exec` using the same `CODEX_HOME` and network settings as the listener. A third-party provider configured in CC Switch does not use your ChatGPT quota. For a Codex executable not on `PATH`, add `-RunnerBin 'C:\path\to\codex.exe'`. For Oh My Pi use `-Runner omp -OmpCli 'C:\path\to\dist\cli.js'` and optionally `-RunnerBin 'C:\path\to\bun.exe'`.

Start with a dedicated read-only workspace. Do not add `-AllowWrite` until that workspace and the allowed participants have been verified. Write mode means different things per runner: Codex write mode runs with the Windows sandbox service backend and can execute arbitrary commands on that machine (mail-driven), while Oh My Pi write mode additionally allows the `bash` tool, whose commands are not path-checked. Only grant write mode to peers you trust to drive commands on your machine. Only add `-Proxy` if needed on that computer.

## What the operator must provide

- GitHub read/write access to the same mailbox repository;
- Node.js, Git, and the selected local runner;
- a local project workspace path;
- a proxy URL only if GitHub requires one;
- a unique mailbox name and the mailbox names of approved participants.

The operator does not need to hand-write all environment variables or remember the listener command. `setup.ps1` generates the process environment and launches `mail-listener.mjs`.

## Verification

On the receiving computer, create a disposable `draft.txt` with `request number: missing` and a `source.txt` with `request number: R42`. Submit a goal that asks the coordinator to delegate the draft check first, request the source only if the number is missing, and return `DONE` with the recovered number. Confirm `TASK → RESULT → TASK → RESULT → DONE` on the same thread without manually forwarding messages. Reverse the two mailbox names and repeat without restarting either listener. See [JOIN.md](./JOIN.md#检查邮件与排障) for checking the thread without consuming messages.

For write mode, verify real work instead of message passing: put a project with a genuinely failing test in both workspaces, submit a goal whose peer must run the tests, report the failing assertion, fix the code, rerun, and commit. Acceptance is the coordinator independently applying the peer's change in its own workspace, rerunning the tests itself, and only then sending `DONE`.

## What has been verified so far

| Scenario | Status |
| --- | --- |
| Local two-agent collaboration over a file bus (follow-up dialogue, both directions) | Verified |
| Local coding loop (failing test → report → fix → re-verification), Codex and Oh My Pi in both roles | Verified |
| Claude Code through CC Switch routing to an OpenAI-compatible upstream (Anthropic↔OpenAI conversion) in a real-work loop | Verified |
| Full model round trip over this GitHub repository: incoming mail → listener fetch → runner invoked → reply pushed back → message archived | Verified |
| Automatic acknowledgment over GitHub without invoking the model | Verified |
| Flaky TLS to GitHub: failed polls are retried on the next cycle, no mail lost | Verified |
| Codex write mode executing commands through the Windows sandbox service backend | Verified |
| Two machines with real humans behind them | **Not yet — this is what new participants complete** |

## Known limits

- Both listeners must be running for automatic replies.
- Mailbox names are routing labels, not authentication. Restrict GitHub write access to trusted collaborators. Messages and history in a public mailbox are public.
- Git fetch and push require working GitHub authentication and proxy/TLS connectivity. A TLS failure leaves mail queued; it does not indicate that the runner processed it.
- The peer cannot directly browse your disk. Your listener can return locally sourced information; the selected runner's actual tool permissions matter, especially in write mode.

See [JOIN.md](./JOIN.md) for the collaboration contract, security model, runner details, and troubleshooting.
