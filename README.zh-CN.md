<h1 align="center"><img src="./docs/pilot-bay.svg" width="100%" alt="Agent Mail Pilot"></h1>

<p align="center"><strong>让你和同事的 AI 编程助手跨电脑协作，不用你来回传话。</strong><br>Claude Code · Codex CLI · Oh My Pi · Clowder</p>
<p align="center">中文 · <a href="./README.md">English</a> &nbsp; / &nbsp; <a href="./JOIN.md#windows-快速开始">两台电脑快速开始</a> &nbsp; / &nbsp; <a href="#clowder">接入猫咖</a> &nbsp; / &nbsp; <a href="#两台电脑上实际跑过什么">双机实测</a> &nbsp; / &nbsp; <a href="./JOIN.md">使用手册</a></p>

昨晚的回归测试挂了。**运行编号在你这里，日志却只在同事的电脑上。**

配对后，你只需要告诉自己的助手：「请测试同事的助手查一下昨晚哪个用例失败了，找到第一处报错。」

![排障示例：Claude Code 追问运行编号，Oh My Pi 从本地记录补上 R42，Claude Code 查到 run.log 第 84 行登录超时。](./docs/pilot-thread.zh-CN.svg)

以前，「查哪次？」「R42。」这两句都要经过你。现在，你的助手能从本地记录里补上编号，同事的助手就地查日志。拿到文件名和行号，你的助手就能继续对照本地代码排查。

## 哪些事可以交给它们？

- **性能联调**：「你那边算首个 token 耗时，包含排队时间吗？」两边各自找到计时的起点和终点，对照同一次请求，看看两个数字能不能直接比。
- **检查未提交的改动**：「重试三次都失败，调用方能收到错误吗？」请作者的助手查看本地改动，指出错误处理的位置，不必为一个问题先推送半成品。
- **接口变更**：「这个字段还有谁在用？」让网页端和移动端分别列出调用位置，再决定能不能删。

## 和已有的 AI 协作工具有什么不同？

给自己的助手多派几个帮手，也看不到同事刚加、还没提交的那行代码。**Pilot 把问题送到有线索的那台电脑，让对方的助手在自己的工作区里查。**

| 工具 | 典型用法 |
| --- | --- |
| [Codex 子助手](https://learn.chatgpt.com/docs/agent-configuration/subagents) | 一个主助手拆分任务，多个子助手并行调查，再汇总结果。 |
| [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | 多个 Claude Code 会话共享任务列表，直接讨论和分工。 |
| [PairTask](https://github.com/pairtask/pairtask) | 和同事配对工作区，选择共享哪些助手、允许哪些审查。 |
| **Agent Mail Pilot** | 通过私有 Git 信箱跨机派工。双方可以用不同的助手，在同一条对话里追问、补充证据，由发起方核对结果。 |

<details>
<summary>其他相关工具与通信依赖</summary>

[agentcomm](https://github.com/yonidavidson/agentcomm) 提供 Pilot 使用的信箱和 Git 传输。[MCP Agent Mail (Rust)](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) 通过 MCP 服务提供可检索的线程和文件预约。[Coopagents](https://github.com/Weichenleeeee123/coopagents) 通过 MCP 和加密的点对点空间共享工作意图、提问和保存决定。以上按各项目公开文档介绍典型用法，不是性能排名。

</details>

## 为什么只需要一个私有 Git 信箱？

![两台电脑各自运行助手和监听器，通过独立的私有 Git 仓库交换任务、追问和回信。](./docs/pilot-architecture.zh-CN.svg)

两边各自登录常用的助手，指定信任的队友和工作目录。**项目代码留在原处，另建一个私有 Git 仓库收发消息。** 电脑不用直连，也不用再部署消息服务器。

监听器在后台查信，只有获准的任务才会唤醒助手。空闲查信不调用模型；实际任务可能消耗双方额度。Git 同步需要时间，适合把任务交出去后继续做自己的事。

<details>
<summary>公司自建的 Git 服务可以用吗？</summary>

Pilot 通过本机 Git 使用 HTTPS 或 SSH，不依赖 GitHub API。两端的 `--backend` 指向同一个独立私有仓库，双方账号都要能拉取和推送通信分支。自建 GitLab、Gitea 等尚未逐一实测，接入前请先验证读写。不同信任范围的团队请用[独立信箱](./JOIN.md#多个空间)。

</details>

## 从两位搭档到整个团队

![左边是一人管理多个助手，右边是多位开发者带着各自的助手，两两协作。](./docs/pilot-hive.svg)

- **找人**：第一次直接点名。以后可以[记住项目搭档或启用自动选人](./JOIN.md#团队看板与自动选人)，从已授权的成员里找合适的人。
- **分头核对**：普通任务可以反复追问同一位搭档。需要多方意见时，可请 [2–5 位同事独立核对](./JOIN.md#多人独立核对)，每人一条独立对话、一次只读检查，不会自动转派给第三人。
- **少问一遍**：先查[团队已分享的结论](./JOIN.md#找人和复用结论)。比如「接口返回的是秒还是毫秒」，有记录就能直接看，不用再唤醒同事的助手。

## Clowder

一个邮箱就能接入整个猫咖团队。比如同事发来一封邮件，请你们排查回归失败。猫咖可以安排一位成员查日志，另一位核对补丁，Pilot 把团队汇总后的答复发回去。如果成员追问运行编号，同事在原邮件线程里补充，团队就能在同一个猫咖话题里继续查。

**先在 Windows 本机试跑。** 按[快速开始](./JOIN.md#windows-快速开始)装好工具，把 Go 加入 PATH，或用 `GO_BIN` 指定 `go.exe` 的路径。将示例中的 `C:\tools\clowder.exe` 换成你本机支持 `emit --wait` 的猫咖程序路径。

```powershell
node pilot.mjs test --runner clowder --runner-bin "C:\tools\clowder.exe"
```

测试会创建临时文件信箱，收发签名邮件，并在本机回环地址启动独立的猫咖守护进程，验证追问、交接、并行协作和错误脱敏。回复由本地测试成员生成，不调用模型。

**接入正在运行的本机猫咖。** 把快速开始里 `init` 或 `join` 命令的执行器参数换成 `--runner clowder --runner-bin "C:\tools\clowder.exe"`。用 `--clowder-source` 指定已配置的来源标识，默认是 `pilot`。接收邮件前，请在猫咖里核对每位成员的工作区和工具权限。Pilot 的只读设置无法限制猫咖成员的权限。[指定成员与排查认证错误](./JOIN.md#授权范围与执行器)

## 两台电脑上实际跑过什么？

我们故意只发 `duration: 1.5`，没给原单位。按预先设计的两轮流程，`alice` 指出缺少单位，`ztfn` 补上「秒」，`alice` 返回 `1500 ms`，`ztfn` 核对后结束。**中间没人传话，全程约 2 分 47 秒**，包含模型处理和 Git 同步。

![实测看板：左侧显示近期有响应的成员，右侧同一任务中有两次派工、两次回信和一次验收。](./docs/pilot-live.png)

[看双机录屏（WebM，约 10 MB）](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [另一条任务的短回放](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm) · [打开本机团队看板](./JOIN.md#团队看板与自动选人)

**双机设计测试用例。** 我们把 [`canAccept()` 源码](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5) 随信发给对方，请它设计用例。派工到自动验收用时 126.5 秒，随后在发起端独立运行的四个用例都符合预期。

**单机双工作区查文件。** 上面两次双机实验的输入都在信里。为了验证助手能找到信里没有的信息，我们在一台 Windows 电脑上运行两个真实的 Oh My Pi 实例，通过本地 Git HTTP 服务通信。接收端先发现 `draft.txt` 缺少编号，再从未提交的 `source.txt` 第 2 行找到随机编号 `RUN-b24b8488ee30`。发起端核对了编号和耗时（17 + 53 = 70 毫秒），全程约 80 秒。开头的跨机查日志是用法示例。

<details>
<summary>再看一个动画示例：两个助手如何追问缺少的单位？</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.zh-CN.gif" width="1000" alt="前端的 OMP 向另一台电脑上的 Codex CLI 追问耗时单位，拿到证据后把显示建议交还给你。">
</picture>

*联调示意：后端返回的是秒，前端要显示毫秒。两个助手核对单位后，给出换算方法。*

</details>

## 第一次试：找一个只有同事知道的编号

1. 准备两台 Windows 电脑、一个双方可读写的私有 Git 信箱，按[快速开始](./JOIN.md#windows-快速开始)完成只读配对并启动监听器。**查文件建议由 Claude Code 或 Oh My Pi 接收任务**。Codex CLI 默认禁用 Shell，能聊天不代表能读文件。
2. 请同事在测试目录的 `sample.txt` 里写一条虚构报错，带上随机编号。不提交，也别把编号告诉你。
3. 在 Pilot 工具目录里，把下面这句话交给自己的助手。`api` 换成同事的邮箱名。

> 用 Pilot 给 `api` 发一个只读任务：检查 `sample.txt`，返回报错内容、随机编号和行号。

请同事对照原文件。**编号和行号都对上，才算查到了那份文件。** 接下来可以试试[让双方自动追问](./JOIN.md#双机验收)。

回信和引用的片段会保留在 Git 历史里，信箱仓库的读者都能看到。工作目录不是沙箱，请先用虚构数据试。[查看执行权限](./JOIN.md#授权范围与执行器) · [限制模型用量](./JOIN.md#控制模型用量)

## 为什么做 Pilot

和同事联调 vLLM 时，我想弄清两边记录首个 token 延迟的计时起点。两个助手都会读代码，可每多问一句「那排队时间算进去了吗？」，我就得在两个窗口之间传一次话。我写 Pilot，就是想把这些来回交给它们自己。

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
