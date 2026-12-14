const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { linuxRemedy } = require('./linux-deps.cjs');

/** 创建 Agent 工具执行层。
 * 所有模型工具调用都在这里经过权限判定与本地校验，模型无法直接触达任意 IPC。
 * @param {object} options 依赖注入项。
 * @param {object} options.runtime 主进程运行时。
 * @param {object} options.approvals 审批代理。
 * @param {object} options.sandboxRuntime 沙箱运行时。
 * @param {Function} options.isRoutineCommand 判断命令是否为沙箱内常规操作。
 * @param {Function} options.executionEnv 生成子进程环境变量。
 * @param {Function} options.readToolResult 读取本地保存的完整工具结果。
 * @param {Function} options.saveDataset 保存导出的数据集。
 * @param {Function} options.dashboardDocument 生成离线看板文档。
 * @param {Function} options.searchWeb 联网搜索。
 * @param {Function} options.readWebpage 读取网页正文。
 * @return {object} 写入、命令与工具分派入口。
 */
function createAgentTools({
  runtime,
  approvals,
  sandboxRuntime,
  isRoutineCommand,
  executionEnv,
  readToolResult,
  saveDataset,
  dashboardDocument,
  searchWeb,
  readWebpage
}) {
  /** 确认并写入文件，将旧内容备份到应用数据目录。
   * @param {string} relative 项目内路径。
   * @param {string} content 完整新内容。
   * @return {Promise<string>} 操作结果。
   * @throws {Error} 用户拒绝、工作区不可用或磁盘错误。
   */
  async function approvedWrite(relative, content) {
    const workspace = runtime.workspace;
    const active = runtime.active;
    if (!workspace) throw new Error('请先打开项目');
    await workspace.resolve(relative, true);
    if (typeof content !== 'string' || Buffer.byteLength(content) > 1024 * 1024) throw new Error('文件内容无效或超过 1MB');
    let before = null;
    try {
      before = await workspace.read(relative);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const writeApproval = { chatId: active?.chatId, root: workspace.root, kind: 'write', canTask: true };
    if ((!active || active.permissionMode === 'ask') && !approvals.permitted(writeApproval)) {
      const options = {
        type: 'question',
        title: '审阅文件修改',
        message: `允许写入 ${relative}？`,
        detail: `项目：${workspace.root}\n旧版本会备份到应用数据目录。\n\n原内容：\n${before ?? '（新文件）'}\n\n新内容：\n${content}`,
        buttons: ['取消', '批准写入'],
        defaultId: 0,
        cancelId: 0,
        noLink: true
      };
      const answer = active
        ? await approvals.request(
          { ...writeApproval, title: options.message, detail: options.detail, target: relative },
          { signal: active.controller.signal, emit: runtime.emit }
        )
        : await runtime.dialog.showMessageBox(runtime.win, options);
      if (answer.response !== 1 || active?.controller.signal.aborted) throw new Error('用户取消了文件修改');
    }
    if (active?.controller.signal.aborted) throw new Error('任务已取消');
    // 用户审阅期间文件可能被外部编辑，拒绝覆盖尚未审阅的版本。
    let current = null;
    try {
      current = await workspace.read(relative);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (current !== before) throw new Error('文件已被外部修改，请重新读取后再提交');
    if (before !== null) {
      const backupDir = path.join(runtime.app.getPath('userData'), 'backups');
      await fs.mkdir(backupDir, { recursive: true });
      const backup = JSON.stringify({ root: workspace.root, path: relative, content: before });
      await fs.writeFile(path.join(backupDir, `${Date.now()}-${randomUUID()}.json`), backup, { mode: 0o600 });
    }
    await workspace.write(relative, content);
    return `已写入 ${relative}，原文件已备份（如存在）`;
  }

  /** 在用户明确批准后运行有时限的命令。
   * @param {string} command 待执行的命令文本。
   * @param {AbortSignal} signal 当前任务取消信号。
   * @param {string} [access] 沙箱内执行或申请单次扩大访问。
   * @param {string} [reason] 单次扩大访问的具体原因。
   * @return {Promise<object>} 退出码与截断输出。
   * @throws {Error} 审批拒绝、取消、沙箱初始化或命令执行失败。
   */
  async function approvedCommand(command, signal, access = 'sandbox', reason = '') {
    const workspace = runtime.workspace;
    const active = runtime.active;
    if (!workspace || typeof command !== 'string' || !command.trim() || command.length > 8000) throw new Error('命令或工作区无效');
    if (!['sandbox', 'expanded'].includes(access)) throw new Error('命令访问级别无效');
    const full = active?.permissionMode === 'full';
    const expanded = full || access === 'expanded';
    if (access === 'expanded' && !full && !reason.trim()) throw new Error('扩大访问需要说明具体原因');
    const risky = /\b(remove-item|rm|del|rmdir|format|diskpart|shutdown|stop-process|kill|git\s+(push|reset|clean))\b/i.test(command);
    const report = message => runtime.emit({ type: 'tool-progress', name: 'run_command', message });
    // 初始化失败与审批无关；本任务重复尝试只会反复弹窗并再次等待同一个超时。
    const currentRun = active;
    if (!expanded && currentRun?.sandboxFailure) {
      throw new Error(`本任务的系统沙箱初始化已失败，命令未执行：${currentRun.sandboxFailure}。请继续使用可用的文件工具，不要重复提交相同的沙箱命令。`);
    }
    const commandApproval = { chatId: active?.chatId, root: workspace.root, kind: 'command', canTask: !expanded && !risky && isRoutineCommand(command) };
    if (!full && (active?.permissionMode !== 'auto' || expanded || risky) && !approvals.permitted(commandApproval)) {
      report('等待终端命令授权');
      const answer = await approvals.request({
        ...commandApproval,
        title: expanded ? 'Shell 申请扩大访问' : 'Shell 想要执行一个操作',
        command,
        detail: reason || '命令在当前工作空间的系统沙箱内执行。',
        expanded,
        risky
      }, { signal, emit: runtime.emit });
      // 具体命令与访问边界在同一张审批卡展示。
      if (answer.response !== 1 || signal.aborted) throw new Error('用户拒绝或取消了命令');
    }
    if (!expanded) {
      const grantedHosts = new Set();
      const request = { action: 'run', command, root: workspace.root, privateDir: runtime.app.getPath('userData') };
      return sandboxRuntime.sandboxRequest(request, {
        signal,
        onProgress: phase => report({
          initializing: '正在初始化系统沙箱',
          running: '命令正在执行',
          approval: '等待终端网络授权',
          cleanup: '命令已结束，正在清理沙箱'
        }[phase]),
        approveNetwork: async ({ host, port }) => {
          const key = `${host}:${port}`;
          if (grantedHosts.has(key)) return true;
          const answer = await approvals.request({
            chatId: active?.chatId,
            root: workspace.root,
            kind: 'network',
            canTask: false,
            title: '终端网络访问',
            command,
            target: `${host}:${port}`,
            detail: `仅授权本次命令连接 ${host}:${port}`
          }, { signal, emit: runtime.emit });
          if (answer.response !== 1 || signal.aborted) return false;
          grantedHosts.add(key);
          return true;
        }
      }).catch(error => {
        // ACL 拒绝也属于初始化失败，不能反复申请同一个失败的环境。
        const startupCodes = ['SANDBOX_STARTUP_TIMEOUT', 'SANDBOX_INITIALIZATION_FAILED', 'acl_grant_failed', 'WINDOWS_PROFILE_SHARED'];
        if (currentRun && startupCodes.includes(error.code)) currentRun.sandboxFailure = error.message;
        if (error.code === 'acl_grant_failed') {
          error.message = `Windows 沙箱 ACL 授权失败，命令尚未执行。系统拒绝修改目录访问控制；安装组件可用不代表工作区授权成功。可继续使用文件工具完成审查；需要终端验证时须明确申请单次扩大访问。原始错误：${error.message}`;
        }
        // Linux 的隔离依赖来自发行版，失败时把可执行的修复命令直接交给用户，避免只看到一句“执行失败”。
        if (process.platform === 'linux' && startupCodes.includes(error.code)) {
          try {
            const remedy = linuxRemedy({ errors: [error.message] });
            if (remedy?.command) error.message = `${error.message}\n${remedy.hint}\n${remedy.command}`;
          } catch { /* 修复建议只是附加信息，不能覆盖原始失败原因。 */ }
        }
        throw error;
      });
    }
    if (signal.aborted) throw new Error('任务已取消');
    report('命令正在执行');
    return new Promise((resolve, reject) => {
      const child = process.platform === 'win32'
        ? spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], { cwd: workspace.root, windowsHide: true, env: executionEnv() })
        : spawn('/bin/sh', ['-c', command], { cwd: workspace.root, detached: true, env: executionEnv() });
      let output = '';
      let timedOut = false;
      const collect = data => {
        output = (output + data.toString()).slice(-24000);
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      const kill = () => {
        if (!child.pid) return;
        if (process.platform === 'win32') {
          spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill());
          return;
        }
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          // 命令可能恰好已退出。
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, 60000);
      signal.addEventListener('abort', kill, { once: true });
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', kill);
      };
      child.on('error', error => {
        cleanup();
        reject(error);
      });
      child.on('close', code => {
        cleanup();
        resolve({ code, output, timedOut, cancelled: signal.aborted });
      });
    });
  }

  /** 处理附件、文档与表格类工具，返回 undefined 表示不属于这一类。
   * @param {string} name 工具名称。
   * @param {object} args 工具参数。
   * @param {AbortSignal} signal 任务取消信号。
   * @return {Promise<string|undefined>} 工具结果，未命中返回 undefined。
   * @throws {Error} 附件未授权、未打开项目或读写失败。
   */
  async function executeDocumentTool(name, args, signal) {
    const active = runtime.active;
    const workspace = runtime.workspace;
    const attachments = runtime.attachments;
    if (name === 'read_tool_result') return JSON.stringify(readToolResult(active.providerHistory, args.id, args.offset));
    if (name === 'search_documents') return JSON.stringify(await attachments.search([...active.documentIds], args.query));
    if (name === 'read_document') {
      if (!active.documentIds.has(args.fileId)) throw new Error('当前会话未授权读取此附件');
      return JSON.stringify(await attachments.readRange(args.fileId, args.startLine, args.endLine, args.offset));
    }
    if (!['analyze_spreadsheet', 'read_spreadsheet', 'export_spreadsheet_data', 'create_spreadsheet_dashboard'].includes(name)) return undefined;
    if (!active.documentIds.has(args.fileId)) throw new Error('当前会话未授权读取此附件');
    if (name === 'analyze_spreadsheet') return JSON.stringify(await attachments.analyze(args.fileId, args));
    if (name === 'read_spreadsheet') return JSON.stringify(await attachments.readTable(args.fileId, args));
    if (!workspace) throw new Error('请先打开项目');
    const dashboard = name === 'create_spreadsheet_dashboard';
    const target = args.path || (dashboard ? 'dashboard/index.html' : 'data.js');
    const dataset = await attachments.exportTable(args.fileId, dashboard ? { ...args, path: 'data.js' } : { ...args, path: target });
    if (dashboard) dataset.content = dashboardDocument(dataset, { title: args.title });
    const metadata = await saveDataset(workspace, target, dataset, {
      signal,
      dashboard,
      backupDir: path.join(runtime.app.getPath('userData'), 'backups'),
      approve: async details => {
        const scope = { chatId: active.chatId, root: workspace.root, kind: 'write', canTask: true };
        if (active.permissionMode !== 'ask' || approvals.permitted(scope)) return true;
        return (await approvals.request({ ...scope, ...details }, { signal, emit: runtime.emit })).response === 1;
      }
    });
    active.dataExports.set(await workspace.resolve(target), metadata);
    return JSON.stringify(metadata);
  }

  /** 分派固定白名单工具，模型无法直接调用任意 IPC。
   * @param {object} call 模型返回的工具调用。
   * @param {AbortSignal} signal 任务取消信号。
   * @return {Promise<string>} 提供给模型的工具结果。
   */
  async function executeTool(call, signal) {
    const active = runtime.active;
    const workspace = runtime.workspace;
    if (!active?.allowedTools.has(call.function.name)) throw new Error('当前任务未启用此工具');
    const args = JSON.parse(call.function.arguments || '{}');
    const name = call.function.name;
    if (signal.aborted) throw new Error('任务已取消');
    const documentResult = await executeDocumentTool(name, args, signal);
    if (documentResult !== undefined) return documentResult;
    if (name === 'web_search') return JSON.stringify(await searchWeb(active.searchConfig, args.query, signal));
    if (name === 'read_webpage') return JSON.stringify(await readWebpage(args.url, signal));
    if (!workspace) throw new Error('没有打开项目');
    const result = await executeWorkspaceTool(name, args, signal);
    return (typeof result === 'string' ? result : JSON.stringify(result)).slice(0, 40000);
  }

  /** 执行需要打开项目的文件与命令工具。
   * @param {string} name 工具名称。
   * @param {object} args 工具参数。
   * @param {AbortSignal} signal 任务取消信号。
   * @return {Promise<object|string>} 工具结果，序列化由调用方统一处理。
   * @throws {Error} 不支持的工具或执行失败。
   */
  async function executeWorkspaceTool(name, args, signal) {
    const active = runtime.active;
    const workspace = runtime.workspace;
    switch (name) {
      case 'list_files':
        try {
          return await workspace.list(args.path || '.');
        } catch (error) {
          if (error.code !== 'ENOTDIR') throw error;
          // 两种工具共用文件安全边界，误传文件路径时进行只读纠错。
          return { type: 'file', path: args.path, notice: '该路径是文件，已按 read_file 读取；后续读取文件请使用 read_file。', content: await workspace.read(args.path) };
        }
      case 'read_file': {
        const metadata = active.dataExports.get(await workspace.resolve(args.path));
        return metadata
          ? { ...metadata, notice: '此文件由当前任务在本地生成且已完整写入；返回结构信息以免上传全量明细。统计请使用附件分析工具；看板可直接离线打开。' }
          : workspace.read(args.path);
      }
      case 'search_files':
        return workspace.search(args.query);
      case 'write_file':
        return approvedWrite(args.path, args.content);
      case 'run_command':
        return approvedCommand(args.command, signal, args.access || 'sandbox', args.reason || '');
      default:
        throw new Error('不支持的工具');
    }
  }

  return { approvedWrite, approvedCommand, executeTool };
}

module.exports = { createAgentTools };
