const { app, dialog: nativeDialog, safeStorage, protocol, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
// 保持对沙箱模块的直接依赖：桌面冒烟测试通过主模块的子模块树定位该实例。
const sandboxRuntime = require('./sandbox.cjs');
const automaticUpdates = require('./auto-updates.cjs');
const { approvals } = require('./approval-broker.cjs');
const { createAttachmentStore } = require('./attachments.cjs');
const { createDesktopSupport } = require('./desktop-support.cjs');
const { createUpdateReadiness } = require('./update-readiness.cjs');
const { migrateBrandData } = require('./brand-migration.cjs');
const { migrateState } = require('./state.cjs');
const { downloadUrl, releaseHistory } = require('./updates.cjs');
const { executionEnv, isRoutineCommand } = require('./permissions.cjs');
const { ensureShellPath } = require('./shell-path.cjs');
const { saveDataset } = require('./dataset-export.cjs');
const { dashboardDocument } = require('./spreadsheet-dashboard.cjs');
const { readToolResult } = require('./run-progress.cjs');
const { searchWeb, readWebpage } = require('./web.cjs');
const { createRuntime } = require('./runtime.cjs');
const { createDesktopWindows } = require('./desktop-windows.cjs');
const { createAgentTools } = require('./agent-tools.cjs');
const { createAgentRun } = require('./agent-run.cjs');
const { createHandle } = require('./ipc/handle.cjs');
const { registerIpc } = require('./ipc/index.cjs');

app.setName('ACodex');
app.setPath('userData', path.join(app.getPath('appData'), 'ACodex'));
protocol.registerSchemesAsPrivileged([{ scheme: 'acodex', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (process.env.ACODEX_TEST_DATA) app.setPath('userData', process.env.ACODEX_TEST_DATA);
// 必须在创建任何子进程之前补齐 PATH：从 Finder 或桌面菜单启动时不继承登录 shell 的 PATH，
// 终端命令和 git 分支查询会找不到 node、npm、brew 等用户安装的工具。
ensureShellPath();

const appRoot = path.resolve(__dirname, '..');
const attachments = createAttachmentStore(path.join(app.getPath('userData'), 'attachments'));
const runtime = createRuntime({ app, nativeDialog, safeStorage, attachments });
const desktopSupport = createDesktopSupport({
  app,
  safeStorage,
  getContext: () => ({
    models: runtime.state?.profiles.length || 0,
    workspaceOpen: Boolean(runtime.workspace),
    taskRunning: Boolean(runtime.active)
  })
});
runtime.desktopSupport = desktopSupport;
const updateReadiness = createUpdateReadiness();
const windows = createDesktopWindows({ runtime, appRoot, testMode: Boolean(process.env.ACODEX_TEST_DATA) });
const handle = createHandle({ runtime });
const { approvedWrite, executeTool } = createAgentTools({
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
});
const { startRun } = createAgentRun({ runtime, executeTool });

/** 注册应用协议，只暴露界面资源与本地附件。
 * @return {void} 协议处理器已安装。
 */
function registerAppProtocol() {
  protocol.handle('acodex', request => {
    const url = new URL(request.url);
    // Electron 使用标准 Fetch Response(body, init)，IDE 的内置声明遗漏了 init 参数。
    // noinspection JSCheckFunctionSignatures
    if (url.hostname === 'attachments') {
      return attachments.load(url.pathname.slice(1)).then(file => {
        if (file.kind !== 'image') {
          // noinspection JSCheckFunctionSignatures
          return new Response('Forbidden', { status: 403 });
        }
        // noinspection JSCheckFunctionSignatures
        return new Response(Buffer.from(file.data, 'base64'), { headers: { 'Content-Type': file.mime, 'X-Content-Type-Options': 'nosniff' } });
      }).catch(() => {
        // noinspection JSCheckFunctionSignatures
        return new Response('Not found', { status: 404 });
      });
    }
    const target = path.resolve(appRoot, `.${decodeURIComponent(url.pathname)}`);
    const rel = path.relative(appRoot, target);
    // Electron 使用标准 Fetch Response(body, init)，IDE 的内置声明遗漏了 init 参数。
    // noinspection JSCheckFunctionSignatures
    if (url.hostname !== 'app' || rel.startsWith('..') || path.isAbsolute(rel) || !/^(src[\\/]|node_modules[\\/](marked|dompurify)[\\/])/.test(rel)) {
      // noinspection JSCheckFunctionSignatures
      return new Response('Forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(target).href);
  });
}

/** 读取本地状态，损坏时保留原文件并退出，避免覆盖用户数据。
 * @return {Promise<boolean>} 状态已就绪时返回 true。
 */
async function loadState() {
  try {
    runtime.state = JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'state.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      runtime.dialog.showErrorBox('无法读取本地数据', 'state.json 损坏或不可访问。请备份后修复，应用不会覆盖原数据。');
      app.quit();
      return false;
    }
    runtime.state = {
      profiles: [],
      chats: [],
      selectedProfile: '',
      systemPrompt: '你是 ACodex，一个可靠的 AI 编程与办公助手。先理解目标，基于真实文件开展工作，清晰报告结果与限制。'
    };
  }
  try {
    runtime.state = migrateState(runtime.state);
  } catch (error) {
    runtime.dialog.showErrorBox('无法读取本地数据', error.message);
    app.quit();
    return false;
  }
  return true;
}

/** 装载界面语言；测试目录允许模拟系统语言，正式安装始终跟随操作系统。
 * @return {Promise<void>} 翻译函数已就绪。
 */
async function loadLanguage() {
  // 只在隔离测试目录内允许模拟系统语言，正常安装始终使用操作系统首选语言。
  const simulated = process.env.ACODEX_TEST_DATA && process.env.ACODEX_TEST_LOCALE;
  runtime.systemLocale = simulated || app.getPreferredSystemLanguages()[0] || app.getLocale();
  const { translate, resolveLanguage } = await import('../src/i18n-catalog.mjs');
  runtime.translate = value => translate(value, resolveLanguage(runtime.state?.language || 'system', runtime.systemLocale));
}

app.whenReady().then(async () => {
  await loadLanguage();
  if (!process.env.ACODEX_TEST_DATA) {
    try {
      await migrateBrandData(app.getPath('appData'), app.getPath('userData'));
    } catch (error) {
      runtime.dialog.showErrorBox('旧版数据迁移未完成', `旧数据已保留，请备份后检查：${error.message}`);
      app.quit();
      return;
    }
  }
  if (!(await loadState())) return;
  // 启动时恢复项目选择但不直接授权文件访问，点击侧栏项目后才打开目录。
  registerAppProtocol();
  windows.refreshMenu();
  void desktopSupport.log('app:started', app.getVersion());
  app.on('render-process-gone', (_event, _contents, details) => {
    void desktopSupport.log('renderer:gone', details.reason);
  });
  app.on('child-process-gone', (_event, details) => {
    void desktopSupport.log('child:gone', details.reason);
  });
  const win = windows.openMainWindow();
  registerIpc({
    handle,
    runtime,
    sandboxRuntime,
    approvals,
    startRun,
    approvedWrite,
    openTaskWindow: windows.openTaskWindow,
    refreshMenu: windows.refreshMenu,
    automaticUpdates,
    updateReadiness,
    releaseHistory,
    downloadUrl
  });
  await win.loadURL('acodex://app/src/index.html');
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => approvals.clear());
