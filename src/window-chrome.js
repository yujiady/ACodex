import { t } from './i18n.js';
/** 将浏览器计算颜色转换成原生标题栏接受的十六进制颜色。
 * @param {string} value 浏览器计算后的 RGB 颜色。
 * @return {string} 不含透明度的颜色。
 */
function nativeColor(value) {
  // color-mix 的计算结果可能使用 color(srgb)，交给浏览器转换可避免手动解析色彩空间。
  const context = document.createElement('canvas').getContext('2d');
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  return '#' + [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map(part => part.toString(16).padStart(2, '0')).join('');
}
/** 绑定顶部菜单并保持原生窗口按钮与主题、面板状态同步。
 * @param {object} options 桌面 IPC 调用器。
 * @param {Function} options.api 受白名单限制的 IPC 方法。
 * @return {void} 顶部菜单与状态观察已安装。
 */
export function bindWindowChrome({ api }) {
  const chrome = document.getElementById('app-chrome');
  const panel = document.getElementById('project-panel');
  const toggle = document.getElementById('toggle-project');
  /** 同步面板图标、可访问名称与展开状态。
   * @return {void} 面板按钮状态已更新。
   */
  function syncPanel() {
    const expanded = !panel.classList.contains('collapsed');
    const label = t(expanded ? '收起空间面板' : '展开空间面板');
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  }
  /** 让系统窗口按钮融入当前明暗主题。
   * @return {Promise<void>} 主题已同步或窗口正在关闭。
   */
  async function syncTheme() {
    const style = getComputedStyle(chrome);
    try {
      const { platform } = await api('window:chrome', { color: nativeColor(style.backgroundColor), symbolColor: nativeColor(style.color) });
      chrome.classList.toggle('mac-chrome', platform === 'darwin');
    } catch { /* 窗口关闭过程中不再更新原生标题栏。 */ }
  }
  for (const button of chrome.querySelectorAll('[data-window-menu]')) {
    button.onclick = async () => {
      button.setAttribute('aria-expanded', 'true');
      try {
        await api('window:menu', { id: button.dataset.windowMenu, x: button.getBoundingClientRect().left });
      }
      catch (error) {
        button.title = error.message;
      }
      finally {
        button.setAttribute('aria-expanded', 'false');
      }
    };
  }
  new MutationObserver(syncPanel).observe(panel, { attributes: true, attributeFilter: ['class'] });
  new MutationObserver(() => {
    void syncTheme();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-mode', 'data-theme', 'style'] });
  document.addEventListener('languagechange', syncPanel);
  syncPanel();
  void syncTheme();
}
