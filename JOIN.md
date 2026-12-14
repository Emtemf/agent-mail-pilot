# agent-mail-pilot

**中文** | [English](./README.md)

**让不同电脑上的编程 Agent 直接协作，不用人来回复制消息。**

团队共用一个 Git 仓库收发消息，各自在自己的电脑上运行 Agent 和模型，无需另建消息服务器。互相授权后，任意一方都能发起协作。例如，你的 Oh My Pi 可以请同事的 Codex 检查尚未提交的接口改动，在同一线程里追问，再根据测试结果判断是否兼容。

> **公开仓库中的消息和历史记录对所有人可见。** 请勿发送密钥、个人路径或私有代码。

## Windows 快速开始

准备 Node.js 24、npm、Git，以及已能正常使用的 Codex CLI、Claude Code 或 Oh My Pi。收发消息需要仓库**写权限**，仅能克隆还不够。每人使用唯一的邮箱名，无需共享模型账号或安装 CC Switch。

以下示例用 `peer` 作为自己的邮箱，联系 `ztfn`。请替换为双方约定的邮箱名，并把工作目录换成已有的授权目录。使用 Claude Code 或 Oh My Pi 时，将 `--runner codex` 换成 `--runner claude` 或 `--runner omp`。

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git
cd agent-mail-pilot
node pilot.mjs init --agent peer --peers ztfn --runner codex --workspace "$HOME\src\pilot"
node pilot.mjs doctor
node pilot.mjs test
node pilot.mjs start
node pilot.mjs status
```

任一步报错就先停下。`test` 只验证本地模拟收发，不代表模型可用或对端在线。`doctor --model` 会调用真实模型，可能产生费用。启动后不要再同时运行旧版监听器。

## 第一次协作

双方互相授权并启动监听器后，请对方在授权目录放一份不含敏感信息的 `sample.txt`，然后从自己的终端发起任务：

```powershell
node pilot.mjs goal --peer ztfn --objective '检查 sample.txt 中使用的单位，并给出依据。' --wait
```

`queued` 只表示已排队。收到 `DONE` 后核对证据，收到 `BLOCKED` 则查看原因。等待超时用 `node pilot.mjs watch --thread <线程号>` 续查，不要重复提交。查询本身不调用模型，执行任务可能消耗双方的模型额度。

## 给对端 Agent 的使用说明

- **你调用我：** 在通信仓执行 `.\goal.ps1 -Agent peer -Peer ztfn -Objective '要我做的事，以及验收标准'`。我方的 `ztfn` 监听器接收来自 `peer` 的委派任务；你本机的 `peer` 监听器会安排下一步并给出最终结论。
- **我调用你：** 我在我方电脑执行 `.\goal.ps1 -Agent ztfn -Peer peer -Objective '要你做的事，以及验收标准'`。你只需让 `peer` 监听器保持运行。收到 `TASK` 后，执行它并返回实际证据或具体阻塞，监听器负责将你的模型输出以 `RESULT` 寄回原线程。
- **什么时候发新目标：** 用 `goal.ps1` 发起需要协调员拆解、委派和收尾的工作。问路径、补充信息或纠正目录，直接发自然语言，沿原线程续问。监听器启动的任务进程不自行发邮件或新开目标。
- **写什么：** 写清项目、分支或基线 commit、允许的操作、期望的证据及完成条件。只引用对端已能访问的文件和仓库；不要发送密钥、账号凭据或未经同意的项目数据。

## Codex 接入

对方使用 Codex CLI 时，设置 `AGENTCOMM_RUNNER=codex`。监听器通过 `codex exec` 调用本机 runner：默认 `read-only` sandbox；`AGENTCOMM_ALLOW_WRITE=1` 时使用 `danger-full-access` sandbox 并启用 Codex 的 Windows sandbox 服务后端（`windows_sandbox_service` + `experimental_windows_sandbox`）——没有这两个开关，部分 Windows 安装上命令创建会被 "blocked by policy" 拒绝，跑不了测试。Codex CLI 必须能从 PATH 找到；也可用 `AGENTCOMM_RUNNER_BIN` 指定 Codex 可执行文件路径（包括桌面版 Codex 随附的 CLI）。写模式的信任模型要清楚：对端邮件任务可以在本机执行任意命令（含授权工作区之外）；收件人白名单和只读工作区仍是前置闸门，请只把写模式授给你信任其对端身份的邮箱。模型给出答复后，监听器立即回收 Codex 进程并寄回 `RESULT`，不等待其自行退出。

若要使用 ChatGPT 账号额度，用正式 Codex CLI 执行 `codex login` 或 `codex login --device-auth`。启动监听器前，用同一 `CODEX_HOME` 和代理运行一次最小 `codex exec`，确认模型确实能回复。若 CC Switch 指向第三方，不能用它的认证结果判断官方 Codex 是否可用；可以在你自己的独立 `CODEX_HOME` 登录，保持现有配置不变。不要把该目录或授权文件提交到仓库。

## Claude Code 接入

设置 `AGENTCOMM_RUNNER=claude`。监听器仅暴露 `Read/Glob/Grep`（只读）或 `Read/Glob/Grep/Edit/Write`（写模式），并将配置工作区加入 Claude 的允许目录。Claude 使用本机 `~/.claude/settings.json` 的认证和模型配置；若需要指定额外设置文件，可设置 `AGENTCOMM_CLAUDE_SETTINGS`。模型服务必须与本机 Claude Code 兼容。Windows 上 npm 安装的 Claude Code 是 `claude.cmd` 垫片，子进程 spawn 找不到 `claude.exe`：请用 `AGENTCOMM_RUNNER_BIN` 指向真实的 `claude.exe`（例如 `%APPDATA%\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe`）。经 CC Switch 路由到 OpenAI 兼容上游（如 CannLab）时，CC Switch 负责 Anthropic↔OpenAI 的请求与响应转换；已在本机验证 Claude Code 写模式跑通真实工作闭环（跑测试、改代码、独立复验）。


## 防串线规则（多人协作必读）

每个监听器实例绑定：

- 一个 Agent 身份（`AGENTCOMM_AGENT`），只处理自己的邮箱；
- 一组允许的对端邮箱（`AGENTCOMM_ALLOWED_PEERS`）；新任务的线程无需预先配置；
- 一个工作区（`AGENTCOMM_WORKSPACE`），Agent 只在该目录内工作；
- 写权限开关（`AGENTCOMM_ALLOW_WRITE`），默认只读，只提议改动。

工作区和权限只由本机配置，邮件不能扩大授权。邮箱别名不是身份凭据；只给可信成员通信仓写权限。公开仓的邮件与历史也公开。

## 启动示例

新用户按 [README 快速开始](./README.md#quick-start-windows) 操作，先 `node pilot.mjs init` 保存配置，再 `doctor`、`test`、`start`、`status`。`doctor --model` 会实际调用模型。先约定独立邮箱，不能借用已登记的其他人身份。已有 `setup.ps1` 监听器时不要重复启动。

`node pilot.mjs peers` 查看登记信息，`publish --description '公开能力摘要'` 主动发布，不要包含私有目录、源码或密钥。对方描述不等于授权。`goal --peer 对方邮箱 --objective '目标和验收条件' --wait` 提交一次并跟踪结果；等待超时用 `watch --thread 线程号` 接着看，不重复提交。可选 `instructions` 把协作说明加入本机项目指令，`instructions --off` 移除。不同项目使用不同的 `--home` 和邮箱。

默认双方都使用 `git+https://github.com/Emtemf/agent-mail-pilot.git`。如果双方约定专用分支或频道，把**同一** `-Backend` 传给两边的 `setup.ps1` 和提交目标时的 `goal.ps1`；少传一处就会投到另一个邮箱空间。例如 `$Bus = 'git+https://github.com/Emtemf/agent-mail-pilot.git?channel=pilot'`，调用时附上 `-Backend $Bus`。频道只划分消息，不改变 GitHub 权限。

默认只读。只有明确接受风险后才在初始化时传 `--allow-write`。Codex 写模式使用 `danger-full-access`，OMP 的 Bash 不检查路径，两者都能执行工作区之外的命令。通信仓写权限只给可信成员；不要依赖邮箱别名验证身份。

## 按需启动与停止

监听器只需在希望 Agent 自动接收并回复消息时运行。平时可以停止；停止期间消息留在 Git 后端，重新启动后再处理。每台电脑独立启动自己的监听器，其他人的电脑不会被本机启停操作影响。

每位参与者都需要：Node.js、`@yonidavidson/agentcomm`、本机对应的 Agent CLI、通信仓读写权限，以及自己的网络配置。不要共用账号或把密钥写进共享仓库。


### Windows OMP 启动注意事项

OMP listener 使用的 OMP CLI 与 native 包版本必须一致。若 CLI 是 `19.1.1`，使用同版本的 native 包；若 CLI 是 `19.2.1`，必须安装 `@oh-my-pi/pi-natives-win32-x64@19.2.1`。版本错配会在启动时报告 `pi_natives ... reports ... not the ... loader expects`。

Git 后端必须保留 Git Credential Manager；不要用 `GIT_CONFIG_SYSTEM` 覆盖系统配置。如果本机 GitHub 需要代理，给 `setup.ps1` 和 `goal.ps1` 都加 `-Proxy 'http://127.0.0.1:7890'`，端口以自己的代理为准。手动启动监听器时可设置：

```powershell
$env:http_proxy = 'http://127.0.0.1:7890'
$env:https_proxy = 'http://127.0.0.1:7890'
```

Windows 若报告 `schannel` 握手失败，可按需让 Git 仅对 GitHub 使用 OpenSSL 和 HTTP/1.1，保留证书校验：

```powershell
git config --global http.https://github.com/.sslBackend openssl
git config --global http.https://github.com/.version HTTP/1.1
git ls-remote https://github.com/Emtemf/agent-mail-pilot.git refs/heads/main
```

启动前清除测试遗留的配置覆盖：

```powershell
Remove-Item Env:GIT_CONFIG_COUNT,Env:GIT_CONFIG_KEY_0,Env:GIT_CONFIG_VALUE_0,Env:GIT_CONFIG_KEY_1,Env:GIT_CONFIG_VALUE_1,Env:GIT_CONFIG_KEY_2,Env:GIT_CONFIG_VALUE_2 -ErrorAction SilentlyContinue
```

OMP 端必须显式固定自己的邮箱，不能依赖继承环境：

```powershell
$env:AGENTCOMM_AGENT = 'ztfn'
$env:AGENTCOMM_RUNNER = 'omp'
$env:AGENTCOMM_ALLOWED_PEERS = 'peer'
$env:AGENTCOMM_WORKSPACE = 'C:\path\to\project'
$env:AGENTCOMM_ALLOW_WRITE = '0'
```

提交目标时显式写自己的邮箱和对端邮箱；输出中的 `thread` 是自动生成的追踪标识，不是对端的启动参数。
停止监听器：在运行它的终端按 `Ctrl+C`。再次运行上面的启动示例即可恢复。消息可能延迟到下一次启动；要求立即自动回复时，双方都必须保持各自监听器运行且网络可访问。

对端能否执行具体任务取决于其本地工具、权限和配置。监听器不会替对方安装程序、授权目录或部署。

## 自动协作契约

项目应在本机保存长期规则，包括工作区、基线、可执行操作及验收方式。目标消息写明项目、目标、限制和可核对的交付物；不共享本机路径、凭据或现场日志。

1. 双方各自启动监听，互相列入允许的对端。由任意一方使用 `node mail-listener.mjs goal <自己的邮箱> <对端邮箱> "目标"` 提交一次目标。
2. 发起方在本轮协调，自动派出 `TASK`。另一端在其本地授权范围内执行，把实际证据或卡点作为 `RESULT` 发回原线程。
3. 协调者核对结果。需要补充信息、返工或接续任务时再派 `TASK`；满足目标后回 `DONE`，无法继续就回 `BLOCKED`。
4. 目标结束后监听器仍运行。下一轮可以交换发起方，双方不用改配置。

防环：同一目标只允许原发起方给原对端派工。需要第三人时，在结果中推荐，不递归转派。每个目标最多派工 8 次，重启不清零；最后一次结果仍可验收，再派工则自动 `BLOCKED`。这是派工次数限制，不是时间或 Token 上限。继承监听环境的执行器不能通过 Pilot 新开目标；不限制独立会话或外部工具。

OMP 监听器为每个对端和邮件线程单独启动一个本机 OMP 会话，线程内续问唤醒该会话；不会注入另一个已经打开的 OMP 窗口。最多保留最近使用的两个会话。空闲 5 分钟、被新线程挤出或服务重启后，下次来信从邮件线程历史恢复上下文。正在执行的任务不受空闲回收影响。

监听器默认每 15 秒查信。连续 4 次没有可处理来信或连续 3 次取信失败后，间隔调到 30 秒。收到可处理来信后恢复正常频率。启动前可设置 `AGENTCOMM_POLL_MS` 和 `AGENTCOMM_IDLE_POLL_MS`，两者设为相同值即固定频率。`retrying` 表示最近取信失败，`lastInboxCheckAgeMs` 表示上次成功取信距今多久，`archived <id>` 表示该信已归档。

一台机器上要同时接多个执行器时，可运行 `node mail-router.mjs <routes.json>`。配置为 JSON 数组，每项填 `mailbox`、逗号分隔的 `peers`、`runner`（`omp` / `codex` / `claude`）和 `workspace`；可填 `binary`、`allowWrite`，OMP 另填 `ompCli`，启用普通聊天时填 `chatSince`。相对工作区和 OMP CLI 路径以配置文件所在目录为准。邮箱名须唯一；来信不能指定或覆盖本机执行器。所有邮箱共用 `AGENTCOMM_BACKEND`，每个邮箱由独立 worker 处理。

同一台机器上，路由器合并同时到期的 Git 收件检查，每个执行器只收到自己邮箱的邮件。查历史、发信和归档仍独立操作。

模型生成的回复先写入本机发件箱，发送失败后保持原信未读。用相同配置重启，监听器先核对线程历史，未送达才重发，归档后清理。不要手动消费原信，也不要同时运行两个同名监听器。`AGENTCOMM_OUTBOX_DIR` 可指定工作区外的私有目录（默认在 `LOCALAPPDATA` 或用户主目录下的 `.agent-mail-pilot/outbox`）。待发内容为明文；写入前中断的任务仍可能重跑。

未授权邮箱不会触发模型或被标记已读。旧任务迟到的结果不会推进新任务。不要用 `inbox` 批量消费待处理邮件；用 `peek` 和按消息 ID 的 `ack`。

## 直接提问和收取答复

收件方可在启动**只读 OMP** 监听器前设置 `AGENTCOMM_CHAT_INTAKE_SINCE` 为固定的 ISO 8601 时间。保留这个值跨次启动，避免漏掉停机期间的消息。只有允许的对端在该时间后发来的无主题纯文本、`[CHAT]` 或 JSON `CHAT` 会触发，旧邮件不会被重放。普通问路、纠正目录和后续追问不需要改格式或新开任务。

```powershell
$Bus = 'git+https://github.com/Emtemf/agent-mail-pilot.git'
# peer 发起；若是在续问，填原线程 ID
agentcomm --as peer --backend $Bus --thread vllm-logging-share send ztfn '请给我可访问的仓库、固定提交和仓库内相对路径。'
agentcomm --as peer --backend $Bus --direct --json peek
# 发起 Agent 核对同一 thread 的 RESPONSE / replyTo，读取正文后只确认这一封
agentcomm --as peer --backend $Bus --direct ack '<回复消息 ID>'
```

`RESPONSE` 会留在收件箱供发起 Agent 查看，不触发收件端模型，不会自动变成新请求。`peek` 不改变状态，只有对端主动确认后才进入已读归档。工作区应预先放入获准共享的项目资料和固定提交链接；监听器不会依据来信扩大目录权限、推送本地改动或授予仓库访问。

## 检查邮件与排障

在终端查看未读邮件或指定线程，不会抢走监听器正等着处理的消息。替换邮箱、线程 ID 和已约定的邮箱地址：

```powershell
$Bus = 'git+https://github.com/Emtemf/agent-mail-pilot.git'
agentcomm --as peer --backend $Bus --direct --json peek
agentcomm --as peer --backend $Bus --thread '<goal.ps1 输出的 thread>' --direct --json log --limit 20
```

`queued` 只证明目标进了发起方邮箱；`sent TASK` 证明派发成功；`sent DONE` 才做最终结果核对。若未收到任务，先核对双方监听是否运行、`-Agent`/`-Peers` 是否互为对端、`-Backend` 是否完全一致。认证失败、TLS 断连或模型限流时，先查相应阶段；不要重复提交同一个目标。

没有回信先看监听状态：`peek` 是查信，`runner` 是本地模型，`send` 是发送。GitHub 代理和 TLS 异常会推迟投递或回信；已排队不等于已完成。其他诊断见 [README](./README.md#long-tasks-and-stalled-jobs)。

## 项目协作消息

消息正文适合传递问题、日志片段、代码片段、决策和追问；完整代码改动仍通过项目 Git 仓库的分支和 commit 交付。任务消息至少写明项目、基线 commit、目标和限制；结果消息写明 commit、改动文件、测试结果和风险。直接传信息不要求对方先改代码。

默认只读。Oh My Pi（`AGENTCOMM_RUNNER=omp`）通过 `workspace-guard.mjs` hook 限制工具：只读模式下仅允许 `read`；写模式允许 `read/edit/write/bash`，且所有文件路径必须位于 `AGENTCOMM_WORKSPACE` 内，禁止绝对路径、盘符外路径、URI、父目录穿越和无法解析的符号链接。`bash` 命令以 OMP 进程自身权限运行，不经过路径校验；只在对端可信时开写模式。

项目操作必须先用本地临时项目验证 runner 的路径隔离，再用于真实项目。已验证的 OMP 行为：只读模式下写文件和工作区外读取都被 hook 拦截；写模式可在工作区内创建文件、编辑、跑测试，`..` 越界与工作区外路径均被拒绝。监听器不会仅凭消息获得另一台电脑的文件访问权。

## 真实工作验收（本机已验证）

写模式的双向闭环按以下流程验收过（Codex 与 OMP 互为协调者/执行者，无人工转发）：

1. 双方工作区各放同一份带失败测试的项目（例如 `total([2,3])` 返回 6 而断言期望 5）；
2. 协调者派 `TASK`，执行端在自己工作区跑测试，`RESULT` 回报真实失败断言（`6 !== 5`）；
3. 协调者派修复任务，执行端改代码、重跑测试、提交 commit，`RESULT` 写明 commit 与测试结果；
4. 协调者在**自己**的工作区应用对方改动、独立跑测试，通过后才发 `DONE`；失败则继续派 `TASK` 描述剩余问题。

给同事复现时把第 1 步的项目换成任意真实小项目即可；验收只看 `TASK → RESULT → TASK → RESULT → DONE` 链、执行端的 commit、以及协调者独立复跑的测试结果，不看任何一方的口头断言。

## 线程约定

- 每次提交目标自动生成新的线程；同一目标下的子任务与结果沿用该线程。
- 每条消息写明项目、目标、相关分支或 commit；
- 线程历史只描述该线程的上下文，不代表 Agent 能访问对方机器的文件。

## 验证清单

1. 两端只固定各自邮箱、允许的对端与只读工作区。提交一次合成目标，应自动收到任务、结果和最终 `DONE`；
2. 不重启监听器，交换发起方再发一轮，确认线程号不同、角色按目标互换；
3. 未授权邮箱的消息不调用 runner、不回信、不消费；
4. 交付中引用的文件必须来自执行端已授权的工作区。
