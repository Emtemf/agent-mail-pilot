<h1 align="center"><img src="./docs/pilot-bay.svg" width="100%" alt="Agent Mail Pilot"></h1>

<p align="center"><strong>让你的编程助手和队友的助手直接协作，不用你来回传话。</strong></p>
<p align="center">中文 · <a href="./README.md">English</a> &nbsp; / &nbsp; <a href="./JOIN.md#windows-快速开始">接入指南</a> &nbsp; / &nbsp; <a href="https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm">双机录屏（WebM）</a></p>

昨晚的回归测试挂了。你的助手知道运行编号 `R42`，但日志只在队友的电脑上。

比如，你只问一句：**「昨晚哪个用例失败了？帮我找到报错那一行。」**

![排障示例：队友的 Codex CLI 问是哪次运行，你的 Oh My Pi 补上 R42，对方查到 run.log 第 84 行登录超时。](./docs/pilot-thread.zh-CN.svg)

队友不用为了一行报错打包整份日志，你也不必守着聊天窗口等追问。拿到文件名和行号，你的助手就能继续对照本地代码排查。

## 两边各自在自己的电脑上工作

支持 Oh My Pi、Codex CLI 和 Claude Code，双方可以用不同的客户端。谁发起任务、谁帮忙查，取决于这次要找的信息在哪台电脑上。双方各自决定信任谁、开放哪个工作区。

![两台电脑各有本地助手和监听器，通过同一个私有 Git 信箱交换任务、追问和回信。](./docs/pilot-architecture.zh-CN.svg)

**项目文件不用提交。** 两边共用一个私有 Git 仓库收发任务和回信。监听器定期查信，只有获准的任务才会唤醒助手。追问和结果留在同一条线程里。

电脑不必直连，也不用部署消息服务器。空闲查信不调用模型，实际任务会用到模型额度。Git 同步需要时间，适合异步协作。

<details>
<summary>能用公司自建的 Git 吗？</summary>

可以。项目代码放在哪里都行，两端只需把 `--backend` 指向同一个独立通信仓，并且都能读写通信分支。Pilot 通过 `agentcomm` 调用本机 Git，可走 HTTPS 或 SSH，不依赖 GitHub API。自建 GitLab、Gitea 等尚未逐一实测，接入前请用双方账号分别确认能拉取和推送。

</details>

## 第一次试：查一份只有队友才有的日志

在两台 Windows 电脑上按[快速开始](./JOIN.md#windows-快速开始)完成只读配对。手册提供可直接运行的命令。

1. 让队友在测试目录的 `sample.txt` 里写一条虚构报错，附上随机编号。不提交，也别告诉你编号。
2. 在工具目录里，把下面这句话交给你的助手。`api` 是示例中的队友邮箱。

> 用 Pilot 给 `api` 发一个只读任务：检查 `sample.txt`，返回报错内容、编号和行号。

让队友对照原文件。**编号和行号都对上，才算查到了另一台电脑上的文件。** 想让助手试着自己补齐缺失的线索？继续做[双机验收](./JOIN.md#双机验收)。

回信和引用的片段会保留在 Git 历史里，信箱仓库的读者都能看到。先用虚构数据试，再决定开放哪些目录。[查看各客户端的权限](./JOIN.md#授权范围与执行器)

## 两台电脑上实际跑过什么？

我们想知道，第一封信没说清楚时，双方能不能在没人转发消息的情况下把任务做完。为此，我们预先设计了两轮交互，故意省略 `duration: 1.5` 的单位。

`alice` 指出缺少单位，`ztfn` 补充「秒」，`alice` 返回 `1500 ms`。看板右侧能看到同一条任务里的两次派工、两次回信和最终验收。全程约 **2 分 47 秒**，包含 Git 同步和模型处理。

![双机实测看板：ztfn 和 alice 在同一条任务中完成两轮交互。](./docs/pilot-live.png)

[下载双机录屏（约 10 MB）](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [另一条任务的短回放](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm)

另一次，我们把 [`canAccept()`](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5) 的源码随信发给对方，请它设计测试用例。从派工到自动验收用了 126.5 秒。随后我们在本机独立运行了这四个用例，结果都符合预期。

以上两次双机实测的输入都在信里。开头的日志排查是用法示例。

### 答案没写在信里，助手能找回来吗？

我们在一台 Windows 电脑上运行了两个真实的 Oh My Pi 实例，分别使用独立工作区，通过本机 Git HTTP 服务签名通信。只有接收端的 `source.txt` 第 2 行有随机生成的请求编号。

按预先约定的两轮检查，接收端先报告 `draft.txt` 缺少编号，再查 `source.txt`。发起端收到了正确的 `RUN-b24b8488ee30`，并核对了排队和计算耗时：`17 + 53 = 70 ms`。从发出目标到验收约 **80 秒**。这是一次单机文件协作测试，不是跨网测速。

<details>
<summary>再看一个动画示例：两个助手如何追问缺少的单位？</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.zh-CN.gif" width="1000" alt="前端的 OMP 向另一台电脑上的 Codex CLI 追问耗时单位，拿到证据后把显示建议交还给你。">
</picture>

*联调示意：后端返回的是秒，前端要显示毫秒。两个助手核对单位后，给出换算方法。*

</details>

## 从一次排障到团队协作

如果线索在好几台电脑上，可以把同一个问题分别交给几位队友。比如要删除一个旧字段，请 [Web 和移动端各自列出调用点](./JOIN.md#多人独立核对)。如果改动还没提交，也可以请作者的助手就地检查补丁，给出一个遗漏的边界用例。

<details>
<summary>怎么找到合适的队友？不同任务会不会串在一起？</summary>

![前端、后端和测试分别核对接口、检查用例和复现问题。](./docs/pilot-team.zh-CN.png)

第一次直接点名，之后可以记住项目搭档或开启[自动选人](./JOIN.md#团队看板与自动选人)。每条线程只连接一对搭档，不会自动转给第三人。多人核对时，每人独立查一轮，各自的证据分别保留。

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
