/** 绑定单个窗口的全屏控制，避免按键连发或原生动画造成重复切换。
 * @param {object} window Electron 窗口。
 * @param {Function} onChange 窗口聚焦或全屏状态变化时刷新菜单的回调。
 * @return {{toggle: Function}} 当前窗口的全屏切换操作。
 */
function bindWindowControls(window, onChange) {
  let pending = null;
  let f11Down = false;
  /** 请求明确的全屏状态，退出操作可覆盖尚未完成的进入动画。
   * @param {boolean} value 是否进入全屏。
   * @return {void} 已提交窗口状态请求。
   */
  function request(value) {
    if (window.isDestroyed()) return;
    if (pending === null && window.isFullScreen() === value) return;
    pending = value;
    window.setFullScreen(value);
  }
  /** 切换全屏；动画未完成时忽略重复触发，避免退出后立即重新进入。
   * @return {void} 已请求切换或忽略重复操作。
   */
  function toggle() {
    if (window.isDestroyed() || pending !== null) return;
    request(!window.isFullScreen());
  }
  /** 同步原生状态，并完成进入动画期间收到的退出请求。
   * @return {void} 菜单和窗口状态已同步。
   */
  function sync() {
    if (pending !== null && window.isFullScreen() !== pending) window.setFullScreen(pending);
    else pending = null;
    onChange();
  }
  window.on('enter-full-screen', sync);
  window.on('leave-full-screen', sync);
  window.on('focus', onChange);
  window.on('blur', () => {
    f11Down = false;
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F11' && !input.control && !input.meta && !input.alt && !input.shift) {
      // 同时阻止原生菜单快捷键，否则同一次 F11 会经过两个入口切换两次。
      event.preventDefault();
      if (input.type === 'keyUp') f11Down = false;
      if (input.type === 'keyDown' && !input.isAutoRepeat && !f11Down) {
        f11Down = true;
        toggle();
      }
    }
    if (input.type === 'keyDown' && input.key === 'Escape' && (window.isFullScreen() || pending === true)) {
      // 只在全屏时消费 Esc，退出后仍保留弹窗和菜单原有的 Esc 行为。
      event.preventDefault();
      request(false);
    }
  });
  return { toggle };
}

module.exports = { bindWindowControls };
