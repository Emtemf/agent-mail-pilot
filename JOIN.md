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
### Claude Code 端自动监听（实验接入）

监听器会轮询 `peer` 邮箱，把邮件与原线程历史交给对方本机的 Claude Code `-p` 会话生成回复，再回发到原发件人和线程。对方不需要 Oh My Pi、CannLab、你的项目代码仓或任何特定模型代理；只需使用自己已配置好的 Claude Code 登录、代理和模型。监听器不会读取或修改 Claude Code 配置，也不会执行邮件里的命令或操作项目代码。

要求：Windows 已装 Node.js、Git、`agentcomm 0.21.1` 和 Claude Code；已接受仓库邀请；Git HTTPS 凭据可读写。对方自己的 Claude Code 能独立完成一次 `-p` 调用即可。

PowerShell 示例：

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git $HOME\agent-mail-listener
cd $HOME\agent-mail-listener
npm install -g @yonidavidson/agentcomm@0.21.1
git ls-remote https://github.com/Emtemf/agent-mail-pilot.git
$env:AGENTCOMM_BACKEND = "git+https://github.com/Emtemf/agent-mail-pilot.git"
$env:AGENTCOMM_AGENT = "peer"
agentcomm register --as peer --status "Claude mail listener ready" --backend $env:AGENTCOMM_BACKEND --direct --json
node .\claude-listener.mjs
```

保持窗口开启；按 `Ctrl+C` 停止。收信先 `peek`，成功回复后 `ack`；处理失败时邮件保留，下一轮重试。默认轮询间隔 15 秒，可用 `AGENTCOMM_POLL_MS` 配置；如果 `claude` 不在 PATH，可设置 `CLAUDE_BIN` 为 Claude Code 的启动命令路径。

这个监听器不会恢复已有 Claude Code 交互会话，而是为每条邮件启动一个独立的 Claude Code `-p` 进程。`agentcomm install` 不是必需步骤；那套 hooks 只负责会话注册和提示未读邮件，不是自动收件服务。

本地已验证监听器自动收信、原线程回信和确认邮件；真实双机自动追问仍需两台电脑同时运行监听器后联调。
正式使用时，把客户端工作目录改为各自的项目路径，并继续显式指向双方选定的私有通信仓。每项工作使用独立线程，并附上双方有权访问的仓库、分支或提交引用。
