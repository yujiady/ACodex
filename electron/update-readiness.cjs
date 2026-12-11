const { randomUUID } = require('node:crypto');

/** 创建按窗口绑定的一次性重启确认器，迟到或其他窗口的响应不能代答。
 * @param {object} options 超时毫秒数，可供测试缩短。
 * @return {object} 收集确认与接收可信窗口响应的方法。
 */
function createUpdateReadiness({ timeoutMs = 60000 } = {}) {
  const pending = new Map();
  /** 收集所有仍打开窗口的确认；失败或超时保留已下载的包。
   * @param {Iterable<object>} windows 当前任务窗口集合。
   * @return {Promise<void>} 所有窗口允许重启。
   * @throws {Error} 用户拒绝、窗口无响应或发送失败。
   */
  async function prepare(windows) {
    const requests = new Set();
    try {
      const live = [...windows].filter(window => !window.isDestroyed());
      await Promise.all(live.map(window => new Promise((resolve, reject) => {
        const id = randomUUID();
        const finish = allowed => {
          if (!pending.has(id)) return;
          clearTimeout(timer);
          pending.delete(id);
          window.removeListener('closed', onClosed);
          if (allowed) {
            resolve();
          } else {
            reject(new Error('更新已下载，存在未保存内容或窗口尚未确认，请处理后再次点击立即更新。'));
          }
        };
        // 已关闭的窗口不会因收不到回执而阻塞其他窗口的更新。
        const onClosed = () => finish(true);
        const timer = setTimeout(() => finish(false), timeoutMs);
        requests.add(id);
        pending.set(id, { windowId: window.id, finish });
        window.once('closed', onClosed);
        try {
          window.webContents.send('app:prepare-update', { id });
        } catch {
          finish(false);
        }
      })));
    }
    finally {
      // 任一窗口拒绝后立即清理本轮其余请求，重试时不残留旧超时和关闭监听。
      for (const id of requests) pending.get(id)?.finish(false);
    }
  }
  /** 接受一次可信窗口的确认，拒绝跨窗口或已过期的回执。
   * @param {object} payload 随机请求 ID 与允许标记。
   * @param {number} windowId 已通过 IPC 来源校验的窗口 ID。
   * @return {boolean} 是否接收了有效回执。
   */
  function answer(payload, windowId) {
    const entry = pending.get(payload?.id);
    if (!entry || entry.windowId !== windowId || typeof payload.allowed !== 'boolean') return false;
    entry.finish(payload.allowed);
    return true;
  }
  return { prepare, answer };
}
module.exports = { createUpdateReadiness };
