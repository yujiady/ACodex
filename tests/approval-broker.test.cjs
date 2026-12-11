const { test } = require('node:test'); const assert = require('node:assert/strict');
const { createApprovalBroker } = require('../electron/approval-broker.cjs');
test('任务允许绑定任务、工作区和操作类型，不能扩大高风险操作权限', async () => {
  const broker = createApprovalBroker(); const value = { chatId: 'a', root: 'space', kind: 'command', canTask: true }; const events = [];
  const promise = broker.request(value, { emit: event => events.push(event) });
  broker.answer({ id: broker.snapshot().id, allow: true, scope: 'task' }); assert.equal((await promise).response, 1);
  assert(broker.permitted(value)); assert(!broker.permitted({ ...value, root: 'other' })); assert(!broker.permitted({ ...value, kind: 'write' })); assert(!broker.permitted({ ...value, chatId: 'b' })); assert(!broker.permitted({ ...value, canTask: false }));
  const risky = broker.request({ ...value, canTask: false }, { emit: event => events.push(event) });
  assert.throws(() => broker.answer({ id: broker.snapshot().id, allow: true, scope: 'task' }), /单次/); broker.cancel(); assert.equal((await risky).response, 0);
  broker.clear(); assert(!broker.permitted(value));
});
test('取消后迟到的允许不生效，预先取消也不发布请求', async () => {
  const broker = createApprovalBroker(); const controller = new AbortController(); const value = { chatId: 'a', root: 'space', kind: 'command', canTask: true };
  const promise = broker.request(value, { signal: controller.signal, emit: () => {} }); const id = broker.snapshot().id; controller.abort();
  assert.equal((await promise).response, 0); assert.throws(() => broker.answer({ id, allow: true }), /失效/); assert(!broker.permitted(value));
  assert.equal((await broker.request(value, { signal: controller.signal, emit: () => { throw new Error('不应发布'); } })).response, 0);
});
