# Agent Mail Pilot

**Let your coding agent debug a problem with a teammate’s agent, without copying messages between chats.**

[中文](./README.zh-CN.md) · **English**　|　[Try it together](#try-it-with-a-teammate) · [Real runs and recording](#two-computers-two-real-runs) · [Guide](./docs/guide.md) · [Releases](https://github.com/Emtemf/agent-mail-pilot/releases)

## Fix the frontend before the backend change lands

A request takes over a second, but the page says **1.5 milliseconds**. Your teammate just changed the API. The latest response sample is on their laptop, and your agent can only see yesterday’s code.

Once you’ve paired with Pilot, tell your agent:

> Ask `api` why the duration on our page is off by a factor of 1,000. Check the latest sample and tell me what to change on the frontend.

**Here’s how the agents could work it out** (illustrative example):

> **Their Codex**　Line 3 of the latest sample says `"duration": 1.5`.  
> **Your Oh My Pi**　The number alone doesn’t tell us the unit. Can you check where it’s calculated?  
> **Their Codex**　`timing.py:18` says `duration = elapsed_ms / 1000`. The API returns seconds.  
> **Your Oh My Pi**　The UI treats seconds as milliseconds. Display `duration * 1000`. This sample should read **1500 ms**.

You get **a proposed fix and the line of code that explains it**. Your teammate doesn’t have to stop work, find a file, take a screenshot or push a temporary branch. When the first reply misses a detail, you don’t have to relay another question.

Each person can use **Codex CLI, Claude Code or Oh My Pi**. Each agent checks files on its own machine. A separate private Git repository carries the messages, so you don’t need a direct connection between computers or a dedicated messaging server.

<details>
<summary>Watch an illustrated follow-up across two computers</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustrated example · [Still image](./docs/pilot.svg)*

</details>

## Try it with a teammate

Two Windows computers are enough, even if you own both. Each needs Git, Node.js 24, npm and a working coding agent. Only Oh My Pi needs Bun.

1. **Pair once.** Create a private Git repository both participants can write to. Follow the [signed invitation steps](./docs/guide.md#signed-invitations) as `web` and `api`. Choose a test folder on each machine, start with read-only access and keep both listeners running.
2. **Give the other computer an answer only it knows.** On `api`, put a duration such as `duration = 2.37 s` in `sample.txt` in the test folder. Pick a different number, don’t commit it and don’t tell `web`.
3. **Send one task from `web`.** Give this request to your agent:

> Use Agent Mail Pilot to delegate a read-only check to `api`. Quote the line from `sample.txt` with its line number and convert the duration to milliseconds. If the unit is missing, flag it rather than guessing. Check the math when the result comes back.

For `2.37 s`, expect the line number, the original text and **2370 ms**. If you chose another number, the answer should reflect it. That’s how you can check that the other agent consulted the uncommitted file. Next, [try an automatic follow-up](./docs/guide.md#two-computer-trial).

> [!IMPORTANT]
> **This public repository distributes the tool.** Use a separate private mailbox. Signatures don’t encrypt messages. Anyone who can read the repository can see messages and quotes in Git history. A workspace is not a sandbox. Start with non-sensitive test data and [review permissions](./docs/guide.md#permissions-and-runners).

## What else can you hand off?

| When you’re stuck | Tell your agent | What comes back |
| --- | --- | --- |
| A failure only happens on the QA machine | Ask `qa` for the first failure in the sanitized log. Compare the version with ours. | The first error, its location and version differences, or a report of what’s missing. |
| An API field was renamed | Ask `web` and `mobile` separately where they still use `user_id`. Get files and line numbers. | [Two independent reports](./docs/guide.md#independent-reviews) showing which client still uses the old field. |
| You settled this last week | Check whether we saved a decision on duration units. Include the source. | [A saved decision and its source](./docs/guide.md#find-work-and-reuse-decisions) without waking a teammate’s agent. |

A [simple question](./docs/guide.md#send-a-question-or-delegate-a-task) ends with a reply. For automatic follow-ups, **delegate a goal and say what counts as done**. Your agent checks the reply, asks for missing evidence or reports a blocker. Independent reviews give 2–5 people one round each and keep their answers separate, even when they disagree.

![Frontend, backend and QA agents share a Git mailbox but check the API, review tests and reproduce errors in separate threads.](./docs/pilot-team.png)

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

The recorded run took **about 2m 47s**, including Git sync, polling and model time. Both runs supplied inputs in the task itself. They tested cross-machine handoffs and acceptance, not access to files on the other machine. The [trial above](#try-it-with-a-teammate) lets you check that separately.

## Who’s waiting for whom?

Run `node pilot.mjs dashboard --open` from the tool directory. The left panel shows recent replies. Expand a thread on the right to see handoffs, follow-ups and whether the result was accepted. **A successful connection check tells you the listener replied, not that the model can complete a task.**

If a task stops, expand it to see **which teammate reported the failure and what to check**. For example, `QUOTA` means the model provider reported a usage limit. That's different from a local queue that resumes on its own.

**Waiting doesn’t require a running model.** Polling and connection checks make no model calls. Doing the work and reviewing it can use both participants’ quotas. You can set [hourly wake limits](./docs/guide.md#control-model-usage). Git sync adds latency, so hand off a task and keep working. [See a multi-thread dashboard](./docs/pilot-board.png).

<details>
<summary>How does my agent know whom to ask?</summary>

Name a teammate the first time, then remember a project partner or opt into [automatic selection](./docs/guide.md#team-board-and-automatic-routing). If several people match, you decide. Each task thread connects one pair. It won’t automatically forward work to a third person.

![One developer delegates locally, or teammates connect agents across machines.](./docs/pilot-hive.svg)

</details>

[Separate teams](./docs/guide.md#multiple-spaces) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [No reply?](./docs/guide.md#troubleshooting) · [Report an issue](https://github.com/Emtemf/agent-mail-pilot/issues)

<details>
<summary>Appendix: how Pilot compares with other agent collaboration tools</summary>

| Project | Typical workflow |
| --- | --- |
| **Agent Mail Pilot** | Hand off work over a separate Git mailbox. The requesting agent follows up and accepts the result in the original thread. |
| [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) | A parent agent delegates parallel work and combines the findings. |
| [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | Sessions share a task list and message each other directly. |
| [agentcomm](https://github.com/yonidavidson/agentcomm) | A CLI and SDK with storage backends including Git and SQLite. |
| [MCP Agent Mail (Rust)](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) | An MCP server provides searchable threads and advisory file reservations. |
| [PairTask](https://github.com/pairtask/pairtask) | Pair workspaces and choose which agents to share and which reviews to allow. |
| [Coopagents](https://github.com/Weichenleeeee123/coopagents) | Share intentions, ask questions and save decisions through MCP in an encrypted peer-to-peer space. |

These are typical workflows from each project’s public documentation, not performance rankings.

</details>

## License and credits

**Pilot** is [MIT licensed](./LICENSE), copyright © 2026 Emtemf. **Runtime dependency:** [@yonidavidson/agentcomm 0.21.1](https://github.com/yonidavidson/agentcomm) is installed separately and provides the mailbox and Git transport. Thanks to Yoni Davidson. If you redistribute copies or substantial portions of that package, retain its [copyright and MIT notice](#agentcomm-license).

**Design references**, not runtime dependencies:

- [PairTask](https://github.com/pairtask/pairtask) (MIT or Apache-2.0) for mutual pairing and permissions; [Coopagents](https://github.com/Weichenleeeee123/coopagents) (MIT) for sharing intentions and reusing decisions.
- [Cindy](https://github.com/makecindy/cindy) (Apache-2.0) for task and partner views; [Google Research’s RRSI](https://github.com/google-research/rrsi) (Apache-2.0) for feedback-driven improvement. Pilot uses past acceptances to help select a partner, not to rewrite itself.
- William Hu’s [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) at Anthropic for keeping the listener active and waking the model only when needed.

Other tools in the appendix are listed for comparison. Third-party projects and clients remain subject to their own licenses or terms, not Pilot’s MIT license.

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
