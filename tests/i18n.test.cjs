const { test } = require('node:test');
const assert = require('node:assert/strict');
const { migrateState } = require('../electron/state.cjs');
const { UPDATE_REPOSITORY, updateFeed, checkUpdates } = require('../electron/updates.cjs');

test('首次跟随系统，中文语言变体使用简体中文，其他系统语言回退英文', async () => {
  const { resolveLanguage } = await import('../src/i18n-catalog.mjs');
  for (const locale of ['zh-CN', 'zh-Hans-CN', 'zh-TW', 'zh_HK']) assert.equal(resolveLanguage('system', locale), 'zh-CN');
  for (const locale of ['en-GB', 'fr-FR', 'ja-JP']) assert.equal(resolveLanguage('system', locale), 'en-US');
  assert.equal(resolveLanguage('zh-CN', 'en-US'), 'zh-CN'); assert.equal(resolveLanguage('en-US', 'zh-CN'), 'en-US');
});

test('界面翻译保留参数中的用户名称、空白和未知内容', async () => {
  const { translate } = await import('../src/i18n-catalog.mjs');
  assert.equal(translate('  设置\n', 'en-US'), '  Settings\n');
  assert.equal(translate('⚙ 设置', 'en-US'), '⚙ Settings');
  assert.equal(translate('仅此空间 · 设置', 'en-US'), 'This workspace · 设置');
  assert.equal(translate('仅此空间 · $&设置', 'en-US'), 'This workspace · $&设置');
  assert.equal(translate('✦ 正在思考…', 'en-US'), '✦ Thinking…');
  assert.equal(translate('发现新版本 v1.2.3，当前为 v1.0.0。', 'en-US'), 'Version 1.2.3 is available. Current version: 1.0.0.');
  assert.equal(translate('检查失败：更新服务返回 503', 'en-US'), 'Update check failed: Update service returned 503');
  assert.equal(translate('请帮我撰写一份文档：\n\n', 'en-US'), 'Help me write a document:\n\n');
  assert.equal(translate('任意用户文本', 'en-US'), '任意用户文本');
  assert.equal(translate('设置', 'zh-CN'), '设置');
  for (const [source, expected] of [['已归档 (0)', 'Archived (0)'], ['已归档 (12)', 'Archived (12)'], ['已选择', 'Selected'], ['个任务', 'tasks'], ['删除', 'Delete']]) assert.equal(translate(source, 'en-US'), expected);
});

test('迁移保留语言选择并删除旧更新源，未知语言安全恢复跟随系统', () => {
  const base = { profiles: [], chats: [], updateSource: 'https://example.com/old-feed.json' };
  assert.equal(migrateState(structuredClone(base)).language, 'system');
  const state = migrateState({ ...base, language: 'en-US' });
  assert.equal(state.language, 'en-US'); assert.equal(state.updateSource, undefined);
  assert.equal(migrateState({ ...base, language: 'invalid' }).language, 'system');
});

test('内置仓库没有正式 Release 时返回尚未发布，固定请求不发送认证或会话数据', async context => {
  assert.equal(UPDATE_REPOSITORY, 'https://github.com/yujiady/ACodex.git');
  assert.equal(updateFeed(UPDATE_REPOSITORY), 'https://api.github.com/repos/yujiady/ACodex/releases/latest');
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert(['https://api.github.com/repos/yujiady/ACodex/releases/latest', 'https://api.github.com/repos/yujiady/ACodex'].includes(url));
    assert.equal(options.headers.Authorization, undefined); assert.equal(options.body, undefined);
    assert.equal(options.credentials, 'omit');
    if (!url.endsWith('/latest')) return Response.json({ private: false });
    return new Response('{}', { status: 404 });
  });
  const result = await checkUpdates({ source: UPDATE_REPOSITORY, current: '0.0.2', platform: 'win32', arch: 'x64' });
  assert.equal(result.unpublished, true); assert.equal(result.available, false);
});

test('仓库本身不可公开访问时报告权限错误，不能显示尚未发布', async context => {
  const calls = [];
  context.mock.method(globalThis, 'fetch', async url => { calls.push(url); return new Response('{}', { status: 404 }); });
  await assert.rejects(() => checkUpdates({ source: UPDATE_REPOSITORY, current: '0.2.0', platform: 'win32', arch: 'x64' }), /无法公开访问更新仓库/);
  assert.equal(calls.length, 2);
});
