const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeModelIds } = require('../electron/model-options.cjs');

test('同一供应商的多个模型 ID 去重、去空并保持填写顺序', () => {
  assert.deepEqual(normalizeModelIds({ model: 'a', models: ['a', ' b ', '', 'c', 'b'] }), ['a', 'b', 'c']);
  assert.deepEqual(normalizeModelIds({ models: ['sensenova-6.8-flash-lite', 'sensenova-6.8-flash', 'sensenova-6.8'] }), ['sensenova-6.8-flash-lite', 'sensenova-6.8-flash', 'sensenova-6.8']);
});

test('没有 models 数组时沿用单值 model，兼容旧客户端', () => {
  assert.deepEqual(normalizeModelIds({ model: ' deepseek-flash ' }), ['deepseek-flash']);
  assert.deepEqual(normalizeModelIds({ model: 'a', models: [] }), ['a']);
});

test('空列表、数量上限与超长 ID 都拒绝保存', () => {
  assert.throws(() => normalizeModelIds({ model: '  ' }), /不能为空/);
  assert.throws(() => normalizeModelIds({ models: ['', null, undefined] }), /不能为空/);
  assert.throws(() => normalizeModelIds({ models: Array.from({ length: 21 }, (_, i) => `m${i}`) }), /20 个/);
  assert.throws(() => normalizeModelIds({ models: ['x'.repeat(161)] }), /160/);
});

test('编辑已保存连接时只允许一个模型 ID', () => {
  assert.deepEqual(normalizeModelIds({ id: 'profile-1', model: 'a', models: ['a'] }), ['a']);
  assert.throws(() => normalizeModelIds({ id: 'profile-1', model: 'a', models: ['a', 'b'] }), /只能保留一个/);
});
