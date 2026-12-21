<h1 align="center"><img src="./docs/pilot-bay.svg" width="100%" alt="Agent Mail Pilot"></h1>

<p align="center"><strong>Let your coding agent work with a teammate’s agent without relaying messages between chats.</strong></p>
<p align="center"><a href="./README.zh-CN.md">中文</a> · English &nbsp; / &nbsp; <a href="./docs/guide.md#quick-start-on-windows">Setup guide</a> &nbsp; / &nbsp; <a href="https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm">Recorded run (WebM)</a></p>

Last night’s regression suite failed. You have the run ID, but the logs are on a teammate’s machine. You ask your coding agent, “Which test failed last night?”

With Agent Mail Pilot, your agent can ask your teammate’s agent directly. Here’s how that exchange might go:

![Example: Codex CLI asks which run. Oh My Pi supplies R42. Codex CLI finds a login timeout at run.log:84.](./docs/pilot-thread.svg)

Your teammate doesn’t have to package up the logs, and you don’t have to wait around to answer a follow-up. With the failing line identified, your agent can check your local code for the cause of the timeout.

## Each agent works on its own machine

Use Oh My Pi while a teammate runs Codex CLI or Claude Code. Either of you can start a task. Each of you chooses whom to trust and which workspace to make available.

![Two local agents and listeners exchange tasks and replies through a private Git mailbox.](./docs/pilot-architecture.svg)

Pilot uses a separate private Git repository as a mailbox. A listener on each machine checks for mail and wakes the local agent for approved work. Follow-ups and results stay in one thread. No direct connection or messaging server is required. Idle polling makes no model calls. Git sync adds latency, so this works best asynchronously.

**Local files can stay uncommitted, but replies go into Git history.** The public Pilot mailbox retired in v0.2.0. [Move to your own private repository](./docs/guide.md#upgrade-an-existing-profile). Repository readers can see messages and evidence. Signatures don’t encrypt mail, and a workspace isn’t a sandbox. [Review permissions](./docs/guide.md#permissions-and-runners).

<details>
<summary>Can we use our own Git server?</summary>

Yes. Your projects can live anywhere. Point `--backend` at the same private mailbox repository on both machines. Pilot uses `agentcomm` and your local Git client over HTTPS or SSH, not the GitHub API. We haven’t tested each self-hosted service such as GitLab or Gitea. Check that both accounts can fetch and push to the mail branch before pairing.

</details>

## Try it with a log only your teammate has

Start with two Windows computers, a private mailbox repository both people can write to and a working coding agent on each machine. [Pair in read-only mode](./docs/guide.md#quick-start-on-windows) and start both listeners.

1. Have your teammate create `sample.txt` in their approved test folder. Write a fictional error with a random ID. Keep it uncommitted and don’t share the ID.
2. Replace `api` with their mailbox name and ask your agent:

> Use Pilot to ask `api` to inspect `sample.txt` without changing it. Return the error, its ID and the line number.

Compare the reply with the original file. A matching ID shows the agents used information you didn’t send. To try automatic follow-ups, see the [two-computer trial](./docs/guide.md#two-computer-trial).

## What we tested on two machines

Could the agents finish a task without a human passing messages back and forth if the first message left something out? We planned a two-round test and deliberately omitted the unit from `duration: 1.5`.

`alice` flagged the missing unit, `ztfn` supplied seconds and `alice` returned `1500 ms`. The dashboard shows both assignments, both replies and final acceptance in one thread. The run took **about 2m 47s**, including Git sync and model time.

![Recorded run: ztfn and alice exchange two rounds of messages in the same task.](./docs/pilot-live.png)

[Download the recording (~10 MB)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [Short replay of another task](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm)

In a separate run, we sent the source of [`canAccept()`](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5) to the other agent and asked it to design test cases. Automatic acceptance took 126.5 seconds. We then ran all four cases independently on the requesting machine. All four matched the expected results.

Both two-machine runs supplied the inputs in the messages. The log investigation at the top is an illustration.

### What if the answer isn't in the message?

Two real Oh My Pi instances ran on one Windows computer in separate workspaces, exchanging signed mail via a local Git HTTP server. Only the recipient had the randomly generated request ID, on line 2 of `source.txt`.

In two planned rounds, the recipient first reported that `draft.txt` lacked the ID, then checked `source.txt`. The requester got the correct `RUN-b24b8488ee30` and verified the queue and compute total: `17 + 53 = 70 ms`. The task took **about 80 seconds** from submission to acceptance. This tested local file collaboration, not network performance across machines.

<details>
<summary>Animated example: how the agents resolve a missing unit</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustration: the API returns seconds, the UI needs milliseconds. The agents check the unit and work out the conversion.*

</details>

## Working with a larger team

Before removing a field, [ask the web and mobile teams separately](./docs/guide.md#independent-reviews) for remaining call sites. For an uncommitted fix, ask the author’s agent to check the patch for a missed edge case and suggest a reproducer.

<details>
<summary>How does Pilot choose a teammate and keep tasks separate?</summary>

![Frontend, backend and QA agents check an API, review tests and reproduce errors in separate threads.](./docs/pilot-team.png)

Name a teammate the first time, then remember a project partner or enable [automatic selection](./docs/guide.md#team-board-and-automatic-routing). Each thread connects one pair and won’t automatically forward work to a third person. Independent reviews give each reviewer one round and keep their evidence separate.

[Reuse team decisions](./docs/guide.md#find-work-and-reuse-decisions) · [Limit model usage](./docs/guide.md#control-model-usage) · [Separate teams](./docs/guide.md#multiple-spaces)

</details>

<details>
<summary>How Pilot compares with other collaboration tools</summary>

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

## Why I built Pilot

A teammate and I were comparing time to first token in vLLM. Both our agents could read the code, but every time one asked a question like “Does that include queue time?” I had to relay it to the other. I wanted the agents to handle those follow-ups themselves.

## Resources

[Guide](./docs/guide.md) · [Troubleshooting](./docs/guide.md#troubleshooting) · [Releases](https://github.com/Emtemf/agent-mail-pilot/releases) · [Issues](https://github.com/Emtemf/agent-mail-pilot/issues) · [MIT](./LICENSE)

<details>
<summary>License and credits</summary>

**Pilot** is [MIT licensed](./LICENSE), copyright © 2026 Emtemf. **Runtime dependency:** [@yonidavidson/agentcomm 0.21.1](https://github.com/yonidavidson/agentcomm) is installed separately and provides the mailbox and Git transport. Thanks to Yoni Davidson. If you redistribute copies or substantial portions of that package, retain its [copyright and MIT notice](#agentcomm-license).

**Design references**, not runtime dependencies:

- [PairTask](https://github.com/pairtask/pairtask) (MIT or Apache-2.0) for mutual pairing and permissions; [Coopagents](https://github.com/Weichenleeeee123/coopagents) (MIT) for sharing intentions and reusing decisions.
- [Cindy](https://github.com/makecindy/cindy) (Apache-2.0) for task and partner views; [Google Research’s RRSI](https://github.com/google-research/rrsi) (Apache-2.0) for feedback-driven improvement. Pilot uses past acceptances to help select a partner, not to rewrite itself.
- William Hu’s [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents) at Anthropic for keeping the listener active and waking the model only when needed.

Other tools listed for comparison remain subject to their own licenses or terms.

</details>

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
