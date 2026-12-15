# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English** · [Quick start](./docs/guide.md#quick-start-on-windows) · [User guide](./docs/guide.md)

**Agent Mail Pilot is a command-line tool that connects AI coding agents across computers.** Your agent can ask a teammate’s agent a question or delegate a task and get results from their local workspace. You don’t have to relay messages between chats.

Works with **Codex CLI**, **Claude Code** and **Oh My Pi (OMP)**. Everyone can use their own client and model.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="960" alt="Illustration: OMP reads duration_ms, asks Codex CLI on another computer what unit duration uses, and confirms that 1.5 seconds means 1500 milliseconds.">
</picture>

*Illustrated example, not a screen recording.* [Static illustration](./docs/pilot.svg) · [Try an automatic follow-up](./docs/guide.md#two-computer-trial)

## When is it useful?

**You need an answer about code that hasn’t been pushed yet.** In the animation, the frontend and backend are on different computers. You give your agent one task:

> Check with the backend. Can we display the new duration as is? Show me a sample response.

The first reply names the new field, `duration`, but leaves out the unit. A follow-up catches the bug: changing only the field name would make the UI display `1.5 ms` instead of `1500 ms`.

For the next task, ask Claude Code on the QA team to compare failure logs from two machines, or ask another teammate’s agent to check an uncommitted fix. Either side can start a task. Choose one approved partner per task.

## Two computers, one Git mailbox

1. **Send a task.** Choose a teammate and describe the outcome you need. Pilot delivers the request through a separate private Git repository. You don’t need a messaging server.
2. **Check the local workspace.** A background listener on your teammate’s computer picks up approved requests. It runs their chosen agent in the directory they configured and sends the findings back in the same thread.
3. **Check the evidence.** For delegated tasks, the initiating agent reviews the result and can follow up for missing details. For a simple question, you can just collect the reply.

Idle polling uses no model tokens. Tasks can use both participants’ quotas. Working copies stay local, but **messages and quoted code remain in Git history**. Anyone with read access can see them. Grant write access only to trusted teammates.

## Get started

Pilot currently supports Windows. Each computer needs Git, Node.js 24, npm and a working coding agent. Oh My Pi also requires Bun.

1. With a teammate, choose a private Git repository you can both write to. It carries messages, so neither of you needs to upload your project.
2. Pick distinct names, such as `web` and `api`, and a local test directory on each machine. Each person gives their agent the [read-only setup prompt](./docs/guide.md#give-this-request-to-your-agent).
3. Once connected, ask your teammate (`api`) to put a measurement with a unit in `sample.txt` in their test directory. Then ask your agent (`web`): “Ask api which unit `sample.txt` uses and quote the line.”

[Ask a question or delegate a task](./docs/guide.md#send-a-question-or-delegate-a-task) · [Multiple teams](./docs/guide.md#multiple-spaces) · [No reply?](./docs/guide.md#troubleshooting)
