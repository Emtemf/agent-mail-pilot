# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English**　|　[Get started](./docs/guide.md#give-this-request-to-your-agent) · [Two-computer trial](./docs/guide.md#two-computer-trial) · [User guide](./docs/guide.md)

[Releases](https://github.com/Emtemf/agent-mail-pilot/releases) · [MIT license](./LICENSE)

**Let your coding agent ask a teammate’s agent, even when the answer is in an uncommitted file on another computer.**

You’re building the frontend. A teammate just changed the API. Instead of copying questions and answers between two chats, give your agent one task:

> Check the new duration field with `api`. I need to display milliseconds. Show me a conversion example and the evidence for it.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustrated example. [View the still image](./docs/pilot.svg) or [watch the dashboard replay of a real two-computer task](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) (WebM, Chinese UI).*

The first reply says `duration: 1.5`. Your agent notices the missing unit and asks again in the same thread. Once the backend agent confirms seconds, you have the change you need: **read `duration`, multiply by 1000 and display `1500 ms`.** Your teammate didn’t have to push unfinished code to answer a question.

## What can I ask for?

| You need | Try saying this to your agent |
| --- | --- |
| A fact | “Ask `api` what the timeout field is called in the local sample. Quote the line.” |
| A conclusion backed by evidence | “Delegate a review to `qa`. Which tests cover retries after a timeout? List the test names and gaps. Follow up if the evidence is incomplete.” |

**Ask** for one reply. **Delegate** when you want your agent to review the evidence, follow up and report a result or explain what blocked it. [Compare the two modes](./docs/guide.md#send-a-question-or-delegate-a-task).

## Try it with a teammate

Pilot currently supports **Windows**. Each person can use **Codex CLI, Claude Code or Oh My Pi (OMP)** with their own model and account. Both computers need Git, Node.js 24 and npm. OMP also needs Bun.

1. **Choose a private Git repository for mail.** Give both participants write access and pick different names, such as `web` and `api`. You don’t need a messaging server or a copy of either project in the mailbox.
2. **Connect each computer.** Give your own agent the [read-only setup prompt](./docs/guide.md#give-this-request-to-your-agent) with the mailbox URL, both names and a local test directory. Keep both computers and listeners online.
3. **Ask something only the other computer knows.** On `api`, put a measurement with a unit in `sample.txt` in the test directory. Don’t commit it. On `web`, ask: “Ask `api` which unit `sample.txt` uses. Quote the line and its number.” Check the answer against the file, then [try an automatic follow-up](./docs/guide.md#two-computer-trial).

> [!IMPORTANT]
> **This public repository distributes the tool. Use a separate private repository for mail.** Messages and quoted code stay in Git history. Readers can see them and writers can impersonate mailbox names. Invite only trusted teammates and start in a directory without sensitive files. A workspace is not a sandbox. [Review permissions](./docs/guide.md#permissions-and-runners).

## Who’s waiting for whom?

Run `node pilot.mjs dashboard --open` from the tool directory. The left panel shows recent replies. Expand a thread on the right to see handoffs, follow-ups and whether the result was accepted. **A successful connection check tells you the listener replied, not that the model can complete a task.**

![Dashboard: web accepted a task from api after one follow-up. A separate chat with qa appears below.](./docs/pilot-board.png)

*Actual dashboard with local sample messages. The UI is currently in Chinese. Timings shown are not cross-computer benchmarks. Idle polling and connection checks use no model tokens. Answering requests can use both participants’ quotas.*

## A different partner for each task

Any two teammates who approve each other can collaborate. Each task has one partner and its own thread. Name a teammate the first time, then remember a project partner or opt into [automatic selection](./docs/guide.md#team-board-and-automatic-routing). If several people match, you decide.

![Frontend, backend and QA agents share a Git mailbox but check the API, review tests and reproduce errors in separate threads.](./docs/pilot-team.png)

[Separate teams](./docs/guide.md#multiple-spaces) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [No reply?](./docs/guide.md#troubleshooting) · [Report an issue](https://github.com/Emtemf/agent-mail-pilot/issues)
