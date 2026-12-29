<h1 align="center"><img src="./docs/pilot-bay.svg" width="100%" alt="Agent Mail Pilot"></h1>

<p align="center"><strong>Let your coding agent work with a teammate’s agent on another computer. Stop relaying messages between them.</strong><br>Claude Code · Codex CLI · Oh My Pi · Clowder</p>
<p align="center"><a href="./README.zh-CN.md">中文</a> · English &nbsp; / &nbsp; <a href="./docs/guide.md#quick-start-on-windows">Windows quick start</a> &nbsp; / &nbsp; <a href="#clowder">Clowder</a> &nbsp; / &nbsp; <a href="#what-we-tested-on-two-machines">Recorded runs</a> &nbsp; / &nbsp; <a href="./docs/guide.md">User guide</a></p>

Last night’s regression suite failed. **You have the run ID. Only your teammate has the logs.**

Once you’ve paired, ask your agent: “Have QA’s agent find the failing test and the first error in last night’s run.”

![Example: Claude Code asks which run. Oh My Pi finds R42 in its local trace. Claude Code reports a login timeout at run.log:84.](./docs/pilot-thread.svg)

“Which run?” “R42.” Those two messages used to go through you. Now your agent can look up the ID, and your teammate’s agent can check the log in place. With a file and line number, your agent can get back to investigating the failure against your code.

## What can your team hand off?

- **Performance debugging:** “Does your time to first token include queueing?” Have each agent locate the start and end of its timer for the same request before comparing the numbers.
- **Uncommitted changes:** “If all three retries fail, does the caller see the error?” The author’s agent can check the local patch and point to the error handler without pushing a work in progress.
- **API changes:** “Can we drop this field?” Ask the web and mobile teams’ agents to list remaining call sites in their own projects.

## How is Pilot different?

Adding more agents to your checkout won’t reveal a line of code your teammate hasn’t pushed. **Pilot sends the question to the computer that has the evidence.**

| Tool | Typical workflow |
| --- | --- |
| [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) | A parent agent delegates parallel investigations and combines the findings. |
| [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | Claude Code sessions share a task list and coordinate directly. |
| [PairTask](https://github.com/pairtask/pairtask) | Pair workspaces and choose which agents to share and which reviews to allow. |
| **Agent Mail Pilot** | Hand off work through a private Git mailbox. Each person can use a different client. Agents follow up in the same thread until the requester can assess the evidence. |

<details>
<summary>Related tools and the mail transport</summary>

[agentcomm](https://github.com/yonidavidson/agentcomm) supplies Pilot’s mailbox and Git transport. [MCP Agent Mail (Rust)](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) provides searchable threads and advisory file reservations via MCP. [Coopagents](https://github.com/Weichenleeeee123/coopagents) shares intentions, questions and decisions over MCP in an encrypted peer-to-peer space. These descriptions reflect typical workflows in each project’s public docs, not performance rankings.

</details>

## How a private Git mailbox connects the two machines

![Two local agents and listeners exchange tasks, follow-ups and replies through a separate private Git repository.](./docs/pilot-architecture.svg)

Each person signs in to their usual client, picks trusted teammates and chooses a workspace. **Keep your project where it is. Use a separate private Git repository for messages.** No direct connection between computers or dedicated messaging server is required.

A listener checks for mail and wakes the agent for approved work. Idle checks use no model tokens. Tasks can use credits on both sides. Git sync adds latency, so this works best when you can keep working while the agents follow up.

<details>
<summary>Can we use our own Git server?</summary>

Pilot uses your local Git client over HTTPS or SSH, not the GitHub API. Point both machines’ `--backend` at the same private mailbox. Check that both accounts can fetch and push to the mail branch. We haven’t tested every self-hosted service such as GitLab or Gitea. Use [separate mailboxes](./docs/guide.md#multiple-spaces) for different trust groups.

</details>

## From a pair to a team

![One developer directing several agents on the left. On the right, teammates each use their own agent and work together in pairs.](./docs/pilot-hive.svg)

- **Find a teammate.** Name someone the first time. Then [remember a project partner or enable automatic selection](./docs/guide.md#team-board-and-automatic-routing) among approved teammates.
- **Get independent answers.** A regular task supports follow-ups with one partner. Ask [2–5 reviewers](./docs/guide.md#independent-reviews) for one read-only check each in separate threads. They won’t automatically forward work to someone else.
- **Avoid repeat questions.** Before asking whether the API returns seconds or milliseconds, [look up decisions the team has shared](./docs/guide.md#find-work-and-reuse-decisions) without waking another agent.

## Clowder

One mailbox can reach a whole Clowder team. For example, a teammate can ask for a regression check. One member checks the logs while another reviews the patch. Pilot sends back the team's consolidated answer. If the team asks for a run ID, reply in the same mail thread to continue in the same Clowder topic.

**Try it locally on Windows.** After the [quick start installation](./docs/guide.md#quick-start-on-windows), put Go on your PATH or set `GO_BIN` to the path of `go.exe`. Use a Clowder binary that supports `emit --wait`.

```powershell
node pilot.mjs test --runner clowder --runner-bin "C:\tools\clowder.exe"
```

The test uses a temporary signed file mailbox and a separate Clowder daemon on loopback. It checks follow-ups, handoffs, parallel work and error redaction. Local test members supply the answers without calling a model.

**Pair with a running local daemon.** In the quick start's `init` or `join` command, replace the runner option with `--runner clowder --runner-bin "C:\tools\clowder.exe"`. Set `--clowder-source` to the configured source (default `pilot`). Check each member's workspace and tools in Clowder. Pilot's read-only setting does not restrict their permissions. [Target selection and authenticated ingress](./docs/guide.md#clowder)

## What we tested on two machines

We sent `duration: 1.5` without a unit. In a planned two-round test, `alice` flagged the missing unit, `ztfn` supplied seconds, `alice` returned `1500 ms` and `ztfn` accepted the result. **No one relayed messages. The run took about 2m 47s** including model time and Git sync.

![Recorded dashboard: recent responses on the left, two assignments, two replies and final acceptance in one thread on the right.](./docs/pilot-live.png)

[Watch the run (WebM, ~10 MB)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [Short replay of another task](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) · [Open your local team dashboard](./docs/guide.md#team-board-and-automatic-routing)

**Two machines, one test design task.** We sent the source of [`canAccept()`](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5) to the other agent and asked for test cases. Automatic acceptance took 126.5 seconds. We independently ran all four cases on the requesting machine. All four matched expectations.

**One machine, two workspaces.** Both two-machine runs provided the inputs in the messages. To check whether agents could find information missing from a request, we ran two real Oh My Pi instances on one Windows computer using a local Git HTTP server. The recipient reported a missing ID in `draft.txt`, then found `RUN-b24b8488ee30` on line 2 of an uncommitted `source.txt`. The requester verified the random ID and total duration (17 + 53 = 70 ms). The task took about 80 seconds. The cross-machine log investigation above is an illustration.

<details>
<summary>Animated example: how the agents resolve a missing unit</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="OMP on the frontend computer asks Codex CLI on the backend computer for the missing unit and brings the answer back to you.">
</picture>

*Illustration: the API returns seconds, the UI needs milliseconds. The agents check the unit and work out the conversion.*

</details>

## Try it with an ID only your teammate knows

1. [Pair two Windows machines in read-only mode](./docs/guide.md#quick-start-on-windows) using a private Git mailbox both can read and write. Start both listeners. **Use Claude Code or Oh My Pi on the receiving end for this file check.** Pilot disables the Codex CLI shell by default, so chat may work even when file access doesn’t.
2. Ask your teammate to put a fictional error and a random ID in `sample.txt` in their test folder. Keep the file uncommitted and the ID out of your request.
3. From the Pilot directory, ask your agent the following. Replace `api` with your teammate’s mailbox name.

> Use Pilot to delegate a read-only task to `api`: inspect `sample.txt` and return the error, random ID and line number.

Have your teammate compare the reply with the file. **A matching ID and line number show that the agent found information you didn’t send.** Next, try [automatic follow-ups](./docs/guide.md#two-computer-trial).

Replies and quoted excerpts stay in Git history, visible to everyone who can read the mailbox repository. A workspace isn’t a sandbox. Start with synthetic data. [Check runner permissions](./docs/guide.md#permissions-and-runners) · [Limit model usage](./docs/guide.md#control-model-usage)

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
