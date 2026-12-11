import { t } from './i18n.js';
/** 绑定输入区上方的审批卡，不将文档或模型文字作为授权指令。
 * @param {object} options 桥接调用、当前会话读取与反馈函数。
 * @return {object} 事件处理和重载恢复接口。
 */
export function bindApprovals({ api, getChatId, toast }) {
  const $ = id => document.getElementById(id);
  let current = null;
  /** 同步可信请求详情及按钮，扩大访问永远只允许单次批准。
   * @return {void} 当前审批卡已呈现或隐藏。
   */
  function render() {
    const visible = current && current.chatId === getChatId();
    $('approval-panel').hidden = !visible;
    if (!visible) return;
    $('approval-title').textContent = t(current.title);
    $('approval-command').textContent = current.command || current.target || '';
    $('approval-root').textContent = current.root || '';
    $('approval-detail').textContent = current.detail || '';
    $('approval-warning').hidden = !current.expanded;
    $('approval-task').hidden = !current.canTask;
    $('approval-more').hidden = !current.canTask;
    $('approval-task').textContent = t(current.kind === 'write' ? '本任务允许文件写入' : '本任务允许常规沙箱命令');
    $('approval-options').hidden = true;
    $('approval-more').setAttribute('aria-expanded', 'false');
    for (const button of $('approval-panel').querySelectorAll('button')) button.disabled = false;
  }
  /** 提交明确决定，重复点击不会创建第二份授权。
   * @param {boolean} allow 是否允许。
   * @param {string} scope 单次或当前任务。
   * @return {Promise<void>} 决定已处理，失败时恢复可操作状态。
   */
  async function answer(allow, scope = 'once') {
    const id = current?.id;
    if (!id) return;
    for (const button of $('approval-panel').querySelectorAll('button')) button.disabled = true;
    try {
      await api('agent:approve', { id, allow, scope });
      if (current?.id === id) {
        current = null;
        render();
      }
    }
    catch (error) {
      toast(error.message);
      await refresh();
    }
  }
  $('approval-deny').onclick = () => {
    void answer(false);
  };
  $('approval-allow').onclick = () => {
    void answer(true);
  };
  $('approval-task').onclick = () => {
    void answer(true, 'task');
  };
  $('approval-more').onclick = () => {
    $('approval-options').hidden = !$('approval-options').hidden;
    $('approval-more').setAttribute('aria-expanded', String(!$('approval-options').hidden));
  };
  $('approval-panel').addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      $('approval-options').hidden = true;
      $('approval-more').setAttribute('aria-expanded', 'false');
    }
  });
  /** 页面重载后重新取得待处理请求，不凭前端缓存恢复批准状态。
   * @return {Promise<void>} 卡片已与主进程同步。
   */
  async function refresh() {
    current = await api('agent:approval');
    render();
  }
  return {
    refresh,
    /** 处理请求与完成事件，忽略其他请求的迟到事件。
     * @param {object} event 主进程事件。
     * @return {void} 界面已更新。
     */
    onEvent(event) {
      if (event.type === 'approval') {
        current = event.request;
        render();
      }
      if (event.type === 'approval-done' && event.id === current?.id) {
        current = null;
        render();
      }
    }
  };
}
