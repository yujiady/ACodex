const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createUpdateReadiness } = require('../electron/update-readiness.cjs');

/** 建立不启动 UI 的窗口夹具，保留关闭事件与发送能力。
 * @param {number} id 窗口标识。
 * @param {Function} send 请求发送回调。
 * @return {object} 窗口夹具。
 */
function windowFixture(id, send) { const window = new EventEmitter(); return Object.assign(window, { id, isDestroyed: () => false, webContents: { send } }); }

test('全部窗口确认后才重启，不能跨窗口代答或复用过期回执', async () => {
  const readiness = createUpdateReadiness({ timeoutMs: 100 }); const requests = [];
  const windows = [1, 2].map(id => windowFixture(id, (_channel, request) => requests.push({ ...request, windowId: id })));
  const preparing = readiness.prepare(windows);
  assert.equal(readiness.answer({ id: requests[0].id, allowed: true }, 2), false);
  for (const request of requests) assert.equal(readiness.answer({ id: request.id, allowed: true }, request.windowId), true);
  await preparing;
  assert.equal(readiness.answer({ id: requests[0].id, allowed: true }, 1), false);
});

test('拒绝或超时阻止安装，窗口关闭不会导致等待整个超时时间', async () => {
  const readiness = createUpdateReadiness({ timeoutMs: 20 }); let request;
  const window = windowFixture(1, (_channel, data) => { request = data; });
  const preparing = readiness.prepare([window]); readiness.answer({ id: request.id, allowed: false }, 1);
  await assert.rejects(preparing, /未保存/);
  await assert.rejects(readiness.prepare([window]), /未保存/);
  const closing = readiness.prepare([window]); window.emit('closed'); await closing;
  assert.equal(window.listenerCount('closed'), 0);
});

test('任一窗口拒绝会清理其他待确认请求，旧回执不能影响下一轮', async () => {
  const readiness = createUpdateReadiness({ timeoutMs: 100 }); const requests = [];
  const windows = [1, 2].map(id => windowFixture(id, (_channel, request) => requests.push({ ...request, windowId: id })));
  const preparing = readiness.prepare(windows);
  readiness.answer({ id: requests[0].id, allowed: false }, 1); await assert.rejects(preparing);
  assert.equal(windows[1].listenerCount('closed'), 0);
  assert.equal(readiness.answer({ id: requests[1].id, allowed: true }, 2), false);
});
