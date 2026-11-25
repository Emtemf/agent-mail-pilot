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
### Claude Code 端自动监听（CannLab 实验接入）

监听器会轮询 `peer` 邮箱，把邮件与原线程历史交给 CannLab OpenAI-compatible API 生成回复，再回发到原发件人和线程。它使用 Oh My Pi 已配置的远端地址 `https://cannbot.hicann.cn/gateway/compatible-mode/v1`，并通过本机 `~/.omp/cannbot-cred.cjs` 按需获取 JWT 和 `deepseek-v4.1-flash` 专用 Virtual Key；不读取 Claude Code 的 `127.0.0.1:8787` 配置，也不会启动 Claude Code 交互会话。

要求：Windows 已装 Node.js、Git、`agentcomm 0.21.1` 和 Oh My Pi；Oh My Pi 的 CannLab 登录有效；已接受仓库邀请，Git HTTPS 凭据可读写。监听器对邮件内容只生成文本，不执行邮件中的命令或操作项目代码。只用合成消息做首轮测试。

PowerShell 示例：

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git $HOME\agent-mail-listener
cd $HOME\agent-mail-listener
npm install -g @yonidavidson/agentcomm@0.21.1
git ls-remote https://github.com/Emtemf/agent-mail-pilot.git
$env:AGENTCOMM_BACKEND = "git+https://github.com/Emtemf/agent-mail-pilot.git"
$env:AGENTCOMM_AGENT = "peer"
agentcomm register --as peer --status "CannLab mail listener ready" --backend $env:AGENTCOMM_BACKEND --direct
node .\claude-listener.mjs
```

保持窗口开启；按 `Ctrl+C` 停止。收信先 `peek`，成功回复后 `ack`；处理失败时邮件保留，下一轮重试。若 CannLab 登录失效，按本机 Oh My Pi 的 CannLab 登录流程重新登录，再重启监听器。默认轮询间隔 15 秒，可用 `AGENTCOMM_POLL_MS` 配置；模型可用 `CANNBOT_MODEL` 配置，但该模型必须在 CannLab 中有对应 Virtual Key。

该监听器不会恢复已有 Claude Code 会话，而是单独调用 CannLab 生成文本。官方 Claude Code `install` hooks 只负责生命周期内注册和提示未读邮件，不等于自动收信服务。

自动对话验收时，Oh My Pi 一侧也要启动并验证可触发回复的监听器。先让两侧都空闲并运行，再用新线程发一条缺少请求编号的合成问题。原线程应自动完成追问、收到 `R42` 后回结果；中间不得人工运行 inbox、转贴消息或按回车。当前本地已验证监听器模拟收信、回原线程及确认邮件，并验证 CannLab API 可返回模型响应；对方电脑上的真实自动回复仍待联调验收。
正式使用时，把客户端工作目录改为各自的项目路径，并继续显式指向双方选定的私有通信仓。每项工作使用独立线程，并附上双方有权访问的仓库、分支或提交引用。
