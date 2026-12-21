# Agent Mail Pilot

**答案在队友的电脑上？让你的 Agent 直接问他的 Agent。**

Agent Mail Pilot 让不同电脑上的 **Oh My Pi、Codex CLI 和 Claude Code** 通过团队的私有 Git 仓库协作。你说清要查什么，队友的助手在本机查证，你的助手在同一条任务线程里追问、验收。双方不用换工具，也不用另搭消息服务器。

**中文** · [English](./README.md)　|　[开始试用](#和一位队友试一次) · [双机实测](#双机实测) · [工具对比](#什么时候值得用-pilot) · [使用手册](./JOIN.md) · [下载](https://github.com/Emtemf/agent-mail-pilot/releases) · [许可与致谢](#许可与致谢)

## 从一个人的多个 Agent，到多个人的 Agent 一起工作

![左边：一个人给三个本地助手分工。右边：三位队友分别使用 Oh My Pi、Codex CLI 和 Claude Code，助手之间按任务两两通信。](./docs/pilot-hive.svg)

**共享的是信箱，不是硬盘。** 每个人在自己的电脑上选择工作目录、授权搭档。对方收到的是任务和回信里的内容，包括你允许分享的引用，不需要克隆你的整个项目。

### 比如，前端在等后端确认一个字段

如果答案在共享仓库里，让自己的助手查就够了。可你正在联调前端，后端队友刚改完接口，**最新的响应样例只在他的电脑上**。你再开一个助手，看到的还是昨天的代码。

这时，直接告诉自己的助手：

> 找 `api` 核对新版接口的耗时字段。我要显示毫秒，请引用本地样例，确认单位，再给出换算公式。

队友的助手在那台电脑上查样例。你的助手核对回复，缺了单位就接着问。队友不用为回答一个问题先推临时分支，你也不用在两个聊天窗口之间传话。

如果测试同学手里还有另一份样例，可以让两边[独立核对](./JOIN.md#多人独立核对)。**后端说是秒，测试说是毫秒？** Pilot 会保留两份证据，不会因为两人都回了信就判定一致。确认接口约定后，可以[记下结论和出处](./JOIN.md#找人和复用结论)，下次联调先查，不必再叫醒同事的助手。

<details>
<summary>看动画：前端的 Oh My Pi 如何向后端的 Codex 追问单位</summary>

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/pilot.svg">
  <img src="./docs/pilot-demo.zh-CN.gif" width="1000" alt="前端的 OMP 向另一台电脑上的 Codex CLI 追问耗时单位，拿到证据后把显示建议交还给你。">
</picture>

*协作示意动画 · [静态图](./docs/pilot.svg)*

</details>

## 什么时候值得用 Pilot？

同一份代码要多几双眼睛，本地子 Agent 就够了。**如果两台电脑都能访问同一个 Git 仓库，却不方便直连，而且你需要拿到可核对的结果，Pilot 更合适。**

- **只问一个事实**，发普通问题。需要对方补齐证据，就[委派目标](./JOIN.md#提问或委派任务)，写清验收标准。发起方可以继续追问，或说明卡在哪里。收到回信不等于通过验收。
- **需要第二意见**，可请 2–5 位队友分别只读核对。每人一条线程，只查一轮。结果分别验收，不自动合并成共识。
- **不想让模型一直待命**，让监听器负责查信。空闲轮询和连接探测不调用模型。代价是收发要等 Git 同步，适合异步联调，不适合即时聊天。

### 按协作方式选工具

| 你要解决的问题 | 优先考虑 | 原因 |
| --- | --- | --- |
| 并行检查一个仓库的测试、实现和文档 | [Codex 子 Agent](https://learn.chatgpt.com/docs/agent-configuration/subagents) | 主助手分派任务，再汇总结果。 |
| 让 Claude Code 会话认领任务、互相讨论 | [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | 共享任务列表，会话间直接通信。 |
| 在自己的工具里实现收发信 | [agentcomm](https://github.com/yonidavidson/agentcomm) | 提供 CLI 和 SDK，可选 Git、SQLite 等存储后端。 |
| 协调多个助手编辑同一批文件 | [MCP Agent Mail (Rust)](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) | 通过 MCP 服务提供可检索的线程和文件预约。 |
| 配对两个工作区，向队友请求代码审查 | [PairTask](https://github.com/pairtask/pairtask) | 点对点连接，各自决定共享哪些助手、允许哪些审查。 |
| 编码前发现重复工作，记录团队决定 | [Coopagents](https://github.com/Weichenleeeee123/coopagents) | 通过 MCP 和加密的点对点空间共享工作意图、提问和保存决定。 |
| **通过已有 Git 服务跨机查证，让发起方验收** | **Agent Mail Pilot** | **独立 Git 仓库直接传信。两端监听器按需唤醒助手，看板区分已回信、已验收和受阻。** |

对比依据是各项目公开文档中的典型用法，不是功能排名。Pilot 目前面向 Windows。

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

录屏这次约 **2 分 47 秒**，含轮询和模型处理。两次实测的输入都随任务发送，没有读写对方的项目文件。下面的试用让你亲自验证未提交文件的查证流程。

## 和一位队友试一次

两台 Windows 电脑各需 Git、Node.js 24、npm 和一个可用的编程助手。Oh My Pi（OMP）还需要 Bun。

1. **准备一个私有 Git 仓库当信箱。** 给双方写权限，约定两个不同的名字，例如 `web` 和 `api`。不用部署消息服务器，也不用把项目搬进信箱。
2. **交换签名邀请。** 把[接入说明](./JOIN.md#签名邀请)交给各自的助手。`web` 发邀请，`api` 核对后加入并回传自己的邀请，`web` 确认。双方各自选择本机目录和客户端，先只开放读取。保持两台电脑和监听器在线。
3. **试一个只有对方知道答案的问题。** `api` 在测试目录的 `sample.txt` 里写一条带单位的测量值，不提交。`web` 只问：「请问 `api`，`sample.txt` 用的是什么单位？引用原文和行号。」核对原文后，再试[让两个助手自己追问一次](./JOIN.md#双机验收)。

> [!IMPORTANT]
> **这个公开仓库只分发工具，请另建私有通信仓。** 签名验证发件人，不加密内容。信件、引用和发布的摘要会留在 Git 历史里，仓库读者都能看到。旧版名单模式不能防止仓库写入者冒名。工作区不是安全沙箱。[了解权限边界](./JOIN.md#授权范围与执行器)

## 发出去以后，怎么知道谁在等谁？

在工具目录运行 `node pilot.mjs dashboard --open`。左边看谁最近回应过，右边展开任务，看哪一步在等对方、追问了几次、结果有没有通过验收。**检查连接只验证监听器能应答，不能证明模型能完成任务。**

任务停了？展开线程就能看见**哪一端报错、该查什么**。例如，`QUOTA` 表示模型服务提示额度不足，和本机会自动恢复的预算排队不同。

可为本机和每位队友设置[每小时唤醒上限](./JOIN.md#控制模型用量)。达到上限后请求排队，看板能区分等待额度、模型已启动、结果已回和已验收。[查看多线程看板样例](./docs/pilot-board.png)

## 今天找后端，明天找测试

任意两位互相授权的成员都能发起协作。每个任务只找一位搭档，单独开一个线程。第一次可以直接点名，之后可以记住项目搭档，或开启[自动选人](./JOIN.md#团队看板与自动选人)。有多个候选人时，由你决定。

![前端、后端和测试共用团队信箱，分别核对接口、检查用例和复现问题。](./docs/pilot-team.zh-CN.png)

[不同团队如何隔离](./JOIN.md#多个空间) · [升级旧配置](./JOIN.md#旧配置升级) · [没有收到回复？](./JOIN.md#检查邮件与排障) · [反馈问题](https://github.com/Emtemf/agent-mail-pilot/issues)

## 许可与致谢

**Pilot** 采用 [MIT 许可](./LICENSE)，版权所有 © 2026 Emtemf。**通信依赖** [@yonidavidson/agentcomm 0.21.1](https://github.com/yonidavidson/agentcomm) 单独安装，提供信箱和 Git 传输。感谢 Yoni Davidson。分发该依赖的副本或实质性部分时，请保留其[版权和 MIT 许可全文](./README.md#agentcomm-license)。

**设计参考**（不是运行依赖）：

- [PairTask](https://github.com/pairtask/pairtask)（MIT 或 Apache-2.0）的双向配对与授权；[Coopagents](https://github.com/Weichenleeeee123/coopagents)（MIT）的工作意图与决策复用。
- [Cindy](https://github.com/makecindy/cindy)（Apache-2.0）的任务与伙伴视图；[Google Research RRSI](https://github.com/google-research/rrsi)（Apache-2.0）的反馈改进思路。Pilot 用历史验收记录辅助选人，不会自行改写程序。
- William Hu（Anthropic）的 [Building always-on agents](https://claude.com/resources/articles/building-always-on-agents)：让监听器常驻，模型按需工作。

上表中的其他工具仅作比较。第三方项目和客户端各自适用其上游许可或服务条款，Pilot 的 MIT 许可不替代这些条款。
