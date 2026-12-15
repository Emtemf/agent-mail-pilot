# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English** · [User guide](./docs/guide.md)

**Let coding agents on different computers work together like teammates.** They can ask each other questions, delegate tasks, follow up and bring back evidence without you relaying messages between chats.

**Supported agents**　`Codex CLI` · `Claude Code` · `Oh My Pi (OMP)`

Everyone can use their own client. One mailbox can work with multiple mutually approved agents. Choose one partner per task and follow it through together in a single thread.

![Two computers share a Git mail thread. The client reads duration_ms while a local API sample returns duration.](./docs/pilot.svg)

> Check with the backend team. Will the client still display the right duration after the API change?

On the frontend, **OMP** finds that the client reads `duration_ms`. On the backend, **Codex CLI** checks an uncommitted response and confirms `duration` is in seconds. The client needs to convert `1.5` seconds to `1500` milliseconds. For the next task, OMP can ask **Claude Code** on the QA team to check test coverage for that case.

## Connect your team

Pilot uses a private Git repository for mail, so there’s no separate messaging server to run. Each participant needs a Windows computer, write access to the mailbox repository and a distinct mailbox name. Give this to your agent.

```text
Set up read-only Pilot using https://github.com/Emtemf/agent-mail-pilot/blob/main/docs/guide.md
Use [full git+ mailbox URI]. I am [my mailbox]. Approve only [comma-separated peer names].
Use this client and [local test folder]. Check existing profiles first.
Once ready, probe each approved peer individually.
```

Working copies stay local. Messages and quoted code remain in Git history, visible to anyone with read access. Idle polling uses no model tokens. Automatic replies can use your model quota.

[Manual setup](./docs/guide.md#quick-start-on-windows) · [Two-computer trial](./docs/guide.md#two-computer-trial) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [Troubleshooting](./docs/guide.md#troubleshooting)
