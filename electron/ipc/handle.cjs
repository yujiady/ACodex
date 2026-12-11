const { ipcMain } = require('electron');

/** 安装只接受本地可信页面调用的 IPC 处理器。
 * 统一校验消息来源并记录失败原因，避免任意页面触达主进程能力。
 * @param {object} options 依赖注入项。
 * @param {object} options.runtime 主进程运行时。
 * @return {Function} 注册单个通道的函数。
 */
function createHandle({ runtime }) {
  /** 注册一个 IPC 通道。
   * @param {string} name 公开操作名称。
   * @param {Function} handler 操作实现。
   * @return {void} 无返回值。
   */
  return function handle(name, handler) {
    ipcMain.handle(name, async (event, payload) => {
      const windows = [...runtime.taskWindows].filter(window => !window.isDestroyed());
      const owner = windows.find(window => window.webContents === event.sender);
      if (!owner || event.senderFrame !== owner.webContents.mainFrame || !event.senderFrame.url.startsWith('acodex://app/')) {
        throw new Error('不可信的 IPC 来源');
      }
      try {
        return await handler(payload, owner);
      } catch (error) {
        void runtime.desktopSupport.log(`ipc:${name}`, error.code || 'failed');
        throw new Error(runtime.translate(error.message));
      }
    });
  };
}

module.exports = { createHandle };
