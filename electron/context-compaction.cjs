/** 会话上下文压缩规划模块；负责选择可安全摘要的旧轮次，属于对话上下文功能；作者：AI；创建日期：2026-11-10。
 * @module context-compaction
 */
/** 在预算紧张时将完整历史拆分为近期原文与待摘要旧历史。
 * @param {Array} messages OpenAI 格式的会话消息，不含系统提示。
 * @param {number} tokenLimit 配置的输入 token 上限。
 * @param {Function} estimateToken 估算消息 token 数的函数。
 * @return {object|null} 可压缩的旧消息与需要保留的近期消息；上下文未超阈值或没有安全切点时返回 null。
 */
function planCompaction(messages, tokenLimit, estimateToken) {
  if (!tokenLimit || !Array.isArray(messages) || messages.length < 6) return null;
  const total = estimateToken(messages);
  if (total < tokenLimit * 0.78) return null;
  // 仅在 user 消息边界切分，避免把 assistant 工具调用与其 tool 结果拆开。
  const starts = messages.flatMap((message, index) => message.role === 'user' ? [index] : []);
  if (starts.length < 4) return null;
  const keepFrom = starts[Math.max(1, starts.length - 3)];
  if (!keepFrom) return null;
  const older = messages.slice(0, keepFrom);
  const recent = messages.slice(keepFrom);
  if (older.some((message, index) => message.tool_calls?.length && !messages.slice(index + 1, keepFrom).some(item => item.role === 'tool'))) return null;
  return { older, recent, estimatedTokens: total, keepFrom };
}
module.exports = { planCompaction };
