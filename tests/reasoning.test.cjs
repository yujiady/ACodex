const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { completion } = require('../electron/provider.cjs');

/** 启动返回指定 SSE 事件流的本机服务。
 * @param {object} t node:test 上下文。
 * @param {Array<object>} events 事件对象。
 * @return {Promise<string>} 服务基础地址。
 */
async function startServer(t, events) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const event of events) res.write('data: ' + JSON.stringify(event) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}/v1`;
}

test('OpenAI 兼容接口输出思考增量，正文与续接字段互不混淆', async t => {
  const baseUrl = await startServer(t, [
    { choices: [{ delta: { reasoning_content: '先分析', content: '正文' } }] },
    { choices: [{ delta: { reasoning: '，再确认' } }] },
    { choices: [{ delta: { content: '完成' } }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }
  ]);
  let reasoning = ''; let text = '';
  const result = await completion({ baseUrl, model: 'mock' }, [{ role: 'user', content: 'hi' }], [], new AbortController().signal, delta => { text += delta; }, () => {}, delta => { reasoning += delta; });
  assert.equal(reasoning, '先分析，再确认');
  assert.equal(text, '正文完成');
  assert.equal(result.content, '正文完成');
  assert.equal(result.reasoning_content, '先分析，再确认');
});

test('Anthropic 思考块既可展示也保持协议续接所需的原始块', async t => {
  const baseUrl = await startServer(t, [
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '思考中' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '回答' } },
    { type: 'message_delta', usage: { input_tokens: 10, output_tokens: 5 } }
  ]);
  let reasoning = '';
  const result = await completion({ baseUrl, model: 'mock', protocol: 'anthropic', apiKey: 'key' }, [{ role: 'user', content: 'hi' }], [], new AbortController().signal, () => {}, () => {}, delta => { reasoning += delta; });
  assert.equal(reasoning, '思考中');
  assert.equal(result.content, '回答');
  assert.equal(result.reasoning_content, '思考中');
  assert.equal(result.anthropicBlocks[0].thinking, '思考中');
});

test('OpenAI Responses 推理摘要可展示并写入历史消息', async t => {
  const baseUrl = await startServer(t, [
    { type: 'response.reasoning_summary_text.delta', delta: '推理摘要' },
    { type: 'response.output_text.delta', delta: '结论' },
    { type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 10, output_tokens: 5 } } }
  ]);
  let reasoning = '';
  const result = await completion({ baseUrl, model: 'mock', protocol: 'responses' }, [{ role: 'user', content: 'hi' }], [], new AbortController().signal, () => {}, () => {}, delta => { reasoning += delta; });
  assert.equal(reasoning, '推理摘要');
  assert.equal(result.content, '结论');
  assert.equal(result.reasoning_content, '推理摘要');
});

test('思考内容在时间线中先于正文与工具组展示', async () => {
  const { messageReasoning, buildToolTimeline } = await import('../src/tool-timeline.js');
  const messages = [
    { role: 'assistant', content: '', reasoning_content: '先分析', tool_calls: [{ id: 'c1', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: '结果' },
    { role: 'assistant', content: '结论', anthropicBlocks: [{ type: 'thinking', thinking: '再复核' }] }
  ];
  const segments = buildToolTimeline({ messages, pending: false });
  assert.deepEqual(segments.map(segment => segment.kind), ['reasoning', 'tools', 'reasoning', 'text']);
  assert.equal(segments[0].text, '先分析');
  assert.equal(segments[2].text, '再复核');
  assert.equal(messageReasoning({ reasoning_content: '直接字段' }), '直接字段');
  assert.equal(messageReasoning({ anthropicBlocks: [{ type: 'thinking', thinking: '块一' }, { type: 'text', text: '正文' }, { type: 'thinking', thinking: '块二' }] }), '块一\n块二');
});
