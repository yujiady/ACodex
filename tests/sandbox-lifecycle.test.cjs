const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createSandboxClient } = require('../electron/sandbox.cjs');

/** 创建可控制阶段与退出事件的执行器，时钟由测试显式推进。
 * @param {object} t Node 测试上下文。
 * @return {object} 客户端、消息队列、进程对象和终止计数。
 */
function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const worker = new EventEmitter();
  worker.stdout = new EventEmitter(); worker.stderr = new EventEmitter(); worker.connected = true;
  const sent = []; let killed = 0;
  worker.send = (message, callback) => { sent.push(message); callback?.(null); };
  worker.kill = () => {};
  const client = createSandboxClient({ launchWorker: () => worker, killTree: () => { killed++; } });
  const options = { timeoutMs: 100, startupTimeoutMs: 200, cleanupTimeoutMs: 30, cancelGraceMs: 5, killWaitMs: 5 };
  return { worker, sent, options, client, killed: () => killed };
}

test('初始化不消耗命令执行预算，完成后正常返回供下一轮模型继续', async t => {
  const f = fixture(t); const progress = [];
  const promise = f.client({ action: 'run' }, { ...f.options, onProgress: phase => progress.push(phase) });
  t.mock.timers.tick(150);
  f.worker.emit('message', { type: 'phase', phase: 'running' });
  t.mock.timers.tick(90);
  f.worker.emit('message', { type: 'result', result: { code: 0, output: 'ok' } });
  f.worker.emit('close');
  assert.deepEqual(await promise, { code: 0, output: 'ok' });
  assert.deepEqual(progress, ['initializing', 'running', 'cleanup']); assert.equal(f.killed(), 0);
});

test('多个网络审批等待不计入执行时限，批准后保留原来的剩余预算', async t => {
  const f = fixture(t); const approvals = [Promise.withResolvers(), Promise.withResolvers()];
  const promise = f.client({ action: 'run' }, { ...f.options, approveNetwork: message => approvals[message.id].promise });
  f.worker.emit('message', { type: 'phase', phase: 'running' }); t.mock.timers.tick(70);
  for (const id of [0, 1]) f.worker.emit('message', { type: 'network', id });
  await new Promise(setImmediate); t.mock.timers.tick(1000);
  approvals[0].resolve(true); await new Promise(setImmediate); t.mock.timers.tick(1000);
  assert.equal(f.killed(), 0);
  approvals[1].resolve(true); await new Promise(setImmediate); t.mock.timers.tick(29);
  assert.equal(f.sent.filter(message => message.type === 'answer' && message.allow).length, 2);
  f.worker.emit('message', { type: 'result', result: { code: 0 } }); f.worker.emit('close');
  assert.equal((await promise).code, 0);
});

test('执行超时后即使执行器不发 close 也有界返回，保留已收到的输出', async t => {
  const f = fixture(t);
  const promise = f.client({ action: 'run' }, f.options);
  const rejected = assert.rejects(promise, /命令执行超时[\s\S]*partial/);
  f.worker.emit('message', { type: 'phase', phase: 'running' });
  f.worker.emit('message', { type: 'output', text: 'partial' });
  t.mock.timers.tick(100); t.mock.timers.tick(5); t.mock.timers.tick(5);
  await rejected; assert.equal(f.killed(), 1);
  assert.equal(f.sent.filter(message => message.type === 'cancel').length, 1);
});

test('初始化超时明确说明命令未启动，清理未退出也不会永久等待', async t => {
  const f = fixture(t); const promise = f.client({ action: 'run' }, f.options);
  const rejected = assert.rejects(promise, error => error.code === 'SANDBOX_STARTUP_TIMEOUT' && /初始化超时，命令尚未开始执行/.test(error.message));
  t.mock.timers.tick(200); t.mock.timers.tick(10);
  await rejected; assert.equal(f.killed(), 1);
});

test('命令已成功而清理挂起时返回成功及清理警告，避免再次执行同一命令', async t => {
  const f = fixture(t); const promise = f.client({ action: 'run' }, f.options);
  f.worker.emit('message', { type: 'result', result: { code: 0, output: 'already executed' } });
  t.mock.timers.tick(30); t.mock.timers.tick(10);
  const result = await promise;
  assert.equal(result.code, 0); assert.equal(result.output, 'already executed');
  assert.match(result.cleanupWarning, /清理超时/); assert.equal(f.killed(), 1);
});

test('等待审批时可取消，取消后迟到的同意不会授权或启动命令', async t => {
  const f = fixture(t); const approval = Promise.withResolvers(); const controller = new AbortController();
  const promise = f.client({ action: 'run' }, { ...f.options, signal: controller.signal, approveNetwork: () => approval.promise });
  const rejected = assert.rejects(promise, /任务已取消/);
  f.worker.emit('message', { type: 'network', id: 'pending' }); await new Promise(setImmediate);
  controller.abort(); t.mock.timers.tick(10); await rejected;
  approval.resolve(true); await new Promise(setImmediate);
  assert(!f.sent.some(message => message.type === 'answer')); assert.equal(f.killed(), 1);
});

test('命令提前结束时不再等待未完成的网络审批，迟到的批准不会重新授权', async t => {
  const f = fixture(t); const approval = Promise.withResolvers();
  const promise = f.client({ action: 'run' }, { ...f.options, approveNetwork: () => approval.promise });
  f.worker.emit('message', { type: 'network', id: 'pending' }); await new Promise(setImmediate);
  f.worker.emit('message', { type: 'result', result: { code: 0 } });
  t.mock.timers.tick(30); t.mock.timers.tick(10);
  assert.equal((await promise).code, 0);
  approval.resolve(true); await new Promise(setImmediate);
  assert(!f.sent.some(message => message.type === 'answer'));
});

test('执行失败后清理也失败时保留原始执行错误', async t => {
  const f = fixture(t); const promise = f.client({ action: 'run' }, f.options);
  const rejected = assert.rejects(promise, /original execution error/);
  f.worker.emit('message', { type: 'error', message: 'original execution error' });
  f.worker.emit('message', { type: 'cleanup-error', message: 'cleanup failed' });
  t.mock.timers.tick(30); t.mock.timers.tick(10); await rejected;
});

// Windows 的结构化 ACL 错误必须穿过 IPC，主进程才能阻止同一轮重复初始化。
test('ACL 初始化错误保留类型且不误报为命令执行失败', async t => {
  const f = fixture(t); const promise = f.client({ action: 'run' }, f.options);
  const rejected = assert.rejects(promise, error => error.code === 'acl_grant_failed' && /access denied/.test(error.message));
  f.worker.emit('message', { type: 'error', code: 'acl_grant_failed', message: 'access denied' });
  f.worker.emit('close'); await rejected;
});
