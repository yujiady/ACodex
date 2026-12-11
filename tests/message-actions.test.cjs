const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prepareMessageEdit, messageCopyText } = require('../electron/message-history.cjs');
const { migrateState } = require('../electron/state.cjs');

test('编辑旧问题只保留之前的历史，不修改原数据且拒绝编辑工具或助手', () => {
  const messages = [{ id: 'u1', role: 'user', content: '第一问' }, { id: 'a1', role: 'assistant', content: '旧回答' }, { id: 'u2', role: 'user', content: '第二问', attachments: [{ id: 'file' }] }, { id: 'a2', role: 'assistant', content: '第二答' }];
  const original = structuredClone(messages); const edit = prepareMessageEdit(messages, 'u2');
  assert.deepEqual(edit.history, messages.slice(0, 2)); assert.equal(edit.message.attachments[0].id, 'file');
  assert.deepEqual(messages, original); assert.deepEqual(prepareMessageEdit(messages, 'u1').history, []);
  assert.throws(() => prepareMessageEdit(messages, 'a1')); assert.throws(() => prepareMessageEdit(messages, 'missing'));
});

test('复制助手同轮正文，排除工具输出、其它轮次和用量字段', () => {
  const messages = [{ id: 'u1', role: 'user', content: '问题' }, { id: 'a1', role: 'assistant', content: '先查询' }, { id: 't1', role: 'tool', content: '工具数据' }, { id: 'a2', role: 'assistant', content: '**结论**', model: 'model' }, { id: 'u2', role: 'user', content: '另一问' }];
  assert.equal(messageCopyText(messages, 'a2'), '先查询\n\n**结论**'); assert.equal(messageCopyText(messages, 'u1'), '问题');
  assert.throws(() => messageCopyText(messages, 't1')); assert.throws(() => messageCopyText(messages, 'missing'));
});

test('准确记录的时间使用本机时间统一展示，旧数据不伪造时间', async () => {
  const { formatMessageTime } = await import('../src/message-turns.js');
  assert.equal(formatMessageTime(new Date(2026, 10, 2, 18, 21).getTime()), '11月2日 18:21');
  assert.equal(formatMessageTime(new Date(2026, 0, 1, 0, 3).getTime()), '1月1日 00:03');
  for (const missing of [null, undefined, NaN, '2026-11-02', Infinity]) assert.equal(formatMessageTime(missing), '');
  const state = migrateState({ profiles: [], chats: [{ messages: [{ role: 'user', content: '旧问题' }] }] });
  const message = state.chats[0].messages[0]; assert(message.id); assert.equal(message.createdAt, undefined);
  assert.equal(migrateState(state).chats[0].messages[0].id, message.id);
});

test('总消耗跨工具循环汇总输入和输出，不重复叠加缓存，缺失用量明确表示未知', async () => {
  const { assistantTurnMetadata } = await import('../src/message-turns.js');
  const messages = [{ role: 'assistant', tool_calls: [{}], cacheUsage: { inputTokens: 1000, outputTokens: 20, cacheReadTokens: 900 } }, { role: 'tool', content: '结果' }, { role: 'assistant', model: '实际模型', completedAt: 1000, cacheUsage: { inputTokens: 1100, outputTokens: 30, cacheReadTokens: 1000 } }];
  const metadata = assistantTurnMetadata({ messages }); assert.equal(metadata.total, 2150); assert.equal(metadata.partial, false); assert.equal(metadata.completed, true);
  assert.equal(assistantTurnMetadata({ messages, pending: true }).completed, false);
  assert.equal(assistantTurnMetadata({ messages: messages.slice(0, 2) }).completed, false);
  assert.equal(assistantTurnMetadata({ messages: [{ role: 'assistant', content: '无用量' }] }).total, null);
  assert.equal(assistantTurnMetadata({ messages: [...messages, { role: 'assistant', content: '缺失用量' }] }).partial, true);
});
