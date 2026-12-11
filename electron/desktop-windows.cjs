const { BrowserWindow, Menu, session } = require('electron');
const path = require('node:path');
const { menuTemplate } = require('./desktop-menu.cjs');
const { bindWindowControls } = require('./window-controls.cjs');
const { windowChromeOptions, bindWindowChrome } = require('./window-chrome.cjs');

/** 创建桌面窗口与原生菜单。
 * 窗口注册、全屏控制与菜单刷新必须共用同一份窗口表，因此集中在一个模块内维护。
 * @param {object} options 依赖注入项。
 * @param {object} options.runtime 主进程运行时。
 * @param {string} options.appRoot 应用根目录。
 * @param {boolean} options.testMode 是否运行在自动化测试目录。
 * @return {object} 窗口创建与菜单刷新入口。
 */
function createDesktopWindows({ runtime, appRoot, testMode }) {
  const windowControls = new WeakMap();
  const webPreferences = { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true };

  /** 更新原生菜单语言，把操作发往当前窗口以保留各窗口的会话上下文。
   * @return {void} 应用菜单已更新。
   */
  function refreshMenu() {
    const current = BrowserWindow.getFocusedWindow() || runtime.win;
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({
      t: runtime.translate,
      fullScreen: Boolean(current && !current.isDestroyed() && current.isFullScreen()),
      dispatch: (command, window) => {
        const target = window || BrowserWindow.getFocusedWindow() || runtime.win;
        if (command === 'fullscreen') {
          windowControls.get(target)?.toggle();
          return;
        }
        if (target && !target.isDestroyed()) target.webContents.send('app:menu', command);
      }
    })));
  }

  /** 登记窗口并统一加固渲染进程的导航与关闭行为。
   * @param {object} window 新建的窗口。
   * @param {Function} shouldBlockClose 判断当前窗口是否应阻止关闭。
   * @return {void} 窗口已纳入统一管理。
   */
  function register(window, shouldBlockClose) {
    windowControls.set(window, bindWindowControls(window, refreshMenu));
    bindWindowChrome(window);
    runtime.taskWindows.add(window);
    window.on('closed', () => {
      runtime.taskWindows.delete(window);
      if (runtime.win === window && runtime.taskWindows.size) runtime.win = [...runtime.taskWindows][0];
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.on('close', event => {
      if (!shouldBlockClose()) return;
      event.preventDefault();
      runtime.dialog.showMessageBox(window, { message: '请先停止当前任务，再关闭应用。', buttons: ['知道了'] });
    });
  }

  /** 创建主窗口。
   * @return {object} 主窗口实例。
   */
  function openMainWindow() {
    const window = new BrowserWindow({
      ...windowChromeOptions(),
      focusable: !testMode,
      width: 1440,
      height: 960,
      minWidth: 1060,
      minHeight: 720,
      backgroundColor: '#101115',
      title: 'ACodex',
      icon: path.join(appRoot, 'build', 'icon.png'),
      autoHideMenuBar: false,
      webPreferences: { ...webPreferences, backgroundThrottling: !testMode }
    });
    register(window, () => Boolean(runtime.active));
    // 主窗口额外收敛渲染进程的权限请求，页面不能直接申请系统能力。
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    runtime.win = window;
    return window;
  }

  /** 在独立窗口中打开指定任务。
   * @param {string} chatId 任务 ID。
   * @return {Promise<boolean>} 窗口已加载。
   * @throws {Error} 任务不存在或当前任务未停止。
   */
  async function openTaskWindow(chatId) {
    const chat = runtime.state.chats.find(item => item.id === chatId);
    if (!chat) throw new Error('任务不存在');
    runtime.requireIdle('请先停止当前任务再打开独立窗口');
    const window = new BrowserWindow({
      ...windowChromeOptions(),
      width: 1200,
      height: 850,
      minWidth: 1060,
      minHeight: 720,
      title: `${chat.title} - ACodex`,
      autoHideMenuBar: false,
      webPreferences
    });
    register(window, () => runtime.active?.chatId === chatId);
    await window.loadURL(`acodex://app/src/index.html?chat=${encodeURIComponent(chatId)}`);
    return true;
  }

  return { refreshMenu, openMainWindow, openTaskWindow };
}

module.exports = { createDesktopWindows };
