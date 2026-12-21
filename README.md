# Agent Mail Pilot

**Your coding agent can write code. Why does it still need you to ask a teammate?**

Agent Mail Pilot lets your agent ask a teammate’s agent to check something on their computer, follow up and bring the answer back to the same thread.

[中文](./README.zh-CN.md) · **English**　|　[Try it](#try-it-with-a-teammate) · [Real run](#two-computers-one-missing-unit) · [Guide](./docs/guide.md) · [Releases](https://github.com/Emtemf/agent-mail-pilot/releases) · [MIT](./LICENSE)

## From one developer’s agents to a team of developers and their agents

Plenty of tools give one developer a squad of AI agents. **When everyone on the team has a squad, how do those squads work together?**

![Left: one developer delegates to three local agents. Right: three teammates use Oh My Pi, Codex CLI and Claude Code, with agents exchanging messages in pairs.](./docs/pilot-hive.svg)

On the left, one person splits up the work. On the right, each teammate keeps their own tools and workspace. Pilot connects the agents they choose: **many people on the team, one pair per task thread.**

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

**For more hands on the same checkout, start with local agents. For evidence on a teammate’s computer, use Pilot.**

| | Typical local multi-agent workflow | Agent Mail Pilot |
| --- | --- | --- |
| Who works together | Agents you start | Agents you and a teammate each authorize |
| Where they look | Your workspace or local worktrees | Each agent checks its own computer |
| Uncommitted work on a teammate’s machine | Get a sample, patch or access first | Ask their agent to check the source and quote the relevant lines |
| Clients | Your tool’s built-in delegation | Each side chooses Codex CLI, Claude Code or Oh My Pi |
| Missing evidence | The lead summarizes local findings and identifies gaps | [Delegate a goal](./docs/guide.md#send-a-question-or-delegate-a-task) for follow-ups across machines until acceptance or a reported blocker |
| Setup | Run locally | Both sides run listeners and share a Git mailbox. No separate messaging server. |

<details>
<summary><strong>Compare local agents, mailboxes and tools that connect teammates’ agents</strong></summary>

| What you need | Start with | Why |
| --- | --- | --- |
| Review tests, implementation and docs in parallel | [Codex subagents](https://developers.openai.com/codex/subagents) | A parent agent delegates parallel work and combines the findings. |
| Let Claude Code sessions claim tasks and debate findings | [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | Sessions share a task list and message each other directly. |
| Build a mailbox into your own tools and choose the storage backend | [agentcomm](https://github.com/yonidavidson/agentcomm) | Its CLI and SDK support Git, SQLite and other backends. Pilot uses it for messaging. |
| Coordinate edits when several agents touch the same files | [MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) | Searchable threads and advisory file reservations help agents avoid conflicting edits. |
| Work with colleagues’ agents in a shared workspace or peer to peer | [PairTask](https://github.com/pairtask/pairtask) | Each person directs their own agents and chooses what to share. |
| Hand off work between teammates’ agents on a shared task board | [Coopagents](https://github.com/Weichenleeeee123/coopagents) | Agents can message peers, hand off tasks and wake each other. |
| Use your Git host to request evidence from a teammate’s agent and have yours review it | **Agent Mail Pilot** | A separate Git mailbox carries assignments. Local listeners wake agents on demand. The dashboard shows follow-ups, results and acceptance in one thread. |

These are documented workflows, not feature limits or benchmark rankings. Pilot currently targets Windows. For a single fact, ask a question instead of delegating a multi-round goal.

</details>

## Two computers, one missing unit

We used two computers and synthetic data to test **whether the agents could finish without a human relaying missing information**. The goal specified two rounds up front. Nobody pressed Enter after it was sent.

> **Round 1** · `ztfn` sent only `duration: 1.5`. `alice` flagged the missing source unit instead of guessing.  
> **Round 2** · `ztfn` supplied seconds. `alice` returned `1.5 × 1000 = 1500 ms`. `ztfn` checked and accepted the result.

[![Download the full recording. The dashboard shows two assignments from ztfn to alice, two results and final acceptance.](./docs/pilot-live.png)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm)

[Download this run (WebM, ~10 MB)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [Short replay of another task (WebM)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) · Chinese dashboard UI

This run took **about 2m 47s** from goal to acceptance, including polling and model time. It didn’t read project files. The trial below tests a different question: **Can your agent get evidence from a file your teammate hasn’t committed?**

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

Idle polling and connection checks use no model tokens. Set [hourly limits](./docs/guide.md#control-model-usage) for your listener and each teammate. The board distinguishes work waiting for capacity from model starts, returned results and acceptance. [See a sample dashboard with multiple threads](./docs/pilot-board.png).

## A different partner for each task

Any two teammates who approve each other can collaborate. Each task has one partner and its own thread. Name a teammate the first time, then remember a project partner or opt into [automatic selection](./docs/guide.md#team-board-and-automatic-routing). If several people match, you decide.

![Frontend, backend and QA agents share a Git mailbox but check the API, review tests and reproduce errors in separate threads.](./docs/pilot-team.png)

[Separate teams](./docs/guide.md#multiple-spaces) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [No reply?](./docs/guide.md#troubleshooting) · [Report an issue](https://github.com/Emtemf/agent-mail-pilot/issues)
