const { test } = require('node:test');
const assert = require('node:assert/strict');
const { releaseHistory } = require('../electron/updates.cjs');

test('历史只展示正式版本，提取人工摘要，过滤不可信发布链接并保留分页', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.github.com/repos/yujiady/ACodex/releases?per_page=20&page=2');
    assert.equal(options.credentials, 'omit'); assert.equal(options.headers.Authorization, undefined);
    return Response.json([
      { tag_name: 'v1.2.3', body: '<!-- acodex:changes:start -->\n### 修复\n- 修复附件清理。\n<!-- acodex:changes:end -->\n下载表格', html_url: 'file:///malicious', published_at: '2026-11-06T00:00:00Z' },
      { tag_name: 'v1.2.4', draft: true }, { tag_name: 'v1.2.4-beta.1', prerelease: true },
      ...Array.from({ length: 17 }, () => ({ tag_name: 'invalid' }))
    ]);
  });
  const result = await releaseHistory({ page: 2 });
  assert.equal(result.nextPage, 3); assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].notes, '修复\n• 修复附件清理。');
  assert.equal(result.entries[0].url, 'https://github.com/yujiady/ACodex/releases/tag/v1.2.3');
});

test('历史支持无内容、错误重试与大小限制，非法页码不发请求', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json([]); });
  for (const page of [0, -1, 1.5, '1', 1001]) await assert.rejects(() => releaseHistory({ page }), /页码无效/);
  assert.equal(calls, 0);
  assert.deepEqual(await releaseHistory(), { entries: [], nextPage: null });
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 503 }));
  await assert.rejects(() => releaseHistory(), /503/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(() => releaseHistory(), /格式无效/);
  t.mock.method(globalThis, 'fetch', async () => new Response(' '.repeat(1048577)));
  await assert.rejects(() => releaseHistory(), /大小限制/);
});
