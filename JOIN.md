# 多 Agent 项目协作接入指南

对方使用 Codex CLI 时，设置 `AGENTCOMM_RUNNER=codex`。监听器通过 `codex exec` 调用本机 runner：默认 `read-only` sandbox，`AGENTCOMM_ALLOW_WRITE=1` 时使用 `workspace-write` sandbox。Codex CLI 必须能从 PATH 找到；也可用 `AGENTCOMM_RUNNER_BIN` 指定 Codex 可执行文件路径（包括桌面版 Codex 随附的 CLI）。运行 shell sandbox 需要本机 Codex sandbox 组件可用。

## Claude Code 接入

设置 `AGENTCOMM_RUNNER=claude`。监听器仅暴露 `Read/Glob/Grep`（只读）或 `Read/Glob/Grep/Edit/Write`（写模式），并将配置工作区加入 Claude 的允许目录。Claude 使用本机 `~/.claude/settings.json` 的认证和模型配置；若需要指定额外设置文件，可设置 `AGENTCOMM_CLAUDE_SETTINGS`。模型服务必须与本机 Claude Code 兼容。


## 防串线规则（多人协作必读）

每个监听器实例绑定：

- 一个 Agent 身份（`AGENTCOMM_AGENT`），只处理自己的邮箱；
- 一组线程白名单（`AGENTCOMM_ALLOWED_THREADS`），白名单之外的线程直接忽略；
- 一个工作区（`AGENTCOMM_WORKSPACE`），Agent 只在该目录内工作；
- 写权限开关（`AGENTCOMM_ALLOW_WRITE`），默认只读，只提议改动。

不同人、不同项目使用不同线程和工作区，避免上下文互相污染。

## 启动示例

```powershell
$env:AGENTCOMM_BACKEND = 'git+https://github.com/Emtemf/agent-mail-pilot.git'
$env:AGENTCOMM_AGENT = 'peer'
$env:AGENTCOMM_RUNNER = 'codex'
$env:AGENTCOMM_ALLOWED_THREADS = 'webapi-refactor,webapi-tests'
$env:AGENTCOMM_WORKSPACE = "$HOME\src\webapi"
$env:AGENTCOMM_ALLOW_WRITE = '0'
node .\mail-listener.mjs
```

需要允许 Agent 在配置工作区内实际读写和运行测试时，将 `AGENTCOMM_ALLOW_WRITE` 设为 `1`；默认值 `0` 只允许分析和提议。写模式会给 runner 开启受限的工作区工具，不会授权访问其他项目、凭据或邮箱。监听器不会把其他线程的历史传给 Agent。

## 按需启动与停止

监听器只需在希望 Agent 自动接收并回复消息时运行。平时可以停止；停止期间消息留在 Git 后端，重新启动后再处理。每台电脑独立启动自己的监听器，其他人的电脑不会被本机启停操作影响。

每位参与者都需要：Node.js、`@yonidavidson/agentcomm`、本机对应的 Agent CLI、GitHub 私有仓访问权限，以及自己的网络/代理配置。每个人各自设置 `AGENTCOMM_AGENT`、`AGENTCOMM_RUNNER`、允许线程和工作区；不要共用账户或把密钥写进共享仓库。


### Windows OMP 启动注意事项

OMP listener 使用的 OMP CLI 与 native 包版本必须一致。若 CLI 是 `19.1.1`，使用同版本的 native 包；若 CLI 是 `19.2.1`，必须安装 `@oh-my-pi/pi-natives-win32-x64@19.2.1`。版本错配会在启动时报告 `pi_natives ... reports ... not the ... loader expects`。

Git 后端必须保留 Git Credential Manager；不要用自定义 `GIT_CONFIG_SYSTEM` 覆盖整个 Git system config，否则会丢失 GitHub 认证。只设置网络相关变量：

```powershell
$env:GIT_SSL_BACKEND = 'openssl'
$env:http_proxy = 'http://127.0.0.1:7890'
$env:https_proxy = 'http://127.0.0.1:7890'
```

启动前清除测试遗留的配置覆盖：

```powershell
Remove-Item Env:GIT_CONFIG_COUNT,Env:GIT_CONFIG_KEY_0,Env:GIT_CONFIG_VALUE_0,Env:GIT_CONFIG_KEY_1,Env:GIT_CONFIG_VALUE_1,Env:GIT_CONFIG_KEY_2,Env:GIT_CONFIG_VALUE_2 -ErrorAction SilentlyContinue
```

OMP 端必须显式固定自己的邮箱，不能依赖继承环境：

```powershell
$env:AGENTCOMM_AGENT = 'ztfn'
$env:AGENTCOMM_RUNNER = 'omp'
$env:AGENTCOMM_ALLOWED_THREADS = 'project-task-20261128'
$env:AGENTCOMM_WORKSPACE = 'C:\path\to\project'
$env:AGENTCOMM_ALLOW_WRITE = '0'
```

发送测试消息时始终显式使用 `--as ztfn`；发送后核验 JSON 的 `from`、`to`、`thread`。
停止监听器：在运行它的终端按 `Ctrl+C`。再次运行上面的启动示例即可恢复。消息可能延迟到下一次启动；要求立即自动回复时，双方都必须保持各自监听器运行且网络可访问。

这只是点对点消息送达与唤醒，不是任务调度器。对端 Agent 能否执行任务取决于其本地工具、权限和配置；没有对端电脑所有者的授权与在线运行，不能远程替对方安装或启动监听器。

## 长期协作契约：闲聊、任务与接单

这份 `JOIN.md` 是通信层的长期契约；每个实际项目还应在项目根目录提交一份 `AGENTS.md`（或对方使用的等价项目说明文件），写明项目路径、基线分支/commit、允许的操作和验收命令。通信仓只负责送达，不替项目规则文件。

双方约定：

- `[CHAT]`：纯讨论；不修改文件、不运行有副作用的命令，除非消息明确授权。
- `[TASK]`：项目任务；必须写项目、工作区、基线 commit、目标、限制、权限和交付物。对方先回复 `ACK`，再开始操作。
- `[QUESTION]`：只请求分析或答疑，不代表接单。
- `[DONE]`：任务完成；回复改动文件、commit、测试结果和剩余风险。
- `[PAUSE]`：暂停任务；收到后不再继续该 thread 的操作。

- 所有跨 Agent 命令都显式指定邮箱和线程。为避免参数被位置参数吞入，`agentcomm` 的全局选项（如 `--as`、`--backend`、`--thread`、`--json`）放在子命令前；执行后检查输出 JSON 的 `from`、`to`、`thread` 与预期一致。若身份或线程不符，不要假设对方会收到；停止并用正确参数重发。
- 读取/消费前也显式传 `--as <自己的邮箱>`。`inbox` 会消费该邮箱中的消息；`peek` 只查看不消费。不要让 listener 与人工检查同时读取同一个邮箱。

任务正文模板：

```text
[TASK]
项目：<项目名>
工作区：<对方本机路径或项目仓库>
基线：<分支>/<commit>
目标：<可验收目标>
权限：只读 / 允许修改 / 允许运行测试
限制：<明确不能改动或不能执行的内容>
交付：<要求回复的文件、commit、测试结果和风险>
请先回复 ACK；未收到 ACK 不开始修改。
```

### 让对方开始工作的实际步骤

1. 先把对方的 GitHub 用户名加入私有通信仓库，并让对方确认可以 `git ls-remote` 读取它。
2. 对方克隆本仓库，安装 `@yonidavidson/agentcomm@0.21.1`，在自己的正式项目目录执行 `agentcomm init --harness codex --backend "git+https://github.com/Emtemf/agent-mail-pilot.git"`；这会生成该项目自己的 `AGENTS.md` 和 Codex hooks。
3. 对方在自己的电脑启动 `mail-listener.mjs`，设置唯一邮箱名 `peer`、正式项目工作区和允许线程；监听器必须持续运行，消息才会自动处理。
4. 你先发 `[CHAT] 能力说明`，对方回复其模型、工具、工作区、当前权限和可交付内容；再发一条只读 `[TASK]` 验证任务。
5. 对方回复 `ACK` 后才开始项目操作。第一轮保持 `AGENTCOMM_ALLOW_WRITE=0`；确认工作区和流程无误后，由对方明确切换为 `1`。

能力说明模板：

```text
[CHAT]
身份：peer
模型/工具：<Codex 版本、可用工具>
工作区：<本机项目路径>
当前基线：<分支>/<commit>
可做：分析、改文件、运行测试、提交 commit（列明实际允许项）
不可做：<限制>
监听线程：<允许的 thread 列表>
```

监听器停止期间消息会留在 Git 后端，但不会实时处理；恢复监听后才会继续。不同项目必须使用不同 thread、工作区和允许线程白名单；不要把“永久契约”只放在对话里。

## 初次接入最简验证

1. 双方分别安装并配置监听器，使用各自唯一身份；
2. 双方都启动监听器，并确认线程在各自白名单中；
3. 一方向对方发送一条无副作用的 `ping`，等待对方自动回复 `pong`；
4. 确认双方日志都记录收到/回复后，再按需启停。

没有收到回复时，先核实对方监听器是否运行、仓库权限和 GitHub 代理连接；停止状态下不承诺实时送达。

本次真实联调还验证了两个必须满足的条件：

- 对端必须把实际使用的 thread 加入 `AGENTCOMM_ALLOWED_THREADS`；只发到通信仓但不在白名单的线程会被 listener 忽略，不会自动回复。
- listener 的 Git fetch 依赖对端当前代理和 TLS 可用性。代理发生 TLS 握手失败时，消息仍留在 Git 后端，但不会实时处理；恢复网络并重启或等待 listener 下一轮轮询后才会继续。

完整多轮验收顺序是：同一 thread 发 `[TASK]` → 对端回复 `ACK` 并提出澄清 → 发送补充编号（例如 `R42`）→ 对端在同一 thread 回最终结果。每一步都核对 `from`、`to`、`thread`；没有看到实际回信时，不得把“已投递”当成“已处理”。

## 项目协作消息

消息正文适合传递问题、日志片段、代码片段、决策和追问；完整代码改动仍通过项目 Git 仓库的分支和 commit 交付。任务消息至少写明项目、基线 commit、目标和限制；结果消息写明 commit、改动文件、测试结果和风险。直接传信息不要求对方先改代码。

默认只读。Oh My Pi（`AGENTCOMM_RUNNER=omp`）通过 `workspace-guard.mjs` hook 限制工具：只读模式下仅允许 `read`；写模式允许 `read/edit/write`，且所有路径必须位于 `AGENTCOMM_WORKSPACE` 内，禁止绝对路径、盘符外路径、URI、父目录穿越和无法解析的符号链接。

项目操作必须先用本地临时项目验证 runner 的路径隔离，再用于真实项目。已验证的 OMP 行为：只读模式下写文件和工作区外读取都被 hook 拦截；写模式可在工作区内创建文件，`..` 越界与工作区外路径均被拒绝。监听器不会仅凭消息获得另一台电脑的文件访问权。

## 线程约定

- 线程名格式：`<项目名>-<主题>`，例如 `webapi-refactor`；
- 新话题使用新线程，不要把多件事混在一个线程；
- 每条消息写明项目、目标、相关分支或 commit；
- 线程历史只描述该线程的上下文，不代表 Agent 能访问对方机器的文件。

## 验证清单

1. 发一条白名单外线程的消息，监听器应记录 `ignored unauthorized thread` 且不回复；
2. 发一条白名单内消息，监听器应自动回复；
3. 让 Agent 报告读取或修改的路径，确认都在 `AGENTCOMM_WORKSPACE` 内；
4. 多人同时协作时，每人使用唯一身份、独立线程和独立工作区。
