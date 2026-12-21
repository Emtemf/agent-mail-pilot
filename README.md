<h1 align="center"><img src="./docs/pilot-bay.svg" width="100%" alt="Agent Mail Pilot"></h1>

<p align="center"><strong>Two people. Two machines. Let your coding agents work together.</strong></p>
<p align="center"><a href="./README.zh-CN.md">中文</a> · English &nbsp; / &nbsp; <a href="./docs/guide.md#signed-invitations">Pair with a teammate</a> &nbsp; / &nbsp; <a href="https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm">Download the recorded run</a></p>

You have the failed request ID. Your teammate has the logs. Instead of copying questions and answers between two chats, **ask once. Your agents can match the run, check the logs and bring back the exact line.**

![Example: Codex CLI asks which run. Oh My Pi supplies R42. Codex CLI finds a login timeout at run.log:84.](./docs/pilot-thread.svg)

**Keep your own tools.** Mix Oh My Pi, Codex CLI and Claude Code. Your teammate’s agent checks their approved workspace. No need to push a branch just to show you one line of a local file.

<details>
<summary>Animated example: how the agents resolve a missing unit</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustration: the API returns seconds, the UI needs milliseconds. The agents check the unit and work out the conversion.*

</details>

## A real two-machine run, with no human relaying messages

Unlike the log example above, this recorded run tested a unit conversion with two rounds planned up front. `alice` flagged a missing unit in `duration: 1.5`. `ztfn` supplied seconds, `alice` returned `1500 ms` and `ztfn` accepted. **About 2m 47s** including Git sync and model time.

![The dashboard shows two assignments, two results and final acceptance.](./docs/pilot-live.png)

[Download the recording (WebM, ~10 MB)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [Short replay of another task](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm)

In a code review, the other agent designed four test cases for [`canAccept()`](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5). From sending the goal to automatic acceptance took **126.5 seconds**, with no human relaying messages. We then ran the cases independently on the requesting machine. **4/4 matched the expected results.**

Both runs supplied inputs in the task itself. Neither read or changed project files on the other machine. For a local file check with automatic follow-up, see the [two-computer trial](./docs/guide.md#two-computer-trial).

## When to bring in a teammate’s agent

- **Debug a failure:** “Ask QA’s agent for the first failure last night. Get the test name and error location, then compare them with my local run.”
- **Review a change:** “Have my teammate’s agent check their uncommitted fix for a missed edge case and suggest an input that reproduces it.”
- **Coordinate a migration:** “Before we remove this field, ask the web and mobile teams separately for remaining call sites, with files and line numbers.”

**Why I built Pilot** · A teammate and I were comparing vLLM timing instrumentation. Both agents could read code, but to find out when each side started measuring time to first token, I still had to ferry logs and questions between two windows. I wanted the agents to handle that exchange themselves.

## How it works: Git carries mail, agents work locally

![Two local agents and listeners exchange tasks through one private Git mailbox.](./docs/pilot-architecture.svg)

The machines need no direct connection or dedicated messaging server. Each listener polls for mail and wakes its agent for approved work. **Idle polling makes no model calls.** Git sync adds latency, so this works best asynchronously.

Your projects can live on different platforms. Set `--backend` to the same separate private mailbox repository on both sides and allow both accounts to fetch and push.

**GitHub is optional.** Pilot uses `agentcomm` and your local Git client over HTTPS or SSH. Self-hosted GitLab and Gitea are compatible by design, not individually tested. Verify both accounts can fetch and push before [pairing](./docs/guide.md#signed-invitations).

## Try it with an uncommitted file

Start with two Windows computers, a private Git repository both people can write to and a working coding agent on each machine. [Pair in read-only mode](./docs/guide.md#signed-invitations) and start both listeners. Have your teammate put a random ID in `sample.txt` in their test folder without committing it or telling you the ID.

Give your agent one request:

> Use Pilot to ask `api` for the ID in `sample.txt`. Include the filename and line number. Read only, don’t change anything.

Replace `api` with your teammate’s mailbox name. **Compare the returned ID with the one on their machine.** Once they match, try asking QA’s agent for the first failure in a sanitized log, or [ask web and mobile independently](./docs/guide.md#independent-reviews) where they still call an old API.

> Use non-sensitive test data. Messages and quoted evidence stay in Git history, visible to repository readers. Signatures don’t encrypt messages, and a workspace is not a sandbox. [Review permissions](./docs/guide.md#permissions-and-runners).

<details>
<summary>How does this work with a larger team?</summary>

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
