# ACodex

跨平台桌面 AI 工作台：中英文界面，可接入任意兼容模型，在本地项目里读写文件、执行命令。

## 快速开始

```sh
npm ci
npm start
```

需要 Node.js 24.15+，Windows 10/11、macOS 或桌面 Linux；首次运行会下载 Electron。

打开「设置」填写连接名称、Base URL、模型 ID 和 API Key，可先「测试连接」再保存。本机 Ollama 可不填 Key。

| 协议 | 适用服务 | Base URL 示例 |
| --- | --- | --- |
| OpenAI 兼容 | OpenAI、DeepSeek、Ollama 及各类网关 | `https://api.openai.com/v1` |
| Anthropic Messages | Claude | `https://api.anthropic.com/v1` |
| OpenAI Responses | 支持 `/responses` 的模型 | `https://api.openai.com/v1` |

地址由提供商定义，应用按协议自动追加 `/chat/completions`、`/messages` 或 `/responses`。

## 主要能力

- **空间与任务**：侧栏按「空间 → 任务」组织，支持历史搜索、置顶、归档、独立任务窗口、Markdown 导出。
- **模型**：多连接配置、批量添加 Model ID、思考强度与上下文窗口调节、流式回复与用量统计、超长会话自动摘要。
- **项目**：打开本地文件夹、文件树浏览与编辑、全文搜索、附件与 PDF/Office/表格解析。
- **Agent**：列目录、读文件、搜索、改写文件、执行终端命令；写操作与命令逐次审批。
- **安全**：渲染进程沙箱、IPC 白名单与来源校验、CSP、API Key 存入系统密钥环、终端在系统沙箱内运行。
- **界面**：中英文、浅色/深色与多主题、字号调节；启动自动检查更新，应用内查看更新历史。
- **打包**：Windows NSIS、macOS DMG/ZIP、Linux AppImage/DEB。

## 工程结构

| 目录 | 环境 | 职责 |
| --- | --- | --- |
| `electron/` | 主进程 | 窗口、状态持久化、模型调用、工具执行、沙箱、文件与文档能力 |
| `electron/ipc/` | 主进程 | 按领域注册 IPC 通道，只做参数转接 |
| `src/` | 渲染层 | 界面与交互，纯前端 ES Module，不接触 Node API |
| `scripts/` | 构建机 | 打包、发布、图标生成等一次性任务 |
| `tests/` | Node | `node --test` 单元测试与 Playwright 验收 |
| `build/` | 打包器 | 图标、NSIS 脚本等打包期资源 |

主进程分层：

```text
main.cjs         启动编排：创建 runtime、窗口、注册 IPC
runtime.cjs      唯一状态持有者（状态/空间/窗口/密钥/持久化队列）
ipc/*.cjs        通道注册，统一经 handle.cjs 校验来源
agent-run.cjs    一次运行：上下文整理、模型调用、工具执行、事件推送
agent-tools.cjs  工具实现与审批、沙箱、结果截断
provider.cjs     openai / responses / anthropic 三种协议的组装与流式解析
```

渲染层：`app.js` 是组合根，只做装配；`message-html.js` 放纯模板函数（可单测）；其余 `*-panel.js`、`*-picker.js` 为独立部件，通过回调读写状态；`*.css` 与部件同名，按加载顺序覆盖 `styles.css`。

约定：

- 状态只有一个出口，持久化字段读写都经过 `runtime`，模块间不共享可变全局。
- 依赖用工厂注入（`createRuntime`、`createAgentTools`、`createHandle` 等），避免循环 require。
- IPC 处理器只做转接，参数校验后调用领域函数，异常统一经 `handle` 记录并翻译。
- 主进程不认识界面；渲染层不 `require`、不读文件、不发请求，所有能力经 IPC 暴露。

依赖方向 `src/ ──IPC──▶ electron/ipc/ ──▶ electron/agent-* ──▶ 领域服务 / provider`，反向依赖一律不允许。

一次对话的链路：渲染层 `invoke('agent:start')` → `ipc/chat-ipc.cjs` 校验来源 → `agent-run` 整理历史 → `provider.completion` 流式请求 → `agent-tools.executeTool` 执行工具（写操作先审批，命令走沙箱）→ `agent:event` 增量推送 → `runtime.persist` 落盘。

扩展点：

- **IPC 通道**：`ipc/<领域>-ipc.cjs` 里 `handle()` → `preload.cjs` 白名单加同名通道 → `npm test`（`tests/ipc-channels.test.cjs` 校验两者一致）。
- **Agent 工具**：`tool-specs.cjs` 声明 schema → `agent-tools.cjs` 的 `executeTool` 加分支（写操作复用 `approvedWrite`，命令复用 `approvedCommand`）。
- **设置分页**：`src/index.html` 加 `tab-*` → `settings-panel.js` 的 `selectTab` 接入显隐 → 保存复用已有 IPC，不为单个字段新增通道。

`electron/` 保持扁平：项目没有构建工具，模块靠相对路径 require，打包配置用 `electron/spreadsheet*.cjs` 这类通配匹配原生依赖，物理分层会同时牵动打包与测试路径。文件数超过约 60 个时再按 `agent/`、`sandbox/`、`document/` 分组。

## 开发与验证

```sh
npm run lint       # ESLint，0 error 为目标，warning 是复杂度提示
npm test           # node --test
npm run test:ui    # Playwright 界面验收
npm run preflight  # 发版前必跑：lint + 全部单元测试
npm run icon       # 重新生成图标
```

`tests/platform-guard.test.cjs` 在任意系统上检查文件名大小写、shell 脚本换行与执行位、打包资源存在性、图标规格和未声明依赖，把「本地通过、其他平台构建失败」提前到提交阶段。

## 打包与发布

```sh
npm run pack
npm run dist:win -- --x64      # 亦支持 --arm64
npm run dist:mac -- --arm64    # 亦支持 --x64
npm run dist:linux -- --x64
npm run dist:source            # 仅源码
```

产物在 `artifacts/installers/<系统>/<架构>/`。推送 `v*` 标签触发六平台构建验收与 Release 发布，更新说明取自 [CHANGELOG.md](CHANGELOG.md) 对应版本章节。

当前安装包为未签名构建，Windows 可能出现 SmartScreen 拦截、macOS 可能出现 Gatekeeper 提示。请先确认下载链接来自 `github.com/yujiady/ACodex/releases`，并用 Release 附件中的 `SHA256SUMS.txt` 核对文件哈希；确认无误后按系统提示允许运行即可，不建议关闭系统安全功能。正式分发版本会接入代码签名。

## 数据位置

Windows `%APPDATA%/ACodex`、macOS `~/Library/Application Support/ACodex`、Linux `~/.config/ACodex`。`state.json` 存会话与配置，`backups/` 存改写前的文件，`logs/` 存日志。会话与备份尚未整体加密，请按敏感数据管理，不要提交到 Git。

## 许可

见 [LICENSE](LICENSE)。
