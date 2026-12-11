const { randomUUID } = require('node:crypto');
/** 创建只能由主进程定义范围的审批代理，取消和迟到答复都不产生授权。
 * @return {object} 请求、答复、快照及清理接口。
 */
function createApprovalBroker() {
  let pending = null;
  const grants = new Set();
  const key = value => JSON.stringify([value.chatId, value.root, value.kind]);
  return {
    /** 检查当前工具类别是否获得同任务同空间的常规操作授权。
     * @param {object} request 任务、空间、类别及是否可持久到任务。
     * @return {boolean} 是否可直接继续。
     */
    permitted(request) {
      return request.canTask === true && grants.has(key(request));
    },
    /** 发布审批卡并等待明确决定。
     * @param {object} request 可信主进程构造的操作详情。
     * @param {object} options 取消信号与界面事件发送器。
     * @return {Promise<object>} response=1 表示批准，其余为拒绝。
     * @throws {Error} 已有待处理审批。
     */
    request(request, { signal, emit }) {
      if (pending) throw new Error('已有工具正在等待批准');
      if (signal?.aborted) return Promise.resolve({ response: 0, scope: 'once' });
      return new Promise(resolve => {
        const value = { ...request, id: randomUUID() };
        const finish = (response, scope = 'once') => {
          if (pending?.value.id !== value.id) return;
          clearTimeout(pending.timer);
          signal?.removeEventListener('abort', abort);
          pending = null;
          const accepted = response === 1 && !signal?.aborted;
          if (accepted && scope === 'task' && value.canTask) grants.add(key(value));
          emit({ type: 'approval-done', chatId: value.chatId, id: value.id });
          resolve({ response: accepted ? 1 : 0, scope: accepted && value.canTask ? scope : 'once' });
        };
        const abort = () => finish(0);
        pending = { value, finish, timer: setTimeout(abort, 300000) };
        signal?.addEventListener('abort', abort, { once: true });
        emit({ type: 'approval', chatId: value.chatId, request: value });
        // 检查订阅信号前后发生的取消，避免留下永远挂起的卡片。
        if (signal?.aborted) abort();
      });
    },
    /** 对精确的待处理请求作答，禁止把单次扩大访问改成任务授权。
     * @param {object} answer 请求 ID、决定和范围。
     * @return {void} 决定已传递；过期或不合法答复无效。
     * @throws {Error} 请求已过期、范围无效或操作不能任务授权。
     */
    answer({ id, allow, scope = 'once' } = {}) {
      if (!pending || pending.value.id !== id) throw new Error('审批已结束或失效');
      if (!['once', 'task'].includes(scope) || (scope === 'task' && !pending.value.canTask)) throw new Error('此操作只能单次批准');
      pending.finish(allow === true ? 1 : 0, scope);
    },
    /** 获取当前卡片以便页面重载后恢复。
     * @return {object|null} 不含密钥的审批详情。
     */
    snapshot() {
      return pending?.value || null;
    },
    /** 取消待处理操作，保留已经明确授予的任务权限。
     * @return {void} 挂起请求已拒绝。
     */
    cancel() {
      pending?.finish(0);
    },
    /** 应用退出时清理授权，不跨重启保存。
     * @return {void} 本地授权已清空。
     */
    clear() {
      pending?.finish(0);
      grants.clear();
    }
  };
}
module.exports = { createApprovalBroker, approvals: createApprovalBroker() };
