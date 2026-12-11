const { contextBridge, ipcRenderer } = require('electron');
const channels = new Set(['window:chrome', 'window:menu', 'sandbox:status', 'sandbox:install', 'permission:full', 'app:info', 'language:save', 'app:update-status', 'app:check-updates', 'app:install-update', 'app:open-update', 'link:open', 'attachment:discard', 'attachment:pick', 'attachment:paste', 'search:save', 'search:test', 'state:get', 'appearance:save', 'project:select', 'project:update', 'project:remove', 'profile:options', 'profile:select', 'profile:save', 'profile:delete', 'profile:test', 'settings:save', 'message:copy', 'chat:action', 'chat:open-folder', 'chat:open-window', 'chat:create', 'chat:select', 'chat:delete', 'chat:export', 'workspace:open', 'workspace:list', 'workspace:git', 'workspace:read', 'workspace:write', 'workspace:search', 'workspace:open-output', 'agent:start', 'agent:stop', 'agent:approval', 'agent:approve', 'output:preview-html', 'output:open-html', 'output:export-html']);
for (const channel of ['app:update-history', 'app:update-ready', 'app:start-update', 'app:resources', 'app:diagnostics', 'app:open-logs', 'app:copy-diagnostics']) channels.add(channel);
contextBridge.exposeInMainWorld('acodex', {
  /** 安装前请求窗口确认未保存内容，只转发随机请求标识。
   * @param {Function} callback 重启准备回调。
   * @return {Function} 取消订阅函数。
   */
  onPrepareUpdate(callback) {
    const listener = (_event, request) => callback(request);
    ipcRenderer.on('app:prepare-update', listener);
    return () => ipcRenderer.removeListener('app:prepare-update', listener);
  },
  /** 订阅原生菜单，只传递命令名称，不暴露 IPC 事件。
   * @param {Function} callback 菜单操作接收函数。
   * @return {Function} 取消订阅函数。
   */
  onMenu(callback) {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('app:menu', listener);
    return () => ipcRenderer.removeListener('app:menu', listener);
  },
  /** 调用固定白名单的桌面能力。
   * @param {string} channel 操作名称。
   * @param {unknown} payload 操作参数。
   * @return {Promise<unknown>} 主进程响应。
   * @throws {Error} 通道不在白名单或操作失败。
   */
  invoke(channel, payload) {
    if (!channels.has(channel)) return Promise.reject(new Error('无效操作'));
    return ipcRenderer.invoke(channel, payload);
  },
  /** 订阅 Agent 进度，不暴露原始 IPC event。
   * @param {Function} callback 进度接收函数。
   * @return {Function} 解除订阅函数。
   */
  onEvent(callback) {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('agent:event', listener);
    return () => ipcRenderer.removeListener('agent:event', listener);
  },
  /** 订阅下载和安装状态，只转发经过隔离的公开快照。
   * @param {Function} callback 更新状态接收函数。
   * @return {Function} 取消订阅的方法。
   */
  onUpdate(callback) {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('app:update-event', listener);
    return () => ipcRenderer.removeListener('app:update-event', listener);
  }
});
