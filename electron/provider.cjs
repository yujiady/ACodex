const { createHash } = require('node:crypto');
const { cacheUsage } = require('./cache-usage.cjs');
const PROTOCOLS = ['openai', 'anthropic', 'responses'];
const RESPONSES_EFFORTS = { minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'high', max: 'high' };
/** 验证并规范化服务地址，明文 HTTP 只允许本机。
 * @param {string} input 提供商基础地址。
 * @return {string} 无尾部斜杠的基础地址。
 * @throws {Error} 地址不安全或包含认证信息。
 */
function normalizeBase(input) {
  const url = new URL(input);
  if (url.username || url.password || url.search || url.hash) throw new Error('服务地址不能包含密码、查询参数或锚点');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw new Error('远程接口必须使用 HTTPS；本机服务可使用 HTTP');
  return url.href.replace(/\/+$/, '');
}
/** 为已识别的服务生成其支持的思考开关，通用兼容接口不发送厂商私有参数。
 * @param {object} config 模型名称、服务地址及用户思考选项。
 * @return {object} Qwen 或 DeepSeek 的思考模式参数，其他服务为空对象。
 * @throws {TypeError} 服务地址不是合法 URL。
 */
function thinkingOptions(config) {
  const host = new URL(config.baseUrl).hostname;
  const enabled = config.thinkingEnabled !== false && config.reasoningEffort !== 'none';
  if ((host === 'aliyuncs.com' || host.endsWith('.aliyuncs.com')) && /^qwen/i.test(config.model)) return { enable_thinking: enabled };
  if (host === 'api.deepseek.com') return { thinking: { type: enabled ? 'enabled' : 'disabled' } };
  return {};
}
/** 解析单条 SSE 事件，兼容只通过 event 行声明类型、JSON 中没有 type 的服务。
 * @param {string} block 原始事件块。
 * @param {string} data data 行合并后的内容。
 * @return {object} 带 type 的事件对象。
 */
function parseEvent(block, data) {
  const parsed = JSON.parse(data);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.type) return parsed;
  const name = block.split(/\r?\n/).filter(line => line.startsWith('event:')).map(line => line.slice(6).trim()).at(-1);
  return name ? { ...parsed, type: name } : parsed;
}
/** 按 SSE 事件边界解析流，兼容跨网络块的 UTF-8 和 CRLF。
 * @param {ReadableStream} body 响应体。
 * @return {AsyncGenerator<object>} 解析后的 JSON 事件。
 */
async function* parseSSE(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let bytes = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      bytes += value?.byteLength || 0;
      if (bytes > 8 * 1024 * 1024) {
        await reader.cancel();
        throw new Error('模型响应流超过 8MB 上限');
      }
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
        if (data === '[DONE]') return;
        if (data) yield parseEvent(block, data);
      }
      if (done) break;
    }
    const data = buffer.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
    if (data && data !== '[DONE]') yield parseEvent(buffer, data);
  } finally {
    // DONE 或消费方提前结束时也要取消响应体，避免服务端未断开而继续占用连接。
    try {
      await reader.cancel();
    } catch { /* 取消信号可能已让流进入错误状态，保留原始异常。 */ }
    reader.releaseLock();
  }
}
/** 把聊天消息的多模态内容转换为 Responses API 输入块，助手正文使用输出块。
 * @param {string|Array} content 原始消息内容。
 * @param {boolean} output 是否为助手输出。
 * @return {Array<object>} 内容块数组。
 */
function responsesContent(content, output = false) {
  const textType = output ? 'output_text' : 'input_text';
  if (typeof content === 'string') return [{ type: textType, text: content }];
  if (!Array.isArray(content)) return [{ type: textType, text: String(content ?? '') }];
  const parts = [];
  for (const part of content) {
    if (part.type === 'text') parts.push({ type: textType, text: part.text || '' });
    else if (output) continue;
    else if (part.type === 'image_url') parts.push({ type: 'input_image', image_url: part.image_url?.url || '', detail: 'auto' });
    else if (part.type === 'file') parts.push({ type: 'input_file', filename: part.file?.filename || 'document.pdf', file_data: String(part.file?.file_data || '').replace(/^data:[^;]+;base64,/, '') });
  }
  return parts;
}
/** 把 OpenAI 兼容历史转换为 Responses API 的 instructions 与 input，工具往返保持 call_id 配对。
 * @param {Array<object>} messages 已保存的协议消息。
 * @return {object} 系统指令与 Responses 输入项。
 */
function responsesInput(messages) {
  const instructions = messages.filter(m => m.role === 'system').map(m => responsesContent(m.content).map(part => part.text).join('\n')).filter(Boolean).join('\n\n');
  const input = [];
  for (const message of messages) {
    if (message.role === 'system') continue;
    if (message.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: message.tool_call_id, output: String(message.content ?? '') });
      continue;
    }
    if (message.role === 'assistant') {
      for (const call of message.tool_calls || []) input.push({ type: 'function_call', call_id: call.id, name: call.function?.name || '', arguments: call.function?.arguments || '{}', status: 'completed' });
      const blocks = responsesContent(message.content, true).filter(part => part.text);
      if (blocks.length) input.push({ role: 'assistant', content: blocks, status: 'completed' });
      continue;
    }
    input.push({ role: message.role, content: responsesContent(message.content) });
  }
  return { instructions, input };
}
/** 把 Chat Completions 的函数工具定义转换为 Responses API 的扁平结构。
 * @param {Array<object>} tools 函数工具定义。
 * @return {Array<object>} Responses 工具定义，显式关闭严格模式。
 */
function responsesTools(tools) {
  return tools.map(tool => ({ type: 'function', name: tool.function?.name || tool.name, description: tool.function?.description || tool.description || '', parameters: tool.function?.parameters || tool.parameters || { type: 'object', properties: {} }, strict: false }));
}
/** 按协议组装请求头、请求体与端点。
 * @param {object} config 解密后的模型配置。
 * @param {Array} messages OpenAI 格式消息。
 * @param {Array} tools 可用工具定义。
 * @return {{endpoint: string, headers: object, payload: string, protocol: string}} 可直接发送的请求。
 * @throws {Error} 配置或消息不受当前协议支持。
 */
function buildRequest(config, messages, tools) {
  const base = normalizeBase(config.baseUrl);
  const protocol = PROTOCOLS.includes(config.protocol) ? config.protocol : 'openai';
  const anthropic = protocol === 'anthropic';
  const responses = protocol === 'responses';
  if (config.toolsEnabled === false) tools = [];
  if (config.imagesEnabled === false && messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'))) throw new Error('此模型未启用图片输入，请在模型高级配置中开启或改用支持图片的模型');
  const headers = { 'Content-Type': 'application/json' };
  if (config.apiKey) headers[anthropic ? 'x-api-key' : 'Authorization'] = anthropic ? config.apiKey : `Bearer ${config.apiKey}`;
  if (anthropic) headers['anthropic-version'] = '2023-06-01';
  const effort = config.thinkingEnabled === false ? 'default' : config.reasoningEffort || 'default';
  if (!['default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) throw new Error('思考强度无效');
  const vendorThinking = anthropic || responses ? {} : thinkingOptions(config);
  const sendEffort = effort !== 'default' && vendorThinking.enable_thinking !== false && vendorThinking.thinking?.type !== 'disabled';
  let body = responses
    ? responsesBody(config, messages, tools, effort)
    : chatBody(config, messages, tools, vendorThinking, effort, sendEffort);
  if (anthropic) body = anthropicBody(config, messages, tools, effort);
  // Responses API 的 response.completed 固定携带 usage，不需要 stream_options。
  if (!anthropic && !responses && config.streamUsage !== false) body.stream_options = { include_usage: true };
  // 私有路由参数仅发给官方服务，避免兼容网关因不认识该字段而拒绝整个请求。
  if (!anthropic && config.cacheEnabled !== false && config.sessionId && new URL(base).hostname === 'api.openai.com') body.prompt_cache_key = `acodex-${createHash('sha256').update(`${config.sessionId}:${config.model}`).digest('hex').slice(0, 48)}`;
  // 兼容完整接口地址；自定义路径保持原样，避免重复拼接导致 404。
  const suffix = anthropic ? '/messages' : responses ? '/responses' : '/chat/completions';
  const endpoint = config.customEndpoint || base.endsWith(suffix) ? base : base + suffix;
  return { endpoint, headers, payload: JSON.stringify(body), protocol };
}
/** 组装 Responses API 请求体。
 * @param {object} config 模型配置。
 * @param {Array} messages 历史消息。
 * @param {Array} tools 可用工具定义。
 * @param {string} effort 归一化后的思考强度。
 * @return {object} 请求体。
 */
function responsesBody(config, messages, tools, effort) {
  const { instructions, input } = responsesInput(messages);
  const reasoningEffort = config.thinkingEnabled === false ? null : RESPONSES_EFFORTS[effort];
  return { model: config.model, input, stream: true, store: false,
    ...(instructions ? { instructions } : {}),
    ...(tools.length ? { tools: responsesTools(tools) } : {}),
    ...(config.outputTokens ? { max_output_tokens: config.outputTokens } : {}),
    ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}) };
}
/** 组装 Chat Completions 请求体，思考参数按厂商能力展开。
 * @param {object} config 模型配置。
 * @param {Array} messages 历史消息。
 * @param {Array} tools 可用工具定义。
 * @param {object} vendorThinking 厂商思考参数。
 * @param {string} effort 归一化后的思考强度。
 * @param {boolean} sendEffort 是否需要显式传递 reasoning_effort。
 * @return {object} 请求体。
 */
function chatBody(config, messages, tools, vendorThinking, effort, sendEffort) {
  const body = { model: config.model, messages: messages.map(({ anthropicBlocks: _anthropicBlocks, reasoning_content, ...m }) => ({ ...m, ...(Object.keys(vendorThinking).length && m.role === 'assistant' && reasoning_content ? { reasoning_content } : {}) })), stream: true, ...vendorThinking, ...(sendEffort ? { reasoning_effort: effort } : {}), ...(tools.length ? { tools } : {}) };
  if (config.outputTokens) body.max_tokens = config.outputTokens;
  return body;
}
/** 将 OpenAI 格式消息转换为 Anthropic 的 content blocks。
 * @param {Array} messages 历史消息。
 * @return {Array} Anthropic 消息数组。
 */
function anthropicMessages(messages) {
  const converted = [];
  for (const m of messages.filter(message => message.role !== 'system')) {
    if (m.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content };
      if (converted.at(-1)?.role === 'user' && Array.isArray(converted.at(-1).content)) converted.at(-1).content.push(block);
      else converted.push({ role: 'user', content: [block] });
    } else if (m.anthropicBlocks?.length) converted.push({ role: 'assistant', content: m.anthropicBlocks });
    else if (m.tool_calls?.length) converted.push({ role: 'assistant', content: [...(m.content ? [{ type: 'text', text: m.content }] : []), ...m.tool_calls.map(t => ({ type: 'tool_use', id: t.id, name: t.function.name, input: JSON.parse(t.function.arguments || '{}') }))] });
    else {
      converted.push({ role: m.role, content: Array.isArray(m.content) ? m.content.map(part => {
        if (part.type === 'image_url') {
          const [, media_type, data] = /^data:([^;]+);base64,(.+)$/.exec(part.image_url.url);
          return { type: 'image', source: { type: 'base64', media_type, data } };
        }
        if (part.type === 'file') return { type: 'document', title: part.file.filename, source: { type: 'base64', media_type: 'application/pdf', data: part.file.file_data.split(',')[1] } };
        return part;
      }) : m.content || '' });
    }
  }
  return converted;
}
/** 按思考强度设置 Anthropic 的 thinking 参数。
 * @param {object} body 已组装好的请求体。
 * @param {object} config 模型配置。
 * @param {string} effort 归一化后的思考强度。
 * @return {void} body 上的 thinking 与 output_config 已写入。
 */
function anthropicThinking(body, config, effort) {
  if (effort === 'none' || config.thinkingEnabled === false) {
    body.thinking = { type: 'disabled' };
    return;
  }
  if (effort === 'default') return;
  if (config.thinkingMode === 'budget') {
    const budget = { minimal: 1024, low: 2048, medium: 4096, high: 8192, xhigh: 16384, max: 32768 }[effort];
    body.thinking = { type: 'enabled', budget_tokens: Math.min(budget, body.max_tokens - 1024) };
    return;
  }
  body.thinking = { type: 'adaptive' };
  body.output_config = { effort: effort === 'minimal' ? 'low' : effort };
}
/** 组装 Anthropic Messages 请求体。
 * @param {object} config 模型配置。
 * @param {Array} messages 历史消息。
 * @param {Array} tools 可用工具定义。
 * @param {string} effort 归一化后的思考强度。
 * @return {object} 请求体。
 */
function anthropicBody(config, messages, tools, effort) {
  const toolDeclarations = tools.map(tool => ({
    name: tool.function.name,
    description: tool.function.description,
    input_schema: tool.function.parameters
  }));
  const body = {
    model: config.model,
    max_tokens: config.outputTokens || config.maxTokens || 32768,
    system: messages.filter(m => m.role === 'system').map(m => m.content).join('\n'),
    messages: anthropicMessages(messages),
    stream: true,
    ...(tools.length ? { tools: toolDeclarations } : {})
  };
  if (config.cacheEnabled !== false) body.cache_control = { type: 'ephemeral' };
  anthropicThinking(body, config, effort);
  return body;
}
/** 请求一次模型回复，可聚合工具调用并实时通知文字。
 * @param {object} config 解密后的模型配置。
 * @param {Array} messages OpenAI 格式消息。
 * @param {Array} tools 可用工具定义。
 * @param {AbortSignal} signal 取消信号。
 * @param {Function} onText 文本增量回调。
 * @param {Function} onProgress 模型已响应、正在思考或生成工具参数的阶段回调。
 * @param {Function} onReasoning 思考内容增量回调，用于界面展示，不影响协议续接。
 * @return {Promise<object>} 助手消息、用量及不含内容和密钥的阶段耗时。
 * @throws {Error} 网络、协议或服务错误。
 */
async function completion(config, messages, tools, signal, onText, onProgress = () => {}, onReasoning = () => {}) {
  const started = performance.now();
  const timings = { prepareMs: 0,
    headersMs: null,
    firstEventMs: null,
    firstTextMs: null,
    totalMs: 0,
    events: 0,
    outputCharacters: 0 };
  // 用量属于本地观测信息，不能混入历史请求，否则会改变前缀或触发接口校验错误。
  messages = messages.map(({ role, content, tool_calls, tool_call_id, name, anthropicBlocks, reasoning_content }) => ({ role, content, ...(tool_calls ? { tool_calls } : {}), ...(tool_call_id ? { tool_call_id } : {}), ...(name ? { name } : {}), ...(anthropicBlocks ? { anthropicBlocks } : {}), ...(typeof reasoning_content === 'string' ? { reasoning_content } : {}) }));
  const { endpoint, headers, payload, protocol } = buildRequest(config, messages, tools);
  const anthropic = protocol === 'anthropic';
  const responses = protocol === 'responses';
  timings.prepareMs = Math.round(performance.now() - started);
  const requested = performance.now();
  const response = await fetch(endpoint, { method: 'POST', headers, body: payload, signal: AbortSignal.any([signal, AbortSignal.timeout(180000)]), redirect: 'error' });
  timings.headersMs = Math.round(performance.now() - requested);
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 600).replaceAll(config.apiKey || '\0', '[REDACTED]');
    throw new Error(`模型服务返回 ${response.status}：${detail}`);
  }
  if (!response.body) throw new Error('模型服务没有返回响应流');
  if (!response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('接口没有返回 SSE 流，请检查基础地址、模型名称和协议配置');
  const stream = createStreamState();
  const announced = new Set();
  const progress = phase => {
    if (!announced.has(phase)) {
      announced.add(phase);
      onProgress(phase);
    }
  };
  const emit = { onText, onReasoning };
  progress('responding');
  for await (const event of parseSSE(response.body)) {
    timings.events++;
    if (timings.firstEventMs === null) timings.firstEventMs = Math.round(performance.now() - requested);
    if (isStreamError(event)) throw new Error(streamErrorMessage(event));
    const stopReason = readStopReason(event, anthropic, responses);
    stream.finishReason = stopReason || stream.finishReason;
    const deltaText = readDeltaText(event, anthropic, responses);
    if (deltaText && timings.firstTextMs === null) timings.firstTextMs = Math.round(performance.now() - requested);
    if (isThinkingEvent(event, responses)) progress('thinking');
    if (isToolCallEvent(event, responses)) progress('tool-call');
    if (anthropic) applyAnthropicEvent(stream, event, emit);
    else if (responses) applyResponsesEvent(stream, event, emit);
    else applyOpenAIEvent(stream, event, emit);
    // 对不可信服务设置响应体积上限，避免无限输出耗尽桌面内存。
    if (exceedsOutputLimit(stream)) throw new Error('模型输出超过单次响应上限，请缩小任务范围');
  }
  timings.totalMs = Math.round(performance.now() - requested);
  timings.outputCharacters = stream.content.length;
  return buildResult(stream, anthropic, timings);
}
/** 创建一次流式响应的累积状态。
 * @return {object} 正文、思考、工具调用与用量容器。
 */
function createStreamState() {
  return { calls: new Map(), blocks: new Map(), callAliases: new Map(), content: '', reasoningContent: '', usage: null, finishReason: null };
}
/** 判断是否为需要中止的流错误事件。
 * @param {object} event 单条 SSE 事件。
 * @return {boolean} 需要中止时为 true。
 */
function isStreamError(event) {
  return Boolean(event.error) || event.type === 'error' || event.type === 'response.failed';
}
/** 提取流错误信息。
 * @param {object} event 单条 SSE 事件。
 * @return {string} 可直接展示的错误信息。
 */
function streamErrorMessage(event) {
  return event.error?.message || event.message || event.response?.error?.message || '模型服务返回流错误';
}
/** 读取本事件的结束原因。
 * @param {object} event 单条 SSE 事件。
 * @param {boolean} anthropic 是否为 Anthropic 协议。
 * @param {boolean} responses 是否为 Responses 协议。
 * @return {string|null} 结束原因，无则为 null。
 */
function readStopReason(event, anthropic, responses) {
  if (anthropic) return event.delta?.stop_reason;
  if (responses) return null;
  return event.choices?.[0]?.finish_reason;
}
/** 读取本事件的可见文本增量。
 * @param {object} event 单条 SSE 事件。
 * @param {boolean} anthropic 是否为 Anthropic 协议。
 * @param {boolean} responses 是否为 Responses 协议。
 * @return {string} 文本增量，无则为空字符串。
 */
function readDeltaText(event, anthropic, responses) {
  if (anthropic) return event.delta?.type === 'text_delta' ? event.delta.text : '';
  if (responses) return event.type === 'response.output_text.delta' ? event.delta : '';
  return event.choices?.[0]?.delta?.content;
}
/** 判断事件是否进入思考阶段。
 * @param {object} event 单条 SSE 事件。
 * @param {boolean} responses 是否为 Responses 协议。
 * @return {boolean} 属于思考增量时为 true。
 */
function isThinkingEvent(event, responses) {
  const delta = event.choices?.[0]?.delta;
  return event.delta?.type === 'thinking_delta' || Boolean(delta?.reasoning_content) || Boolean(delta?.reasoning) || (responses && /^response\.reasoning/.test(event.type || ''));
}
/** 判断事件是否进入工具参数阶段。
 * @param {object} event 单条 SSE 事件。
 * @param {boolean} responses 是否为 Responses 协议。
 * @return {boolean} 属于工具参数增量时为 true。
 */
function isToolCallEvent(event, responses) {
  if (event.delta?.type === 'input_json_delta' || event.choices?.[0]?.delta?.tool_calls) return true;
  return responses && (event.type === 'response.function_call_arguments.delta' || (event.type === 'response.output_item.added' && event.item?.type === 'function_call'));
}
/** 判断累积输出是否超过单次响应上限。
 * @param {object} stream 流式状态。
 * @return {boolean} 超出上限时为 true。
 */
function exceedsOutputLimit(stream) {
  const oversized = [...stream.calls.values()].some(c => c.function.arguments.length > 1500000);
  return stream.content.length > 2000000 || stream.reasoningContent.length > 2000000 || oversized;
}
/** Responses 的 output_item.id 与 call_id 可能分别出现在不同事件里，统一映射到同一个调用。
 * @param {object} stream 流式状态。
 * @param {string} key 事件中的调用标识。
 * @return {string} 归一化后的调用键。
 */
function callKey(stream, key) {
  return stream.callAliases.get(key) || key;
}
/** 解析 Anthropic 流事件。
 * @param {object} stream 流式状态。
 * @param {object} event 单条 SSE 事件。
 * @param {object} emit 文本与思考增量回调。
 * @return {void} 状态已累积。
 */
function applyAnthropicEvent(stream, event, emit) {
  if (event.type === 'content_block_start') stream.blocks.set(event.index, { ...event.content_block });
  if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') stream.calls.set(event.index, { id: event.content_block.id, type: 'function', function: { name: event.content_block.name, arguments: '' } });
  if (event.delta?.type === 'text_delta') {
    stream.content += event.delta.text;
    emit.onText(event.delta.text);
  }
  const block = stream.blocks.get(event.index);
  if (block && event.delta?.type === 'text_delta') block.text = (block.text || '') + event.delta.text;
  if (event.delta?.type === 'thinking_delta' && event.delta.thinking) {
    stream.reasoningContent += event.delta.thinking;
    emit.onReasoning(event.delta.thinking);
  }
  if (block && event.delta?.type === 'thinking_delta') block.thinking = (block.thinking || '') + event.delta.thinking;
  if (block && event.delta?.type === 'signature_delta') block.signature = (block.signature || '') + event.delta.signature;
  if (event.delta?.type === 'input_json_delta') {
    const call = stream.calls.get(event.index);
    if (call) call.function.arguments += event.delta.partial_json;
  }
  if (event.message?.usage || event.usage) stream.usage = { ...stream.usage, ...event.message?.usage, ...event.usage };
}
/** 解析 Responses 流事件。
 * @param {object} stream 流式状态。
 * @param {object} event 单条 SSE 事件。
 * @param {object} emit 文本与思考增量回调。
 * @return {void} 状态已累积。
 * @throws {Error} 响应在完成事件中标记失败。
 */
function applyResponsesEvent(stream, event, emit) {
  if (/^response\.reasoning/.test(event.type || '') && typeof event.delta === 'string') {
    stream.reasoningContent += event.delta;
    emit.onReasoning(event.delta);
  }
  if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
    stream.content += event.delta;
    emit.onText(event.delta);
  }
  if (event.type === 'response.output_item.added' && event.item?.type === 'function_call') trackResponsesCall(stream, event);
  if (event.type === 'response.function_call_arguments.delta' && typeof event.delta === 'string') appendResponsesArguments(stream, event);
  if (event.type === 'response.function_call_arguments.done' && typeof event.arguments === 'string') settleResponsesArguments(stream, event);
  if (event.type === 'response.output_item.done' && event.item?.type === 'function_call') settleResponsesCall(stream, event.item);
  if (event.type === 'response.completed' || event.type === 'response.incomplete') applyResponsesCompleted(stream, event.response, emit);
}
/** 记录 Responses 中新出现的函数调用。
 * @param {object} stream 流式状态。
 * @param {object} event output_item.added 事件。
 * @return {void} 调用已登记，必要时建立 id 别名。
 */
function trackResponsesCall(stream, event) {
  const item = event.item;
  const key = item.id || item.call_id || event.output_index;
  stream.calls.set(key, { id: item.call_id || item.id || '', type: 'function', function: { name: item.name || '', arguments: item.arguments || '' } });
  if (item.call_id && item.call_id !== key) stream.callAliases.set(item.call_id, key);
}
/** 追加 Responses 工具参数增量。
 * @param {object} stream 流式状态。
 * @param {object} event function_call_arguments.delta 事件。
 * @return {void} 参数已追加。
 */
function appendResponsesArguments(stream, event) {
  const key = callKey(stream, event.item_id);
  const call = stream.calls.get(key) || { id: event.item_id || '', type: 'function', function: { name: '', arguments: '' } };
  call.function.arguments += event.delta;
  stream.calls.set(key, call);
}
/** 用完成事件中的完整参数覆盖累积结果。
 * @param {object} stream 流式状态。
 * @param {object} event function_call_arguments.done 事件。
 * @return {void} 参数已覆盖。
 */
function settleResponsesArguments(stream, event) {
  const call = stream.calls.get(callKey(stream, event.item_id));
  if (call) call.function.arguments = event.arguments;
}
/** 用 output_item.done 校正调用 id、名称与参数。
 * @param {object} stream 流式状态。
 * @param {object} item 完成事件中的函数调用项。
 * @return {void} 调用信息已校正。
 */
function settleResponsesCall(stream, item) {
  const key = callKey(stream, item.id || item.call_id);
  const call = stream.calls.get(key) || { id: item.call_id || item.id || '', type: 'function', function: { name: '', arguments: '' } };
  call.id = item.call_id || item.id || call.id;
  call.function.name = item.name || call.function.name;
  if (item.arguments) call.function.arguments = item.arguments;
  stream.calls.set(key, call);
}
/** 处理 Responses 的完成与不完整事件。
 * @param {object} stream 流式状态。
 * @param {object} result 完成事件中的 response 对象。
 * @param {object} emit 文本增量回调。
 * @return {void} 用量与结束原因已更新。
 * @throws {Error} 响应标记为失败。
 */
function applyResponsesCompleted(stream, result, emit) {
  if (result?.usage) stream.usage = result.usage;
  if (result?.status === 'failed') throw new Error(result.error?.message || '模型响应失败');
  if (result?.status === 'incomplete' && result.incomplete_details?.reason === 'max_output_tokens') stream.finishReason = 'length';
  // 兼容只在完成事件里给出完整输出、不发送增量事件的实现。
  if (stream.content || stream.calls.size) return;
  for (const item of result?.output || []) {
    if (item.type === 'message') {
      for (const part of item.content || []) {
        if (part.type === 'output_text' && part.text) {
          stream.content += part.text;
          emit.onText(part.text);
        }
      }
    }
    if (item.type === 'function_call') {
      const call = { id: item.call_id || item.id || '', type: 'function', function: { name: item.name || '', arguments: item.arguments || '{}' } };
      stream.calls.set(item.id || item.call_id || call.id, call);
    }
  }
}
/** 解析 OpenAI 兼容流事件。
 * @param {object} stream 流式状态。
 * @param {object} event 单条 SSE 事件。
 * @param {object} emit 文本与思考增量回调。
 * @return {void} 状态已累积。
 */
function applyOpenAIEvent(stream, event, emit) {
  const delta = event.choices?.[0]?.delta;
  // 思考增量既用于界面展示，也要按 Qwen/DeepSeek 要求原样回传，不能混入可见正文。
  const reasoningDelta = typeof delta?.reasoning_content === 'string' ? delta.reasoning_content : typeof delta?.reasoning === 'string' ? delta.reasoning : '';
  if (reasoningDelta) {
    stream.reasoningContent += reasoningDelta;
    emit.onReasoning(reasoningDelta);
  }
  if (delta?.content) {
    stream.content += delta.content;
    emit.onText(delta.content);
  }
  for (const part of delta?.tool_calls || []) {
    const call = stream.calls.get(part.index) || { id: '', type: 'function', function: { name: '', arguments: '' } };
    if (part.id) call.id = part.id;
    if (part.function?.name) call.function.name += part.function.name;
    if (part.function?.arguments) call.function.arguments += part.function.arguments;
    stream.calls.set(part.index, call);
  }
  if (event.usage) stream.usage = event.usage;
}
/** 汇总流式结果，处理截断、空回复与 Anthropic 思考块签名。
 * @param {object} stream 流式状态。
 * @param {boolean} anthropic 是否为 Anthropic 协议。
 * @param {object} timings 阶段耗时。
 * @return {object} 助手消息与用量。
 * @throws {Error} 空回复或只返回了思考。
 */
function buildResult(stream, anthropic, timings) {
  const { content, reasoningContent, calls, blocks, finishReason, usage } = stream;
  if (!content && !calls.size) throw new Error(reasoningContent ? '模型只返回了思考过程，没有正文；请降低思考强度或提高输出上限。' : '模型返回了空回复，请确认该接口支持聊天流式协议');
  // Anthropic 的工具后续轮次必须原样带回带签名的思考块，不能用可见文本重建。
  for (const [index, call] of calls) {
    const block = blocks.get(index);
    if (block && !['length', 'max_tokens'].includes(finishReason)) block.input = JSON.parse(call.function.arguments || '{}');
  }
  // 截断的工具参数不能执行，也不能保存成未配对的工具请求，否则下一次继续会被模型接口拒绝。
  if (['length', 'max_tokens'].includes(finishReason)) return { role: 'assistant', content: content || '模型输出被截断，未执行本次工具调用。', finishReason, usage, cacheUsage: cacheUsage(usage, anthropic), timings };
  return { role: 'assistant', content, ...(finishReason ? { finishReason } : {}), ...(reasoningContent ? { reasoning_content: reasoningContent } : {}), ...(calls.size ? { tool_calls: [...calls.values()] } : {}), ...(blocks.size ? { anthropicBlocks: [...blocks.values()] } : {}), usage, cacheUsage: cacheUsage(usage, anthropic), timings };
}
module.exports = { normalizeBase, parseSSE, completion, thinkingOptions, responsesInput, responsesTools, PROTOCOLS };
