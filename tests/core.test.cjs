const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { normalizeBase, parseSSE, completion } = require('../electron/provider.cjs');
const { createWorkspace } = require('../electron/workspace.cjs');

test('接口地址只允许 HTTPS 或本机 HTTP，并拒绝地址中的认证信息', () => {
  assert.equal(normalizeBase('https://example.com/v1/'), 'https://example.com/v1');
  assert.equal(normalizeBase('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434/v1');
  for (const input of ['http://example.com', 'file:///tmp/a', 'https://u:p@example.com', 'https://example.com?key=123', 'https://example.com#x']) assert.throws(() => normalizeBase(input));
});
test('SSE 正确解析逐字节中文、CRLF、心跳和 DONE', async () => {
  const bytes = new TextEncoder().encode(':ping\r\n\r\ndata: {"text":"你好"}\r\n\r\ndata: [DONE]\r\n\r\n');
  const stream = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
  const results = []; for await (const item of parseSSE(stream)) results.push(item);
  assert.deepEqual(results, [{ text: '你好' }]);
});
test('SSE 接受没有结尾空行的最后一条事件', async () => {
  const stream = new Response('data: {"ok":true}').body;
  const result = []; for await (const item of parseSSE(stream)) result.push(item);
  assert.deepEqual(result, [{ ok: true }]);
});
test('工作区支持读写搜索，拒绝越界、敏感路径和二进制', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-core-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const ws = createWorkspace(root);
  await fs.mkdir(path.join(root, '.ssh')); await fs.writeFile(path.join(root, '.ssh', 'config'), 'private');
  await fs.writeFile(path.join(root, '.env'), 'SECRET=123'); await fs.writeFile(path.join(root, 'binary'), Buffer.from([0, 1, 2]));
  await ws.write('hello.txt', '你好\nsearch this'); assert.equal(await ws.read('hello.txt'), '你好\nsearch this');
  assert.equal((await ws.search('search')).matches[0].line, 2);
  await assert.rejects(() => ws.list('hello.txt'), error => error.code === 'ENOTDIR' && /read_file/.test(error.message));
  for (const relative of ['../outside', '.env', '.ssh/config', '.git/config', 'C:\\Windows\\win.ini']) await assert.rejects(() => ws.read(relative));
  await assert.rejects(() => ws.read('binary'), /二进制/);
  await assert.rejects(() => ws.write('new-dir/a', 'x'));
  await assert.rejects(() => ws.write('large', 'x'.repeat(1024 * 1024 + 1)), /1MB/);
  assert(!(await ws.list()).some(e => e.name === '.env' || e.name === '.ssh'));
});
test('工作区拒绝项目中符号链接', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'forge-link-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'actual'));
  try { await fs.symlink(path.join(root, 'actual'), path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir'); } catch (error) { if (error.code === 'EPERM') return t.skip('当前系统不允许创建测试链接'); throw error; }
  await assert.rejects(() => createWorkspace(root).list('link'), /符号链接/);
});
test('OpenAI 流聚合文本、工具调用碎片并发送鉴权', async t => {
  let received;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    received = { url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks)) };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const event of [
      { choices: [{ delta: { content: '你好', tool_calls: [{ index: 0, id: 'call1', function: { name: 'read_file', arguments: '{"pa' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'th":"a"}' } }] } }] }
    ]) res.write('data: ' + JSON.stringify(event) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  let text = '';
  const result = await completion({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'mock', apiKey: 'test-key' }, [{ role: 'user', content: 'hi' }], [], new AbortController().signal, delta => { text += delta; });
  assert.equal(text, '你好'); assert.equal(result.tool_calls[0].function.arguments, '{"path":"a"}');
  assert.equal(received.headers.authorization, 'Bearer test-key'); assert.equal(received.url, '/v1/chat/completions');
});
test('Anthropic 转换工具往返消息，并解析文本与工具块', async t => {
  let received;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk); received = JSON.parse(Buffer.concat(chunks));
    assert.equal(req.url, '/v1/messages'); assert.equal(req.headers['x-api-key'], 'anthropic-key');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const event of [{ type: 'content_block_delta', delta: { type: 'text_delta', text: '完成' } }, { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't2', name: 'read_file' } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"path":"a"}' } }]) res.write('data: ' + JSON.stringify(event) + '\n\n'); res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close());
  const result = await completion({ baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'mock', protocol: 'anthropic', apiKey: 'anthropic-key' }, [{ role: 'system', content: 'system' }, { role: 'user', content: 'hi' }, { role: 'assistant', content: '', tool_calls: [{ id: 't1', function: { name: 'read_file', arguments: '{"path":"a"}' } }] }, { role: 'tool', tool_call_id: 't1', content: 'hello' }], [], new AbortController().signal, () => {});
  assert.equal(result.content, '完成'); assert.equal(result.tool_calls[0].id, 't2'); assert.equal(received.system, 'system'); assert.equal(received.messages.at(-1).content[0].type, 'tool_result');
});
test('HTTP 错误脱敏并支持取消请求', async t => {
  const server = http.createServer((req, res) => { if (req.url.startsWith('/error')) { res.writeHead(401); res.end('bad secret-key'); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(() => completion({ baseUrl: base + '/error', model: 'x', apiKey: 'secret-key' }, [], [], new AbortController().signal, () => {}), error => /401/.test(error.message) && !error.message.includes('secret-key'));
  await assert.rejects(() => completion({ baseUrl: base, model: 'x' }, [], [], AbortSignal.timeout(50), () => {}), /abort|time/i);
});
