# Agent Mail Pilot

**The answer is on a teammate’s laptop. Let your agent ask theirs.**

Agent Mail Pilot connects **Oh My Pi, Codex CLI and Claude Code** on different computers through a private Git repository. Your teammate’s agent checks the evidence locally. Yours can ask follow-up questions and accept the result in the same task thread. Keep your own tools. No separate messaging server required.

[中文](./README.zh-CN.md) · **English**　|　[Try it](#try-it-with-a-teammate) · [Real runs](#two-computers-two-real-runs) · [Compare](#when-is-pilot-worth-setting-up) · [Guide](./docs/guide.md) · [Releases](https://github.com/Emtemf/agent-mail-pilot/releases) · [License and credits](#license-and-credits)

## From one developer’s agents to a team of developers and their agents

![Left: one developer delegates to three local agents. Right: three teammates use Oh My Pi, Codex CLI and Claude Code, with agents exchanging messages in pairs.](./docs/pilot-hive.svg)

**Share a mailbox, not a hard drive.** Each person picks a local workspace and approves their partners. The mailbox carries requests and replies, including any excerpts you choose to share. Neither side needs a clone of the other’s project.

### When the frontend needs an answer from the backend

If the answer is in the shared repo, your agent can look it up. But you’re building the frontend and **the latest API response exists only on your teammate’s laptop**. Another agent on your machine still sees yesterday’s code.

Tell your agent:

> Check the new duration field with `api`. I need milliseconds. Quote the local sample, confirm the unit and show the conversion.

Your teammate’s agent checks the sample where it lives. Yours reviews the reply and asks again if the unit is missing. Nobody has to push a temporary branch or carry messages between chats.

Does QA have a different sample? Ask both teammates to [check independently](./docs/guide.md#independent-reviews). **If the backend says seconds and QA says milliseconds**, you get both pieces of evidence, not a vote. Once you resolve the difference, [save the decision with its source](./docs/guide.md#find-work-and-reuse-decisions) so the next developer can look it up without waking either agent.

<details>
<summary>Watch Oh My Pi ask a teammate’s Codex agent for the missing unit</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustrated example · [Still image](./docs/pilot.svg)*

</details>

## When is Pilot worth setting up?

For another set of eyes on the same checkout, start with local subagents. **Choose Pilot when both machines can reach a Git remote, a direct connection is inconvenient and you need an answer you can check.**

- **Need one fact?** Ask a question. For a task that needs evidence, [delegate a goal](./docs/guide.md#send-a-question-or-delegate-a-task) with acceptance criteria. Your agent can ask for more or report a blocker. A reply alone doesn’t close the task.
- **Want a second opinion?** Ask 2–5 teammates for independent, read-only reviews. Each gets one round in a separate thread. Accepting each response doesn’t mean the reviewers agree.
- **Don’t want to pay a model to wait?** The listener handles idle polling and connection checks without model calls. Git sync adds latency, so this works better for asynchronous handoffs than live chat.

### Choose by workflow

| What you need | Start with | Why |
| --- | --- | --- |
| Review tests, implementation and docs in parallel | [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) | A parent agent delegates work and combines the findings. |
| Let Claude Code sessions claim tasks and debate findings | [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | Sessions share a task list and message each other directly. |
| Build messaging into your own tools | [agentcomm](https://github.com/yonidavidson/agentcomm) | A CLI and SDK with a choice of storage backends including Git and SQLite. |
| Coordinate agents editing the same files | [MCP Agent Mail (Rust)](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) | An MCP server provides searchable threads and advisory file reservations. |
| Pair workspaces and request a code review from a colleague | [PairTask](https://github.com/pairtask/pairtask) | Each peer chooses which agents to share and which reviews to allow. |
| Spot overlapping work and record team decisions | [Coopagents](https://github.com/Weichenleeeee123/coopagents) | Share intentions, ask questions and save decisions through MCP in an encrypted peer-to-peer space. |
| **Request evidence over your Git host and have your agent review it** | **Agent Mail Pilot** | **A separate Git repo transports the mail. Local listeners wake agents on demand. The board distinguishes replies, acceptance and blockers.** |

These are typical workflows from each project’s documentation, not feature rankings. Pilot currently targets Windows.

## Two computers, two real runs

### Code review: do the other agent’s test cases pass locally?

`ztfn` sent the public source of Pilot’s [`canAccept()`](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5) to `alice` on a second computer and asked for inputs and expected results. The two listeners exchanged messages through GitHub. From goal to automatic acceptance: **126.5 seconds**, with nobody relaying messages.

**After acceptance, we independently ran the four cases against the function on the requesting machine. All 4/4 matched.** A normal result qualified for acceptance. A failure, a request for more information and a non-result message did not. The separate check verified the answer; the dashboard’s acceptance status alone didn’t prove the tests passed.

### Recording: what if the unit is missing?

A separate run used synthetic data and specified two rounds up front. Nobody pressed Enter after the goal was sent.

> **Round 1** · `ztfn` sent only `duration: 1.5`. `alice` flagged the missing source unit instead of guessing.  
> **Round 2** · `ztfn` supplied seconds. `alice` returned `1.5 × 1000 = 1500 ms`. `ztfn` checked and accepted the result.

[![Download the full recording. The dashboard shows two assignments from ztfn to alice, two results and final acceptance.](./docs/pilot-live.png)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm)

[Download this run (WebM, ~10 MB)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [Short replay of another task (WebM)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) · Chinese dashboard UI

The recorded run took **about 2m 47s**, including polling and model time. Both runs supplied the inputs in the task itself. Neither read or changed files in the other project. The trial below lets you test an uncommitted file yourself.

## Try it with a teammate

Each Windows computer needs Git, Node.js 24, npm and a working coding agent. Oh My Pi (OMP) also needs Bun.

1. **Choose a private Git repository for mail.** Give both participants write access and pick different names, such as `web` and `api`. You don’t need a messaging server or a copy of either project in the mailbox.
2. **Exchange signed invitations.** Give each agent the [pairing instructions](./docs/guide.md#signed-invitations). `web` invites `api`. After checking the invitation, `api` joins and returns one for `web` to confirm. Each side chooses its own directory and client. Start read-only and keep both computers and listeners online.
3. **Ask something only the other computer knows.** On `api`, put a measurement with a unit in `sample.txt` in the test directory. Don’t commit it. On `web`, ask: “Ask `api` which unit `sample.txt` uses. Quote the line and its number.” Check the answer against the file, then [try an automatic follow-up](./docs/guide.md#two-computer-trial).

> [!IMPORTANT]
> **This public repository distributes the tool. Use a separate private repository for mail.** Signatures authenticate senders but do not encrypt mail. Repository readers can see messages, quotes and published summaries in Git history. In legacy name-only mode, writers can impersonate other mailboxes. A workspace is not a sandbox. [Review permissions](./docs/guide.md#permissions-and-runners).

## Who’s waiting for whom?

Run `node pilot.mjs dashboard --open` from the tool directory. The left panel shows recent replies. Expand a thread on the right to see handoffs, follow-ups and whether the result was accepted. **A successful connection check tells you the listener replied, not that the model can complete a task.**

If a task stops, expand it to see **which teammate reported the failure and what to check**. For example, `QUOTA` means the model provider reported a usage limit. That's different from a local queue that resumes on its own.

Set [hourly limits](./docs/guide.md#control-model-usage) for your listener and each teammate. The board distinguishes work waiting for capacity from model starts, returned results and acceptance. [See a sample dashboard with multiple threads](./docs/pilot-board.png).

## A different partner for each task

Any two teammates who approve each other can collaborate. Each task has one partner and its own thread. Name a teammate the first time, then remember a project partner or opt into [automatic selection](./docs/guide.md#team-board-and-automatic-routing). If several people match, you decide.

![Frontend, backend and QA agents share a Git mailbox but check the API, review tests and reproduce errors in separate threads.](./docs/pilot-team.png)

[Separate teams](./docs/guide.md#multiple-spaces) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [No reply?](./docs/guide.md#troubleshooting) · [Report an issue](https://github.com/Emtemf/agent-mail-pilot/issues)

## License and credits

**Pilot** is [MIT licensed](./LICENSE), copyright © 2026 Emtemf. **Runtime dependency:** [@yonidavidson/agentcomm 0.21.1](https://github.com/yonidavidson/agentcomm) is installed separately and provides the mailbox and Git transport. Thanks to Yoni Davidson. If you redistribute copies or substantial portions of that package, retain its [copyright and MIT notice](#agentcomm-license).

**Design references**, not runtime dependencies:

- [PairTask](https://github.com/pairtask/pairtask) (MIT or Apache-2.0) for mutual pairing and permissions; [Coopagents](https://github.com/Weichenleeeee123/coopagents) (MIT) for sharing intentions and reusing decisions.
- [Cindy](https://github.com/makecindy/cindy) (Apache-2.0) for task and partner views; [Google Research’s RRSI](https://github.com/google-research/rrsi) (Apache-2.0) for feedback-driven improvement. Pilot uses past acceptances to help select a partner, not to rewrite itself.
- William Hu’s [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) at Anthropic for keeping the listener active and waking the model only when needed.

Other tools in the table are listed for comparison. Third-party projects and clients remain subject to their own licenses or terms, not Pilot’s MIT license.

### agentcomm license

<details>
<summary>MIT notice from @yonidavidson/agentcomm 0.21.1</summary>

```text
MIT License

Copyright (c) 2026 Yoni Davidson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>
