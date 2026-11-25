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

## 测试自动对话

公网互通通过后，双方启动各自的监听器。发起方使用 Oh My Pi，同事任选 Claude Code 或 OpenCode。等两端空闲后发起测试，第一封故意省略请求编号，对方追问，发起方按原线程自动补上合成编号 R42。看到原线程出现最终回信、且中间没有人工转述，才算自动对话通过。当前这份说明覆盖手动公网互通，自动监听部署另行验证。

正式使用时，把客户端工作目录改为各自的项目路径，并继续显式指向双方选定的私有通信仓。每项工作使用独立线程，并附上双方有权访问的仓库、分支或提交引用。
