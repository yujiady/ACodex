/** 将连续的助手与工具消息组合为同一轮，保留原始顺序和内容。
 * @param {Array<object>} messages 已保存的协议消息。
 * @param {string} live 当前流式文本。
 * @param {boolean} pending 是否还在执行当前轮。
 * @return {Array<object>} 用户消息和助手轮次，不修改原始历史。
 */
export function groupMessageTurns(messages, live = '', pending = false) {
  const turns = [];
  for (const message of messages) {
    if (message.role === 'user') turns.push({ role: 'user', messages: [message] });
    else if (['assistant', 'tool'].includes(message.role)) {
      if (turns.at(-1)?.role !== 'assistant') turns.push({ role: 'assistant', messages: [], live: '' });
      turns.at(-1).messages.push(message);
    }
  }
  if (live || (pending && messages.length)) {
    if (turns.at(-1)?.role !== 'assistant') turns.push({ role: 'assistant', messages: [], live: '' });
    turns.at(-1).live = live;
    turns.at(-1).pending = pending;
  }
  return turns;
}

/** 按用户本机时间格式化消息时刻，缺失或无效记录保持为空。
 * @param {number} timestamp 毫秒时间戳。
 * @return {string} 例如“11月2日 18:21”，未知时返回空字符串。
 */
export function formatMessageTime(timestamp) {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** 汇总同轮所有模型调用的实际用量，避免遗漏工具循环的消耗或重复计算缓存。
 * @param {object} turn 分组后的助手轮次。
 * @return {object} 最终消息、累计 token、用量是否完整及完成状态。
 */
export function assistantTurnMetadata(turn) {
  const replies = turn.messages.filter(message => message.role === 'assistant');
  const last = replies.at(-1);
  let total = 0;
  let known = 0;
  for (const message of replies) {
    const usage = message.cacheUsage;
    if (!usage || !Number.isFinite(usage.inputTokens) || !Number.isFinite(usage.outputTokens)) continue;
    total += usage.inputTokens + usage.outputTokens;
    known++;
  }
  return { last,
    total: known ? total : null,
    partial: known > 0 && known < replies.length,
    completed: !turn.pending && !!last && !last.tool_calls?.length };
}
