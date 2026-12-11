/** 使用内容标题栏，同时保留操作系统的缩放、关闭和窗口拖动行为。
 * @param {string} platform 操作系统标识。
 * @return {object} BrowserWindow 标题栏选项。
 */
function windowChromeOptions(platform = process.platform) {
  return { titleBarStyle: 'hidden', ...(platform === 'darwin' ? {} : { titleBarOverlay: { color: '#181818', symbolColor: '#eeeeef', height: 36 } }) };
}
/** 隐藏重复的原生菜单行，快捷键与菜单角色仍由 Electron 处理。
 * @param {object} window 当前桌面窗口。
 * @return {void} 原生菜单行已隐藏。
 */
function bindWindowChrome(window) {
  window.setMenuBarVisibility(false);
}
module.exports = { windowChromeOptions, bindWindowChrome };
