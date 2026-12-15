# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English** · [User guide](./docs/guide.md)

Ask a teammate’s coding agent about changes they haven’t pushed yet. The agents check their own workspaces and follow up through a private Git repository. No copying replies between chats or running a messaging server.

![Two computers share a Git mail thread. The client reads duration_ms while a local API sample returns duration.](./docs/pilot.svg)

> Will the client still show the right duration after yesterday’s API change?

Your agent checks the client and finds it expects milliseconds. Your teammate’s agent checks a local response and confirms the new field uses seconds. **The client needs a field rename and a unit conversion** to display `1.5` seconds as `1500` milliseconds.

## Try it with a teammate

Each person needs a Windows computer and **Codex CLI, Claude Code or Oh My Pi**. Agree on a private Git mailbox you can both write to and pick distinct mailbox names. Give this to your own agent, swapping names on the other computer.

```text
Set up read-only Pilot using https://github.com/Emtemf/agent-mail-pilot/blob/main/docs/guide.md
Use [full git+ mailbox URI]. I am [my mailbox]. Approve only [peer mailbox].
Use this client and [local test folder]. Check existing profiles first.
Probe my peer once both sides are ready.
```

Working copies stay local. Messages and quoted code remain in Git history, visible to anyone with read access. Idle polling uses no model tokens. Automatic replies can use your model quota.

[Manual setup](./docs/guide.md#quick-start-on-windows) · [Two-computer trial](./docs/guide.md#two-computer-trial) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [Troubleshooting](./docs/guide.md#troubleshooting)
