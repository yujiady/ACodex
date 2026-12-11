const { test } = require('node:test');
const assert = require('node:assert/strict');
const { completion, thinkingOptions, parseSSE } = require('../electron/provider.cjs');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createWorkspace } = require('../electron/workspace.cjs');

test('关闭思考会发送 Qwen 与 DeepSeek 实际支持的参数，通用或伪造域名不收到私有字段', () => {
  assert.deepEqual(thinkingOptions({ baseUrl: 'https://llm-test.cn-beijing.maas.aliyuncs.com/v1', model: 'qwen3.8-flash', thinkingEnabled: false }), { enable_thinking: false });
  assert.deepEqual(thinkingOptions({ baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', reasoningEffort: 'none' }), { thinking: { type: 'disabled' } });
  assert.deepEqual(thinkingOptions({ baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' }), { thinking: { type: 'enabled' } });
  for (const baseUrl of ['https://example.com/v1', 'https://api.deepseek.com.example.com/v1', 'https://aliyuncs.com.example.com/v1']) assert.deepEqual(thinkingOptions({ baseUrl, model: 'qwen3.8-flash', thinkingEnabled: false }), {});
});

test('思考字段只用于厂商协议续接，首段与接口计时不把思考内容当可见文本', async t => {
  let sent; const visible = []; const phases = [];
  const sse = value => 'data: ' + JSON.stringify(value) + '\n\n';
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    sent = JSON.parse(options.body);
    return new Response(sse({ choices: [{ delta: { reasoning_content: 'private fixture reasoning' } }] }) + sse({ choices: [{ delta: { content: 'OK' } }] }) + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  const config = { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen3.8-flash', thinkingEnabled: true };
  const result = await completion(config, [{ role: 'user', content: 'test' }], [], new AbortController().signal, text => visible.push(text), phase => phases.push(phase));
  assert.deepEqual(visible, ['OK']); assert(phases.includes('thinking')); assert.equal(result.reasoning_content, 'private fixture reasoning');
  assert(result.timings.firstTextMs >= result.timings.firstEventMs); assert(result.timings.firstEventMs >= result.timings.headersMs);
  assert(result.timings.totalMs >= result.timings.firstTextMs); assert.equal(result.timings.events, 2); assert.equal(result.timings.outputCharacters, 2);
  await completion(config, [{ ...result, durationMs: 123, role: 'assistant', tool_calls: [{ id: 't', type: 'function', function: { name: 'read_file', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 't', content: 'text' }], [], new AbortController().signal, () => {});
  assert.equal(sent.messages[0].reasoning_content, 'private fixture reasoning');
  assert.equal(sent.messages[0].timings, undefined); assert.equal(sent.messages[0].durationMs, undefined);
  await completion({ ...config, thinkingEnabled: false, reasoningEffort: 'none' }, [{ role: 'user', content: 'test' }], [], new AbortController().signal, () => {});
  assert.equal(sent.enable_thinking, false); assert.equal(sent.reasoning_effort, undefined);
});

test('DONE 后主动取消未关闭的响应体，避免遗留连接', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('data: {"ok":true}\n\ndata: [DONE]\n\n')); }, cancel() { cancelled = true; } });
  const events = []; for await (const event of parseSSE(stream)) events.push(event);
  assert.deepEqual(events, [{ ok: true }]); assert.equal(cancelled, true);
});

test('默认搜索跳过生成目录但可显式读取构建日志，避免扫描预算被测试产物耗尽', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-search-budget-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'artifacts')); await fs.mkdir(path.join(root, 'src'));
  await Promise.all(Array.from({ length: 1501 }, (_, index) => fs.writeFile(path.join(root, 'artifacts', `${index}.txt`), 'generated')));
  await fs.writeFile(path.join(root, 'src', 'main.cjs'), 'unique-source-marker');
  const workspace = createWorkspace(root); const result = await workspace.search('unique-source-marker');
  assert.equal(result.matches.length, 1); assert.equal(result.truncated, false);
  assert.equal(await workspace.read('artifacts/0.txt'), 'generated');
});

test('输出达到上限时保留停止原因和部分正文，供任务层标记未完成', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: '未写完' }, finish_reason: 'length' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
  const result = await completion({ baseUrl: 'https://example.com/v1', model: 'mock' }, [], [], new AbortController().signal, () => {});
  assert.equal(result.finishReason, 'length'); assert.equal(result.content, '未写完');
});

test('Anthropic 工具 JSON 截断不执行、不留下破坏后续会话的工具请求', async t => {
  const events = [
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'cut', name: 'write_file' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"path":"README.md","content":' } },
    { type: 'message_delta', delta: { stop_reason: 'max_tokens' } }
  ];
  t.mock.method(globalThis, 'fetch', async () => new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join(''), { headers: { 'Content-Type': 'text/event-stream' } }));
  const result = await completion({ baseUrl: 'https://example.com/v1', model: 'mock', protocol: 'anthropic' }, [], [], new AbortController().signal, () => {});
  assert.equal(result.finishReason, 'max_tokens'); assert.equal(result.tool_calls, undefined); assert.equal(result.anthropicBlocks, undefined); assert.match(result.content, /未执行/);
});
