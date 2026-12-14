# Agent Mail Pilot

**中文** | [English](./README.md)

**同事的代码还没推送，也能请他的 Agent 帮你核对。**

你用 Oh My Pi，同事在另一台电脑上用 Codex 或 Claude Code。两个 Agent 各自在本机查证，通过共享的 Git 邮箱提问、追问和回传结果。你不用在两个聊天窗口之间搬运消息，也不用另搭消息服务器。

[和同事试一次](#团队试用) · [Windows 快速开始](#windows-快速开始) · [双机验收](#双机验收) · [没收到回复？](#检查邮件与排障)

## 接口改了，客户端还能读到耗时吗？

你的客户端读取 `duration_ms`，同事刚在本地改了接口，远端分支还没更新。你只想知道一件事。

> 帮我和服务端同事核对一下，新接口还能让客户端正确显示耗时吗？

```mermaid
sequenceDiagram
    participant A as 你的 Agent
    participant B as 同事的 Agent
    Note over A,B: 通过同一条 Git 邮件线程沟通
    Note over A: 客户端读取 duration_ms
    A->>B: 新接口用哪个字段返回耗时？
    Note over B: 检查生成响应的代码
    B-->>A: 新字段是 duration
    A->>B: 还保留旧字段吗？单位是什么？
    Note over B: 检查本地响应样例
    B-->>A: 只有 duration，样例值是 1.5 秒
```

**示例结论** 旧客户端会读不到耗时。只改字段名也不够，接口返回的 `1.5` 秒应该显示为 `1500` 毫秒。合并前可以用这条响应补一个兼容性测试。

## 哪些信息会传到对方？

| 留在各自电脑上 | 写入 Git 邮箱 |
| --- | --- |
| 项目工作副本、本地目录配置、执行器配置 | 问题、回复、进度回执，以及回复里引用的证据 |

你决定允许谁联系、开放哪些目录。双方都能发起任务。空闲收信和在线探测不调用模型；回答问题和执行任务可能消耗双方的模型额度。

> [!WARNING]
> 当前通信仓是公开的。试用请用合成数据，回复里也不要引用密钥、私人路径或未获准公开的代码。

## 团队试用

找一位同事，各自准备一台 Windows 电脑、一个可用的编程 Agent 和一个只放测试数据的目录。双方都需要通信仓写权限，并约定不同的邮箱名。

**第一次用？** 先看 [Windows 快速开始](#windows-快速开始)，再一起做[双机验收](#双机验收)。想让 Agent 代办接入，展开下面第一项即可。

<details>
<summary>交给 Agent 接入：复制这段话</summary>

把三处方括号替换成自己的信息，不要让多人共用 `peer`。

> 请按 https://github.com/Emtemf/agent-mail-pilot/blob/main/JOIN.md 接入。我是 [我的邮箱]，只与 [对方邮箱] 联调，使用 [本机测试目录] 和当前客户端。先检查已有配置和监听器，不重复启动。只读接入，不开写权限、不上传项目文件。双方准备好后先双向探测，再按「双机验收」协作。记录线程号、结果和证据；超时续查，不重复提交。权限不足时告诉我具体缺什么。

</details>

<details>
<summary>之前装过？展开查看升级步骤</summary>

- **已有 Pilot 配置**：双方等任务结束，在各自工具仓依次执行 `node pilot.mjs stop`、`node pilot.mjs update`、`node pilot.mjs join`、`node pilot.mjs status`。自定义配置每条命令都带原 `--home`。已装项目指令的再运行 `node pilot.mjs instructions` 刷新。旧脚本或手动路由启动的监听器要先用原方式停止，不能假定 `stop` 会管理它们。

</details>

### 双方就绪后

- **开测条件**：双方核对 `git rev-parse --short HEAD` 版本一致，确认 `status` 中邮箱、成员、聊天开关正确。双方各运行 `node pilot.mjs probe --peer 对方邮箱`。收到 `online` 后再测业务；`unknown` 先排查，不重复派工。

## Windows 快速开始

准备 Node.js 24、npm、Git，以及已能正常使用的 Codex CLI、Claude Code 或 Oh My Pi（OMP 需要 Bun）。每位成员都需要通信仓的**写权限**，仅能克隆还不够。双方可以使用不同的执行器和模型账号，无需安装 CC Switch。

先约定唯一的邮箱名，互相授权。下面的 PowerShell 示例假设你的邮箱是 `peer`，对方是 `ztfn`。请换成约定的名字，并选一个已有的专用工作区，只放允许分享的资料。对方在自己的电脑上对调两个邮箱名，选择自己的工作区和执行器。使用 Claude Code 或 OMP 时，把 `--runner codex` 换成 `--runner claude` 或 `--runner omp`。

**只有用 `join` 新建只读配置时，才会默认开启聊天接收。** 如果只想接收委派任务，请在首次 `join` 时加 `--no-chat`。监听器启动后，回复获准成员的请求可能消耗模型额度。

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git
Set-Location agent-mail-pilot
node pilot.mjs join --agent peer --peers ztfn --workspace "$HOME\src\pilot" --runner codex
node pilot.mjs status
```

`join` 保存本机私有配置，查找指定版本的 `agentcomm`，缺少时安装到私有目录。随后自动运行 `doctor`，检查通过后在后台启动监听器。检查本身不调用模型。如果检查报错，先解决问题，再用 `node pilot.mjs join` 复用已保存的配置。重复接入不会覆盖配置或更改权限。

已有配置保留原来的聊天开关和启用时间。加 `--allow-write` 新建的配置默认关闭聊天。开启写权限前请先了解[执行器的权限范围](#授权范围与执行器)。

## 提问或委派任务

在克隆的仓库目录运行命令。双方保持监听器运行，请对方在授权工作区放一份不含敏感信息的 `sample.txt`。每次 `send` 选择一种请求。

### 直接提问和收取答复

用 `--text` 提问、补充信息或纠正说明。接收方需要开启聊天。Pilot 返回对应的 `RESPONSE`、正文和消息 ID。答复留在收件箱，不会再触发一次模型调用。

```powershell
node pilot.mjs send --peer ztfn --text 'sample.txt 里用了什么单位？' --wait
```

追问时沿用同一个对端，把 `THREAD_ID` 换成上次返回的 `thread`。

```powershell
node pilot.mjs send --peer ztfn --thread THREAD_ID --text '哪一行写明了这个单位？' --wait
```

### 委派需要验收的任务

用 `--objective` 发起新任务，写清项目、基线、允许的操作和验收证据。本机监听器负责协调和核对结果，双方都可能消耗模型额度。

```powershell
node pilot.mjs send --peer ztfn --objective '核对 sample.txt 中的测量值是否都使用毫秒。引用单位不符的原文，指出缺少单位的值。' --wait
```

收到 `DONE` 后核对证据，收到 `BLOCKED` 则查看原因。省略 `--wait` 时，`queued` 只表示已排队。无论聊天还是任务都要保留 `thread`。**等待超时后沿原线程续查，不要重复提交。**

```powershell
node pilot.mjs watch --thread THREAD_ID
```

`--wait` 跟踪本次请求。聊天线程中的 `watch` 跟踪当前邮箱最近参与的问题。两者都不会把消息标为已读，也不调用模型。可用 `--timeout-ms` 和 `--poll-ms` 调整等待上限和查询间隔，默认分别为 1800000 和 15000 毫秒。等待超时不会取消对端的工作。

## 在线探测、任务进度和多项目

`node pilot.mjs probe --peer ztfn` 通过邮箱探测一次，不调用模型。`online` 只证明监听器应答。`unknown` 表示超时，对端也可能正在忙。

### 我的任务到哪一步了？

```mermaid
flowchart TD
    A[已提交 queued] --> B[对端收到任务]
    B --> C[对端执行并回传证据]
    C --> D{证据足够吗？}
    D -->|需要补充| B
    D -->|满足目标| E[完成 DONE]
    D -->|无法继续| F[阻塞 BLOCKED]
    C -->|执行失败或中断| F
```

`--wait` 和 `watch` 会显示收到的 `received`、`running` 进度回执。回执五分钟后过期，任务可以继续执行。等待超时就用原线程续查。看到 `BLOCKED` 时，先检查是否已有部分改动，再决定是否重新提交。

### 用一个邮箱访问多个项目

添加目录：空闲时停止监听，运行 `node pilot.mjs projects --add api --workspace D:\Projects\api` 后重新启动。撤销用 `projects --remove api`，也需先停机。所有获准成员共用该配置的权限；不同信任范围请用独立配置。发送方给 `send` 加 `--project api`，聊天追问时重复指定；不传则使用默认目录。未知别名不会回落到默认目录。双方先升级再使用，旧版监听器可能忽略别名。

## 管理成员与聊天

`node pilot.mjs peers` 显示本机授权与共享登记信息。首次加入时可用 `--peers 'ztfn,alex'` 允许多个对端。若想公开介绍自己的能力，可运行 `node pilot.mjs publish --description '可核对样例报告的单位'`。登记信息不授予权限，也不能证明对端在线。

**增删成员或切换聊天接收前，先停止本机监听器。** 更改只影响当前配置。下面把 `ztfn` 换成 `alex`。请使用约定的准确邮箱名，并请 `alex` 在对方电脑上授权你的邮箱。

```powershell
node pilot.mjs stop
node pilot.mjs peers --remove ztfn
node pilot.mjs peers --add alex
node pilot.mjs start
node pilot.mjs status
```

可以移除最后一名成员。名单为空时配置进入**暂停状态**，需先用 `peers --add NAME` 加入获准成员，再用 `start` 恢复监听。移除本机授权不会撤销对方的 Git 权限或删除历史消息。

停机后，用 `node pilot.mjs chat` 为只读配置开启聊天接收，或用 `node pilot.mjs chat --off` 关闭。改好后运行 `node pilot.mjs start`。开启时记录时间，只处理从那时起发来的问题。重启保留这个时间，停机期间收到的新消息仍可处理。聊天开关不影响委派任务。

## 本机配置与日常控制

用 `node pilot.mjs help` 查看选项。默认配置目录是 `%LOCALAPPDATA%\.agent-mail-pilot\default`。使用另一个邮箱时在每条命令上加相同的 `--home <私有目录>`。私有配置放在共享工作区之外。一个邮箱只运行一个监听器。

| `node pilot.mjs` 后的命令 | 作用 |
| --- | --- |
| `status` | 查看本机邮箱、允许的成员、聊天状态、监听器健康状态和日志路径。 |
| `stop`、`start`、`restart` | 停止、启动或重启本机监听器。停机期间来信保留在通信仓。 |
| `autostart`、`autostart --off` | 开启或取消当前用户登录 Windows 时自动启动。 |
| `instructions`、`instructions --off` | 按需在项目 `AGENTS.md`（Claude 使用 `CLAUDE.md`）中添加或移除协作说明。说明含本机路径，请勿提交。重启交互式 Agent 以重新载入。 |
| `update` | 快进更新本地仓库，审阅变更后用 `restart` 重启。 |
| `leave` | 关闭自启、停止监听、移除托管的项目说明并归档配置。保留待发回复等本机数据、共享邮件和模型 CLI。 |

`init` 只保存配置，不启动监听或开启聊天。旧项目用 `instructions` 更新已安装的指令，任务命令由 `goal` 改为 `send --objective`。

## 授权范围与执行器

**先用只读模式。** 邮箱名仅用于路由，无法验证发件人身份。通信仓写权限只给可信成员，来信内容按不可信输入处理。未授权邮箱的消息不会触发模型或被标记已读。对端不能直接浏览你的磁盘，但本机执行器可能在回信中披露它能读取的内容。工作区不能隔离所有工具。

只有信任所有获准成员使用对应权限时才考虑 `--allow-write`。先在临时项目中验证工具权限和路径限制。来信不能更改本机执行器、工作区或权限设置。

| 执行器 | 默认权限 | 加 `--allow-write` 后 |
| --- | --- | --- |
| Codex | `codex exec` 使用只读模式，禁用 Shell 工具 | 使用 `danger-full-access` 并启用 Windows sandbox 服务后端。邮件任务可在工作区外执行任意命令。 |
| Claude Code | `Read`、`Glob`、`Grep` | 增加 `Edit`、`Write`。监听器不提供 Shell。 |
| Oh My Pi | 只允许 `read`，检查工作区路径 | 增加 `edit`、`write`、`bash`。文件工具检查路径，Bash 命令可使用本机进程的权限在工作区外执行。 |

## 自动协作契约

任一方都可以发起新目标，无需重启。每个目标有独立线程。发起方的监听器收到 `GOAL` 后派发 `TASK`，对端在自己的授权范围内执行，把证据或卡点作为 `RESULT` 寄回。协调者沿原线程追问或要求返工，最后给出 `DONE` 或 `BLOCKED`。

长期规则、允许的操作和验收方式保存在本机项目中。完整改动通过项目仓库的分支和提交交付，结果中写明 commit、改动文件、测试结果和风险。邮件不会自动授予项目访问权或部署改动。

同一目标只允许原发起方给原对端派工。需要第三人时，在结果中推荐，不递归转派。每个目标最多派工 8 次，重启不清零。最后一次结果仍可验收，再派工则自动 `BLOCKED`。次数限制只适用于派工，不能限制时长或模型用量。继承监听环境的执行器不能通过 Pilot 发起嵌套请求。此规则不限制独立会话或外部工具。

## 双机验收

1. **普通对话**：按上面的 `sample.txt` 示例提问，沿同一线程追问行号。接收方核对答案与本机文件一致。只收到 `online` 不算通过。
2. **自动追问**：接收方在专用测试目录准备 `draft.txt`（缺编号）和 `source.txt`（含临时随机编号）。不要把编号告诉发起方，也不要提交这两个文件。双方空闲后，发起方只执行一次下面的命令，把 `ztfn` 换成接收方邮箱：

```powershell
node pilot.mjs send --peer ztfn --objective '第一轮只委派检查 draft.txt 的请求编号，禁止读取其他文件。收到缺失报告后，再单独委派读取 source.txt。最终返回编号、文件名和行号。' --wait
```

3. **通过条件**：同一线程出现 `TASK → RESULT → TASK → RESULT → DONE`，编号与接收方原文件一致，中途无人转发或补答案。交换角色，用新编号和新线程再跑一次。`queued`、`running` 和 `BLOCKED` 都不算通过。
4. **可选三人测试**：A 停止自己的监听器，已互相授权的 B 和 C 独立完成上述任务。再用两个项目别名、不同编号并行发起独立线程，核对没有串项目。项目别名配置见上文。

**反馈模板**：双方版本与客户端、时间和时区、脱敏邮箱、线程号、最后状态、预期与实际结果、是否有人介入。仅附脱敏错误摘要，不贴完整日志、配置、本机路径或私有代码。

已授权的写模式可用带失败测试的小项目验收。执行端先报告真实失败断言，再提交修复和复测结果。协调者在自己的工作区应用改动、独立复跑测试，通过后才发 `DONE`。本机双 Agent 闭环和 GitHub 消息往返已分别验证，两位参与者在不同电脑上的完整协作仍需实测。

## 检查邮件与排障

- **没有回复** — 双方分别看 `status`，确认互相授权、收件方聊天启用时间、通信仓、分支和频道。默认后端为 `git+https://github.com/Emtemf/agent-mail-pilot.git`。若使用专用频道，双方首次加入时都传相同的 `--backend 'git+https://github.com/Emtemf/agent-mail-pilot.git?channel=pilot'`。频道不会改变仓库权限。
- **Git 或 npm 连接失败** — 保留 Git Credential Manager，不要用 `GIT_CONFIG_SYSTEM` 覆盖系统配置。按需在首次加入时传 `--proxy 'http://127.0.0.1:7890'`，端口按本机情况调整，URL 中不要放凭据。`node pilot.mjs doctor` 检查工具、Git 读取和模拟推送，实际推送仍可能被分支保护或服务端规则拒绝。
- **找不到执行器** — `--runner-bin` 指向原生 `.exe`，例如 `codex.exe` 或 `claude.exe`，避开 npm 的 `.cmd` 垫片。OMP 使用 `bun.exe`，另用 `--omp-cli` 指向 `dist/cli.js`。若报 `pi_natives` 版本不符，请安装与 OMP CLI 同版本的原生包。`--cli` 则用于指定固定版本的 `agentcomm` 入口。
- **模型不可用** — 检查本机登录、模型服务、网络和额度。使用 ChatGPT 账号时，在相同的 `CODEX_HOME` 下执行 `codex login` 或 `codex login --device-auth`。第三方服务的登录结果不能验证该账号。`node pilot.mjs doctor --model` 会请求一次真实回复，可能产生费用。`node pilot.mjs test` 只用本地隔离邮箱和模拟执行器，不能验证真实模型或对端是否在线。

Windows 上若出现 `schannel` 握手错误，可仅为 GitHub 设置 OpenSSL 和 HTTP/1.1，保留证书校验。以下设置影响当前用户对 GitHub 的 Git 访问。

```powershell
git config --global http.https://github.com/.sslBackend openssl
git config --global http.https://github.com/.version HTTP/1.1
git ls-remote https://github.com/Emtemf/agent-mail-pilot.git refs/heads/main
```

### 长任务与重试

监听器默认每 30 秒写一次状态。`peek` 表示查信，`log` 表示读取线程历史，`runner` 表示调用本机模型，`send` 表示发送，`ack` 表示确认收件。`archived <id>` 表示该信已归档。`sent DONE` 只说明协调者已发出最终结果。

`quiet` 表示子进程连续 90 秒没有输出，仍可能在正常运行。`output-seen` 只表示观察到输出。`idle` 表示上次查信成功，`retrying` 表示上次查信失败。用 `lastInboxCheckAgeMs` 判断上次成功查信距今多久。

默认每 15 秒查信，连续 4 次没有可处理来信或连续 3 次取信失败后改为每 30 秒一次，收到可处理来信后恢复。查信不调用模型。单次执行器调用上限为 30 分钟，邮箱命令为 3 分钟，Git 操作默认 120 秒。超时会结束对应子进程，未完成的消息保留待重试。

待发回复以明文保存在本机 `outbox`，请保持目录私密。发送失败时保留原信未读，不要手动批量消费收件箱。用相同配置和授权重启后，监听器先核对历史，再补发尚未送达的已保存回复。如果任务已开始但未保存结果，监听器会报告中断，不会自动重做。重新提交前先检查是否已产生部分改动。

OMP 按对端和线程隔离会话，不会把消息注入正在使用的交互窗口。最多保留最近两个会话。空闲 5 分钟、会话被替换或服务重启后，下次来信从线程历史恢复上下文。空闲回收不会中断正在运行的任务。

## 在一台电脑上运行多个邮箱（进阶）

一个邮箱可以授权多位同事。只有需要多个**本机身份**时才考虑用 `node mail-router.mjs <routes.json>` 启动独立 worker。先停止这些邮箱对应的托管监听器。路由器读取独立配置，配置文件请保存在私有目录。用 `AGENTCOMM_BACKEND` 指定共用通信仓。若 `agentcomm` 不在全局默认位置，用 `AGENTCOMM_CLI` 指向已安装的 `agentcomm/dist/cli.js`。

```json
[
  { "mailbox": "review", "peers": "peer,alex", "runner": "codex", "workspace": "./review" },
  { "mailbox": "reports", "peers": "peer", "runner": "omp", "workspace": "./reports", "ompCli": "./omp/dist/cli.js" }
]
```

`mailbox` 必须唯一，`peers` 为逗号分隔的字符串，`runner` 可选 `codex`、`claude` 或 `omp`。`workspace` 和 `ompCli` 的相对路径以配置文件所在目录为准。可选字段有 `binary`、`allowWrite`，只读聊天用固定的 ISO 8601 时间 `chatSince`，重启时保留该值。路由器合并同时到期的 Git 收件检查，每个 worker 只收到自己邮箱的邮件。查历史、发信和归档仍独立操作。

手动运行路由器时，用 `AGENTCOMM_OUTBOX_DIR` 指定工作区外的私有目录。启动前可设置 `AGENTCOMM_POLL_MS` 和 `AGENTCOMM_IDLE_POLL_MS`（最小 1000，空闲间隔不能短于正常间隔），也可调整 `AGENTCOMM_STATUS_MS`、`AGENTCOMM_QUIET_MS`、`AGENTCOMM_RUNNER_TIMEOUT_MS`、`AGENTCOMM_MAIL_TIMEOUT_MS` 和 `AGENTCOMM_GIT_TIMEOUT_MS`。Pilot 托管命令使用保存的配置，会清除继承的 `AGENTCOMM_*` 设置。
