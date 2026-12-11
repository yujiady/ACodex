const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { completion, parseSSE, responsesInput, responsesTools, PROTOCOLS } = require('../electron/provider.cjs');

/** 启动返回指定 SSE 事件的本机服务，并记录每次请求。
 * @param {object} t node:test 上下文。
 * @param {Array} events 事件对象或原始 SSE 文本。
 * @param {Array} requests 请求记录数组。
 * @return {Promise<string>} 形如 /v1 的服务基础地址。
 */
async function startServer(t, events, requests) {
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    requests.push({ url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks)) });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const list = typeof events === 'function' ? events(requests.at(-1)) : events;
    for (const event of list) {
      if (typeof event === 'string') res.write(event);
      else res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    }
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}/v1`;
}

const tool = { type: 'function', function: { name: 'read_file', description: '读取文件', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } } };
const usage = { input_tokens: 120, input_tokens_details: { cached_tokens: 80 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 10 }, total_tokens: 150 };

test('协议白名单包含 OpenAI Responses，历史与工具转换为 Responses 结构', () => {
  assert.deepEqual(PROTOCOLS, ['openai', 'anthropic', 'responses']);
  const messages = [
    { role: 'system', content: '系统一' },
    { role: 'system', content: '系统二' },
    { role: 'user', content: '问题' },
    { role: 'assistant', content: '先查文件', tool_calls: [{ id: 'call_1', function: { name: 'read_file', arguments: '{"path":"a"}' } }] },
    { role: 'tool', tool_call_id: 'call_1', content: '内容' }
  ];
  const converted = responsesInput(messages);
  assert.equal(converted.instructions, '系统一\n\n系统二');
  assert.deepEqual(converted.input[0], { role: 'user', content: [{ type: 'input_text', text: '问题' }] });
  assert.deepEqual(converted.input[1], { type: 'function_call', call_id: 'call_1', name: 'read_file', arguments: '{"path":"a"}', status: 'completed' });
  assert.deepEqual(converted.input[2], { role: 'assistant', content: [{ type: 'output_text', text: '先查文件' }], status: 'completed' });
  assert.deepEqual(converted.input[3], { type: 'function_call_output', call_id: 'call_1', output: '内容' });
  assert.deepEqual(responsesTools([tool]), [{ type: 'function', name: 'read_file', description: '读取文件', parameters: tool.function.parameters, strict: false }]);
});

test('多模态输入转换为 input_image 与纯 base64 的 input_file', () => {
  const { input } = responsesInput([{ role: 'user', content: [
    { type: 'text', text: '看图' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } },
    { type: 'file', file: { filename: 'a.pdf', file_data: 'data:application/pdf;base64,BBB' } }
  ] }]);
  assert.deepEqual(input[0].content, [
    { type: 'input_text', text: '看图' },
    { type: 'input_image', image_url: 'data:image/png;base64,AAA', detail: 'auto' },
    { type: 'input_file', filename: 'a.pdf', file_data: 'BBB' }
  ]);
});

test('Responses 请求体、鉴权、端点与思考参数符合协议', async t => {
  const requests = [];
  const events = [
    { type: 'response.output_text.delta', delta: 'OK' },
    { type: 'response.completed', response: { status: 'completed', usage } }
  ];
  const baseUrl = await startServer(t, events, requests);
  const config = { baseUrl, model: 'gpt-5', protocol: 'responses', apiKey: 'secret', outputTokens: 4096, reasoningEffort: 'xhigh' };
  const result = await completion(config, [{ role: 'system', content: '系统提示' }, { role: 'user', content: 'hi' }], [tool], new AbortController().signal, () => {});
  const { url, headers, body } = requests[0];
  assert.equal(url, '/v1/responses');
  assert.equal(headers.authorization, 'Bearer secret');
  assert.equal(headers['x-api-key'], undefined);
  assert.equal(body.model, 'gpt-5');
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  assert.equal(body.instructions, '系统提示');
  assert.deepEqual(body.input, [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }]);
  assert.equal(body.tools[0].name, 'read_file');
  assert.equal(body.tools[0].strict, false);
  assert.equal(body.max_output_tokens, 4096);
  assert.deepEqual(body.reasoning, { effort: 'high' });
  for (const legacy of ['messages', 'max_tokens', 'stream_options', 'reasoning_effort']) assert.equal(body[legacy], undefined);
  assert.equal(result.content, 'OK');
  assert.equal(result.cacheUsage.inputTokens, 120);
  assert.equal(result.cacheUsage.outputTokens, 30);
  assert.equal(result.cacheUsage.cacheReadTokens, 80);
  assert.equal(result.cacheUsage.hitRatio, 80 / 120);
});

test('Responses 聚合文本、思考阶段与完成事件用量', async t => {
  const requests = [];
  const events = [
    { type: 'response.created', response: { status: 'in_progress' } },
    { type: 'response.reasoning_summary_text.delta', delta: '分析中' },
    { type: 'response.output_item.added', item: { type: 'message', id: 'msg_1', role: 'assistant', content: [] } },
    { type: 'response.output_text.delta', delta: '你好，' },
    { type: 'response.output_text.delta', delta: '世界' },
    { type: 'response.completed', response: { status: 'completed', usage } }
  ];
  const baseUrl = await startServer(t, events, requests);
  const phases = []; let text = '';
  const result = await completion({ baseUrl, model: 'gpt-5', protocol: 'responses' }, [{ role: 'user', content: 'hi' }], [], new AbortController().signal, delta => { text += delta; }, phase => phases.push(phase));
  assert.equal(text, '你好，世界');
  assert.equal(result.content, '你好，世界');
  assert.ok(phases.includes('thinking'));
  assert.equal(result.usage.total_tokens, 150);
  assert.equal(result.timings.events, 6);
});

test('Responses 工具调用碎片聚合，并在下一轮以 call_id 配对回传', async t => {
  const requests = [];
  const toolEvents = [
    { type: 'response.output_item.added', item: { type: 'function_call', id: 'item_1', call_id: 'call_9', name: 'read_file', arguments: '' } },
    { type: 'response.function_call_arguments.delta', item_id: 'item_1', delta: '{"pa' },
    { type: 'response.function_call_arguments.delta', item_id: 'item_1', delta: 'th":"a"}' },
    { type: 'response.function_call_arguments.done', item_id: 'item_1', arguments: '{"path":"a"}' },
    { type: 'response.output_item.done', item: { type: 'function_call', id: 'item_1', call_id: 'call_9', name: 'read_file', arguments: '{"path":"a"}' } },
    { type: 'response.completed', response: { status: 'completed', usage } }
  ];
  const baseUrl = await startServer(t, request => request.body.input.length === 3 ? [
    { type: 'response.output_text.delta', delta: '完成' },
    { type: 'response.completed', response: { status: 'completed', usage } }
  ] : toolEvents, requests);
  const config = { baseUrl, model: 'gpt-5', protocol: 'responses' };
  const signal = new AbortController().signal;
  const first = await completion(config, [{ role: 'user', content: '读文件' }], [tool], signal, () => {});
  assert.equal(first.tool_calls.length, 1);
  assert.equal(first.tool_calls[0].id, 'call_9');
  assert.equal(first.tool_calls[0].function.name, 'read_file');
  assert.equal(first.tool_calls[0].function.arguments, '{"path":"a"}');
  const second = await completion(config, [{ role: 'user', content: '读文件' }, first, { role: 'tool', tool_call_id: 'call_9', content: '文件正文' }], [tool], signal, () => {});
  assert.equal(second.content, '完成');
  const input = requests[1].body.input;
  assert.equal(input[1].type, 'function_call');
  assert.equal(input[1].call_id, 'call_9');
  assert.equal(input[2].type, 'function_call_output');
  assert.equal(input[2].call_id, 'call_9');
  assert.equal(input[2].output, '文件正文');
});

test('Responses 完成事件可兜底解析完整输出，截断与流错误均明确处理', async t => {
  const requests = [];
  const completedOnly = [
    { type: 'response.completed', response: { status: 'completed', usage, output: [
      { type: 'message', content: [{ type: 'output_text', text: '完整回答' }] },
      { type: 'function_call', id: 'fc_1', call_id: 'call_2', name: 'read_file', arguments: '{"path":"b"}' }
    ] } }
  ];
  const baseUrl = await startServer(t, request => request.body.input[0].content[0].text === '兜底' ? completedOnly : request.body.input[0].content[0].text === '截断' ? [
    { type: 'response.output_text.delta', delta: '未写完' },
    { type: 'response.incomplete', response: { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, usage } }
  ] : ['event: error\ndata: {"code":"insufficient_quota","message":"额度不足"}\n\n'], requests);
  const config = { baseUrl, model: 'gpt-5', protocol: 'responses' };
  const signal = new AbortController().signal;
  const fallback = await completion(config, [{ role: 'user', content: '兜底' }], [], signal, () => {});
  assert.equal(fallback.content, '完整回答');
  assert.equal(fallback.tool_calls[0].id, 'call_2');
  const truncated = await completion(config, [{ role: 'user', content: '截断' }], [], signal, () => {});
  assert.equal(truncated.finishReason, 'length');
  await assert.rejects(() => completion(config, [{ role: 'user', content: '失败' }], [], signal, () => {}), /额度不足/);
});

test('SSE 的 event 行可为无 type 的 JSON 补全事件名', async () => {
  const stream = new Response('event: response.completed\ndata: {"response":{"status":"completed"}}\n\n').body;
  const result = []; for await (const event of parseSSE(stream)) result.push(event);
  assert.deepEqual(result, [{ type: 'response.completed', response: { status: 'completed' } }]);
});

test('Responses 不重复拼接已以 /responses 结尾的地址', async t => {
  const requests = [];
  const baseUrl = await startServer(t, [{ type: 'response.output_text.delta', delta: 'OK' }, { type: 'response.completed', response: { status: 'completed', usage } }], requests);
  const result = await completion({ baseUrl: `${baseUrl}/responses`, model: 'gpt-5', protocol: 'responses' }, [{ role: 'user', content: 'hi' }], [], new AbortController().signal, () => {});
  assert.equal(requests[0].url, '/v1/responses');
  assert.equal(result.content, 'OK');
});
