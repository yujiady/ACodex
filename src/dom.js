/** 界面基础操作：元素查找、HTML 转义、短时提示与错误兜底。
 * 这些能力不持有业务状态，任何界面模块都可以直接复用。
 */

/** 按 ID 取元素。
 * @param {string} id 元素 ID。
 * @return {HTMLElement|null} 对应元素。
 */
export const byId = id => document.getElementById(id);

/** 转义插入模板的文本，避免用户内容被当成标签解析。
 * @param {unknown} value 原始值。
 * @return {string} 可安全插入 HTML 的文本。
 */
export const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

let toastTimer = 0;

/** 显示短时反馈，避免无响应操作。
 * @param {string} message 反馈内容。
 * @return {void} 无返回值。
 */
export function toast(message) {
  // 模态 dialog 位于浏览器顶层，普通 z-index 无法将页面上的提示放到它上方。
  const target = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  const element = byId('toast');
  target.append(element);
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.hidden = true;
  }, 5000);
}

/** 统一捕获异步 UI 错误并恢复按钮。
 * @param {Function} action 异步操作。
 * @param {HTMLButtonElement|null} [button=null] 可选的忙碌按钮。
 * @return {Promise<unknown>} 操作结果或 undefined。
 */
export async function perform(action, button = null) {
  if (button) button.disabled = true;
  try {
    return await action();
  } catch (error) {
    toast(error.message);
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}

/** 判断消息区域是否贴近底部，用于决定是否跟随新内容。
 * @param {HTMLElement} view 消息滚动容器。
 * @return {boolean} 距底部不足 120px 时返回 true。
 */
export function nearBottom(view) {
  return view.scrollHeight - view.scrollTop - view.clientHeight < 120;
}

/** 根据阅读位置显示回到底部入口，生成新内容时不抢走用户的阅读位置。
 * @return {void} 阅读导航可见性已更新。
 */
export function syncReadingNavigation() {
  byId('jump-latest').hidden = nearBottom(byId('messages'));
}
