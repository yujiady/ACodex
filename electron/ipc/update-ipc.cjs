const { shell } = require('electron');

/** 注册自动更新通道：检查、下载、历史、重启前确认与安装。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @param {object} options.automaticUpdates 自动更新实现。
 * @param {object} options.updateReadiness 重启前的内容检查。
 * @param {Function} options.releaseHistory 读取版本历史。
 * @param {Function} options.downloadUrl 规范化下载地址。
 * @return {void} 通道已注册。
 */
function registerUpdateIpc({ handle, runtime, automaticUpdates, updateReadiness, releaseHistory, downloadUrl }) {
  const updateController = automaticUpdates.createUpdateController({
    current: runtime.app.getVersion(),
    capability: () => automaticUpdates.updateCapability({ app: runtime.app }),
    factory: options => automaticUpdates.makeUpdater(options),
    canRestart: () => !runtime.active,
    prepareRestart: async () => {
      // 在等待磁盘写入前锁定新任务，避免检查空闲后又有请求开始执行。
      runtime.restartingForUpdate = true;
      try {
        await updateReadiness.prepare(runtime.taskWindows);
        await runtime.persist();
      } catch (error) {
        runtime.restartingForUpdate = false;
        throw error;
      }
    },
    notify: snapshot => {
      if (snapshot.phase === 'error' || (snapshot.phase === 'downloaded' && snapshot.error)) runtime.restartingForUpdate = false;
      for (const window of runtime.taskWindows) {
        if (!window.isDestroyed()) window.webContents.send('app:update-event', snapshot);
      }
    }
  });
  handle('app:update-status', () => updateController.status());
  handle('app:check-updates', () => updateController.check());
  handle('app:update-history', page => releaseHistory({ page: page ?? 1 }));
  handle('app:update-ready', (payload, owner) => updateReadiness.answer(payload, owner.id));
  handle('app:start-update', async () => {
    runtime.requireIdle();
    // 立即更新会自动重启，下载期间阻止新任务开始，避免下载完成时中断任务。
    runtime.restartingForUpdate = true;
    try {
      const result = await updateController.start();
      if (!['downloading', 'installing', 'downloaded'].includes(result.phase)) runtime.restartingForUpdate = false;
      return result;
    } catch (error) {
      runtime.restartingForUpdate = false;
      throw error;
    }
  });
  handle('app:install-update', () => updateController.install());
  handle('app:open-update', url => shell.openExternal(downloadUrl(url)));
}

module.exports = { registerUpdateIpc };
