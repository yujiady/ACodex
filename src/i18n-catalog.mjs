const english = Object.fromEntries(`
应用菜单	Application menu
收起空间面板	Hide workspace panel
展开空间面板	Show workspace panel
更新历史	Update History
有新版本	Update Available
发现新版本 v{version}，点击查看更新	Version {version} is available. Click to view the update.
关闭更新历史	Close Update History
正在加载更新历史…	Loading update history…
更新历史加载失败。	Unable to load update history.
暂无更新历史。	No update history is available.
此版本未提供更新说明。	No release notes were provided for this version.
查看发布页	View Release Page
加载更多	Load More
正在准备安装	Preparing to install
数据已保存，即将关闭应用并启动安装程序。请在安装窗口中查看进度，完成后启动新版。	Your data is saved. The app will close and launch the installer. Follow progress in the installer, then launch the new version when finished.
数据已保存，即将退出应用并安装更新，完成后自动重新打开。请稍候。	Your data is saved. The app will close to install the update and reopen when finished. Please wait.
更新将打开 Windows 安装进度窗口；如出现系统授权提示，请允许安装。应用关闭表示正在交接安装。	Windows will show the installation progress. Allow the system permission prompt if shown. The app closes to hand over to the installer.
此版本未提供功能更新摘要，请查看发布页。	No feature summary was provided for this version. See the release page.
无法公开访问更新仓库，请联系发布者检查仓库权限和地址。	The update repository is not publicly accessible. Contact the publisher to check its permissions and address.
仍有未保存的输入或文件修改。现在重启会丢失这些内容，继续更新？	There are unsaved drafts or file changes. Restarting now will discard them. Continue updating?
更新已下载，存在未保存内容或窗口尚未确认，请处理后再次点击立即更新。	The update is downloaded, but a window has unsaved content or has not confirmed. Resolve it and click Update Now again.
立即更新	Update Now
手动下载	Manual Download
当前安装形式不支持应用内更新	This installation does not support in-app updates
点击立即更新，下载完成后将自动安装并重启。	Click Update Now to download, then automatically install and restart.
下载完成后将自动安装并重启，请等待更新完成。	The app will automatically install and restart after downloading. Please wait for the update to finish.
正在准备自动安装更新…	Preparing to install the update automatically…
更新包已校验，暂未安装。	The update is verified but has not been installed.
输入草稿或文件修改尚未保存，下载完成后将自动重启，确定立即更新？	There are unsaved drafts or file changes. The app will restart automatically after downloading. Update now?
软件更新	Software Update
当前已是最新版本，无需更新。	You're up to date. No update is needed.
关闭更新窗口	Close Update Window
检查软件更新	Check for Software Updates
正在检查更新…	Checking for updates…
已是最新版本	You're Up to Date
ACodex v{version} 已是最新版本	ACodex v{version} is up to date
暂无正式版本	No Release Available
发现新版本	A New Version Is Available
正在下载新版本	Downloading the Update
更新已准备就绪	Ready to Update
正在重启更新…	Restarting to Update…
暂时无法完成更新	Unable to Complete the Update
更新内容	What's New
下载完成后由你选择重启时间。	You can choose when to restart after the download finishes.
后台下载	Continue in Background
稍后	Later
知道了	Got It
文件	File
编辑	Edit
视图	View
窗口	Window
帮助	Help
打开文件夹	Open Folder
关闭窗口	Close Window
撤销	Undo
重做	Redo
剪切	Cut
复制	Copy
粘贴	Paste
全选	Select All
切换侧边栏	Toggle Sidebar
切换空间面板	Toggle Workspace Panel
放大	Zoom In
缩小	Zoom Out
重置缩放	Reset Zoom
切换全屏	Toggle Full Screen
退出全屏	Exit Full Screen
最小化	Minimize
使用文档	Documentation
诊断工具	Diagnostics
资源占用	Resource Usage
打开日志目录	Open Logs Folder
意见反馈	Feedback
关于 ACodex	About ACodex
关闭	Close
复制诊断信息	Copy Diagnostic Information
重新检查	Check Again
立即刷新	Refresh Now
暂无诊断信息	No diagnostic information available
诊断信息无效	Invalid diagnostic information
诊断信息已复制	Diagnostic information copied
采样中…	Sampling…
正在检查…	Checking…
ACodex 内存	ACodex Memory
系统空闲 / 总内存	System Free / Total Memory
模块	Module
进程	Processes
内存	Memory
主程序	Main Process
界面	Interface
图形加速	Graphics
后台服务	Background Services
沙箱辅助进程	Sandbox Helpers
辅助进程	Helper Processes
其他	Other
不可用	Unavailable
应用版本	App Version
操作系统	Operating System
运行环境	Runtime
正式安装包	Packaged Build
数据目录可写	Data Folder Writable
系统密钥加密可用	System Key Encryption Available
已配置模型	Configured Models
已打开工作空间	Workspace Open
任务正在运行	Task Running
是	Yes
否	No
无	None
沙箱状态	Sandbox Status
检查结果	Check Result
详细信息	Details
更新时间	Updated
每 2 秒采样，仅统计 Electron 管理的进程；终端和独立执行器不在统计范围。内存为工作集，可能包含共享页；多核 CPU 合计可超过 100%。	Samples every 2 seconds while visible. Covers Electron-managed processes; terminals and independent workers are excluded. Working set memory may include shared pages. Total CPU can exceed 100% on multicore systems.
检查本机运行环境，不调用模型接口。复制结果不包含密钥、会话正文和工作空间路径。沙箱状态请使用“帮助 → 检查沙箱”。	Checks the local environment without calling model APIs. Copied results exclude keys, conversations and workspace paths. Use Help → Check Sandbox for sandbox status.
检查沙箱组件与系统依赖。组件可用不代表工作空间隔离已通过；文件与网络隔离会在执行命令前验证。	Checks sandbox components and system dependencies. Available components do not guarantee workspace isolation; file and network isolation is verified before commands run.
工具等待批准	Tool awaiting approval
Shell 想要执行一个操作	Shell wants to run an operation
Shell 申请扩大访问	Shell requests expanded access
允许一次	Allow once
选择允许范围	Choose approval scope
本任务允许常规沙箱命令	Allow routine sandbox commands for this task
本任务允许文件写入	Allow file writes for this task
操作说明与范围	Operation details and scope
此次操作将在沙箱外执行，拥有当前用户的文件和网络权限。	This operation runs outside the sandbox with your file and network permissions.
文档按需取证	Document excerpts
本地汇总	Local summary
行	rows
分析表格	Analyze spreadsheet
读取表格	Read spreadsheet
导出看板数据	Export dashboard data
生成本地看板	Generate local dashboard
打开本地看板	Open local dashboard
预览	Preview
浏览器	Browser
在内置窗口预览	Preview in the built-in window
在系统浏览器中打开	Open in system browser
导出	Export
已导出到 {path}	Exported to {path}
导出 HTML	Export HTML
HTML 文件	HTML file
没有可预览的 HTML 内容	There is no HTML content to preview
HTML 内容超过 4MB，无法预览或导出	The HTML is larger than 4 MB and cannot be previewed or exported
读取执行记录	Read execution record
字符	characters
本地按需检索（节约 tokens，推荐）	Local retrieval (lower token use, recommended)
原始 PDF（整份发送，消耗更高）	Raw PDF (sends entire file, higher cost)
文档提取后的正文超过 25.6 万字符，请拆分文档后上传	Extracted document text exceeds 256,000 characters. Split the document before uploading.
PDF 需要识别的图片页面超过 256 页，请拆分文档或关闭图片输入后提取文字	The PDF has more than 256 visual pages. Split it, or disable image input to extract text only.
Office 内嵌图片超过 30 张，请拆分文档后上传	The Office document contains more than 30 images. Split it before uploading.
文档展开后的图片合计超过 18MB，请拆分文档或关闭图片输入后提取文字	Rendered document images exceed 18MB. Split it, or disable image input to extract text only.
回到最新消息	Jump to latest
模型接口已响应，等待正文	The model endpoint responded; waiting for text
模型正在思考，尚未输出正文	The model is thinking; no answer text yet
模型正在生成工具调用	The model is generating a tool call
耗时详情	Timing details
接口调用次数	API calls
本地请求准备	Local request preparation
最近首段等待（含网络）	Latest time to first text (including network)
接口累计（含思考与输出）	Total API time (including thinking and output)
工具与审批	Tools and approvals
其中自动检索	Automatic search within preparation
未输出正文	No answer text
查看 {count} 个文件或目录	View {count} files or folders
搜索 {count} 次	{count} searches
浏览 {count} 个网页	View {count} webpages
运行 {count} 条命令	Run {count} commands
修改 {count} 个文件	Edit {count} files
{count} 项工具操作	{count} tool actions
{count} 项失败	{count} failed
{count} 项需留意	{count} need attention
读取文件	Read file
查看目录	List folder
搜索文件	Search files
修改文件	Edit file
运行命令	Run command
搜索网页	Search the web
读取网页	Read webpage
工具调用	Tool call
已完成	Completed
失败	Failed
已取消	Cancelled
需留意	Needs attention
进行中	In progress
未完成	Incomplete
调用参数	Arguments
等待终端命令授权	Waiting for command approval
正在初始化系统沙箱	Initializing system sandbox
命令正在执行	Running command
等待终端网络授权	Waiting for network approval
命令已结束，正在清理沙箱	Command finished, cleaning up sandbox
正在处理工具结果	Processing tool results
正在等待模型继续	Waiting for the model to continue
选择工作空间	Select workspace
搜索工作空间	Search workspaces
工作空间列表	Workspace list
新建工作空间	New workspace
打开本地文件夹	Open local folder
暂无工作空间	No workspaces yet
未找到工作空间	No workspaces found
新建工作空间：新建或选择文件夹	New workspace: create or select a folder
复制消息	Copy message
编辑消息	Edit message
保存并重新发送	Save and resend
修改并重发将替换此问题之后的对话。	Editing and resending replaces the conversation after this question.
消息已复制	Message copied
总消耗	Total usage
未返回	Not reported
本次请求（用户输入到最终响应）内所有模型调用的输入与输出 token 合计，含工具循环、自动标题与上下文压缩	Total input and output tokens of every model call in this request, from your message to the final answer, including tool loops, automatic titles and context compaction
部分调用未返回用量，当前为已知消耗	Some calls did not report usage; showing known usage
已思考	Thought
任务操作	Task actions
任务操作菜单	Task actions menu
任务详情	Task details
置顶	Pin
取消置顶	Unpin
重命名	Rename
在独立窗口中打开	Open in new window
打开文件夹	Open folder
批量操作	Bulk actions
归档	Archive
取消归档	Unarchive
已归档	Archived
已归档 ({count})	Archived ({count})
已选择	Selected
个任务	tasks
删除	Delete
返回任务	Back to tasks
全选	Select all
删除任务	Delete task
重命名任务	Rename task
任务标题	Task title
标题不超过20个字	Use at most 20 characters
任务未关联工作空间	This task has no workspace
本地电脑	Local computer
所属空间：	Workspace:
未指定空间	No workspace
更新于	Updated
确定删除所选任务？此操作无法撤销。	Delete the selected tasks? This cannot be undone.
设置	Settings
ACodex · AI 工作台	ACodex · AI Workspace
新建任务	New task
任务工作台	Tasks
打开空间	Open workspace
搜索空间或会话…	Search workspaces or chats…
搜索会话	Search chats
任务 (	Tasks (
空间 (	Workspaces (
添加空间	Add workspace
数据保存在本机	Data stored locally
个人工作空间	Personal workspace
任务	Tasks
新会话	New chat
本地工作台	Local workspace
导出会话	Export chat
导出 ↗	Export ↗
显示或隐藏空间面板	Toggle workspace panel
收起侧边栏	Collapse sidebar
展开侧边栏	Expand sidebar
今天帮你做些什么？添加上下文，开始一个任务	What can I help with? Add context to start a task
消息内容	Message
上传图片、PDF、Office、文本或代码	Upload images, PDF, Office, text or code
添加附件	Add attachment
任务权限	Task permissions
选择权限	Choose permissions
每次询问	Ask every time
自动批准	Auto approve
完全访问	Full access
写文件和执行命令前询问，命令在沙箱中运行	Ask before writing files or running commands. Commands run in the sandbox.
沙箱内自动执行，高风险、扩大访问及终端联网时询问	Run automatically in the sandbox. Ask for high risk actions, expanded access or terminal networking.
不再逐次询问，可访问当前用户的文件、终端和网络	Allow access to your files, terminal and network without asking each time.
命令执行前会检查系统沙箱	The system sandbox is checked before running commands.
修复安装	Repair installation
检查沙箱	Check sandbox
选择模型	Choose model
配置模型	Configure model
模型选择与设置	Models and settings
模型列表	Models
配置自定义模型	Configure custom model
配置你的模型	Configure your model
模型快捷设置	Quick model settings
发送消息	Send message
停止	Stop
停止生成	Stop generating
选择工作空间	Choose workspace
不指定空间	No workspace
Enter 发送 · Shift Enter 换行 · 支持粘贴截图	Enter to send · Shift Enter for a new line · Paste screenshots
模型可能出错，请审阅重要结果	Models can make mistakes. Review important results.
空间上下文	Workspace context
刷新文件	Refresh files
未打开空间	No workspace open
搜索空间内容…	Search workspace content…
搜索空间内容	Search workspace content
搜索	Search
让 AI 理解你的空间	Give AI workspace context
打开本地文件夹，按当前权限读取、搜索和修改代码。	Open a local folder to read, search and edit code with the selected permissions.
打开文件夹 ↗	Open folder ↗
任务操作遵循当前权限模式	Task actions follow the selected permissions
关闭设置	Close settings
模型连接	Model connections
连接信息	Connection
访问密钥	Credentials
模型	Model
偏好	Preferences
全局偏好	Global preferences
这些设置对所有模型连接生效，保存在本机。	These settings apply to every model connection and are stored on this device.
每次请求都会作为系统消息发送给模型；修改后从下一条消息开始生效。	Sent as a system message with every request. Changes take effect from your next message.
例如：你是一名严谨的代码审查助手，先给结论再给依据。	Example: You are a rigorous code reviewer. Lead with the conclusion, then the evidence.
联网搜索	Web search
外观	Appearance
外观与语言	Appearance and language
关于与更新	About and updates
添加模型	Add model
API Key 使用系统密钥存储加密。对话与空间内容仅在请求时发往你配置的服务。	API keys are encrypted using the system key store. Chats and workspace content are sent to your configured service only when requested.
添加模型连接	Add model connection
编辑模型连接	Edit model connection
连接名称	Connection name
例如：我的 DeepSeek	Example: My DeepSeek
接口协议	API protocol
OpenAI 兼容 / Ollama	OpenAI compatible / Ollama
OpenAI 兼容	OpenAI compatible
接口地址	API endpoint
支持基础地址或完整接口地址。	Accepts a base URL or full API endpoint.
输入 API Key（本机 Ollama 可留空）	Enter API key (optional for local Ollama)
显示 API Key	Show API key
隐藏 API Key	Hide API key
显示	Show
隐藏	Hide
测试连接	Test connection
密钥不会发送到界面或写入日志。	Keys are never sent to the interface or written to logs.
模型名称 / ID	Model name / ID
输入模型参数值，例如 deepseek-flash 或 openai/gpt-4o	Model ID, e.g. deepseek-flash or openai/gpt-4o
＋ 添加 Model ID	+ Add model ID
移除 Model ID	Remove model ID
例如 qwen3:8b	Example: qwen3:8b
可一次为同一供应商添加多个模型，保存后各自成为独立配置。	Add multiple model IDs for one provider; each is saved as an independent connection.
编辑仅影响当前这一条模型配置；如需添加其它模型，请点击「添加模型」。	Editing affects only this connection. To add another model, choose "Add model".
一次最多添加 20 个模型 ID	Add at most 20 model IDs at a time
模型 ID 不能超过 160 个字符	Model IDs cannot exceed 160 characters
编辑连接时只能保留一个模型 ID	Only one model ID can be kept when editing a connection
高级配置	Advanced options
工具调用	Tool calling
图片输入	Image input
思考模式	Reasoning
自定义接口路径	Custom endpoint path
能力需由模型支持。自定义路径将按接口地址原样请求；思考模式控制是否发送思考参数。	Capabilities require model support. Custom paths use the endpoint as entered. Reasoning controls whether reasoning parameters are sent.
启用缓存优化	Optimize caching
获取流式用量	Request streaming usage
PDF 输入方式	PDF input
本地解析文字与页面图片（兼容视觉模型）	Parse text and page images locally (vision models)
原始 PDF（需要接口支持文档输入）	Original PDF (requires document input support)
缓存命中取决于服务商；修改模型、工具或思考配置可能重建缓存。兼容接口不接受 stream_options 时可关闭「获取流式用量」；OpenAI Responses 的用量由完成事件返回，此开关不生效。关闭图片输入后仅提取文件文字；扫描 PDF 需要视觉模型。	Cache hits depend on the provider. Changing model, tools or reasoning may rebuild the cache. Disable streaming usage if stream_options is unsupported. OpenAI Responses returns usage with the completion event, so this option does not apply. With image input off, only text is extracted. Scanned PDFs require a vision model.
输入上下文窗口（tokens）	Input context window (tokens)
输出上限（tokens）	Output limit (tokens)
使用提供商默认值	Use provider default
默认	Default
留空使用服务默认值；Anthropic 未指定输出上限时沿用 32K。输入按文字预估校验，图片与 PDF 用量由服务商计算；输出预算计入上下文窗口。	Leave blank for service defaults. Anthropic defaults to a 32K output limit. Input validation estimates text tokens; the provider calculates image and PDF usage. Output budget counts toward the context window.
默认思考强度	Default reasoning effort
服务默认（不传参数）	Service default (omit parameter)
服务默认	Service default
关闭	Off
最少	Minimal
低	Low
中	Medium
高	High
极高	Extra high
最大	Maximum
Anthropic 思考模式	Anthropic reasoning mode
自适应（较新模型）	Adaptive (newer models)
固定预算（旧模型）	Fixed budget (older models)
清除已保存的密钥	Clear saved key
快速填写	Quick fill
删除连接	Delete connection
保存配置	Save configuration
全局系统提示词	Global system prompt
保存偏好	Save preferences
所有模型默认挂载免费联网搜索，无需配置；所有模型均可直接使用。搜索词发送至下方服务，网页读取不会携带模型密钥。	Free web search is available to every model without setup. Search queries are sent to the service below. Web page requests never include model keys.
搜索服务	Search service
必应（内置免费，无需密钥）	Bing (built in, free, no key)
DuckDuckGo（内置免费，无需密钥）	DuckDuckGo (built in, free, no key)
Tavily（需要 API Key）	Tavily (API key required)
SearXNG（自建，可不填密钥）	SearXNG (self hosted, key optional)
服务基础地址	Service base URL
SearXNG 需要开启 JSON 格式；本机实例可使用 HTTP。	Enable JSON responses in SearXNG. Local instances may use HTTP.
搜索 API Key	Search API key
留空保留已保存密钥	Leave blank to keep the saved key
清除已保存的搜索密钥	Clear saved search key
内置搜索无需密钥；选择第三方服务时，额度与费用取决于服务商。默认使用免密钥搜索；免费服务可能限流或要求验证。网页读取不支持登录页和必须运行 JavaScript 的页面。	Built in search requires no key. Third party quotas and fees depend on the provider. Free services may rate limit or require verification. Page reading does not support login pages or pages requiring JavaScript.
测试搜索	Test search
保存搜索配置	Save search settings
界面语言	Interface language
跟随系统	Follow system
语言设置对整个应用生效，切换后自动保存。	Language applies to the entire app and is saved automatically.
打造适合你的工作空间。预览即时生效，保存后在下次启动保留。	Customize your workspace. Preview changes immediately and save to keep them after restarting.
应用范围	Apply to
全局默认	Global default
仅此空间	This workspace
仅此空间（请先选择空间）	This workspace (select one first)
继承全局外观	Use global appearance
视觉风格	Visual style
模式	Mode
浅色	Light
深色	Dark
主题	Theme
简约石墨	Graphite
暮光紫	Twilight violet
深海蓝	Ocean blue
强调色	Accent color
自定义背景	Custom background
背景颜色	Background color
自定义前景	Custom foreground
前景颜色	Foreground color
字体	Font
系统	System
无衬线	Sans serif
等宽	Monospace
字号	Font size
间距	Spacing
舒适	Comfortable
紧凑	Compact
重置为默认	Reset to defaults
保存外观	Save appearance
当前版本	Current version
检查更新	Check for updates
重启并更新	Restart and update
更新下载进度	Update download progress
正在保存数据并启动更新…	Saving data and starting the update…
输入草稿或文件修改尚未保存，确定现在重启更新？	Your draft or file edits are not saved. Restart and update now?
请先停止当前任务，再重启更新。	Stop the current task before restarting to update.
正在准备更新，请稍后重新启动任务。	Preparing an update. Start the task again after restarting.
更新尚未下载完成	The update has not finished downloading
开发模式请安装正式安装包后使用应用内更新。	Install the packaged app to use in-app updates outside development mode.
此 macOS 安装包未配置发布签名，请下载安装新版。	This macOS build has no release signing identity. Download and install the new version.
安装包尚未签名，Windows 可能显示 SmartScreen。请确认更新来自 GitHub Releases，并在提示中选择“更多信息 → 仍要运行”；安装窗口接管更新时应用关闭属于正常流程。	The installer is unsigned, so Windows may show SmartScreen. Confirm the update comes from GitHub Releases, then choose "More info → Run anyway". The app closing when the installer takes over is expected.
当前 macOS 安装包未签名，系统可能拦截首次打开。请确认来源后，在“系统设置 → 隐私与安全性”中允许打开；应用不会绕过系统签名校验。	This macOS installer is unsigned, so the system may block first launch. Confirm the source, then allow it in System Settings → Privacy & Security; the app does not bypass signature checks.
此安装形式请使用系统软件管理器或安装包更新。	Use your system software manager or installer to update this installation.
当前系统或架构不支持自动更新	In-app updates are unavailable on this system or architecture
当前安装形式不支持应用内更新	In-app updates are unavailable for this installation type
此版本暂不适用于当前系统。	This update is not currently applicable to this system.
更新清单与目标版本不一致	The update metadata does not match the target version
更新清单的文件、架构或校验和无效	The update metadata has an invalid file, architecture or checksum
此版本尚未提供当前系统的更新清单，请稍后重试或手动下载安装。	No update metadata is available for this system. Try later or download the installer manually.
更新文件校验失败，请重新检查更新。	Update verification failed. Check for updates again.
更新版本或架构无效	Invalid update version or architecture
检查中…	Checking…
正在查询发布源…	Checking for a release…
尚未发布正式版本。	No stable release has been published yet.
打开新版下载	Download update
此版本尚未提供当前平台的安装包。	An installer for this platform is not available for this release.
空间设置	Workspace settings
空间名称	Workspace name
空间路径	Workspace path
移除空间	Remove workspace
保存空间设置	Save workspace settings
保存	Save
取消	Cancel
关闭编辑器	Close editor
添加到对话	Add to chat
保存文件	Save file
在任务中自由对话	Start a conversation in Tasks
删除任务	Delete task
折叠或展开空间	Expand or collapse workspace
在此空间新建会话	New chat in this workspace
点击 ＋ 开始空间会话	Click + to start a workspace chat
打开文件夹，添加你的第一个空间。	Open a folder to add your first workspace.
ACodex，我帮你	ACodex, here to help
任务场景	Task category
办公	Office
开发	Development
设计	Design
创作文档	Write a document
分析数据	Analyze data
演示大纲	Presentation outline
深度研究	Deep research
策划方案	Create a plan
理解代码	Understand code
排查问题	Troubleshoot
实现功能	Build a feature
代码审阅	Review code
梳理需求	Clarify requirements
设计方案	Design proposal
交互流程	Interaction flow
优化文案	Improve copy
工具结果	Tool result
正在处理…	Working…
输入内容或添加附件后发送	Enter a message or add an attachment to send
Enter 发送，Shift+Enter 换行	Enter to send, Shift+Enter for a new line
正在连接模型…	Connecting to model…
正在思考…	Thinking…
正在生成回复…	Generating a response…
正在重新连接…	Reconnecting…
启动失败	Failed to start
重试	Retry
正在执行命令或等待授权	Running command or waiting for approval
正在处理工具请求	Processing tool request
回复中断，未完成的片段未保存	Response interrupted. Incomplete text was not saved.
移除附件	Remove attachment
外观已保存	Appearance saved
已恢复默认外观	Default appearance restored
偏好已保存	Preferences saved
文件已保存，原内容已备份	File saved. Original content backed up.
没有找到匹配内容	No matches found
结果已截断，请缩小搜索范围	Results truncated. Narrow your search.
会话已导出	Chat exported
搜索配置已保存。可以测试连接。	Search settings saved. You can test the connection.
正在查询已保存的搜索服务…	Testing the saved search service…
测试中…	Testing…
正在测试当前填写的配置（最多等待 30 秒，可能产生少量 API 费用）…	Testing the current configuration (up to 30 seconds, a small API charge may apply)…
配置已保存。可以继续测试连接。	Configuration saved. You can test the connection.
先保存模型配置，即可开始使用	Save a model configuration to get started
有未保存的修改，确认放弃？	Discard unsaved changes?
删除此会话？此操作无法撤销。	Delete this chat? This cannot be undone.
移除此空间登记？文件保留，会话将移入任务。	Remove this workspace? Files are kept and chats move to Tasks.
删除这个模型连接？	Delete this model connection?
请先停止当前任务	Stop the current task first
请先停止任务再粘贴截图	Stop the task before pasting a screenshot
请先停止任务再切换模型	Stop the task before switching models
请先停止任务再修改搜索配置	Stop the task before changing search settings
请先停止当前任务再切换项目	Stop the task before switching workspaces
请先停止任务再修改项目	Stop the task before changing workspace settings
请先停止任务后添加附件	Stop the task before adding attachments
任务运行中	A task is running
项目不存在	Workspace not found
模型连接不存在	Model connection not found
项目名称不能为空	Workspace name cannot be empty
请先创建会话	Create a chat first
每条消息最多 6 个附件，合计不超过 24MB	Each message allows up to 6 attachments totaling 24MB
请先移除附件再切换空间，避免把附件发送到其他空间	Remove draft attachments before switching workspaces to avoid sending them to another workspace
截图不能超过 5MB	Screenshots cannot exceed 5MB
无法读取截图	Unable to read screenshot
文件太大，请选择所需片段后粘贴	File is too large. Select and paste the required section.
文件内容已加入输入框；发送后会传给所选模型	File content added to the input. It will be sent to the selected model when you send the message.
已加密保存密钥；留空保留。	Key encrypted and saved. Leave blank to keep it.
搜索密钥与模型密钥独立，使用系统密钥存储加密。	Search and model keys are separate and encrypted using the system key store.
思考强度	Reasoning effort
上下文窗口	Context window
此模型已关闭思考模式	Reasoning is disabled for this model
修改自动保存，与模型配置同步	Changes save automatically and sync with model settings
完整模型配置 ↗	Full model settings ↗
正在检查沙箱组件…	Checking sandbox components…
沙箱组件可用	Sandbox available
沙箱尚未就绪	Sandbox not ready
正在修复沙箱组件…	Repairing sandbox components…
修复建议	Suggested fix
复制修复命令	Copy Fix Command
修复命令已复制	Fix command copied
暂无可复制的命令	There is no command to copy
缺少系统组件：{packages}。请执行下面的命令安装，然后重新检查。	Missing system packages: {packages}. Run the command below, then check again.
缺少系统组件：{packages}，未识别到受支持的包管理器。请用发行版自带的工具安装后重新检查。	Missing system packages: {packages}, and no supported package manager was found. Install them with your distribution's tools, then check again.
系统已安装 bubblewrap，但内核拒绝了非特权用户命名空间（{message}）。请执行下面的命令为 bwrap 放行，然后重新检查。	bubblewrap is installed, but the kernel refused an unprivileged user namespace ({message}). Run the command below to allow bwrap, then check again.
拒绝	Deny
执行命令	Run command
批准写入	Approve write
允许本次访问	Allow this access
审阅文件修改	Review file changes
申请扩大命令访问	Expanded command access
审阅终端命令	Review terminal command
允许这一次命令在沙箱外运行？	Allow this command to run outside the sandbox?
允许在系统沙箱内执行此命令？	Allow this command to run in the system sandbox?
终端网络访问	Terminal network access
启用系统沙箱	Enable system sandbox
安装 Windows 终端隔离组件？	Install Windows terminal isolation components?
将创建专用低权限账户和网络隔离规则。随后 Windows 会请求系统授权。不会授予整个用户目录的读取权限。	A dedicated restricted account and network isolation rules will be created. Windows will request system authorization. This does not grant read access to the entire user folder.
启用沙箱	Enable sandbox
已取消安装	Installation canceled
启用完全访问	Enable full access
允许任务使用当前用户的完整文件和网络权限？	Allow the task full access to your files and network?
请先停止当前任务，再关闭应用。	Stop the current task before closing the app.
知道了	OK
图片、PDF、Office、文本和代码	Images, PDF, Office, text and code
所有文件	All files
不支持的界面语言	Unsupported interface language
全局外观不能继承	Global appearance cannot inherit
系统安全密钥存储不可用	System secure key storage is unavailable
输入上下文窗口不能小于输出上限	The input context window cannot be smaller than the output limit
原内容：	Original content:
新内容：	New content:
（新文件）	(new file)
未指定	Not specified
旧版本会备份到应用数据目录。	The previous version will be backed up in the app data folder.
仅空间内可写；终端网络目标需要单独授权。	Writes are limited to the workspace. Terminal network destinations require separate approval.
仅授权本次命令的此网络目标。	Access is granted only to this destination for this command.
此命令拥有当前用户的文件和网络权限。	This command has the current user's file and network permissions.
命令将不受 ACodex 沙箱限制，可能读取、修改空间外文件或连接网络。授权仅本次应用运行有效，30 分钟后需重新确认。	Commands will run outside the ACodex sandbox and may read or modify files outside the workspace or access the network. Approval applies only to this app session and expires after 30 minutes.
刚刚	Just now
空间目录	Workspace folder
移除空间只清除 ACodex 中的登记。文件保留，会话移入任务。	Removing a workspace only removes its ACodex registration. Files are kept and chats move to Tasks.
保存空间	Save workspace
审阅并保存	Review and save
UTF-8 · 编辑保存前需确认 · 原文件自动备份	UTF-8 · Confirm before saving · Originals backed up automatically
关闭空间设置	Close workspace settings
文件内容	File content
按此地址原样发送请求，请填写完整接口路径。	Requests use this URL as entered. Include the full API path.
输出上限（含思考 tokens）	Output limit (including reasoning tokens)
已安全保存密钥。留空保留原密钥，输入新值可替换。	Key stored securely. Leave blank to keep it, or enter a new key to replace it.
本机 Ollama 可不填写密钥。	Local Ollama does not require a key.
配置已保存。可以测试连接或直接开始对话。	Configuration saved. Test the connection or start a chat.
旧版数据迁移未完成	Previous data migration incomplete
无法读取本地数据	Unable to read local data
state.json 损坏或不可访问。请备份后修复，应用不会覆盖原数据。	state.json is damaged or inaccessible. Back up the data before repairing it. The original data will not be overwritten.
更新源的稳定版本号格式无效	The release has an invalid stable version number
更新清单超过大小限制	Release metadata exceeds the size limit
更新源尚未提供正式发布版本	No stable release is available
更新下载地址必须为不含认证信息的 HTTPS 地址	Update downloads require an HTTPS URL without credentials
不是目录	Not a directory
请先打开项目	Open a workspace first
文件内容无效或超过 1MB	File content is invalid or exceeds 1MB
用户取消了文件修改	File change canceled by user
任务已取消	Task canceled
文件已被外部修改，请重新读取后再提交	The file was modified externally. Read it again before submitting changes.
命令或工作区无效	Invalid command or workspace
命令访问级别无效	Invalid command access level
扩大访问需要说明具体原因	Expanded access requires a specific reason
用户拒绝或取消了命令	Command denied or canceled by user
当前任务未启用此工具	This tool is not enabled for the current task
没有打开项目	No workspace is open
不支持的工具	Unsupported tool
请先创建会话并配置模型	Create a chat and configure a model first
会话与当前项目不一致，请重新选择会话	This chat belongs to a different workspace. Select the chat again.
请先从侧栏打开此会话所属项目	Open this chat's workspace from the sidebar first
消息或附件不能为空，文字不能超过 60000 字符	Add a message or attachment. Text cannot exceed 60,000 characters.
会话上下文较大，请新建会话后继续	This chat context is too large. Start a new chat to continue.
每条消息最多 6 个不同附件	Each message allows up to 6 different attachments
附件与当前项目不一致，请重新选择附件	Attachments belong to another workspace. Select them again.
完全访问授权已失效，请重新选择并确认	Full access approval expired. Select and confirm it again.
此模型未启用工具调用，请开启模型的工具调用能力，或切换问答模式	Tool calling is disabled. Enable it for this model or use a chat without a workspace.
此模型未启用图片输入，请启用后再发送截图或图片	Enable image input for this model before sending screenshots or images
预估输入与输出预算超过模型的上下文窗口，请缩短输入、降低输出上限或新建会话	Estimated input and output exceed the context window. Shorten the input, reduce the output limit or start a new chat.
任务已停止	Task stopped
已达到 12 轮工具调用上限，可发送新消息继续。	The 12 round tool limit was reached. Send a new message to continue.
不可信的 IPC 来源	Untrusted IPC source
链接无效	Invalid link
仅支持打开 HTTP/HTTPS 来源链接	Only HTTP and HTTPS source links are supported
一次最多选择 6 个附件	Select up to 6 attachments at a time
附件不能超过 16MB	Attachments cannot exceed 16MB
粘贴图片无效或超过 5MB	Pasted image is invalid or exceeds 5MB
剪贴板只支持图片	Only clipboard images are supported
不支持的搜索服务	Unsupported search service
会话不存在	Chat not found
请先停止任务再修改模型配置	Stop the task before changing model settings
名称和模型 ID 不能为空	Name and model ID cannot be empty
思考强度无效	Invalid reasoning effort
Anthropic 输出上限需要在 2048 到 131072 之间	Anthropic output limit must be between 2048 and 131072
系统密钥存储不可用，无法安全保存 API Key。请启用系统密钥环。	The system key store is unavailable. Enable the system keyring to save API keys securely.
模型 ID 不能为空	Model ID cannot be empty
接口协议无效	Invalid API protocol
连接测试超时（30 秒），请检查网络、服务地址或稍后重试	Connection test timed out after 30 seconds. Check your network and endpoint, or try again later.
请先停止此会话	Stop this chat first
请先停止任务再切换项目	Stop the task before switching workspaces
请先停止 Agent 再手动保存	Stop the task before saving manually
当前系统或架构不支持安全执行	Secure execution is unavailable on this system or architecture
项目根目录不能是符号链接	The workspace root cannot be a symbolic link
需要项目内相对路径	A path relative to the workspace is required
禁止访问项目目录外的文件	Access outside the workspace is denied
为保护凭据，禁止访问密钥或环境变量文件	Access to key and environment files is blocked to protect credentials
该目录或敏感文件不参与工作区访问	This directory or sensitive file is excluded from workspace access
不支持访问符号链接	Symbolic link access is unsupported
仅支持读取 1MB 以内的文本文件	Only text files up to 1MB can be read
无法打开二进制文件	Binary files cannot be opened
写入内容不能超过 1MB	Written content cannot exceed 1MB
搜索内容不能为空	Search query cannot be empty
PDF 输入方式无效	Invalid PDF input mode
输入和输出上限需要在 1024 到 2097152 tokens 之间	Input and output limits must be between 1024 and 2097152 tokens
输出上限必须小于输入上下文窗口	The output limit must be smaller than the input context window
服务地址不能包含密码、查询参数或锚点	Service URLs cannot contain passwords, query parameters or fragments
远程接口必须使用 HTTPS；本机服务可使用 HTTP	Remote APIs require HTTPS. Local services may use HTTP.
模型响应流超过 8MB 上限	Model response stream exceeds the 8MB limit
此模型未启用图片输入，请在模型高级配置中开启或改用支持图片的模型	Enable image input in advanced model settings or choose a model that supports images
模型服务没有返回响应流	The model service did not return a response stream
接口没有返回 SSE 流，请检查基础地址、模型名称和协议配置	The API did not return an SSE stream. Check the base URL, model name and protocol.
模型输出超过单次响应上限，请缩小任务范围	Model output exceeds the response limit. Reduce the task scope.
模型返回了空回复，请确认该接口支持聊天流式协议	The model returned an empty response. Check that the API supports streaming chat.
附件不能为空且单个不能超过 16MB	Attachments must not be empty and cannot exceed 16MB each
单张图片不能超过 5MB	Each image cannot exceed 5MB
文本附件必须是 256KB 以内的 UTF-8 文本	Text attachments must be UTF-8 and no larger than 256KB
文本附件需要 UTF-8 编码	Text attachments require UTF-8 encoding
支持图片、PDF、DOCX/XLSX/PPTX 以及常见 UTF-8 文本和代码文件；旧版 DOC/XLS/PPT 请先另存为新版格式	Images, PDF, DOCX/XLSX/PPTX, UTF-8 text and code files are supported. Convert older DOC/XLS/PPT files to the newer formats first.
附件 ID 无效	Invalid attachment ID
会话附件合计超过 24MB，请新建会话	Chat attachments exceed 24MB. Start a new chat.
转换后的会话附件超过 40MB，请拆分文件或新建会话	Converted attachments exceed 40MB. Split the files or start a new chat.
搜索响应过大	Search response is too large
搜索词需要在 1 到 1000 字符之间	Search query must contain 1 to 1000 characters
免费搜索返回了无法识别的页面，请稍后重试	Free search returned an unrecognized page. Try again later.
免费搜索暂时遇到验证或限流，请稍后重试，或在偏好设置中切换搜索服务	Free search is rate limited or requires verification. Try later or choose another search service in Settings.
请在联网搜索设置中保存 Tavily API Key	Save your Tavily API key in web search settings
请先配置联网搜索服务	Configure a web search service first
网页工具只允许公网 HTTPS 默认端口，不允许 URL 认证信息	Web tools require public HTTPS on the default port without URL credentials
禁止网页工具访问本机、内网或保留地址	Web tools cannot access local, private or reserved addresses
网页超过 1.5MB 限制	Web page exceeds the 1.5MB limit
网页重定向次数过多	Too many web page redirects
仅支持未压缩的 HTML/文本页面，无法读取此内容	Only uncompressed HTML and text pages are supported. This content cannot be read.
外观设置无效	Invalid appearance settings
颜色必须为六位十六进制色值	Colors must use six digit hexadecimal values
字号需要在 12 到 18 之间	Font size must be between 12 and 18
本地状态结构无效	Invalid local state structure
项目数据无效	Invalid workspace data
会话数据无效	Invalid chat data
沙箱操作超时	Sandbox operation timed out
请重新运行当前系统的安装程序修复沙箱依赖	Run the installer for your system again to repair sandbox dependencies
用户取消了系统授权	System authorization canceled by user
Windows 隔离账户与网络规则已安装；首次命令会再次验证边界。	Windows isolation account and network rules installed. Boundaries will be checked again before the first command.
隔离组件需要修复，请重新运行安装程序或点击「修复安装」。	Isolation components need repair. Run the installer again or click Repair installation.
沙箱组件可用，执行命令前会验证文件与网络隔离。	Sandbox components are available. File and network isolation will be checked before running commands.
系统沙箱不可用，命令未执行。请在帮助菜单中检查沙箱状态。	The system sandbox is unavailable. The command was not run. Check sandbox status in the Help menu.
文件展开后过大，请拆分文件后上传（最多 25.6 万字符、30 张图片、图片合计 18MB）	Expanded file is too large. Split it before uploading (maximum 256,000 characters, 30 images, 18MB of images).
Office 解压后超过 48MB 或单项超过 16MB	Extracted Office content exceeds 48MB or a single entry exceeds 16MB
不支持包含外部实体声明的 Office 文件	Office files with external entity declarations are unsupported
演示文稿没有可解析的幻灯片	No readable slides found in the presentation
幻灯片引用无效	Invalid slide reference
工作表引用无效	Invalid worksheet reference
文件没有可读取的正文或图片	The file has no readable text or images
{count}分钟前	{count} min ago
{count}小时前	{count} hr ago
{count}天前	{count} days ago
仅此空间 · {name}	This workspace · {name}
连接成功，返回 {count} 条结果	Connected. Returned {count} results
连接成功：{message}。测试不会保存修改，请点击「保存配置」。	Connected: {message}. Testing does not save changes. Click Save configuration.
连接失败：{message}	Connection failed: {message}
检查失败：{message}	Update check failed: {message}
更新失败：{message}	Update failed: {message}
发现新版本 v{latest}，当前为 v{current}。 {message}	Version {latest} is available. Current version: {current}. {message}
正在下载 v{version}：{percent}%	Downloading {version}: {percent}%
v{version} 已下载并校验，重启即可完成更新。	Version {version} is downloaded and verified. Restart to finish updating.
更新服务返回 {status}	Update service returned {status}
发现新版本 v{latest}，当前为 v{current}。	Version {latest} is available. Current version: {current}.
当前已是最新正式版 v{current}（发布源版本 v{latest}）。	You are up to date (installed: {current}, latest stable: {latest}).
沙箱组件可用：{message}	Sandbox available: {message}
沙箱尚未就绪：{message}	Sandbox not ready: {message}
允许写入 {path}？	Allow writing to {path}?
允许本次命令连接 {host}？	Allow this command to connect to {host}?
工作目录：{path}	Working directory: {path}
项目：{path}	Workspace: {path}
空间：{path}	Workspace: {path}
命令：{command}	Command: {command}
原因：{reason}	Reason: {reason}
沙箱未执行或执行失败：{message}	Sandbox execution failed or did not start: {message}
沙箱执行器退出，命令未完成：{message}	Sandbox worker exited before the command completed: {message}
缺少系统依赖：{message}	Missing system dependencies: {message}
Office 文件缺少 {name}，请确认文件完整且未加密	Office file is missing {name}. Check that the file is complete and unencrypted.
外观选项 {name} 无效	Invalid appearance option: {name}
支持基础地址或以 {path} 结尾的完整接口地址。	Accepts a base URL or a full endpoint ending in {path}.
项目目录不可访问：{path}。请恢复目录或重新打开项目。	Workspace folder is inaccessible: {path}. Restore the folder or open the workspace again.
当前 Git 分支：{branch}	Current Git branch: {branch}
当前 Git 提交：{branch}	Current Git commit: {branch}
`.trim().split('\n').map(line => line.split('\t')));
// 翻译键必须原样包含中文文案与 ASCII 占位符，才能匹配运行时提示。
// noinspection JSNonASCIINames
Object.assign(english, {
  '项目：{path}\n旧版本会备份到应用数据目录。\n\n原内容：\n{before}\n\n新内容：\n{after}': 'Workspace: {path}\nThe previous version will be backed up in the app data folder.\n\nOriginal content:\n{before}\n\nNew content:\n{after}',
  '工作目录：{path}\n\n{command}\n\n仅空间内可写；终端网络目标需要单独授权。': 'Working directory: {path}\n\n{command}\n\nWrites are limited to the workspace. Terminal network destinations require separate approval.',
  '工作目录：{path}\n\n{command}\n\n原因：{reason}\n此命令拥有当前用户的文件和网络权限。': "Working directory: {path}\n\n{command}\n\nReason: {reason}\nThis command has the current user's file and network permissions.",
  '命令：{command}\n仅授权本次命令的此网络目标。': 'Command: {command}\nAccess is granted only to this destination for this command.',
  '空间：{path}\n命令将不受 ACodex 沙箱限制，可能读取、修改空间外文件或连接网络。授权仅本次应用运行有效，30 分钟后需重新确认。': 'Workspace: {path}\nCommands will run outside the ACodex sandbox and may read or modify files outside the workspace or access the network. Approval applies only to this app session and expires after 30 minutes.',
  '旧数据已保留，请备份后检查：{message}': 'Previous data was kept. Back it up before investigating: {message}'
});
const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 优先匹配更具体的整段模板，防止通用“空间：{path}”吞掉后续授权说明。
const patterns = Object.entries(english).filter(([key]) => key.includes('{')).sort((a, b) => b[0].length - a[0].length).map(([source, target]) => {
  const names = [...source.matchAll(/\{(\w+)}/g)].map(match => match[1]);
  const expression = source.split(/\{\w+}/).map(escapePattern).join('([\\s\\S]+?)');
  return { regex: new RegExp(`^${expression}$`), target, names };
});
const promptTranslations = {
  '请帮我撰写一份文档：': 'Help me write a document:',
  '请帮我分析以下数据，并给出结论：': 'Analyze the following data and provide conclusions:',
  '请帮我整理一份演示文稿大纲：': 'Create a presentation outline:',
  '请帮我研究以下主题：': 'Research the following topic:',
  '请帮我制定一份可执行的方案：': 'Create an actionable plan:',
  '请分析当前空间的代码结构和主要入口。': 'Analyze the code structure and main entry points in this workspace.',
  '请帮我定位并修复以下问题：': 'Find and fix the following issue:',
  '请帮我实现以下功能：': 'Implement the following feature:',
  '请审阅当前空间的代码，优先指出会影响正确性的问题。': 'Review this workspace code, prioritizing issues that affect correctness.',
  '请帮我梳理以下产品需求：': 'Clarify the following product requirements:',
  '请为以下产品场景提供设计方案：': 'Propose a design for the following product scenario:',
  '请帮我设计以下功能的交互流程：': 'Design an interaction flow for the following feature:',
  '请帮我优化以下界面文案：': 'Improve the following interface copy:'
};
Object.assign(english, promptTranslations);

/** 选择受支持的界面语言，未支持的系统语言使用英文。
 * @param {string} preference system、zh-CN 或 en-US。
 * @param {string} systemLocale 操作系统的首选语言标识。
 * @return {string} zh-CN 或 en-US。
 */
export function resolveLanguage(preference, systemLocale = 'en-US') {
  const locale = preference === 'system' || !['zh-CN', 'en-US'].includes(preference) ? systemLocale : preference;
  return /^zh(?:[-_]|$)/i.test(locale) ? 'zh-CN' : 'en-US';
}

/** 翻译界面源文案，保留空白和参数内的用户数据。
 * @param {string} source 中文源文案。
 * @param {string} language 已解析的界面语言。
 * @return {string} 翻译文本，未知键原样返回。
 */
export function translate(source, language) {
  if (language !== 'en-US' || typeof source !== 'string' || !/[\u3400-\u9fff]/u.test(source)) return source;
  const value = source.trim();
  let translated = english[value];
  if (!translated) {
    for (const { regex, target, names } of patterns) {
      const match = regex.exec(value);
      if (!match) continue;
      translated = target.replace(/\{(\w+)}/g, (_, key) => key === 'message' ? translate(match[names.indexOf(key) + 1], language) : match[names.indexOf(key) + 1]);
      break;
    }
  }
  if (!translated) {
    // 图标与行内文案分开匹配，允许不改变原有图标和快捷键布局。
    const prefix = /^([^\p{L}\p{N}]+)([\s\S]+)$/u.exec(value);
    if (prefix) {
      const inner = translate(prefix[2], language);
      if (inner !== prefix[2]) translated = prefix[1] + inner;
    }
    const suffix = /^([\s\S]*[\p{L}\p{N}])([^\p{L}\p{N}]+)$/u.exec(value);
    if (!translated && suffix && english[suffix[1]]) translated = english[suffix[1]] + suffix[2];
  }
  // 回调避免用户参数里的 $&、$' 等字符被 String.replace 当成替换指令。
  return translated ? source.replace(value, () => translated) : source;
}
