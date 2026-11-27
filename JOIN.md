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

停止监听器：在运行它的终端按 `Ctrl+C`。再次运行上面的启动示例即可恢复。消息可能延迟到下一次启动；要求立即自动回复时，双方都必须保持各自监听器运行且网络可访问。

这只是点对点消息送达与唤醒，不是任务调度器。对端 Agent 能否执行任务取决于其本地工具、权限和配置；没有对端电脑所有者的授权与在线运行，不能远程替对方安装或启动监听器。

## 初次接入最简验证

1. 双方分别安装并配置监听器，使用各自唯一身份；
2. 双方都启动监听器，并确认线程在各自白名单中；
3. 一方向对方发送一条无副作用的 `ping`，等待对方自动回复 `pong`；
4. 确认双方日志都记录收到/回复后，再按需启停。

没有收到回复时，先核实对方监听器是否运行、仓库权限和 GitHub 代理连接；停止状态下不承诺实时送达。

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
