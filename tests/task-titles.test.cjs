const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateTaskTitle, updateTaskTitle } = require('../electron/task-titles.cjs');

test('模型标题使用当前连接、不带工具历史，并清理返回文本和长度', async () => {
  const title = await generateTaskTitle({ model: 'chosen', apiKey: 'fixture', thinkingEnabled: true }, '首问', async (config, messages, tools, signal) => {
    assert.equal(config.model, 'chosen'); assert.equal(config.apiKey, 'fixture');
    assert.equal(config.thinkingEnabled, false); assert.equal(config.outputTokens, 128);
    assert.equal(config.cacheEnabled, false); assert.equal(messages.length, 2);
    assert.equal(messages[1].content, '首问'); assert.deepEqual(tools, []); assert(!signal.aborted);
    return { content: '“春天主题文档撰写”\n额外说明' };
  });
  assert.equal(title, '春天主题文档撰写');
  assert.equal(Array.from(await generateTaskTitle({}, 'emoji', async () => ({ content: '😀'.repeat(30) }))).length, 20);
  await assert.rejects(() => generateTaskTitle({}, '首问', async () => ({ content: '' })), /未返回标题/);
});

test('后台标题只更新原任务，人工命名、编辑首问、删除、取消均拒绝迟到结果', async () => {
  for (const change of ['none', 'manual', 'edit', 'delete', 'cancel']) {
    const chat = { title: '本地标题', titleSource: 'local', updatedAt: 123, messages: [{ role: 'user', content: '首问' }] };
    const gate = Promise.withResolvers(); const controller = new AbortController();
    let alive = true; let saves = 0; const events = [];
    const pending = updateTaskTitle(chat, {}, '首问', { isCurrent: () => alive, persist: async () => { saves++; }, notify: title => events.push(title), signal: controller.signal, complete: () => gate.promise });
    if (change === 'manual') { chat.title = '人工标题'; chat.titleSource = 'manual'; }
    if (change === 'edit') chat.messages[0] = { role: 'user', content: '新首问' };
    if (change === 'delete') alive = false;
    if (change === 'cancel') controller.abort();
    gate.resolve({ content: '模型标题' });
    if (change === 'cancel') await assert.rejects(() => pending, { name: 'AbortError' });
    else assert.equal(await pending, change === 'none');
    assert.equal(saves, change === 'none' ? 1 : 0);
    assert.deepEqual(events, change === 'none' ? ['模型标题'] : []);
    assert.equal(chat.updatedAt, 123);
    assert.equal(chat.title, change === 'none' ? '模型标题' : change === 'manual' ? '人工标题' : '本地标题');
  }
});

test('标题请求或保存失败保留本地回退，保存期间人工改名不会被旧通知覆盖', async () => {
  for (const phase of ['request', 'persist', 'rename']) {
    const chat = { title: '本地标题', titleSource: 'local', messages: [{ role: 'user', content: '首问' }] }; const events = [];
    const pending = updateTaskTitle(chat, {}, '首问', { isCurrent: () => true, complete: async () => { if (phase === 'request') throw new Error('offline'); return { content: '模型标题' }; }, persist: async () => { if (phase === 'persist') throw new Error('disk full'); chat.title = '人工标题'; chat.titleSource = 'manual'; }, notify: title => events.push(title) });
    if (phase === 'rename') await pending; else await assert.rejects(() => pending);
    assert.equal(chat.title, phase === 'rename' ? '人工标题' : '本地标题'); assert.deepEqual(events, []);
  }
});
