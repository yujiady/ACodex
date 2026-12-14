const fs = require('node:fs/promises');
const { clipboard, shell, Menu } = require('electron');
const { randomUUID } = require('node:crypto');
const { linuxRemedy } = require('../linux-deps.cjs');

/** 注册应用级通道：状态读取、诊断、系统沙箱、窗口与外部链接。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @param {object} options.sandboxRuntime 沙箱运行时。
 * @return {void} 通道已注册。
 */
function registerAppIpc({ handle, runtime, sandboxRuntime }) {
  handle('state:get', () => runtime.publicState());
  handle('app:info', () => ({ version: runtime.app.getVersion(), platform: process.platform, arch: process.arch }));
  handle('app:resources', () => runtime.desktopSupport.resources());
  handle('app:diagnostics', () => runtime.desktopSupport.diagnostics());
  handle('app:open-logs', async () => {
    await runtime.desktopSupport.log('logs:opened');
    await fs.mkdir(runtime.desktopSupport.directory, { recursive: true });
    const error = await shell.openPath(runtime.desktopSupport.directory);
    if (error) throw new Error(error);
  });
  handle('app:copy-diagnostics', text => {
    if (typeof text !== 'string' || text.length > 100000) throw new Error('诊断信息无效');
    clipboard.writeText(text);
  });
  // Linux 的系统组件由发行版提供，安装包无法自带；未就绪时附带可直接执行的修复命令。
  handle('sandbox:status', async () => {
    const result = await sandboxRuntime.sandboxRequest({ action: 'status' }, { timeoutMs: 20000 });
    if (process.platform !== 'linux' || result.ready) return result;
    try {
      return { ...result, remedy: linuxRemedy({ errors: [result.message, result.details].filter(Boolean) }) };
    } catch {
      return result;
    }
  });
  handle('sandbox:install', async () => {
    runtime.requireIdle();
    const answer = await runtime.dialog.showMessageBox(runtime.win, {
      type: 'question',
      title: '启用系统沙箱',
      message: '安装 Windows 终端隔离组件？',
      detail: '将创建专用低权限账户和网络隔离规则。随后 Windows 会请求系统授权。不会授予整个用户目录的读取权限。',
      buttons: ['取消', '启用沙箱'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    });
    if (answer.response !== 1) throw new Error('已取消安装');
    return sandboxRuntime.sandboxRequest({ action: 'install' }, { timeoutMs: 300000 });
  });
  handle('permission:full', async () => {
    runtime.requireIdle();
    const root = runtime.workspace?.root || '';
    const answer = await runtime.dialog.showMessageBox(runtime.win, {
      type: 'warning',
      title: '启用完全访问',
      message: '允许任务使用当前用户的完整文件和网络权限？',
      detail: `空间：${root || runtime.translate('未指定')}\n命令将不受 ACodex 沙箱限制，可能读取、修改空间外文件或连接网络。授权仅本次应用运行有效，30 分钟后需重新确认。`,
      buttons: ['取消', '启用完全访问'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    });
    if (answer.response !== 1) return '';
    const token = randomUUID();
    runtime.fullGrants.set(token, { root, expires: Date.now() + 30 * 60 * 1000 });
    return token;
  });
  handle('link:open', async input => {
    if (typeof input !== 'string' || input.length > 4000) throw new Error('链接无效');
    const url = new URL(input);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('仅支持打开 HTTP/HTTPS 来源链接');
    await shell.openExternal(url.href);
  });
  handle('window:chrome', (style, owner) => {
    if (process.platform !== 'darwin' && style && /^#[0-9a-f]{6}$/i.test(style.color) && /^#[0-9a-f]{6}$/i.test(style.symbolColor)) {
      owner.setTitleBarOverlay({ color: style.color, symbolColor: style.symbolColor, height: 36 });
    }
    return { platform: process.platform };
  });
  handle('window:menu', (request, owner) => {
    // 只允许打开已有顶层菜单，窗口归属由 handle 校验，不能请求任意原生操作。
    if (!request || !['file', 'edit', 'view', 'window', 'help'].includes(request.id)) throw new Error('无效菜单');
    const submenu = Menu.getApplicationMenu()?.getMenuItemById(`app-menu-${request.id}`)?.submenu;
    if (!submenu) return undefined;
    const x = Math.max(0, Math.min(owner.getContentBounds().width - 1, Math.round(Number(request.x) || 0)));
    return new Promise(resolve => submenu.popup({ window: owner, x, y: 36, callback: resolve }));
  });
}

module.exports = { registerAppIpc };
