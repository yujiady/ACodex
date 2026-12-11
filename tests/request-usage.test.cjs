const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createUsageLedger } = require('../electron/request-usage.cjs');
const { cacheUsage } = require('../electron/cache-usage.cjs');

test('一次请求把工具循环、标题生成与上下文压缩合并为同一份总消耗', () => {
  const ledger = createUsageLedger();
  assert.deepEqual(ledger.snapshot(), { total: 0, calls: 0, partial: false });
  // 标题生成先返回，仍计入随后正式回答的页脚总量。
  assert.deepEqual(ledger.record({ cacheUsage: { inputTokens: 60, outputTokens: 5 } }), { total: 65, calls: 1, partial: false });
  // 上下文压缩。
  assert.deepEqual(ledger.record({ cacheUsage: { inputTokens: 500, outputTokens: 30 } }), { total: 595, calls: 2, partial: false });
  // 工具循环中的两次正式调用。
  ledger.record({ cacheUsage: { inputTokens: 1000, outputTokens: 20 } });
  assert.deepEqual(ledger.record({ cacheUsage: { inputTokens: 1100, outputTokens: 30 } }), { total: 2745, calls: 4, partial: false });
  // 读取快照不改变累计值。
  assert.deepEqual(ledger.snapshot(), { total: 2745, calls: 4, partial: false });
});

test('未返回用量的调用保留已知消耗标记，非法字段不会污染总量', () => {
  const ledger = createUsageLedger();
  ledger.record({ cacheUsage: { inputTokens: 100, outputTokens: 10 } });
  assert.deepEqual(ledger.record({ content: '标题' }), { total: 110, calls: 2, partial: true });
  assert.deepEqual(ledger.record({ cacheUsage: { inputTokens: NaN, outputTokens: 10 } }), { total: 110, calls: 3, partial: true });
  assert.deepEqual(ledger.record({ cacheUsage: { inputTokens: 20, outputTokens: 0 } }), { total: 130, calls: 4, partial: true });
});

test('Responses 与兼容接口的缓存命中都进入归一化用量', () => {
  const responses = cacheUsage({ input_tokens: 120, input_tokens_details: { cached_tokens: 80 }, output_tokens: 30 });
  assert.equal(responses.inputTokens, 120);
  assert.equal(responses.outputTokens, 30);
  assert.equal(responses.cacheReadTokens, 80);
  const compatible = cacheUsage({ prompt_tokens: 200, prompt_tokens_details: { cached_tokens: 150 }, completion_tokens: 25 });
  assert.equal(compatible.inputTokens, 200);
  assert.equal(compatible.cacheReadTokens, 150);
});
