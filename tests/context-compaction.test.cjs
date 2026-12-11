const test = require('node:test');
const assert = require('node:assert/strict');
const { planCompaction } = require('../electron/context-compaction.cjs');

test('上下文接近预算时按完整 user 轮次保留最近三轮', () => {
  const messages = [];
  for (let i = 0; i < 5; i++) messages.push({ role: 'user', content: `问题${i}` }, { role: 'assistant', content: `回答${i}` });
  const plan = planCompaction(messages, 100, () => 90);
  assert.equal(plan.older.length, 4);
  assert.equal(plan.recent[0].content, '问题2');
  assert.equal(plan.recent.length, 6);
});

test('小上下文和轮数过少时不压缩', () => {
  assert.equal(planCompaction([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }], 100, () => 99), null);
  const messages = Array.from({ length: 6 }, (_, index) => ({ role: index % 2 ? 'assistant' : 'user', content: 'x' }));
  assert.equal(planCompaction(messages, 100, () => 99), null);
});
