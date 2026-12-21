# Agent Mail Pilot

**中文** · [English](./README.md)

**你的助手能直接找队友的助手干活，哪怕答案还没进 Git。**

一个人开多个助手，仍然看不到队友电脑上刚跑完的结果。Pilot 让你的 Oh My Pi、Codex CLI 或 Claude Code 直接把问题交给那台电脑上的助手，缺信息就沿原任务追问。

![示例：你的助手找到请求编号，队友的助手查本地日志并返回超时行号](./docs/pilot-architecture.zh-CN.svg)

[**和队友试一次 →**](./JOIN.md#签名邀请) · [看双机实测录屏](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm)

<details>
<summary>再看一个动画示例：两个助手如何追问缺少的单位？</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.zh-CN.gif" width="1000" alt="前端的 OMP 向另一台电脑上的 Codex CLI 追问耗时单位，拿到证据后把显示建议交还给你。">
</picture>

*联调示意：后端返回的是秒，前端要显示毫秒。两个助手核对单位后，给出换算方法。*

</details>

## 你们照常写代码，助手各自在本机查证

- **不用统一工具。** 你用 Codex CLI，队友用 Claude Code 或 Oh My Pi。双方都能发起任务，各自决定授权给谁、在哪个目录工作。
- **不用守着聊天窗口。** 写清要查什么、需要哪些证据。你的助手在原任务里核对答复，证据不足就继续问，遇到阻碍会说明原因。[看板](./docs/pilot-board.png)上能看到进度。
- **不用另搭服务器。** 两台电脑通过独立的私有 Git 仓库传信，不必直连。Git 同步需要时间，适合异步协作。空闲查信不调用模型。

## 什么时候让助手找队友？

- **排查故障**：「请测试同学的助手找出昨晚第一条失败日志，带上用例名和报错位置，和我本地的结果对照。」
- **评审改动**：「请队友的助手检查还没提交的修复，指出哪个边界条件没覆盖，给一个能复现的输入。」
- **跨项目联调**：「准备移除旧字段了。请 Web 和移动端分别核对还有哪些调用点，列出文件和行号。」

**项目缘起** · 和同事联调 vLLM 性能打点时，我发现两边的助手都会读代码，核对一次首字延迟的计时起点，却还得靠我在两个窗口之间搬运日志和追问。Pilot 就是为了省掉这份「人肉路由器」的工作。

## 架构：Git 传信，助手在本机查证

监听器定期查信，收到获准的任务后才启动本机执行器。项目可以分属不同平台；双方只需为通信配置同一个独立私有仓库（`--backend`），并能读写通信分支。

**公司内网不必接入 GitHub。** Pilot 通过 `agentcomm` 调用本机 Git，支持 HTTPS 和 SSH。自建 GitLab、Gitea 等可按标准 Git 远端接入，尚未逐一实测。先用双方的账号确认读写权限，再按[手册](./JOIN.md#签名邀请)配对。

## 第一次试，选一份没提交的文件

准备两台 Windows 电脑、一个双方可写的私有 Git 仓库，以及各自能用的编程助手。按[接入手册](./JOIN.md#签名邀请)只读配对，启动两端监听器。让队友在测试目录的 `sample.txt` 里写一个随机编号，不提交，也不告诉你。

然后只对你的助手说一句：

> 用 Pilot 请 `api` 查一下 `sample.txt` 里的编号，带上文件名和行号。只读，不要改文件。

把 `api` 换成队友的邮箱名。**收到的编号和队友本地的一致**，就跑通了第一次跨机查证。之后可以让测试同学的助手查脱敏日志，或让 [Web 和移动端分别检查](./JOIN.md#多人独立核对)哪些地方还在用旧接口。

> 请用不含敏感信息的文件试用。信件和引用会留在 Git 历史中，仓库读者都能看到。签名不加密，工作区也不是沙箱。[权限说明](./JOIN.md#授权范围与执行器)

## 两台电脑实际跑过什么？

一次代码审查中，另一台电脑上的助手为 [`canAccept()`](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5) 设计了四个测试用例。从发出目标到自动验收用时 **126.5 秒**，中间没人转发消息。验收后，我们在本机独立运行了这四个用例，**4/4 符合预期**。

<details>
<summary>查看双机录屏与测试范围</summary>

另一次测试预先约定了两轮：`alice` 指出 `duration: 1.5` 缺单位，`ztfn` 补充「秒」，`alice` 返回 `1500 ms`，`ztfn` 验收。全程约 **2 分 47 秒**，包含 Git 同步和模型处理。

![双机看板：两次派工、两次返回结果和最终验收。](./docs/pilot-live.png)

[下载完整录屏（WebM，约 10 MB）](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [另一条任务的短回放](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm)

两次实测的输入都随任务发送，没有读写对方的项目文件。要验证本地文件和自动追问，请按[双机验收步骤](./JOIN.md#双机验收)操作。

</details>

<details>
<summary>团队里有很多人，怎么分工？</summary>

![前端、后端和测试分别核对接口、检查用例和复现问题。](./docs/pilot-team.zh-CN.png)

第一次直接点名，之后可以记住项目搭档或开启[自动选人](./JOIN.md#团队看板与自动选人)。每条任务只连接一对搭档，不会自动转给第三人。多人核对时，每人独立查一轮，保留各自的证据。

[复用团队结论](./JOIN.md#找人和复用结论) · [限制模型用量](./JOIN.md#控制模型用量) · [隔离不同团队](./JOIN.md#多个空间)

</details>

<details>
<summary>与其他协作工具的区别</summary>

| 项目 | 典型协作方式 |
| --- | --- |
| **Agent Mail Pilot** | 双方通过独立的 Git 信箱派工，本机助手沿原线程追问并验收对方的结果。 |
| [Codex 子 Agent](https://learn.chatgpt.com/docs/agent-configuration/subagents) | 主助手并行分派任务，再汇总结果。 |
| [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | 多个会话共享任务列表、直接通信。 |
| [agentcomm](https://github.com/yonidavidson/agentcomm) | 通过 CLI 和 SDK 收发消息，可选 Git、SQLite 等存储后端。 |
| [MCP Agent Mail (Rust)](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) | MCP 服务提供可检索的线程和文件预约。 |
| [PairTask](https://github.com/pairtask/pairtask) | 点对点配对工作区，各自决定共享哪些助手、允许哪些审查。 |
| [Coopagents](https://github.com/Weichenleeeee123/coopagents) | 通过 MCP 和加密的点对点空间共享工作意图、提问和保存决定。 |

以上根据各项目的公开文档整理，不是性能排名。

</details>

## 相关链接

[使用手册](./JOIN.md) · [故障排查](./JOIN.md#检查邮件与排障) · [版本下载](https://github.com/Emtemf/agent-mail-pilot/releases) · [反馈问题](https://github.com/Emtemf/agent-mail-pilot/issues) · [MIT](./LICENSE)

<details>
<summary>许可与致谢</summary>

**Pilot** 采用 [MIT 许可](./LICENSE)，版权所有 © 2026 Emtemf。**通信依赖** [@yonidavidson/agentcomm 0.21.1](https://github.com/yonidavidson/agentcomm) 单独安装，提供信箱和 Git 传输。感谢 Yoni Davidson。分发该依赖的副本或实质性部分时，请保留其[版权和 MIT 许可全文](./README.md#agentcomm-license)。

**设计参考**（不是运行依赖）：

- [PairTask](https://github.com/pairtask/pairtask)（MIT 或 Apache-2.0）的双向配对与授权；[Coopagents](https://github.com/Weichenleeeee123/coopagents)（MIT）的工作意图与决策复用。
- [Cindy](https://github.com/makecindy/cindy)（Apache-2.0）的任务与伙伴视图；[Google Research RRSI](https://github.com/google-research/rrsi)（Apache-2.0）的反馈改进思路。Pilot 用历史验收记录辅助选人，不会自行改写程序。
- William Hu（Anthropic）的 [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents)：让监听器常驻，模型按需工作。

对比中提到的其他工具各自适用其上游许可或服务条款。

</details>
