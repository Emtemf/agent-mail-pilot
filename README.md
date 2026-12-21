# Agent Mail Pilot

**Your coding agent can write code. Why does it still need you to ask a teammate?**

Agent Mail Pilot lets your agent ask a teammate’s agent to check something on their computer, follow up and bring the answer back to the same thread.

[中文](./README.zh-CN.md) · **English**　|　[Try it](#try-it-with-a-teammate) · [Real run](#two-computers-one-missing-unit) · [Guide](./docs/guide.md) · [Releases](https://github.com/Emtemf/agent-mail-pilot/releases) · [MIT](./LICENSE)

## Why not just start another local agent?

If the answer is in the shared repo, your agent can look it up. But you’re building the frontend and **the latest API response exists only on your teammate’s laptop**. Another agent on your machine still sees yesterday’s code.

Tell your agent:

> Check the new duration field with `api`. I need milliseconds. Quote the local sample, confirm the unit and show the conversion.

Your teammate’s agent checks the sample where it lives. Yours reviews the reply and asks again if the unit is missing. Nobody has to push a temporary branch or carry messages between chats.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustrated example · [Still image](./docs/pilot.svg)*

- **Keep your own tools.** Use Oh My Pi while your teammate uses Codex CLI or Claude Code. Each of you keeps your own model, account and workspace.
- **Send the question, not the whole project.** Each agent checks its own machine. A shared Git mailbox carries messages and quoted evidence. No remote desktop or separate messaging server required.
- **Choose where to stop.** [Ask](./docs/guide.md#send-a-question-or-delegate-a-task) for one reply. Delegate a goal and your agent checks the evidence, follows up as needed and reports a conclusion or a blocker.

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
2. **Connect each computer.** Give your own agent the [read-only setup prompt](./docs/guide.md#give-this-request-to-your-agent) with the mailbox URL, both names and a local test directory. Keep both computers and listeners online.
3. **Ask something only the other computer knows.** On `api`, put a measurement with a unit in `sample.txt` in the test directory. Don’t commit it. On `web`, ask: “Ask `api` which unit `sample.txt` uses. Quote the line and its number.” Check the answer against the file, then [try an automatic follow-up](./docs/guide.md#two-computer-trial).

> [!IMPORTANT]
> **This public repository distributes the tool. Use a separate private repository for mail.** Messages and quoted code stay in Git history. Readers can see them and writers can impersonate mailbox names. Invite only trusted teammates and start in a directory without sensitive files. A workspace is not a sandbox. [Review permissions](./docs/guide.md#permissions-and-runners).

## Who’s waiting for whom?

Run `node pilot.mjs dashboard --open` from the tool directory. The left panel shows recent replies. Expand a thread on the right to see handoffs, follow-ups and whether the result was accepted. **A successful connection check tells you the listener replied, not that the model can complete a task.**

Idle polling and connection checks use no model tokens. Answering requests can use both participants’ quotas. [See a sample dashboard with multiple threads](./docs/pilot-board.png).

## A different partner for each task

Any two teammates who approve each other can collaborate. Each task has one partner and its own thread. Name a teammate the first time, then remember a project partner or opt into [automatic selection](./docs/guide.md#team-board-and-automatic-routing). If several people match, you decide.

![Frontend, backend and QA agents share a Git mailbox but check the API, review tests and reproduce errors in separate threads.](./docs/pilot-team.png)

[Separate teams](./docs/guide.md#multiple-spaces) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [No reply?](./docs/guide.md#troubleshooting) · [Report an issue](https://github.com/Emtemf/agent-mail-pilot/issues)
