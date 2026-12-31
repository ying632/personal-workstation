# H.D.D. 个人工作站

在 Windows 上用一个本地网页组织多成员讨论和项目执行。四个工位可以分别绑定不同的模型和账号，在同一项目下按话题保存发言、执行记录与文件变更。

## 开始使用

需要 Windows x64、Node.js 24 或更高版本，以及 .NET Framework 4.x 的 64 位 C# 编译器。首次运行受监管的任务时，工作站会从源码构建 Windows 进程监管器。

1. 在独立目录检出本仓库。把要处理的项目放在工作站安装目录之外。
2. 双击 `启动工作站.cmd`，或在仓库根目录运行 `npm start`。启动器会打开带本机会话授权的浏览器页面，服务监听 `127.0.0.1:43187`。
3. 打开「账号与额度」，刷新已配置的通道并绑定工位。先用模拟数据确认接收人、权限与计费方式。
4. 结束任务后双击 `停止工作站.cmd`，或运行 `npm stop`。

网页和服务使用 Node.js 内置模块。仓库包含代码、运行时校验清单、测试和界面资源。模型客户端、Python 环境、登录状态及密钥需要在使用的电脑上单独准备。

## 群聊与执行

| 操作 | 用法 |
| --- | --- |
| 发起讨论 | 输入 `@所有人 先比较两种方案`。默认一轮，最多五轮，首轮独立回答，后续依次互评。 |
| 中途调整 | 讨论时输入新要求并按 Enter。已完成的发言保留，未完成的发言按调整后的要求重新尝试。 |
| 恢复中断 | 在当前话题发送「继续」或「接着」，也可选「调整后继续」。有多个候选时先选定任务。 |
| 请求执行 | 明确写出动作、目录和交付物，例如「在 outputs 下生成验收报告，不修改现有文件」。核对输入框中的权限提示再发送。 |
| 查看历史 | 在成员回复的详情中切换执行记录。遇到待核对任务，先检查现场和文件变更。 |

只读讨论使用工作副本。原生执行可直接操作项目，部分操作需要在发起任务的窗口审批。自然语言识别可能误判，原文件保护要求会随任务传递。重要项目应另有版本控制或备份。按量通道可能产生费用，中断和重试也可能计费。

## 本机通道

| 通道 | 配置要点 |
| --- | --- |
| Codex | 使用已登录的 Codex 客户端和与 `runtime/codex.json` 匹配的可执行文件。可用 `WORKSTATION_CODEX_EXE` 指定绝对路径，运行 `npm run check:codex` 核对版本和摘要。 |
| Codex / Sub2API | 读取用户目录中的 `.codex/config.toml` 和环境变量 `SUB2API_API_KEY`。地址须与 `runtime/sub2api.json` 的摘要匹配。 |
| DeepSeek | Harness 通道使用本机 CLI，当前路径见 `src/adapters/index.js`。官方 API 通道单独读取用户目录下的 `.dsh/.credentials.yaml`。 |
| Google Antigravity | 使用工作站专用的 CLI 和独立登录目录。版本与只读配置见 `runtime/antigravity.json`、`runtime/agy-analysis.json`。安装后使用 `登录 Google 工作站.cmd` 登录并核对超额点数设置。 |

本机运行时目录为 `%LOCALAPPDATA%\PersonalWorkstation\runtime`，其中 Codex 默认位置为 `codex\bin\codex.exe`，Antigravity 为 `antigravity\agy.exe`。使用隔离 Python 工具还需要与 `runtime/python.json` 对应的环境。构建脚本 `scripts/build-python.js` 使用本机 Python 3.9、指定的 Python 3.12 目录和离线依赖目录 `wheels312`。运行构建会更新本地校验清单。

## 测试

在准备好本机运行时后，使用 PowerShell 7 运行以下命令。全新检出时先单独构建进程监管器，避免多个测试进程同时进行首次编译。`clean:build` 会构建当前版本，并清理构建目录中的旧版监管器。

```powershell
$env:WS_TEST_PWSH = (Get-Command pwsh.exe).Source
npm run clean:build
node --import ./test/project-temp.js --test --test-concurrency=2 test/*.test.js
```

测试使用模拟模型，并实际检查 Windows 子进程、文件隔离和中断恢复。临时测试目录策略见 `test/project-temp.js`。浏览器验收另需 Chrome 和 Playwright，可运行 `node 验收/阶段5.3/四人两轮.mjs`。单独的实时通道验证脚本可能调用真实服务，运行前请核对账号和计费。

## 隐私与资源

本机状态位于 `%LOCALAPPDATA%\PersonalWorkstation\stage1`。不要提交该目录、登录信息、带授权片段的启动链接或个人项目数据。工作站网页只在本机提供服务，派发任务时仍会把相关内容交给所选模型服务。

四张头像的来源和替换方法见 [工位头像说明](web/avatars/README.md)。原图权利归相应权利人，公开分发前请确认授权或替换为自有素材。
