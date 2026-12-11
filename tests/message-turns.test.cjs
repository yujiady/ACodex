const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { gitBranch } = require('../electron/git-status.cjs');
test('多轮搜索与最终答案同属一个助手轮次，保留协议消息顺序', async () => {
  const { groupMessageTurns } = await import('../src/message-turns.js');
  const messages = [{ role: 'user', content: '今日金价' }, { role: 'assistant', content: '开始查询', tool_calls: [{}] }, { role: 'tool', name: 'web_search', content: '结果一' }, { role: 'assistant', content: '换个来源' }, { role: 'tool', name: 'web_search', content: '结果二' }, { role: 'assistant', content: '最终答案' }];
  const before = JSON.stringify(messages); const turns = groupMessageTurns(messages);
  assert.equal(turns.length, 2); assert.deepEqual(turns[1].messages, messages.slice(1)); assert.equal(JSON.stringify(messages), before);
  const streaming = groupMessageTurns(messages.slice(0, -1), '正在输出', true);
  assert.equal(streaming.length, 2); assert.equal(streaming[1].live, '正在输出');
  assert.equal(groupMessageTurns([...messages, { role: 'user', content: '第二问' }], '', true).length, 4);
});
test('空白历史不生成助手占位；有用户发送时才显示执行中状态', async () => {
  const { groupMessageTurns } = await import('../src/message-turns.js');
  assert.deepEqual(groupMessageTurns([], '', true), []);
  assert.equal(groupMessageTurns([{ role: 'user', content: '问题' }], '', true)[1].pending, true);
});
test('只在 Git 目录显示真实分支，支持尚未提交的新仓库', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-git-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  assert.equal(await gitBranch(root), null); assert.equal(await gitBranch(null), null);
  execFileSync('git', ['init', '-b', 'main', root], { stdio: 'ignore' });
  assert.deepEqual(await gitBranch(root), { branch: 'main', detached: false });
});
