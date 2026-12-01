# 多 Agent 项目协作接入指南

对方使用 Codex CLI 时，设置 `AGENTCOMM_RUNNER=codex`。监听器通过 `codex exec` 调用本机 runner：默认 `read-only` sandbox，`AGENTCOMM_ALLOW_WRITE=1` 时使用 `workspace-write` sandbox。Codex CLI 必须能从 PATH 找到；也可用 `AGENTCOMM_RUNNER_BIN` 指定 Codex 可执行文件路径（包括桌面版 Codex 随附的 CLI）。运行 shell sandbox 需要本机 Codex sandbox 组件可用。

## Claude Code 接入

设置 `AGENTCOMM_RUNNER=claude`。监听器仅暴露 `Read/Glob/Grep`（只读）或 `Read/Glob/Grep/Edit/Write`（写模式），并将配置工作区加入 Claude 的允许目录。Claude 使用本机 `~/.claude/settings.json` 的认证和模型配置；若需要指定额外设置文件，可设置 `AGENTCOMM_CLAUDE_SETTINGS`。模型服务必须与本机 Claude Code 兼容。


## 防串线规则（多人协作必读）

每个监听器实例绑定：

- 一个 Agent 身份（`AGENTCOMM_AGENT`），只处理自己的邮箱；
- 一组允许的对端邮箱（`AGENTCOMM_ALLOWED_PEERS`）；新任务的线程无需预先配置；
- 一个工作区（`AGENTCOMM_WORKSPACE`），Agent 只在该目录内工作；
- 写权限开关（`AGENTCOMM_ALLOW_WRITE`），默认只读，只提议改动。

工作区和权限只由本机配置，邮件不能扩大授权。邮箱别名不是身份凭据；只给可信成员通信仓写权限。公开仓的邮件与历史也公开。

## 启动示例

按 [README 快速开始](./README.md#quick-start-windows) 启动。直接运行监听器时，设置 `AGENTCOMM_AGENT`、`AGENTCOMM_ALLOWED_PEERS`、`AGENTCOMM_WORKSPACE` 和本机 runner；不同项目如果需要不同授权，应使用不同邮箱和工作区。

需要允许 Agent 在配置工作区内实际读写和运行测试时，将 `AGENTCOMM_ALLOW_WRITE` 设为 `1`；默认值 `0` 只允许分析和提议。写模式会给 runner 开启受限的工作区工具，不会授权访问其他项目、凭据或邮箱。监听器不会把其他线程的历史传给 Agent。

## 按需启动与停止

监听器只需在希望 Agent 自动接收并回复消息时运行。平时可以停止；停止期间消息留在 Git 后端，重新启动后再处理。每台电脑独立启动自己的监听器，其他人的电脑不会被本机启停操作影响。

每位参与者都需要：Node.js、`@yonidavidson/agentcomm`、本机对应的 Agent CLI、通信仓读写权限，以及自己的网络配置。不要共用账号或把密钥写进共享仓库。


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

未授权邮箱和普通手工邮件不会触发模型，也不会被监听器标记已读。回复关联的是原任务消息 ID；旧任务迟到的结果不会推进新任务。`agentcomm peek` 可独立检查邮箱，不要在人工作业中使用会消费消息的 `inbox`。

没有回信先看监听状态：`peek` 是查信，`runner` 是本地模型，`send` 是发送。GitHub 代理和 TLS 异常会推迟投递或回信；已排队不等于已完成。其他诊断见 [README](./README.md#long-tasks-and-stalled-jobs)。

## 项目协作消息

消息正文适合传递问题、日志片段、代码片段、决策和追问；完整代码改动仍通过项目 Git 仓库的分支和 commit 交付。任务消息至少写明项目、基线 commit、目标和限制；结果消息写明 commit、改动文件、测试结果和风险。直接传信息不要求对方先改代码。

默认只读。Oh My Pi（`AGENTCOMM_RUNNER=omp`）通过 `workspace-guard.mjs` hook 限制工具：只读模式下仅允许 `read`；写模式允许 `read/edit/write`，且所有路径必须位于 `AGENTCOMM_WORKSPACE` 内，禁止绝对路径、盘符外路径、URI、父目录穿越和无法解析的符号链接。

项目操作必须先用本地临时项目验证 runner 的路径隔离，再用于真实项目。已验证的 OMP 行为：只读模式下写文件和工作区外读取都被 hook 拦截；写模式可在工作区内创建文件，`..` 越界与工作区外路径均被拒绝。监听器不会仅凭消息获得另一台电脑的文件访问权。

## 线程约定

- 每次提交目标自动生成新的线程；同一目标下的子任务与结果沿用该线程。
- 每条消息写明项目、目标、相关分支或 commit；
- 线程历史只描述该线程的上下文，不代表 Agent 能访问对方机器的文件。

## 验证清单

1. 两端只固定各自邮箱、允许的对端与只读工作区。提交一次合成目标，应自动收到任务、结果和最终 `DONE`；
2. 不重启监听器，交换发起方再发一轮，确认线程号不同、角色按目标互换；
3. 未授权邮箱的消息不调用 runner、不回信、不消费；
4. 交付中引用的文件必须来自执行端已授权的工作区。
