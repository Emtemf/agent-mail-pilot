# 多 Agent 邮件协作接入指南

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

需要允许改文件时，先确认工作区和线程无误，再将 `AGENTCOMM_ALLOW_WRITE` 设为 `1`。监听器不会把其他线程的历史传给 Agent。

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
