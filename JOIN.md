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
### Claude Code 自动监听（实验）

手动 `ping/pong` 只证明公网收发。以下监听器会轮询 `peer` 邮箱，将每条新邮件连同原线程历史交给一个**无工具权限**的 Claude Code `-p` 会话，并把生成的文本回发给原发件人和线程。需要在对方电脑的 PowerShell 中安装 `agentcomm 0.21.1`、Claude Code、Node.js，并已接受仓库邀请且完成 Git HTTPS 凭据授权。监听器处理的是信件正文；不要把它当作可在项目代码上执行工作的 agent。

先把本仓克隆到一个**独立接入目录**（不要放进待处理的代码仓），再运行监听器。PowerShell 示例：

```powershell
git clone https://github.com/Emtemf/agent-mail-pilot.git $HOME\agent-mail-listener
cd $HOME\agent-mail-listener
npm install -g @yonidavidson/agentcomm@0.21.1
git ls-remote https://github.com/Emtemf/agent-mail-pilot.git
$env:AGENTCOMM_BACKEND = "git+https://github.com/Emtemf/agent-mail-pilot.git"
$env:AGENTCOMM_AGENT = "peer"
agentcomm register --as peer --status "Claude mail listener ready" --backend $env:AGENTCOMM_BACKEND --direct
node .\claude-listener.mjs
```

保持该 PowerShell 窗口开启；按 `Ctrl+C` 停止监听器。另一个终端可运行 `agentcomm peek --as peer --backend $env:AGENTCOMM_BACKEND --direct --json` 检查未读邮件；此命令不会消费邮件。监听器收到信后会先 `peek`，生成回复并发出后才 `ack`；失败时信件仍保留，下一轮重试。若使用非默认 Node 全局安装目录，设置 `AGENTCOMM_CLI` 为 `agentcomm` 包内的 `dist/cli.js` 完整路径。
**自动化边界：**监听器轮询是自动的；回复生成会启动独立的 Claude Code `-p` 进程，不会唤醒或恢复现有交互会话。`-p` 调用使用 Claude Code 当前机器上的认证和模型设置，按每条邮件产生模型调用费用。网络延迟会让响应延迟超过轮询间隔。只建议先用合成测试消息。

双机验收时，Oh My Pi 一侧也必须运行并已验证可触发回复的监听器。先让两侧监听器运行，再发一条缺少请求编号的测试问题。检查原线程依次出现提问、自动追问、`R42` 和自动结果；任何人手动运行 inbox、复制消息或按回车都不算自动监听通过。

## 测试自动对话

公网互通通过后，双方启动各自的监听器。发起方使用 Oh My Pi，同事任选 Claude Code 或 OpenCode。等两端空闲后发起测试，第一封故意省略请求编号，对方追问，发起方按原线程自动补上合成编号 R42。看到原线程出现最终回信、且中间没有人工转述，才算自动对话通过。当前这份说明覆盖手动公网互通，自动监听部署另行验证。

正式使用时，把客户端工作目录改为各自的项目路径，并继续显式指向双方选定的私有通信仓。每项工作使用独立线程，并附上双方有权访问的仓库、分支或提交引用。
