const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { completion } = require('../electron/provider.cjs');
const { normalizeModelOptions, estimateTextTokens } = require('../electron/model-options.cjs');
const { updateFeed, isNewer, downloadUrl, checkUpdates } = require('../electron/updates.cjs');

test('更新源支持仓库 URL；版本比较按数字排序并拒绝预发布与不安全下载', () => {
  assert.equal(updateFeed('https://github.com/example/acodex.git'), 'https://api.github.com/repos/example/acodex/releases/latest');
  assert.equal(updateFeed('https://github.com/example/acodex/releases/latest'), 'https://api.github.com/repos/example/acodex/releases/latest');
  assert.equal(isNewer('v0.10.0', '0.9.9'), true); assert.equal(isNewer('0.3.3', '0.3.3'), false); assert.equal(isNewer('0.2.0', '0.3.3'), false);
  assert.throws(() => isNewer('1.0.0-beta', '0.3.3')); assert.throws(() => downloadUrl('file:///C:/fake.exe')); assert.throws(() => updateFeed('http://example.com/update.json'));
});

test('在线更新区分未配置、新版本、已最新、HTTP 错误及无效响应，不携带模型凭据', async t => {
  let received;
  const server = http.createServer((req, res) => {
    received = req;
    if (req.url === '/missing') { res.writeHead(404); res.end(); return; }
    if (req.url === '/invalid') { res.end('{}'); return; }
    if (req.url === '/large') { res.end(' '.repeat(270000)); return; }
    if (req.url === '/github') { res.end(JSON.stringify({ tag_name: 'v0.10.0', html_url: 'https://github.com/example/acodex/releases/tag/v0.10.0', assets: [{ name: 'ACodex-0.10.0-win-x64.exe', browser_download_url: 'https://example.com/win.exe' }, { name: 'ACodex-0.10.0-mac-arm64.dmg', browser_download_url: 'https://example.com/mac.dmg' }] })); return; }
    res.end(JSON.stringify({ version: '0.10.0', notes: '测试更新说明', downloads: { 'win32-x64': 'https://example.com/acodex.exe' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const source = `http://127.0.0.1:${server.address().port}`;
  const options = { source, current: '0.9.0', platform: 'win32', arch: 'x64' };
  assert.equal((await checkUpdates({ ...options, source: '' })).configured, false);
  const result = await checkUpdates(options); assert.equal(result.available, true); assert.equal(result.url, 'https://example.com/acodex.exe'); assert.equal(result.notes, '测试更新说明');
  assert.equal(received.headers.authorization, undefined); assert.equal(received.headers.cookie, undefined);
  assert.equal((await checkUpdates({ ...options, current: '0.10.0' })).available, false);
  assert.equal((await checkUpdates({ ...options, current: '0.10.0-beta1' })).available, true);
  assert.equal((await checkUpdates({ ...options, current: '0.11.0-beta.1' })).available, false);
  assert.equal((await checkUpdates({ ...options, source: source + '/github', platform: 'darwin', arch: 'arm64' })).url, 'https://example.com/mac.dmg');
  await assert.rejects(() => checkUpdates({ ...options, source: source + '/missing' }), /公开正式版本/);
  await assert.rejects(() => checkUpdates({ ...options, source: source + '/invalid' }), /版本号/);
  await assert.rejects(() => checkUpdates({ ...options, source: source + '/large' }), /大小限制/);
});

test('本地预发布版本可升级到正式版，正式通道仍拒绝远端预发布与无效版本', () => {
  assert.equal(isNewer('v0.1.0', '0.1.0-beta1'), true);
  assert.equal(isNewer('v0.1.0', '0.1.0-beta.1'), true);
  assert.equal(isNewer('v99.0.0', '0.1.0-beta1'), true);
  assert.equal(isNewer('v0.1.0', '0.2.0-beta.1'), false);
  assert.equal(isNewer('v0.1.0', 'v0.1.0+build.1'), false);
  assert.equal(isNewer('v0.1.0', '0.1.0-beta.1+build.2'), true);
  for (const latest of ['0.2.0-beta1', '0.2.0-beta.1', '01.2.3', '', null]) assert.throws(() => isNewer(latest, '0.1.0-beta1'), /稳定版本号/);
  for (const current of ['0.1.0-beta.01', '0.1', '', null]) assert.throws(() => isNewer('0.2.0', current), /当前应用版本号/);
});

test('完整接口与自定义接口不重复拼路径；能力开关和输出上限实际影响模型请求', async t => {
  let received;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    received = { url: req.url, body: JSON.parse(Buffer.concat(chunks)) };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  const config = { baseUrl, model: 'mock', toolsEnabled: false, thinkingEnabled: false, reasoningEffort: 'high', outputTokens: 8192 };
  await completion(config, [{ role: 'user', content: 'hello' }], [{ type: 'function', function: { name: 'nope' } }], new AbortController().signal, () => {});
  assert.equal(received.url, '/v1/chat/completions'); assert.equal(received.body.max_tokens, 8192); assert.equal(received.body.tools, undefined); assert.equal(received.body.reasoning_effort, undefined);
  await completion({ ...config, baseUrl: baseUrl.replace('/v1/chat/completions', '/custom'), customEndpoint: true }, [], [], new AbortController().signal, () => {}); assert.equal(received.url, '/custom');
  await assert.rejects(() => completion({ ...config, imagesEnabled: false }, [{ content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,eA==' } }] }], [], new AbortController().signal, () => {}), /未启用图片/);
  assert.equal(normalizeModelOptions({ baseUrl }).inputTokens, null);
  assert.throws(() => normalizeModelOptions({ baseUrl, inputTokens: 4096, outputTokens: 8192 }), /小于/);
  assert.throws(() => normalizeModelOptions({ baseUrl, inputTokens: -1 }), /1024/);
  assert(estimateTextTokens([{ content: '中文 English' }]) > 0);
});
