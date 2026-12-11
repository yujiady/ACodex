const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runBuilder } = require('../scripts/builder-retry.cjs');

test('504 后恢复时复用相同构建参数，成功即停止重试', async () => {
  const calls = []; const waits = []; const logs = [];
  await runBuilder('node', ['builder', '--win', '--arm64'], {
    cwd: 'project',
    run: async (...args) => { calls.push(args); return { status: calls.length === 1 ? 1 : 0, output: 'HTTPError: Response code 504 (Gateway Time-out)' }; },
    wait: async ms => { waits.push(ms); }, warn: text => logs.push(text)
  });
  assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(waits, [5000]); assert.match(logs[0], /2\/3/);
});

test('持续 504 最多执行三次，不输出成功结果', async () => {
  let attempts = 0; const waits = [];
  await assert.rejects(() => runBuilder('node', [], {
    run: async () => { attempts++; return { status: 1, output: 'HTTPError: Response code 504 (Gateway Time-out)' }; },
    wait: async ms => { waits.push(ms); }, warn: () => {}
  }), /打包失败/);
  assert.equal(attempts, 3); assert.deepEqual(waits, [5000, 10000]);
});

test('资源、校验、权限、HTTP 404 和信号退出不重试', async () => {
  for (const result of [
    { status: 1, output: 'FileNotFoundError: build/dir.command' },
    { status: 1, output: 'checksum mismatch' },
    { status: 1, output: 'EACCES' },
    { status: 1, output: 'Response code 404' },
    { status: null, signal: 'SIGTERM', output: 'Response code 504' }
  ]) {
    let attempts = 0;
    await assert.rejects(() => runBuilder('node', [], { run: async () => { attempts++; return result; }, wait: async () => assert.fail('不应重试') }), /打包失败/);
    assert.equal(attempts, 1);
  }
});

test('真实子进程成功、非零退出和无法启动均正确处理', async () => {
  await runBuilder(process.execPath, ['-e', 'process.exit(0)']);
  await assert.rejects(() => runBuilder(process.execPath, ['-e', 'process.exit(2)']), /退出码 2/);
  await assert.rejects(() => runBuilder('acodex-nonexistent-builder', []), { code: 'ENOENT' });
});
