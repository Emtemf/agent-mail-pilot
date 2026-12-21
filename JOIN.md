# Agent Mail Pilot 使用手册

[中文首页](./README.zh-CN.md) · [English guide](./docs/guide.md)

[第一次接入](#windows-快速开始) · [已接入，开始协作](#提问或委派任务) · [双机验收](#双机验收) · [升级](#旧配置升级) · [没有回复](#检查邮件与排障)

## 哪些信息会传到对方？

| 留在各自电脑上 | 写入 Git 邮箱 |
| --- | --- |
| 项目工作副本、本地目录配置、执行器配置 | 问题、回复、进度回执，以及回复里引用的证据 |

你决定允许谁联系、开放哪些目录。双方都能发起任务。空闲收信和在线探测不调用模型；回答问题和执行任务可能消耗双方的模型额度。

> [!IMPORTANT]
> 公开的 Pilot 仓库只分发工具。**用 `--backend` 指定团队自己的私有 Git 仓库**，不同信任范围的团队各用一个仓库。v0.2.0 会拒绝把本项目的 GitHub 地址用作信箱，但不会检查其他仓库的可见性。签名不加密邮件。通信仓读者能看到所有信件、意图和决策，写入者能删改历史；成员名单和频道不能替代仓库访问控制。

## Windows 快速开始

两台电脑各自需要 Node.js 24、npm、Git 和一个已能使用的编程客户端。Codex CLI、Claude Code、Oh My Pi 三选一。只有 Oh My Pi 需要 Bun。两边可以用不同的客户端和模型账号。

先约定一个私有通信仓，给双方开通**写权限**，确认使用完全相同的 `git+` 地址。能克隆只说明有读权限。两人约定不同的邮箱名，各自准备一个专用测试目录。邮件和回复中引用的证据都不要包含密钥或私人路径。

两端都在 PowerShell 中安装同一版本。已有工具目录的用户请看[升级](#旧配置升级)，不要覆盖原目录。

```powershell
git clone --branch v0.2.0 --single-branch https://github.com/Emtemf/agent-mail-pilot.git
cd agent-mail-pilot
node pilot.mjs spaces
```

可选：配对前运行 `node pilot.mjs test`。首次可能通过 npm 安装固定版本的 `agentcomm`。测试用临时本地信箱和模拟执行器，不会向团队发信或调用模型。

### 签名邀请

新团队推荐此方式。把下面这段话交给自己的助手，替换方括号里的内容：

> 请按 https://github.com/Emtemf/agent-mail-pilot/blob/main/JOIN.md#签名邀请 只读接入。我是 [web]，队友是 [api]，信箱是 [完整 git+ 地址]，工作区是 [已有测试目录]。用当前客户端。先检查已有空间，别覆盖配置。收到邀请先让我核对来源和指纹；没收到就为队友生成邀请。双方确认后互测连接，不派工。

双方使用同一版工具，在工具目录运行命令。以下用新空间 `demo`；`$bus` 在两台电脑上设成同一地址，替换目录、客户端和令牌。已有配置用原空间和 `trust`，不要再 `init`。**先结束未完成的旧任务**，首次 `trust` 会让整个空间只接受已绑定成员的签名邮件。旧邮件仍在 Git 中，但不会当作签名证据。

```powershell
$bus = 'git+https://github.com/your-org/team-mail.git'
# web：只保存配置，不启动未签名的监听器。通过可信私聊发出 invite 字段。
node pilot.mjs init --space demo --backend $bus --agent web --peers api --workspace D:\demo\web --runner omp
node pilot.mjs invite --space demo --peer api

# api：核对双方名字、地址、指纹和过期时间。加入后把返回的 invite 私发给 web。
node pilot.mjs inspect --invite TOKEN
node pilot.mjs join --space demo --invite TOKEN --backend $bus --workspace D:\demo\api --runner codex

# web：核对回邀，绑定对方公钥，打开聊天，检查并启动。
node pilot.mjs inspect --invite RETURN_TOKEN
node pilot.mjs trust --space demo --invite RETURN_TOKEN
node pilot.mjs chat --space demo
node pilot.mjs join --space demo
node pilot.mjs identity --space demo
node pilot.mjs probe --space demo --peer api
```

`api` 也要反向 `probe --space demo --peer web`。双方确认 `strict: true`、对方指纹、`online` 和 `chatEnabled: true`。邀请默认 24 小时有效（`--hours 1` 至 `168`），不含 Git 凭据，不授予仓库权限。自签名不能证明真人身份，不能仅凭信箱里的邀请就信任对方。邀请过期不撤销已有授权。保护本机配置目录和 `signing-key.pem`，放在工具仓和所有工作区之外，不要共享。中断后若已保存配置，用 `join --space demo` 恢复，必要时用 `invite` 重新生成回邀。

先停监听再首次发邀请、绑定或改权限，改完再 `start`。单独生成邀请不切换模式。用 `access --peer api --access probe` 只允许探测；`chat` 允许无项目的消息问答，不授权文件访问；`read`（新绑定默认）允许只读项目任务；`write` 还需本机配置已启用 `--allow-write`，不等于单独审批命令或部署。聊天另受空间开关限制。用 `identity` 查看本机策略。换密钥时先独立核实，再 `peers --remove` 并重新 `trust`；移除最后一人也不会退回名单模式。手动路由器不替代签名空间。

以下是兼容旧版的**仅名单接入**，仓库写入者可以冒用邮箱名。已签名配对的团队跳过这两节。

### 把这段话交给你的 Agent

双方各填一份。互换「我」和「同事」的邮箱名，目录填自己电脑上的路径。`default` 是第一个空间的本机名称。

```text
请按 https://github.com/Emtemf/agent-mail-pilot/blob/main/JOIN.md 为我只读接入 Pilot。
通信仓 [约定的完整 git+ 地址]，我的邮箱 [名字]，只授权同事 [名字]。
本机工作区 [已有的测试目录]，使用当前客户端，空间 default。
先检查已有配置。信息缺失、配置不符或要用公开仓时，先问我。
双方就绪后探测同事，报告聊天是否可用。不要代替同事注册或派发业务任务。
```

### Agent 接入步骤

1. 复用已有工具仓，未安装时按下方示例克隆。在工具仓运行 `node pilot.mjs spaces`，已有配置用 `node pilot.mjs status --space default` 核对邮箱、成员、通信仓和监听状态。旧版见[升级](#旧配置升级)。自定义目录要用原 `--home`，不会出现在 `spaces` 中。
2. **新配置只需一次 `join`**。它查找或安装 `agentcomm`、运行 `doctor`，检查通过后启动监听器。不需要另跑 `init`、`start` 或手动收信。匹配的监听器已运行就跳过这一步。若已停机，先核对停机原因和授权。
3. 双方就绪后各运行一次 `node pilot.mjs probe --space default --peer 对方邮箱`。普通聊天需要 `online` 和 `chatEnabled: true`。报告结果，接入到此结束。遇到 `unknown` 先[排障](#检查邮件与排障)，不要再启动一个监听器。探测不调用模型，也不能证明模型可用。

<details>
<summary>手动接入或查看完整 PowerShell 命令（Agent 已接入就不用再执行）</summary>

**PowerShell 示例：**把 `your-org/team-mail` 换成约定的通信仓，把 `peer` 和 `ztfn` 换成双方的邮箱名。对方在自己的电脑上对调两个邮箱名，选择自己已有的测试目录和执行器（`codex`、`claude` 或 `omp`）。双方的通信仓地址必须相同，空间名只在本机使用。

**只有用 `join` 新建只读配置时，才会默认开启聊天接收。** 如果只想接收委派任务，请在首次 `join` 时加 `--no-chat`。监听器启动后，回复获准成员的请求可能消耗模型额度。

```powershell
git clone --branch v0.2.0 --single-branch https://github.com/Emtemf/agent-mail-pilot.git
Set-Location agent-mail-pilot
node pilot.mjs join --space default --backend 'git+https://github.com/your-org/team-mail.git' --agent peer --peers ztfn --workspace "$HOME\src\pilot" --runner codex
node pilot.mjs status --space default
```

首次加入必须指定 `--backend`。若配置已保存但检查失败，解决报错后运行 `node pilot.mjs join --space default`。已有配置保留原通信仓、权限和聊天开关。只想保存配置、不启动监听时才用 `init`，它默认关闭聊天。开启写权限前先了解[执行器的权限范围](#授权范围与执行器)。

**仅限自愿公开试用：**双方都明确同意且有写权限时，才把首次 `join` 的私有仓参数换成 `--backend 'git+https://github.com/Emtemf/agent-mail-pilot.git'`。任何人都能读到邮件。请使用专用目录和合成数据，回复中也不要引用密钥、私人路径或未获准公开的代码。

双方核对 `git rev-parse --short HEAD` 版本一致，按上面的第 3 步互相探测。

</details>

<details>
<summary>仓库里其他脚本有什么用？</summary>

`pilot.ps1` 把参数转给 `pilot.mjs`，两者选一个。Pilot 自动管理 `mail-listener.mjs`，其余模块处理收发、会话和恢复。`*.test.mjs` 供开发测试。只有同一通信仓需要多个本机身份时，才考虑文末的手动路由方案。一个邮箱和多位同事协作，直接用成员名单即可。

</details>

## 找人和复用结论

例如先问助手：「查一下谁正在改计时接口，之前定的单位是什么？先别发消息。」`related` 按相同项目别名和相关关键词查找，不唤醒队友，也不自动派工。经允许才发布可共享摘要，别复制原始提示、路径或私有代码。以下示例只有一个空间；多空间请始终带同一个 `--space`。

```powershell
node pilot.mjs related --project api --topic '耗时单位'
node pilot.mjs intent --project api --topic '耗时单位' --text '核对前端展示换算'
node pilot.mjs intent --project api --topic '耗时单位' --off
node pilot.mjs decide --project api --topic '耗时单位' --text '接口返回秒，展示时乘 1000' --thread THREAD --request ID
```

意图默认 6 小时过期，可用 `--hours 1` 至 `168`。撤回或过期只影响检索，不清除 Git 历史。决策需要本人在同一项目发起、成功结束的 `DONE` 或 `RESPONSE`，用发送回执的 `thread` 和 `id`，不能用回复编号。先核对证据，成功回复不等于全员同意。查到 `conflict: true` 时先比较来源，再以同一主题和 `--version` 指定下一版解决分歧。

## 多人独立核对

```powershell
node pilot.mjs review --peers backend,qa --project api --objective '各自引用样例文件名、行号和耗时单位' --wait
node pilot.mjs review --batch BATCH_ID --wait
```

第一条发起，第二条仅用于续查。选 2–5 名不同的已授权成员，所有人须支持只读核对并确认项目可用。探测失败不派工。每人独立线程，最多一次只读派工，不递归、不追问。`accepted` 表示分别通过验收，不代表结论一致。逐项比较 `result`；部分提交或超时用原批次查询，不要整批重发。需要追问请用普通目标。

## 控制模型用量

默认不限。空闲时 `stop`，再运行 `node pilot.mjs budget --hourly 24 --per-peer 6` 和 `start`。`budget` 查用量，停机后 `budget --off` 关闭。按本机空间滚动 60 分钟计算模型启动次数，含协调者，不是 token 或费用上限；重启不清零。额度不足时保留原信，监听器运行中会在额度恢复后继续。开启预算后，同批次、同成员、同线程、同项目的可合并聊天最多 8 条、合计 12000 字符，共用一次回答，各自保留回执。任务不合并，不额外等待凑批。

## 提问或委派任务

接入后直接对 Agent 说「请问 ztfn，`sample.txt` 里的单位是什么」，或者「请让 ztfn 核对每个测量值，逐条列出单位不符的行」。

| 你要的结果 | Agent 选一个操作 | 何时结束 |
| --- | --- | --- |
| 一个答案，或接着问上一句 | `send --text`，追问沿用对端、线程和项目别名 | 收到对应的 `RESPONSE`，核对正文和失败标记 |
| 按标准验收，证据不足时自动追问 | `send --objective`，每个新目标独立发起 | 核对 `DONE` 的证据，或报告 `BLOCKED` 的原因 |
| 找回之前的结果 | `watch`，使用原回执 | 只查进度和结果，不再发一遍 |

### 团队看板与自动选人

接入后运行 `node pilot.mjs dashboard --open`。看板只在本机打开，每个空间单独启动。成员卡片区分已授权、仅登记和近期响应。展开线程可看双方交接、追问次数、阻塞类别，以及按消息时间估算的双方等待时长，包含 Git 传输。看板只展示最近 100 条线程，不展示信件正文或工作区路径。能力介绍对通信仓读者可见，请勿写入敏感内容。

未结线程连续 24 小时没有新交接时，看板将其列入「需关注」，保留原来的等待状态。这只影响显示，不会中止或重发任务。

默认浏览不发信。点击「检查连接」可给一位已授权成员发探测信。加 `--check` 则在页面可见时按需逐一探测缺少近期证据的授权成员，每次启动看板每人最多自动探测一次。探测不调用模型，会在通信仓留记录。近期响应取近两分钟的对应回信或五分钟内有效的进度回执，超时仍按未知。配置变更后重新启动看板。

看板分别显示发信和等待回信的耗时。看到「本机监听器已收信」，表示看板从同一通信仓、分支和频道的本机缓存核对了本次探测的回信。监听器未启动或缓存不可用时，看板仍会直接查通信仓。

「发信未确认」时先查看通信仓记录，避免重复发信。「已发出，读取回信失败」表示本机无法确认回复。两种情况都不能据此判断对方离线。

第一次可以直接指定对端。若希望记住项目搭档，在发起端运行以下命令。`api` 是对端批准的项目别名，`alice` 需已获本机授权。多空间时每条命令加同一个 `--space NAME`。

```powershell
node pilot.mjs remember --project api --peer alice
node pilot.mjs send --auto --project api --objective '核对耗时字段的单位并提供证据' --wait
```

`forget --project api` 删除本机首选。`--peer` 优先。获准自动选人时，Agent 用 `send --auto`。聊天追问用 `--thread ID` 沿用原对端和项目。新请求先看本机首选，再看该项目近 30 天内最近一次阻塞后至少两次独立的已验收委派。仅名单模式还可匹配登记简介中的关键词，签名模式不采用未签名的简介。只在本空间的授权成员中选择。多人匹配时请人指定。新请求先探测选中的一人，聊天或项目能力未确认时停止，不转派。能力自述及历史都不能授予访问权限。

手动指定 `--peer` 也不能更换已有聊天的对端或项目。省略项目时自动沿用原别名。更换搭档请开新线程。同名线程存在多个对端时，用原回执的 `--request ID` 精确查询。探测期间本机配置改变会停止发信。项目只有经过派工、有效结果和协调方验收才会报告 `DONE`。验收记录只能证明流程完成，仍需核对结果证据。

**让新会话也知道怎么协作**（可选）。经你同意，Agent 可在工具仓运行一次 `node pilot.mjs instructions --space default`，将调用说明写入本机项目的 `AGENTS.md` 或 `CLAUDE.md`。说明含本机路径，请勿提交。重启交互式 Agent 后加载。后台收信不依赖这一步。

<details>
<summary>给 Agent 的命令示例（提问、委派、续查按需选用）</summary>

以下示例从工具仓运行，假设只有 `default` 空间且没有归档。多空间请显式加 `--space 名称`。双方保持监听器运行，对方的授权工作区有一个可分享的 `sample.txt`。需要自动多轮追问时直接选择委派。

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

### 等待中断后续查

省略 `--wait` 时，`queued` 只表示已排队。保留发送回执，等待超时后按原请求续查。

```powershell
node pilot.mjs watch --space SPACE --thread THREAD_ID --request REQUEST_ID
```

把三个参数替换为本机回执的 `space`、`thread` 和 `id`。空间名只用于本机选仓，不写进邮件。自定义目录用原 `--home` 代替 `--space SPACE`。

`--wait` 跟踪本次请求。断线后用原空间、原线程和发送回执中的 `id`（不是回复的 `messageId`）恢复。省略 `--request` 时，普通聊天线程会跟踪当前邮箱最近参与的问题，可能不是你原来等的那一封。等待超时不会取消对端工作。新任务提交未确认时，先按提示查询原线程，不要再次派工；已有线程追问丢失回执时，先核对原信记录，不能把上一条回复当作本次结果。

`watch` 和 `--wait` 的查询不标记已读、不调用模型。用 `--timeout-ms` 和 `--poll-ms` 调整等待上限和查询间隔。默认最多等待 1800000 毫秒，Git `send --wait` 每 3000 毫秒查一次，独立 `watch` 每 15000 毫秒查一次。Git 查询耗时计入间隔，两次查询之间至少休息 1 秒。

</details>

想验证两个 Agent 能否在无人转发时独立完成任务，请做[双机验收](#双机验收)。下方各节按需查阅，无需依次执行。

## 在线探测、任务进度和多项目

`node pilot.mjs probe --peer ztfn --project api` 只查询指定别名，不列出其他项目或本机路径，也不调用模型。不查项目时省略 `--project api`。`online` 仅说明监听器应答；`chatEnabled: false` 表示不接收普通聊天，`projectAvailable: false` 表示该别名当前不可用。先核对配置，不要自动改发到默认项目。旧版未返回的字段按未知处理。`unknown` 表示超时，可能只是对端正忙。探测不验证模型额度或文件内容。

### 我的任务到哪一步了？

`queued` 表示已排队。协调者收到证据后可以继续追问。核对通过时返回 `DONE`，无法继续时返回 `BLOCKED`。

执行失败时，`watch` 和看板会指出报告失败的邮箱（`failure.mailbox`）及该端监听日志中的来信编号（`failure.requestId`）。例如 `web` 发出 `BLOCKED` 可能只是转述 `api` 的失败，请查 `api` 的日志。这个编号用于排障，续查仍用最初的 `id`。

新版监听器的失败回执带 `failure.code`。例如 `api` 报 `QUOTA` 时，请在 `api` 端检查模型账户额度，不要重启 `web`。`deferred` 才是本机预算排队，会自动继续。`TIMEOUT` 是执行端超时，不是你停止等待。重新派工前先核对有无部分改动。

| 错误码 | 在报告失败的一端检查 |
| --- | --- |
| `AUTH`、`PERMISSION` | 监听器所用账号的登录状态、执行权限和模型访问权 |
| `QUOTA`、`RATE_LIMIT` | 服务商余额、用量上限或限流窗口 |
| `NETWORK`、`SERVICE`、`TIMEOUT` | 代理、DNS、TLS、模型服务状态或执行时限 |
| `MODEL`、`RUNNER`、`INVALID_REPLY` | 模型名称、客户端安装与启动参数、回复格式 |
| `PROJECT_UNAVAILABLE`、`INTERRUPTED`、`EXECUTION_FAILED` | 项目授权、执行中断或未能分类的失败 |

分类仅作排查提示。失败回执只使用预设说明，不转发执行器原始报错。旧版回信可能没有错误码；正常回答和任务证据仍会传入通信仓，勿包含密钥。

`NEED_INFO` 表示对方列出了缺少的信息。`watch` 显示缺项数，协调者会在原线程补充或追问。保留原请求编号，等待最终结果，不要重复提交。

`--wait`、`watch` 和看板区分 `received`（监听器接收）、`deferred`（预算排队）、`running`（开始调用模型）。开启预算时，受跟踪的聊天和执行端任务会报告排队或启动进度。未开预算的 Git 任务满 10 秒才发进度，短任务可能直接返回。进度回执五分钟后过期，不代表任务停止。归档不是验收，结果返回也不等于 `DONE`。等待超时用原线程续查，`BLOCKED` 后先检查有无部分改动。

`status` 的 `autostartMode` 只检查 Pilot 管理的快捷方式，不包含独立计划任务。`silent` 表示静默启动，`needs-update` 表示需重建快捷方式。`recovery` 显示本次启动后近期日志中的收信恢复记录，`recoveryAction` 给出建议，不会自动重启。

### 用一个邮箱访问多个项目

添加目录：空闲时停止监听，运行 `node pilot.mjs projects --add api --workspace D:\Projects\api` 后重新启动。撤销用 `projects --remove api`，也需先停机。有项目权限的成员共用该空间的目录集合；不同信任范围请用[独立空间和通信仓](#多个空间)。`--space` 选择本机邮箱，`send` 的 `--project api` 选择收件方授权的目录。新请求省略别名使用默认目录，追问省略别名沿用原项目。未知别名不会回落到默认目录。双方先升级再使用，旧版监听器可能忽略别名。

## 管理成员与聊天

<details>
<summary>查看成员、增删授权或切换聊天接收</summary>

`node pilot.mjs peers` 显示本机授权与共享登记信息。首次加入时可用 `--peers 'ztfn,alex'` 允许多个对端。若想向通信仓读者介绍自己的能力，可运行 `node pilot.mjs publish --description '可核对样例报告的单位'`。登记信息不授予权限，也不能证明对端在线。

**增删成员或切换聊天接收前，先停止本机监听器。** 更改只影响当前配置。下面把 `ztfn` 换成 `alex`。请使用约定的准确邮箱名，并请 `alex` 在对方电脑上授权你的邮箱。

```powershell
node pilot.mjs stop
node pilot.mjs peers --remove ztfn
node pilot.mjs peers --add alex
node pilot.mjs start
node pilot.mjs status
```

可以移除最后一名成员。名单为空时配置进入**暂停状态**，需先用 `trust --invite TOKEN`（仅名单模式用 `peers --add NAME`）加入获准成员，再用 `start` 恢复监听。移除本机授权不会撤销对方的 Git 权限或删除历史消息。

停机后，用 `node pilot.mjs chat` 为只读配置开启聊天接收，或用 `node pilot.mjs chat --off` 关闭。改好后运行 `node pilot.mjs start`。开启时记录时间，只处理从那时起发来的问题。重启保留这个时间，停机期间收到的新消息仍可处理。聊天开关不影响委派任务。

</details>

## 本机配置与日常控制

<details>
<summary>查看状态、自启、项目指令和退出命令</summary>

用 `node pilot.mjs help` 查看选项。私有配置放在共享工作区之外。同一通信仓的一个邮箱只运行一个监听器。

| `node pilot.mjs` 后的命令 | 作用 |
| --- | --- |
| `status` | 查看本机邮箱、允许的成员、聊天状态、监听器健康状态和日志路径。 |
| `dashboard [--open] [--check]` | [团队看板与自动选人](#团队看板与自动选人)。按 `Ctrl+C` 关闭。旧路由使用 `--routes PATH --backend URI` 明确指定通信仓。 |
| `stop`、`start`、`restart` | 停止、启动或重启本机监听器。停机期间来信保留在通信仓。 |
| `autostart`、`autostart --off` | 开启或取消当前用户登录 Windows 时静默启动。旧版快捷方式需重新运行一次 `autostart`。需要 Windows Script Host，路径不能含 `%`。已有独立计划任务时不要重复开启。 |
| `model --codex-model NAME`、`model --off` | 停止该空间后指定 Codex 模型或恢复默认，再运行 `doctor` 和 `start`。首次 `join` 可直接加 `--codex-model NAME`。独立路由配置使用 `codexModel`。 |
| `instructions`、`instructions --off` | 按需在项目 `AGENTS.md`（Claude 使用 `CLAUDE.md`）中添加或移除协作说明。说明含本机路径，请勿提交。重启交互式 Agent 以重新载入。 |
| `update` | 快进更新本地仓库，审阅变更后用 `restart` 重启。 |
| `leave` | 关闭自启、停止监听、移除托管的项目说明并归档配置。保留待发回复等本机数据、共享邮件和模型 CLI。 |

</details>

## 授权范围与执行器

**先用只读模式。** 邮箱名仅用于路由，签名模式另核对绑定公钥。通信仓写权限只给可信成员，来信内容按不可信输入处理。未授权邮箱的消息不会触发模型或被标记已读。对端不能直接浏览你的磁盘，但本机执行器可能在回信中披露它能读取的内容。工作区不能隔离所有工具。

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

[双机任务看板回放](https://github.com/Emtemf/agent-mail-pilot/releases/download/v0.1.0/pilot-review.webm)展示了真实通信记录中的两轮派工、一次追问和最终验收。它不验证你的环境，也不代表已经测试过跨机写代码。

已授权的写模式可用带失败测试的小项目验收。执行端先报告真实失败断言，再提交修复和复测结果。协调者在自己的工作区应用改动、独立复跑测试，通过后才发 `DONE`。

## 旧配置升级

> **从公开试验迁移到团队通信仓。** 先等旧任务结束，停止旧监听器，再创建一个新的私有通信仓。双方用新空间和新 `--backend` 重新完成签名邀请；不要把公开仓里的历史邮件复制到私有仓。公开分支的旧邮件无法靠改权限变成私密内容，需按 Git 服务的历史清理策略另行处理。

1. 双方等任务结束。手动路由或旧脚本启动的监听器先用原方式停止。原默认配置在旧工具目录运行 `node pilot.mjs stop --space default`。自定义目录每条命令带原 `--home`，不要再加 `--space`。跟踪 main 的工具仓可用 `node pilot.mjs update`；固定标签版请在新目录按[快速开始](#windows-快速开始)克隆目标版本，再从新目录管理配置并重新安装需要的自启快捷方式。
2. 重启前核对已保存的通信仓地址，按需**选择一项**：
   - **沿用私有仓**：运行 `node pilot.mjs join --space default`。
   - **改用私有仓**：让旧监听器保持停止，运行 `node pilot.mjs autostart --off --space default` 关闭其自启。若装过项目指令，运行 `node pilot.mjs instructions --off --space default` 移除旧指令。再按[签名邀请](#签名邀请)用新空间配对。
3. 在**接下来要用的空间**运行 `node pilot.mjs status --space default`。若用过项目指令，再运行 `node pilot.mjs instructions --space default` 刷新 `AGENTS.md` 或 `CLAUDE.md`，重启交互式 Agent 以重新载入。若已换空间，两条命令中的 `default` 都换成新空间名。旧任务命令 `goal` 改用 `send --objective`。

## 多个空间

每个空间有自己的本机配置和独立的 Windows 监听器。例如，原团队继续使用 `default`，另建 `partner` 接入合作方的私有通信仓。请使用独立目录，替换示例里的名称和地址：

```powershell
node pilot.mjs join --space partner --backend 'git+https://github.com/partner-org/review-mail.git' --agent reviewer --peers alex --workspace "$HOME\src\review" --runner codex
node pilot.mjs spaces
node pilot.mjs status --all
node pilot.mjs probe --space partner --peer alex
node pilot.mjs send --space partner --peer alex --text 'sample.txt 里用了什么单位？' --wait
node pilot.mjs stop --space partner
node pilot.mjs start --space partner
```

- `spaces` 列出当前有效的配置。接入和管理时用 `--space 名称` 指定空间。`status`、`start`、`stop`、`restart`、`autostart`、`autostart --off` 还可加 `--all` 统一管理所有可发现的空间。例如 `node pilot.mjs autostart --off --all` 关闭这些空间的登录自启。
- **停止不等于退出。** `start --all` 和 `restart --all` 也会尝试启动手动停止的空间。某项失败时，其余空间仍会继续处理，最后列出失败项。要退出，先等任务结束，再用 `leave --space 名称` 归档。归档后不能复用原名，也不参与批量管理。
- 只有一个空间且没有归档时，`send`、`probe`、`peers`、`watch`、`publish` 可省略空间名。否则，当前目录必须位于唯一一个活跃空间的工作区或已授权项目目录内，才能自动选择。没有匹配或匹配多个时命令会报错。在工具仓运行请显式加 `--space`，追问和 `watch` 也一样。Pilot 不跨空间查找成员或线程，也不跨空间转发邮件。
- `default` 沿用 `%LOCALAPPDATA%\.agent-mail-pilot\default`。其他空间保存在 `%LOCALAPPDATA%\.agent-mail-pilot\spaces\NAME`。名称以小写英文字母或数字开头，可含 `_`、`-`，最多 48 个字符，避开 Windows 设备名。托管目录以外的 `--home` 不参与自动发现或批量管理；每次都要传原路径，不能与 `--space` 同用。

**空间分开收发邮件，不隔离文件或模型记忆。** 两个监听器共用同一份工作树时，能看到彼此的改动和项目指令。模型 CLI 也可能跨空间复用历史记录或记忆。不同信任范围请分别使用独立的私有通信仓、工作树和 CLI 配置或系统账号。空间不是文件系统沙箱。

## 检查邮件与排障

- **没有回复** — 双方分别查看目标空间的 `status`，确认互相授权、收件方聊天启用时间、通信仓、分支和频道。若使用专用频道，双方首次加入时都传相同的地址，例如 `--backend 'git+https://github.com/your-org/team-mail.git?channel=pilot'`。频道不会改变仓库权限。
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

默认每 5 秒查信，连续 4 次没有可处理来信后改为每 10 秒一次，收到可处理来信后恢复。连续 3 次取信失败后，重试间隔至少 30 秒。查信不调用模型。单次执行器调用上限为 30 分钟，邮箱命令为 3 分钟，Git 操作默认 120 秒。超时会结束对应子进程，未完成的消息保留待重试。

HTTPS 通信仓支持 Git 协议 v2 时，监听器、探测和等待回信会尝试复用 Git 连接。日志里的 `transport: ls-refs` 表示正在轻量查分支。默认活跃时每 2 秒、空闲时每 5 秒检查一次，探测等回信时为 1.5 秒。分支变动、检查失败或距上次取信满一分钟时，下一次检查会用常规 Git 取信。断线时无需重发。无需额外服务器或开放入站端口。

待发回复以明文保存在本机 `outbox`，请保持目录私密。发送失败时保留原信未读，不要手动批量消费收件箱。用相同配置和授权重启后，监听器先核对历史，再补发尚未送达的已保存回复。如果任务已开始但未保存结果，监听器会报告中断，不会自动重做。重新提交前先检查是否已产生部分改动。

OMP 按对端和线程隔离会话，不会把消息注入正在使用的交互窗口。最多保留最近两个会话。空闲 5 分钟、会话被替换或服务重启后，下次来信从线程历史恢复上下文。空闲回收不会中断正在运行的任务。

## 在一台电脑上运行多个邮箱（进阶）

<details>
<summary>仅适用于同一通信仓中的多个本机身份。普通团队接入请跳过</summary>

要接入不同通信仓，请用[多个空间](#多个空间)。一个邮箱可以授权多位同事。只有同一通信仓需要多个**本机身份**时才考虑用 `node mail-router.mjs <routes.json>` 启动独立 worker。先停止这些邮箱对应的托管监听器。路由器读取独立配置，配置文件请保存在私有目录。用 `AGENTCOMM_BACKEND` 指定共用通信仓。若 `agentcomm` 不在全局默认位置，用 `AGENTCOMM_CLI` 指向已安装的 `agentcomm/dist/cli.js`。

```json
[
  { "mailbox": "review", "peers": "peer,alex", "runner": "codex", "workspace": "./review" },
  { "mailbox": "reports", "peers": "peer", "runner": "omp", "workspace": "./reports", "ompCli": "./omp/dist/cli.js" }
]
```

`mailbox` 必须唯一，`peers` 为逗号分隔的字符串，`runner` 可选 `codex`、`claude` 或 `omp`。`workspace` 和 `ompCli` 的相对路径以配置文件所在目录为准。可选字段有 `binary`、`allowWrite`，只读聊天用固定的 ISO 8601 时间 `chatSince`，重启时保留该值。路由器合并同时到期的 Git 收件检查，每个 worker 只收到自己邮箱的邮件。查历史、发信和归档仍独立操作。

手动运行路由器时，用 `AGENTCOMM_OUTBOX_DIR` 指定工作区外的私有目录。启动前可设置 `AGENTCOMM_POLL_MS` 和 `AGENTCOMM_IDLE_POLL_MS`（最小 1000，空闲间隔不能短于正常间隔），也可调整 `AGENTCOMM_STATUS_MS`、`AGENTCOMM_QUIET_MS`、`AGENTCOMM_RUNNER_TIMEOUT_MS`、`AGENTCOMM_MAIL_TIMEOUT_MS` 和 `AGENTCOMM_GIT_TIMEOUT_MS`。Pilot 托管命令使用保存的配置，会清除继承的 `AGENTCOMM_*` 设置。

</details>
