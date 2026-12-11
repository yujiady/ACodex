/** 解析工具参数或结构化结果，损坏的历史内容继续以原文显示。
 * @param {string} value JSON 文本。
 * @return {object} 可用对象，解析失败时返回空对象。
 */
function parseObject(value) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' ? parsed : {};
  }
  catch {
    return {};
  }
}

/** 判断真实执行状态，失败和超时不能显示成成功。
 * @param {object|undefined} result 工具结果消息。
 * @param {boolean} pending 当前轮是否仍在执行。
 * @param {string} name 工具名称，仅命令结果包含进程退出状态。
 * @return {string} done、failed、cancelled、warning、pending 或 interrupted。
 */
function resultStatus(result, pending, name) {
  if (!result) return pending ? 'pending' : 'interrupted';
  // 读取的 JSON 文件也可能包含 code 等业务字段，不能把文件内容当成命令退出状态。
  const data = name === 'run_command' ? parseObject(result.content) : {};
  if (data.cancelled || /^工具失败：.*(?:取消|拒绝)/u.test(result.content)) return 'cancelled';
  if (data.timedOut || ('code' in data && data.code !== 0) || /^工具失败：|^错误：/u.test(result.content)) return 'failed';
  if (data.cleanupWarning) return 'warning';
  return 'done';
}

/** 提取可展示的思考内容，兼容三种协议保存的思考字段。
 * @param {object} message 助手消息。
 * @return {string} 思考内容，没有时返回空字符串。
 */
export function messageReasoning(message) {
  const direct = typeof message?.reasoning_content === 'string' ? message.reasoning_content : '';
  if (direct.trim()) return direct;
  return (message?.anthropicBlocks || []).filter(block => block.type === 'thinking').map(block => block.thinking || '').join('\n');
}
/** 建立思考、正文与工具组的展示顺序，并关联每个调用的参数、结果和状态。
 * @param {object} turn 已按用户轮次分组的助手消息及执行状态。
 * @return {Array<object>} reasoning、text 或 tools 段落；不修改原始历史。
 */
export function buildToolTimeline(turn) {
  const segments = [];
  const results = new Map(turn.messages.filter(message => message.role === 'tool' && message.tool_call_id).map(message => [message.tool_call_id, message]));
  const calls = turn.messages.flatMap(message => message.tool_calls || []);
  const linked = new Set(calls.map(call => call.id).filter(Boolean));
  const appendTool = (call, result, key) => {
    const name = call?.function?.name || result?.name || '';
    const args = parseObject(call?.function?.arguments);
    const target = String(args.path || args.query || args.command || args.url || '');
    const labels = { create_spreadsheet_dashboard: ['生成本地看板', 'edit'], read_tool_result: ['读取执行记录', 'folder'], analyze_spreadsheet: ['分析表格', 'search'], read_spreadsheet: ['读取表格', 'folder'], export_spreadsheet_data: ['导出看板数据', 'edit'], read_file: ['读取文件', 'folder'], list_files: ['查看目录', 'folder'], search_files: ['搜索文件', 'search'], write_file: ['修改文件', 'edit'], run_command: ['运行命令', 'desktop'], web_search: ['搜索网页', 'search'], read_webpage: ['读取网页', 'open'] };
    const [action, icon] = labels[name] || ['工具调用', 'desktop'];
    const item = { key, name, action, icon, target, args: call?.function?.arguments || '', output: result?.content || '', status: resultStatus(result, turn.pending, name), hasResult: !!result };
    if (segments.at(-1)?.kind !== 'tools') segments.push({ kind: 'tools', key, items: [] });
    segments.at(-1).items.push(item);
  };
  turn.messages.forEach((message, index) => {
    if (message.role === 'assistant') {
      const reasoning = messageReasoning(message);
      if (reasoning) segments.push({ kind: 'reasoning', message, text: reasoning });
      if (message.content) segments.push({ kind: 'text', message });
      for (const [callIndex, call] of (message.tool_calls || []).entries()) appendTool(call, results.get(call.id), call.id || `call-${index}-${callIndex}`);
    } else if (message.role === 'tool' && !linked.has(message.tool_call_id)) {
      // 兼容旧历史中没有调用参数或关联 ID 的结果，不能因为缺少配对而丢弃记录。
      appendTool(null, message, message.tool_call_id || `result-${index}`);
    }
  });
  return segments;
}

/** 汇总一组工具操作，收起时也能知道做了什么以及是否有异常。
 * @param {Array<object>} items 工具展示条目。
 * @return {object} 可翻译的摘要片段及异常、执行中计数。
 */
export function toolGroupSummary(items) {
  const count = names => items.filter(item => names.includes(item.name)).length;
  const parts = [];
  const categories = [[['read_file', 'list_files'], n => `查看 ${n} 个文件或目录`], [['search_files', 'web_search'], n => `搜索 ${n} 次`], [['read_webpage'], n => `浏览 ${n} 个网页`], [['run_command'], n => `运行 ${n} 条命令`], [['write_file'], n => `修改 ${n} 个文件`]];
  for (const [names, label] of categories) {
    const amount = count(names);
    if (amount) parts.push(label(amount));
  }
  const known = new Set(categories.flatMap(([names]) => names));
  const other = items.filter(item => !known.has(item.name)).length;
  if (other) parts.push(`${other} 项工具操作`);
  const failed = items.filter(item => item.status === 'failed').length;
  const attention = items.filter(item => ['cancelled', 'warning', 'interrupted'].includes(item.status)).length;
  const pending = items.filter(item => item.status === 'pending').length;
  return { parts, failed, attention, pending };
}
