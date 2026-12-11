const { createHash } = require('node:crypto');
/** 判断当前请求或明确续接的上一任务是否需要项目工具，避免“继续”丢失工作能力。
 * @param {string} text 当前用户文字。
 * @param {Array} history 同一会话既有消息。
 * @return {boolean} 是否需要工作区工具。
 */
function needsWorkspaceTools(text, history = []) {
  const intent = /运行|执行|修复|安装|代码|script|\bcode\b|(?:创建|生成|保存|导出|编辑|制作).{0,12}(?:文件|文档|表格|报告|看板|仪表盘|页面|网站|dashboard|HTML|PDF|PPT|xlsx)/i;
  if (intent.test(text)) return true;
  if (!/^(?:请)?(?:继续|接着|完成上次|continue\b|resume\b)/i.test(text.trim())) return false;
  // 连续多次“继续”跳过续接文字，回到同一会话最近的实际任务，不能借用其他会话权限。
  const previous = history.filter(message => message.role === 'user').findLast(message => !/^(?:请)?(?:继续|接着|continue\b|resume\b)/i.test(String(message.content).trim()));
  return previous ? intent.test(String(previous.content)) : false;
}
/** 稳定序列化工具参数，避免字段顺序变化绕过重复识别。
 * @param {unknown} value JSON参数。
 * @return {string} 递归排序后的JSON。
 */
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
/** 创建按结果指纹判断前进情况的运行监测器。
 * @return {object} 轮次记录和空转判定接口。
 */
function createProgressMonitor() {
  const seen = new Set();
  let progressed = false;
  let stagnant = 0;
  return {
    /** 开始新一轮，仅重置当前进展标记。
     * @return {void} 无返回值。
     */
    begin() {
      progressed = false;
    },
    /** 记录新增结果或新的错误反馈；相同失败和缓存引用不算进展。
     * @param {object} call 工具名称和参数。
     * @param {string} content 工具实际结果。
     * @param {boolean} reused 是否仅复用历史结果。
     * @return {void} 无返回值。
     */
    record(call, content, reused = false) {
      if (reused) return;
      let failed = /^工具失败：|^错误：/.test(content);
      if (call.function.name === 'run_command') {
        try {
          const result = JSON.parse(content);
          failed ||= result.code !== 0 || result.cancelled || result.timedOut;
        } catch {
          failed = true;
        }
      }
      let args;
      try {
        args = canonical(JSON.parse(call.function.arguments || '{}'));
      } catch {
        return;
      }
      // 新错误能帮助修正下一步；只有同一种失败反复出现才算空转，不能把正常排错当成固定失败次数限制。
      const fingerprint = createHash('sha256').update(call.function.name + (failed ? 'failure:' : args) + content).digest('hex');
      if (!seen.has(fingerprint)) {
        seen.add(fingerprint);
        progressed = true;
      }
    },
    /** 判断连续空转；正常的新结果可以持续任意轮次，拒绝与停止仍由执行层控制。
     * @return {object} 是否应停止，以及是否需要提醒模型收敛。
     */
    finish() {
      stagnant = progressed ? 0 : stagnant + 1;
      return { stagnant, warn: stagnant === 1, stop: stagnant >= 3 };
    }
  };
}
/** 将旧的大型工具结果替换为可按ID取回的明确节选，保留原始历史及全部工具配对。
 * @param {Array} messages 当前会话的完整提供商历史。
 * @param {number} budget 旧工具结果正文的目标字符预算；最新两个工具轮次保留完整。
 * @return {object} 请求投影及省略规模，不修改原消息或签名思考块。
 */
function projectToolHistory(messages, budget = 10000) {
  const turns = messages.flatMap((message, index) => message.tool_calls?.length ? [index] : []);
  const cutoff = turns.at(-2) ?? 0;
  let remaining = messages.reduce((sum, message, index) => sum + (index < cutoff && message.role === 'tool' ? String(message.content).length : 0), 0);
  let compacted = 0;
  let savedCharacters = 0;
  const projected = messages.map((message, index) => {
    const text = String(message.content || '');
    if (index >= cutoff || message.role !== 'tool' || text.length <= 800 || remaining <= budget) return message;
    // 节选不能被误当作完整证据，恢复读取只限当前会话的原始工具结果。
    const excerpt = `[本地执行记录 ${message.tool_call_id}；原结果${text.length}字符，以下仅节选。需要完整证据时用read_tool_result按offset读取，不要重跑原工具。]\n${text.slice(0, 420)}\n…（其余保留本地）`;
    const saved = text.length - excerpt.length;
    remaining -= saved;
    savedCharacters += saved;
    compacted++;
    return { ...message, content: excerpt };
  });
  return { messages: projected, compacted, savedCharacters };
}
/** 按范围取回当前会话已有工具结果，避免重跑操作。
 * @param {Array} messages 当前会话完整历史。
 * @param {string} id 工具调用ID。
 * @param {number} offset 起始字符偏移。
 * @return {object} 最多4000字符的原文及下一偏移。
 * @throws {Error} ID不属于当前会话或偏移无效。
 */
function readToolResult(messages, id, offset = 0) {
  const result = messages.findLast(message => message.role === 'tool' && message.tool_call_id === id);
  if (!result) throw new Error('当前会话没有此工具结果');
  const text = String(result.content);
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) throw new Error('工具结果偏移无效');
  return { id,
    name: result.name,
    offset,
    totalCharacters: text.length,
    text: text.slice(offset, offset + 4000),
    nextOffset: offset + 4000 < text.length ? offset + 4000 : null };
}
module.exports = { canonical, createProgressMonitor, projectToolHistory, readToolResult, needsWorkspaceTools };
