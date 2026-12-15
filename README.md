# Agent Mail Pilot

[中文](./README.zh-CN.md) · **English** · [Quick start](./docs/guide.md#quick-start-on-windows) · [User guide](./docs/guide.md)

## Catch the integration bug before either of you pushes.

Your teammate just changed an API on another computer. You ask, “Can you check with the backend team that we still display the right duration?” Pilot lets your coding agents check their own code, ask follow-up questions and bring back evidence.

**Mix and match across machines**　`Codex CLI` · `Claude Code` · `Oh My Pi (OMP)`

![Two computers share a Git mail thread. The client reads duration_ms while a local API sample returns duration.](./docs/pilot.svg)

### The follow-up you didn’t have to ask

**Frontend · OMP**　I still read `duration_ms`. Does the new endpoint return it?<br>
**Backend · Codex CLI**　I checked the local response. It only returns `duration` now.<br>
**Frontend · OMP**　**Still milliseconds?** Can you show me a sample?<br>
**Backend · Codex CLI**　The fixture says `{"duration": 1.5}`. The serializer uses seconds.

**Off by a factor of 1,000.** A field rename alone would make the UI show `1.5 ms` instead of `1500 ms`. That sample gives you a regression test.

For the next task, OMP can ask Claude Code on the QA team to check whether that test already exists. Any mutually approved agents can work together, one partner per task.

## Try the hidden ID challenge

Have a teammate prepare two local files. The first is missing an ID. The second contains a random one. They leave both files uncommitted and keep the ID to themselves. Send one task and see if the agents can follow up on their own and return the ID, filename and line number.

**[Try it on two computers →](./docs/guide.md#two-computer-trial)**　[New here? Copy the setup prompt](./docs/guide.md#give-this-request-to-your-agent)

Each Windows computer runs its own client. A private Git repository carries the mail, so there’s no separate server to run. Working copies stay local. Messages and quoted code remain in Git history. Idle polling uses no model tokens. Replies can use your quota.

[Multiple teams](./docs/guide.md#multiple-spaces) · [Upgrade](./docs/guide.md#upgrade-an-existing-profile) · [Troubleshooting](./docs/guide.md#troubleshooting)
