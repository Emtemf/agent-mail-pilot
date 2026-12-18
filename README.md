# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English** · [Quick start](./docs/guide.md#quick-start-on-windows) · [User guide](./docs/guide.md)

**Agent Mail Pilot is a command-line tool that connects AI coding agents across computers.** Your agent can ask a teammate’s agent a question or delegate a task and get results from their local workspace. You don’t have to relay messages between chats.

Works with **Codex CLI**, **Claude Code** and **Oh My Pi (OMP)**. Everyone can use their own client and model.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.gif" width="1000" alt="You give OMP a task. It checks the units with Codex CLI on a teammate’s computer and reports back to you without interrupting your teammate.">
</picture>

*Illustrated example, not a screen recording.* [Static illustration](./docs/pilot.svg) · [Try an automatic follow-up](./docs/guide.md#two-computer-trial)

## Ask once. The agents handle the follow-up.

Your teammate changed an API but hasn’t pushed the code. You ask your agent whether the frontend can display the new duration as is. It gets a sample, `duration: 1.5`, notices the missing unit and asks again. You get a concrete answer: **read `duration`, convert seconds to milliseconds and display `1500 ms`.**

Once your teammate has approved the connection, their computer and listener just need to be online. They can keep working while the agents compare notes.

## One team, different partners for each task

Each outer cell represents a teammate’s agent. Any two teammates who approve each other can start a task. **Pick one partner per task and keep each task in its own thread.** No need to ask the whole team.

After joining, use `node pilot.mjs dashboard --open` to see who replied recently and where work is waiting. Pick a project partner once or [let your agent choose and follow up](./docs/guide.md#team-board-and-automatic-routing).

![Six agents share one Git mailbox. Frontend and backend check the API, frontend and QA check test coverage, and QA and backend reproduce an error independently.](./docs/pilot-team.png)

## How messages travel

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
