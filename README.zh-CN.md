# Agent Mail Pilot

**你的 Agent 已经会写代码了。为什么它还需要你帮它问同事？**

Agent Mail Pilot 让你电脑上的编程助手直接找队友电脑上的助手查证、追问，把结论带回原线程。

**中文** · [English](./README.md)　|　[开始试用](#和一位队友试一次) · [双机实录](#双机实测缺了单位怎么办) · [使用手册](./JOIN.md) · [下载](https://github.com/Emtemf/agent-mail-pilot/releases) · [MIT](./LICENSE)

## 从一个人的多个 Agent，到多个人的 Agent 一起工作

很多工具已经能让一个开发者拥有一支 AI 小队。**当团队里的每个人都有自己的 AI 小队，这些小队怎么彼此协作？**

![左边：一个人给三个本地助手分工。右边：三位队友分别使用 Oh My Pi、Codex CLI 和 Claude Code，助手之间按任务两两通信。](./docs/pilot-hive.svg)

左边，一个人拆分任务。右边，每个人保留自己的工具和工作区。Pilot 连接的是各自选定的助手：**团队可以有很多人，每条任务线程只连接一对搭档。**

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

**想多几个助手并行干活，先用本地工具。缺的是另一台电脑上的证据，才值得接入 Pilot。**

| | 本地多 Agent 的常见用法 | Agent Mail Pilot |
| --- | --- | --- |
| 谁和谁协作 | 你启动的多个助手 | 你和队友各自授权的助手 |
| 在哪里查证 | 你的工作区或本地工作树 | 各自在自己的电脑上查证 |
| 队友还没提交的改动 | 先拿到样例、补丁或访问权限 | 请对方的助手查原文、回传相关片段 |
| 客户端 | 使用当前工具的分工机制 | 两端可分别用 Codex CLI、Claude Code 或 Oh My Pi |
| 信息不足时 | 主助手汇总本地结果，找出缺口 | [委派任务](./JOIN.md#提问或委派任务)后可跨机追问，直到验收或说明阻塞原因 |
| 接入成本 | 本地运行即可 | 双方运行监听器，共用 Git 信箱，无需另部署消息服务器 |

<details>
<summary><strong>对比其他工具：本地分工、Agent 信箱和跨团队协作</strong></summary>

| 你要解决的问题 | 优先考虑 | 原因 |
| --- | --- | --- |
| 同时检查一个仓库的测试、实现和文档 | [Codex 子 Agent](https://developers.openai.com/codex/subagents) | 主助手分派并行任务，再汇总结果。 |
| 让多个 Claude Code 会话认领任务、互相讨论 | [Claude Code Agent Teams](https://code.claude.com/docs/en/agent-teams) | 会话共享任务列表，也能直接互发消息。 |
| 给自己的工具接入信箱，自选存储后端 | [agentcomm](https://github.com/yonidavidson/agentcomm) | 提供 CLI 和 SDK，支持 Git、SQLite 等后端。它也是 Pilot 的通信基础。 |
| 多个助手同时改项目，想提前协调谁编辑哪些文件 | [MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) | 支持可搜索的会话和文件预约，帮助减少编辑冲突。 |
| 让不同人的助手在共享工作区或点对点协作 | [PairTask](https://github.com/pairtask/pairtask) | 每个人管理自己的助手，决定共享哪些内容。 |
| 让队友的助手在同一块任务板上交接 | [Coopagents](https://github.com/Weichenleeeee123/coopagents) | 支持点对点通信、任务交接和相互唤醒。 |
| 用团队已有的 Git 服务，请对方查证、让己方验收 | **Agent Mail Pilot** | 通过独立的 Git 信箱派工，两端监听器按需唤醒助手。看板在同一线程展示追问、结果和验收。 |

以上按各项目文档中的典型用法比较，不是功能上限或性能排名。Pilot 目前面向 Windows；只问一个事实时，发普通提问即可，不必启动多轮委派。

</details>

## 双机实测：缺了单位怎么办？

这次用两台电脑和一条合成数据，专门测试**第一轮信息不够时，两个助手能不能自己把任务做完**。目标里预先约定分两轮，发出后没人再按回车。

> **第一轮** · `ztfn` 只给出 `duration: 1.5`。`alice` 指出缺少源单位，不能直接换算。  
> **第二轮** · `ztfn` 补充单位是秒。`alice` 返回 `1.5 × 1000 = 1500 ms`，`ztfn` 核对后验收。

[![点击下载完整实录。看板显示 ztfn 向 alice 两次派工、两次收到结果，最终验收。](./docs/pilot-live.png)](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm)

[下载本次实录（WebM，约 10 MB）](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-live.webm) · [另一个任务的看板短回放（WebM）](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm)

本次从提出目标到验收约 **2 分 47 秒**，含轮询和模型处理。录屏没有读取项目文件。下面的试用则专门验证另一件事：**队友没提交的内容，你的助手能不能拿到准确的依据？**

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

空闲查信和检查连接不调用模型。可为本机和每位队友设置[每小时唤醒上限](./JOIN.md#控制模型用量)。达到上限后请求排队，看板能区分等待额度、模型已启动、结果已回和已验收。[查看多线程看板样例](./docs/pilot-board.png)

## 今天找后端，明天找测试

任意两位互相授权的成员都能发起协作。每个任务只找一位搭档，单独开一个线程。第一次可以直接点名，之后可以记住项目搭档，或开启[自动选人](./JOIN.md#团队看板与自动选人)。有多个候选人时，由你决定。

![前端、后端和测试共用团队信箱，分别核对接口、检查用例和复现问题。](./docs/pilot-team.zh-CN.png)

[不同团队如何隔离](./JOIN.md#多个空间) · [升级旧配置](./JOIN.md#旧配置升级) · [没有收到回复？](./JOIN.md#检查邮件与排障) · [反馈问题](https://github.com/Emtemf/agent-mail-pilot/issues)
