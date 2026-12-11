const { test } = require('node:test');
const assert = require('node:assert/strict');
const { localTaskTitle, cleanTaskTitle } = require('../electron/task-titles.cjs');
const { applyTaskAction } = require('../electron/task-actions.cjs');

test('首问提炼主题，标题不超过20字且不拆分Unicode字符', () => {
  assert.equal(localTaskTitle('请帮我撰写一份文档：\n\n春天'), '撰写春天文档');
  assert.equal(localTaskTitle('请帮我核对 SQL 文件是否正确？'), '核对 SQL 文件是否正确');
  assert.equal(Array.from(cleanTaskTitle('😀'.repeat(25))).length, 20);
  assert.equal(cleanTaskTitle('“春天主题文档撰写”\n额外说明'), '春天主题文档撰写');
});

test('任务时间统一格式但保留各自真实日期和时刻，不受五天边界影响', async () => {
  const { formatMessageTime } = await import('../src/message-turns.js');
  assert.equal(formatMessageTime(new Date(2026, 10, 2, 18, 21).getTime()), '11月2日 18:21');
  assert.equal(formatMessageTime(new Date(2026, 10, 5, 9, 3).getTime()), '11月5日 09:03');
  assert.equal(formatMessageTime(new Date(2026, 9, 29, 7, 8).getTime()), '10月29日 07:08');
  assert.equal(formatMessageTime(undefined), '');
});

test('置顶和命名不改最后更新时间，手动命名被标记以免后台覆盖', () => {
  const state = { chats: [{ id: 'a', title: '原名', updatedAt: 100 }] };
  applyTaskAction(state, { action: 'pin', ids: ['a'] }); assert.equal(state.chats[0].pinned, true); assert.equal(state.chats[0].updatedAt, 100);
  applyTaskAction(state, { action: 'rename', ids: ['a'], title: '人工标题' }); assert.equal(state.chats[0].titleSource, 'manual');
  assert.throws(() => applyTaskAction(state, { action: 'rename', ids: ['a'], title: '字'.repeat(21) }));
});

test('批量归档与恢复保留消息，运行中的任务和失效ID使整个批次不变', () => {
  const state = { chats: [{ id: 'a', messages: [{ content: '正文' }] }, { id: 'b', messages: [] }] };
  const before = structuredClone(state);
  assert.throws(() => applyTaskAction(state, { action: 'archive', ids: ['a', 'b'] }, 'b')); assert.deepEqual(state, before);
  assert.throws(() => applyTaskAction(state, { action: 'delete', ids: ['a', 'missing'] })); assert.deepEqual(state, before);
  applyTaskAction(state, { action: 'archive', ids: ['a', 'b'] }); assert(state.chats.every(chat => chat.archived));
  applyTaskAction(state, { action: 'restore', ids: ['a'] }); assert.equal(state.chats[0].messages[0].content, '正文');
  const removed = applyTaskAction(state, { action: 'delete', ids: ['a', 'b'] }); assert.equal(removed.length, 2); assert.equal(state.chats.length, 0);
});
