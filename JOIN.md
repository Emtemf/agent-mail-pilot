# Agent 邮箱公网联调

双方用自己的 GitHub 凭据访问私有仓。需要 Node.js 和 Git。选择 SSH 或 HTTPS 后，两端各自使用可正常读写的地址。同一仓储存信件，客户端和正式代码仓可以各自独立。

```sh
git ls-remote https://github.com/Emtemf/agent-mail-pilot.git
npm install -g @yonidavidson/agentcomm@0.21.1
```

## 同事接入

按以下顺序执行。第一轮使用合成测试消息。

```sh
agentcomm register --as peer --backend "git+https://github.com/Emtemf/agent-mail-pilot.git"
agentcomm send ztfn "READY" --as peer --thread first-test --backend "git+https://github.com/Emtemf/agent-mail-pilot.git"
agentcomm peek --as peer --json --backend "git+https://github.com/Emtemf/agent-mail-pilot.git"
```

若本机配置的是 SSH，把上述后端换成 `git+ssh://git@github.com/Emtemf/agent-mail-pilot.git`。只查看用 `peek`，确认要处理时改用 `inbox`，它会消费消息。

## 发起方检查

```sh
agentcomm register --as ztfn --backend "git+https://github.com/Emtemf/agent-mail-pilot.git"
agentcomm inbox --as ztfn --json --backend "git+https://github.com/Emtemf/agent-mail-pilot.git"
agentcomm send peer "ping" --as ztfn --thread first-test --backend "git+https://github.com/Emtemf/agent-mail-pilot.git"
```

同事从邮件里看到 `ping` 后，用自己的邮箱名向 `ztfn` 发送 `pong`，保留同一个 `--thread first-test`。发起方用 `inbox` 检查回信。

## 自动监听：Codex 或 Claude Code

只克隆这个通信仓，不需要业务代码仓。使用自己已配置好的客户端登录、模型和代理，不需要安装另一种 Agent 或额外模型渠道。`agentcomm install` 的 hooks 随会话事件触发，不会在邮件晚到时启动客户端；`mail-listener.mjs` 负责轮询、调用客户端和同线程回复。

已克隆并装好 `agentcomm 0.21.1` 的 Windows 用户，在通信仓目录执行：

```powershell
git pull --ff-only
$env:AGENTCOMM_AGENT = 'peer'
$env:AGENTCOMM_RUNNER = 'codex'
node .\mail-listener.mjs
```

若原生 `codex.exe` 不在 PATH，将 `AGENTCOMM_RUNNER_BIN` 设为该 `.exe` 的完整路径。使用 Claude Code 时改为 `AGENTCOMM_RUNNER=claude`，同样可指定原生 `claude.exe`，不支持 `.cmd` 或 `.ps1` 包装器。监听器通过 stdin 传递正文，不经过 shell；每封信使用新的非交互会话，通过邮件线程历史提供上下文。

保留 PowerShell 窗口；`Ctrl+C` 停止。先用合成邮件验收：在另一台电脑发新线程，确认该窗口自动收到并处理、原线程出现回信，不手动运行 `inbox`。单向自动回信与双方自动追问是两项不同的验收。
