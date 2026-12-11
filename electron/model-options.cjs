const { normalizeBase } = require('./provider.cjs');

// 思考强度白名单只定义一次，避免界面、校验与请求构造之间出现取值漂移。
const EFFORTS = ['default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** 规范化模型高级选项，兼容没有能力标记的旧配置。
 * @param {object} data 表单或旧版模型配置。
 * @return {object} 已校验的高级选项。
 * @throws {Error} token 限额或协议配置无效。
 */
function normalizeModelOptions(data) {
  const result = { toolsEnabled: data.toolsEnabled !== false,
    imagesEnabled: data.imagesEnabled !== false,
    thinkingEnabled: data.thinkingEnabled !== false,
    customEndpoint: data.customEndpoint === true };
  result.cacheEnabled = data.cacheEnabled !== false;
  result.streamUsage = data.streamUsage !== false;
  result.pdfMode = data.pdfMode || 'local';
  if (!['local', 'native'].includes(result.pdfMode)) throw new Error('PDF 输入方式无效');
  for (const key of ['inputTokens', 'outputTokens']) {
    const value = data[key] === '' || data[key] == null ? null : Number(data[key]);
    if (value !== null && (!Number.isInteger(value) || value < 1024 || value > 2097152)) throw new Error('输入和输出上限需要在 1024 到 2097152 tokens 之间');
    result[key] = value;
  }
  if (result.inputTokens && result.outputTokens && result.outputTokens >= result.inputTokens) throw new Error('输出上限必须小于输入上下文窗口');
  normalizeBase(data.baseUrl);
  return result;
}
/** 规范化一次表单提交中的模型 ID；编辑已有连接时只允许一个。
 * @param {object} data 表单数据，models 优先于单值 model。
 * @return {Array<string>} 去重后的模型 ID 列表。
 * @throws {Error} 列表为空、数量或长度超限，或编辑时提交多个模型。
 */
function normalizeModelIds(data) {
  const raw = Array.isArray(data?.models) && data.models.length ? data.models : [data?.model];
  const ids = [...new Set(raw.map(value => String(value ?? '').trim()).filter(Boolean))];
  if (!ids.length) throw new Error('名称和模型 ID 不能为空');
  if (ids.length > 20) throw new Error('一次最多添加 20 个模型 ID');
  if (ids.some(id => id.length > 160)) throw new Error('模型 ID 不能超过 160 个字符');
  if (data?.id && ids.length > 1) throw new Error('编辑连接时只能保留一个模型 ID');
  return ids;
}
/** 预估文字上下文大小，避免超限时静默删除历史消息。
 * @param {Array} messages 即将提交的消息。
 * @return {number} 文字部分的近似 token 数，不包含图片与 PDF 的服务端计费。
 */
function estimateTextTokens(messages) {
  const text = messages.map(m => {
    const content = typeof m.content === 'string' ? m.content : (m.content || []).filter(p => p.type === 'text').map(p => p.text).join('\n');
    // 工具参数和需要回传的思考字段也会占用窗口，不能只计算可见正文。
    return content + (m.reasoning_content || '') + (m.tool_calls ? JSON.stringify(m.tool_calls) : '') + (m.anthropicBlocks || []).filter(block => block.type === 'thinking').map(block => block.thinking || '').join('');
  }).join('\n');
  // 统计非 ASCII 字符以估算中日韩文本的 token 密度，控制字符范围是刻意写法。
  // eslint-disable-next-line no-control-regex
  const nonAscii = (text.match(/[^\x00-\x7F]/g) || []).length;
  return Math.ceil((text.length - nonAscii) / 4 + nonAscii * 1.5 + messages.length * 8);
}
module.exports = { EFFORTS, normalizeModelOptions, normalizeModelIds, estimateTextTokens };
