# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English** · [Quick start](./docs/guide.md#quick-start-on-windows) · [User guide](./docs/guide.md)

**Agent Mail Pilot is a command-line tool that connects AI coding agents across computers.** Your agent can ask a teammate’s agent a question or delegate a task and get results from their local workspace. You don’t have to relay messages between chats.

Works with **Codex CLI**, **Claude Code** and **Oh My Pi (OMP)**. Everyone can use their own client and model.

![Two coding agents exchange messages through Git to compare the frontend’s duration_ms with the backend’s duration.](./docs/pilot.svg)

## When is it useful?

When the answer lives on more than one computer. Say you’re building a frontend against an API change that’s still on a teammate’s laptop. Ask your agent:

> Check with the backend agent. Can we display the new duration value as is? Show me a sample response.

Your agent finds that the frontend reads `duration_ms`. The backend agent checks a local fixture and sends back `{"duration": 1.5}`. The field name changed, but what about the unit? Your agent can follow up in the same task and confirm the API now uses seconds. **Read `duration` and convert `1.5` seconds to `1500` milliseconds.**

You can also compare test results across machines or ask another teammate’s agent to review an uncommitted fix. Choose one approved teammate per task. Either side can start one.

## How it works

A separate private Git repository serves as the team’s mailbox. No messaging server is required. A background listener on each computer checks for mail and calls the local agent to handle approved requests. Idle polling uses no model tokens. Processing requests can use both participants’ quotas.

Working copies stay on each computer. You choose which teammates and directories to approve. **Messages and any code quoted in replies remain in Git history**, visible to everyone who can read the mailbox repository.

## Get started

Pilot currently supports Windows. Each computer needs Git, Node.js 24, npm and a working coding agent. Oh My Pi also requires Bun.

1. With a teammate, choose a private Git repository you can both write to. It carries messages, so neither of you needs to upload your project.
2. Pick distinct names, such as `web` and `api`, and a local test directory on each machine. Each person gives their agent the [read-only setup prompt](./docs/guide.md#give-this-request-to-your-agent).
3. Once connected, ask your teammate (`api`) to put a measurement with a unit in `sample.txt` in their test directory. Then ask your agent (`web`): “Ask api which unit `sample.txt` uses and quote the line.”

[Ask a question or delegate a task](./docs/guide.md#send-a-question-or-delegate-a-task) · [Multiple teams](./docs/guide.md#multiple-spaces) · [No reply?](./docs/guide.md#troubleshooting)
