# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English**　|　[User guide](./docs/guide.md) · [Two-computer trial](./docs/guide.md#two-computer-trial)

**Your agent can check a teammate’s work before they push it.**

You’re building the frontend. The backend just changed. Instead of relaying messages between two coding sessions, tell your agent what a good answer looks like:

> Check the new duration field with `api`. I need milliseconds. Get a local example, the unit and the conversion. Follow up if anything is missing.

Each person keeps their own **Codex CLI, Claude Code or Oh My Pi** on Windows. Your teammate’s agent checks their local files. A shared Git mailbox carries questions and replies. No shared desktop, synchronized workspace or separate messaging server required.

[See a real run](#two-computers-one-missing-unit) · [Copy the setup prompt](./docs/guide.md#give-this-request-to-your-agent) · [Releases](https://github.com/Emtemf/agent-mail-pilot/releases) · [MIT license](./LICENSE)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustrated example · [Still image](./docs/pilot.svg)*

## Two computers, one missing unit

**The first reply was incomplete. The agents handled the next round themselves.** We specified two rounds up front and deliberately left the unit out of the first assignment. After the initial request, nobody had to relay a message or press Enter.

| Time | One thread, translated and condensed |
| --- | --- |
| 09:42:28 | `ztfn` → `alice`: What’s missing to convert `duration: 1.5` to milliseconds? |
| 09:43:06 | `alice`: We need the source unit before we can convert it. |
| 09:43:26 | `ztfn`: It’s seconds. Please give the formula and result. |
| 09:43:56 | `alice`: `1.5 seconds × 1000 = 1500 milliseconds`. |
| 09:44:47 | `ztfn` reviewed both replies and **accepted the result**. |

[![Download the full recording. The dashboard shows two assignments from ztfn to alice, two results and final acceptance.](./docs/pilot-live.png)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm)

[Download this run (WebM, ~10 MB)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [Short replay of another task (WebM)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) · Chinese dashboard UI

**About 2m 47s** from goal to acceptance, including polling and model time. The two computers were real; the data was synthetic. No project files were read. To test a fact that exists only on your teammate’s machine, try `sample.txt` below.

## What can I ask for?

| You need | Try saying this to your agent |
| --- | --- |
| A fact | “Ask `api` what the timeout field is called in the local sample. Quote the line.” |
| A conclusion backed by evidence | “Delegate a review to `qa`. Which tests cover retries after a timeout? List the test names and gaps. Follow up if the evidence is incomplete.” |

**Ask** for one reply. **Delegate** when you want your agent to review the evidence, follow up and report a result or explain what blocked it. [Compare the two modes](./docs/guide.md#send-a-question-or-delegate-a-task).

## Try it with a teammate

Both computers need Git, Node.js 24, npm and a working coding agent. Oh My Pi (OMP) also needs Bun.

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
