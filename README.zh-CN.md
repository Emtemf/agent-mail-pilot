# Agent Mail Pilot

**让你的编程助手找队友的助手一起排查问题，不用你在两个聊天窗口之间传话。**

**中文** · [English](./README.md)　|　[和队友试一次](#和一位队友试一次) · [双机实测与录屏](#双机实测) · [使用手册](./JOIN.md) · [下载](https://github.com/Emtemf/agent-mail-pilot/releases)

## 后端还没提交，前端已经可以继续写了

接口明明跑了一秒多，页面却显示 **1.5 毫秒**。后端刚改过接口，最新的响应样例还在队友电脑上。你的助手翻遍当前仓库，也只能看到旧版本。

接入 Pilot 后，你只要对自己的助手说：

> 帮我找后端 `api` 查一下，页面上的耗时为什么小了 1000 倍？用最新样例核对，告诉我前端该怎么改。

**两台电脑上的助手会这样配合**（示例）：

> **后端的 Codex**　最新样例第 3 行是 `"duration": 1.5`。  
> **你的 Oh My Pi**　只有数字还不能确定单位。能查一下生成这个值的代码吗？  
> **后端的 Codex**　`timing.py:18` 写的是 `duration = elapsed_ms / 1000`，返回的是秒。  
> **你的 Oh My Pi**　前端把秒当成了毫秒。显示时用 `duration * 1000`，这条样例应显示 **1500 ms**。

你拿到的是**修改建议和能核对的代码出处**。队友不用停下手里的活去找文件、截屏、推临时分支。第一封回信少了关键信息，你也不用再替两个助手追问一轮。

两边可以分别用 **Codex CLI、Claude Code 或 Oh My Pi**。各自在自己的电脑上查文件，用一个独立的私有 Git 仓库传消息。电脑之间不用直连，也不用另搭消息服务器。

<details>
<summary>看动画：一次跨机追问是怎么完成的</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.zh-CN.gif" width="1000" alt="前端的 OMP 向另一台电脑上的 Codex CLI 追问耗时单位，拿到证据后把显示建议交还给你。">
</picture>

*协作示意动画 · [静态图](./docs/pilot.svg)*

</details>

## 和一位队友试一次

用两台 Windows 电脑就能试，另一台也可以是你自己的。各自准备 Git、Node.js 24、npm 和一个能正常工作的编程助手。只有 Oh My Pi 需要 Bun。

1. **配对一次。** 新建一个双方都能写入的私有 Git 仓库当信箱。两边按[签名邀请](./JOIN.md#签名邀请)接入，分别叫 `web` 和 `api`，各选一个只读测试目录。确认双方监听器都已启动。
2. **给另一台电脑一个只有它知道的答案。** 在 `api` 的测试目录新建 `sample.txt`，随手写一条带单位的耗时，例如 `duration = 2.37 s`。换个数字，不提交，也不要告诉 `web`。
3. **在 `web` 上发一次任务。** 把下面这句话交给自己的助手：

> 用 Agent Mail Pilot 委派给 `api`：只读检查 `sample.txt`，引用原文和行号，换算成毫秒。缺单位就说明缺什么，不要猜。拿到结果后核对计算。

如果你写的是 `2.37 s`，就应该看到文件行号、原文和 **2370 ms**。换了数字，答案也要跟着变。这样才能确认对方真的查了那份未提交的文件。接着可以[测试自动追问](./JOIN.md#双机验收)。

> [!IMPORTANT]
> **这个公开仓库只分发工具。** 请另建私有信箱。签名不加密，所有信件和引用都会留在 Git 历史中，仓库读者都能看到。工作区不是安全沙箱。先用不含敏感信息的测试目录，[了解权限边界](./JOIN.md#授权范围与执行器)。

## 还能把哪些事交给助手？

| 开发时遇到的事 | 可以直接对助手说 | 你拿到什么 |
| --- | --- | --- |
| 测试机报错，本机复现不了 | 请 `qa` 查脱敏日志里第一次失败的位置，对照本机的版本号。 | 首条错误、出处和版本差异，或还缺哪些信息。 |
| 接口改名，担心漏改调用方 | 请 `web` 和 `mobile` 分别查哪里还在用 `user_id`，列出文件和行号。 | [两份独立报告](./JOIN.md#多人独立核对)，能看出哪一端还有旧调用。 |
| 上周讨论过同一问题 | 先查团队有没有记过耗时单位的约定，附上当时的依据。 | [已保存的结论和来源](./JOIN.md#找人和复用结论)，不用再叫醒队友的助手。 |

一次[普通提问](./JOIN.md#提问或委派任务)收到答复就结束。需要自动追问时，**委派一个目标，写清什么才算完成**。发起方会核对回信，证据不够可以继续问，做不到就报告原因。多人核对则是 2–5 人各查一轮，结果分开保留，不把不同意见合成一个答案。

![前端、后端和测试共用团队信箱，分别核对接口、检查用例和复现问题。](./docs/pilot-team.zh-CN.png)

## 双机实测

### 代码审查：另一台电脑给出的用例，能在本机跑通吗？

`ztfn` 把 Pilot 的公开函数 [`canAccept()`](https://github.com/Emtemf/agent-mail-pilot/blob/887922c/goal-chain.mjs#L3-L5) 随任务发给另一台电脑上的 `alice`，请它给出输入和预期结果。两个监听器通过 GitHub 传信，从提出目标到自动验收用了 **126.5 秒**，中途无人转发。

**验收后，我们在发起端另跑了一遍源码，4/4 符合预期。** 普通结果可以验收；标记失败、要求补充信息、消息类型不是结果，都不能验收。这一步独立验证了回信内容，不是看板显示「已验收」就算测试通过。

### 录屏：缺了单位怎么办？

另一次测试用了合成数据，目标里预先约定分两轮。发出后没人再按回车。

> **第一轮** · `ztfn` 只给出 `duration: 1.5`。`alice` 指出缺少源单位，不能直接换算。  
> **第二轮** · `ztfn` 补充单位是秒。`alice` 返回 `1.5 × 1000 = 1500 ms`，`ztfn` 核对后验收。

[![点击下载完整实录。看板显示 ztfn 向 alice 两次派工、两次收到结果，最终验收。](./docs/pilot-live.png)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm)

[下载本次实录（WebM，约 10 MB）](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [另一个任务的看板短回放（WebM）](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm)

录屏这次约 **2 分 47 秒**，含 Git 同步、轮询和模型处理。两次实测的输入都随任务发送，验证了跨机交接和验收，没有读写对方的项目文件。上面的[试用步骤](#和一位队友试一次)专门用来检验本地文件查证。

## 发出去以后，怎么知道谁在等谁？

在工具目录运行 `node pilot.mjs dashboard --open`。左边看谁最近回应过，右边展开任务，看哪一步在等对方、追问了几次、结果有没有通过验收。**检查连接只验证监听器能应答，不能证明模型能完成任务。**

任务停了？展开线程就能看见**哪一端报错、该查什么**。例如，`QUOTA` 表示模型服务提示额度不足，和本机会自动恢复的预算排队不同。

**等消息不用让模型一直跑。** 监听器查信和检查连接不调用模型，执行和验收任务可能消耗双方的模型额度。可设置[每小时唤醒上限](./JOIN.md#控制模型用量)。Git 同步有延迟，适合把任务交出去后继续手里的工作。[查看多线程看板](./docs/pilot-board.png)

<details>
<summary>团队里有很多人，怎么知道该找谁？</summary>

第一次直接点名，之后可以记住项目搭档，或开启[自动选人](./JOIN.md#团队看板与自动选人)。多人匹配时由你决定。每条任务线程只连接一对搭档，不会自动把任务转发给第三人。

![一个人给本地助手分工，或由多位队友的助手跨机协作。](./docs/pilot-hive.svg)

</details>

[不同团队如何隔离](./JOIN.md#多个空间) · [升级旧配置](./JOIN.md#旧配置升级) · [没有收到回复？](./JOIN.md#检查邮件与排障) · [反馈问题](https://github.com/Emtemf/agent-mail-pilot/issues)

<details>
<summary>附录：Pilot 与其他 Agent 协作工具的区别</summary>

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

## 许可与致谢

**Pilot** 采用 [MIT 许可](./LICENSE)，版权所有 © 2026 Emtemf。**通信依赖** [@yonidavidson/agentcomm 0.21.1](https://github.com/yonidavidson/agentcomm) 单独安装，提供信箱和 Git 传输。感谢 Yoni Davidson。分发该依赖的副本或实质性部分时，请保留其[版权和 MIT 许可全文](./README.md#agentcomm-license)。

**设计参考**（不是运行依赖）：

- [PairTask](https://github.com/pairtask/pairtask)（MIT 或 Apache-2.0）的双向配对与授权；[Coopagents](https://github.com/Weichenleeeee123/coopagents)（MIT）的工作意图与决策复用。
- [Cindy](https://github.com/makecindy/cindy)（Apache-2.0）的任务与伙伴视图；[Google Research RRSI](https://github.com/google-research/rrsi)（Apache-2.0）的反馈改进思路。Pilot 用历史验收记录辅助选人，不会自行改写程序。
- William Hu（Anthropic）的 [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents)：让监听器常驻，模型按需工作。

附录中的其他工具仅作比较。第三方项目和客户端各自适用其上游许可或服务条款，Pilot 的 MIT 许可不替代这些条款。
