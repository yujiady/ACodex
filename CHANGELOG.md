# 更新日志

## 0.1.1

跨平台终端命令与沙箱兼容性修复。

### 修复

- 修复 macOS 与 Linux 从 Finder、Dock 或桌面菜单启动时 PATH 只包含系统目录，导致终端命令找不到 `node`、`npm`、`brew`、Git 等用户工具的问题；启动时从登录 shell 读取 PATH 并合并 Homebrew、`~/.local/bin`、`/snap/bin`，已有完整 PATH 时不增加额外开销。
- 修复 Unix 执行环境沿用 Windows 变量白名单的问题：放行 `TMPDIR`、`SHELL`、`SSH_AUTH_SOCK`、`XDG_*`、`DISPLAY`、`WAYLAND_DISPLAY`、`DBUS_SESSION_BUS_ADDRESS`；模型密钥、代理与 `NODE_OPTIONS` 仍被剔除。
- 修复自动批准模式下含 `|`、`;`、`$`、括号的 Unix 只读命令仍需逐次弹窗的问题：新增 POSIX 只读命令表，并按 git 子命令判定是否可复用任务授权。
- 修复 Ubuntu 23.10 及更新版本默认限制非特权用户命名空间导致 bwrap 无法启动的问题：「检查沙箱」会给出可复制的 AppArmor 放行命令，`.run` 安装器自动完成配置，命令失败时也会附带修复步骤。
- 修复 Ubuntu 24.04 起 `libgtk-3-0`、`libatspi2.0-0` 改名导致 `.deb` 安装依赖不满足的问题，依赖声明改为新旧包名备选。
- 直接下载 AppImage 的用户现在可以在「帮助 → 检查沙箱」看到缺少的系统组件与对应发行版的安装命令。

### 验证

- 新增四平台 CI：Windows、macOS、Ubuntu 22.04、Ubuntu 24.04 每次提交都执行 lint 与全部测试；手动触发可构建未签名安装包并验收真实沙箱边界。
- 本地 203 项测试中 199 项通过，4 项由对应平台的 CI 任务执行；四个平台任务均通过。

## 0.1.0

首个正式版本。

### 新增功能

- 跨平台桌面 AI 工作台（Windows / macOS / Linux），简体中文与英文界面，浅色与深色主题。
- 多模型连接配置，支持 OpenAI 兼容、Anthropic Messages、OpenAI Responses 三种流式协议，可一次批量添加多个 Model ID。
- 空间与任务：侧栏分组、历史搜索、置顶与归档、独立任务窗口、Markdown 导出。
- 本地项目：文件树浏览、文本编辑、全文搜索、附件与 PDF/Office/表格解析。
- Agent 工具：列目录、读文件、搜索、改写文件、执行终端命令；写操作与命令逐次审批，提供每次询问、自动批准、完全访问三档权限。
- 安全：渲染进程沙箱、IPC 白名单与来源校验、CSP、API Key 存入系统密钥环、终端命令在系统沙箱内运行。
- 内置联网搜索（免密钥必应 RSS，可选 DuckDuckGo、Tavily、SearXNG）；文档问答默认本地检索，只向模型发送有界片段。
- 启动自动检查更新，应用内查看更新历史并下载安装。

### 说明

- 安装包暂未签名，首次运行可能被系统拦截：Windows 会显示 SmartScreen 提示，macOS 会提示“来自未识别的开发者”。请只从本项目 GitHub Releases 下载，并核对附件中的 SHA256SUMS.txt；确认来源后，Windows 选择“更多信息 → 仍要运行”，macOS 在“系统设置 → 隐私与安全性”中允许打开。正式发布版本会接入代码签名。
- 0.1.0 使用独立的 ACodex 数据目录，不自动迁移旧版 ForgeDesk 的会话与密钥。
