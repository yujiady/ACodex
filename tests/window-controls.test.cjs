const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { bindWindowControls } = require('../electron/window-controls.cjs');

/** 创建可手动完成全屏动画的窗口，覆盖真实事件晚于请求的边界。
 * @return {object} 窗口、请求历史和输入工具。
 */
function fixture() {
  const window = new EventEmitter(); window.webContents = new EventEmitter();
  let full = false; const requests = [];
  window.isDestroyed = () => false; window.isFullScreen = () => full;
  window.setFullScreen = value => requests.push(value);
  const controls = bindWindowControls(window, () => {});
  return { controls, requests,
    finish(value) { full = value; window.emit(value ? 'enter-full-screen' : 'leave-full-screen'); },
    input(key, type = 'keyDown', isAutoRepeat = false) {
      let prevented = false;
      window.webContents.emit('before-input-event', { preventDefault() { prevented = true; } }, { key, type, isAutoRepeat });
      return prevented;
    }
  };
}

test('F11 按住仅切换一次，再按退出；Esc 退出后不会重新进入全屏', () => {
  const f = fixture();
  assert.equal(f.input('Escape'), false);
  assert.equal(f.input('F11'), true); f.finish(true);
  f.input('F11', 'keyDown', true); f.input('F11');
  assert.deepEqual(f.requests, [true]);
  f.input('F11', 'keyUp'); f.input('F11'); f.finish(false);
  assert.deepEqual(f.requests, [true, false]);
  f.input('F11', 'keyUp'); f.input('F11'); f.finish(true);
  assert.equal(f.input('Escape'), true); f.finish(false);
  assert.equal(f.input('Escape'), false);
  assert.deepEqual(f.requests, [true, false, true, false]);
});

test('进入动画期间 Esc 仍退出，重复菜单和其他窗口不影响当前窗口', () => {
  const f = fixture(); const other = fixture();
  f.controls.toggle(); f.controls.toggle();
  assert.equal(f.input('Escape'), true);
  f.finish(true); f.finish(false);
  assert.deepEqual(f.requests, [true, false, false]);
  assert.deepEqual(other.requests, []);
  f.finish(true); // 原生标题栏进入全屏后，Esc 也应能退出。
  f.input('Escape'); f.finish(false);
  assert.equal(f.requests.at(-1), false);
});
