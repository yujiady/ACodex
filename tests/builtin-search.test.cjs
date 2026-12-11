const { test } = require('node:test');
const assert = require('node:assert/strict');
const { searchWeb, parseDuckDuckGo } = require('../electron/web.cjs');
const { migrateState } = require('../electron/state.cjs');

test('内置搜索无需密钥并过滤危险、重复链接，保留查询和来源', async t => {
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options };
    return new Response('<rss><channel><item><title>中文 &amp; source</title><link>https://example.com/a</link><description>摘要</description></item><item><link>javascript:bad</link></item><item><link>https://example.com/a</link></item></channel></rss>');
  });
  const result = await searchWeb({ provider: 'bing', apiKey: 'must-not-leak' }, '中文 & query', new AbortController().signal);
  assert(request.url.includes(encodeURIComponent('中文 & query'))); assert(request.url.includes('format=rss'));
  assert.equal(request.options.headers.Authorization, undefined); assert(!JSON.stringify(request).includes('must-not-leak'));
  assert.equal(result.results.length, 1); assert.equal(result.results[0].title, '中文 & source'); assert.equal(result.results[0].url, 'https://example.com/a');
});

test('免费搜索拒绝实体、验证码、非搜索页面和超大响应', async t => {
  const mocked = t.mock.method(globalThis, 'fetch');
  for (const body of ['<!DOCTYPE rss [<!ENTITY x "bad">]><rss/>', '<html>login</html>', 'x'.repeat(2 * 1024 * 1024 + 1)]) {
    mocked.mock.mockImplementation(async () => new Response(body));
    await assert.rejects(() => searchWeb({ provider: 'bing' }, 'test', new AbortController().signal));
  }
  mocked.mock.mockImplementation(async () => new Response('<form id="challenge-form"></form>', { status: 202 }));
  await assert.rejects(() => searchWeb({ provider: 'duckduckgo' }, 'test', new AbortController().signal), /验证|限流/);
});

test('DuckDuckGo 解开跳转链接、去重并拒绝脚本地址', () => {
  const html = '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F">Title</a><a class="result__snippet">摘要 <b>内容</b></a><a class="result__a" href="https://example.com/">Duplicate</a><a class="result__a" href="javascript:bad">Bad</a>';
  assert.deepEqual(parseDuckDuckGo(html), [{ title: 'Title', url: 'https://example.com/', excerpt: '摘要 内容' }]);
});

test('迁移默认启用免费搜索且保留已有服务与凭据并移除旧联网开关', () => {
  const create = search => migrateState({ profiles: [{ id: 'a' }, { id: 'b', webEnabled: false }], chats: [], search });
  assert.equal(create().search.provider, 'bing'); assert.equal(create().profiles[0].webEnabled, undefined); assert.equal(create().profiles[1].webEnabled, undefined);
  assert.equal(create({ provider: 'tavily', encryptedKey: '' }).search.provider, 'bing');
  assert.equal(create({ provider: 'tavily', encryptedKey: 'cipher' }).search.encryptedKey, 'cipher');
  assert.equal(create({ provider: 'searxng', baseUrl: 'http://localhost:8080' }).search.provider, 'searxng');
});
