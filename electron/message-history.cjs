/** 准备用户消息之前的历史，不修改原始会话。
 * @param {object[]} messages 原始协议消息。
 * @param {string} id 待编辑的用户消息 ID。
 * @return {object} 目标消息及其之前的历史。
 * @throws {Error} 消息不存在或目标不是用户消息。
 */
function prepareMessageEdit(messages, id) {
  const index = messages.findIndex(message => message.id === id);
  if (index < 0 || messages[index].role !== 'user') throw new Error('只能编辑当前会话中的用户消息');
  return { message: messages[index], history: messages.slice(0, index) };
}
/** 只复制用户正文或同轮助手正文，不包含工具参数和运行元数据。
 * @param {object[]} messages 原始协议消息。
 * @param {string} id 用户消息或助手消息 ID。
 * @return {string} 可复制的纯文本正文，保留 Markdown 源文。
 * @throws {Error} 消息不存在或不支持复制。
 */
function messageCopyText(messages, id) {
  const index = messages.findIndex(message => message.id === id);
  const message = messages[index];
  if (!message || !['user', 'assistant'].includes(message.role)) throw new Error('消息不存在或无法复制');
  if (message.role === 'user') return message.content || '';
  let start = index;
  let end = index + 1;
  while (start > 0 && messages[start - 1].role !== 'user') start--;
  while (end < messages.length && messages[end].role !== 'user') end++;
  return messages.slice(start, end).filter(item => item.role === 'assistant' && item.content).map(item => item.content).join('\n\n');
}
module.exports = { prepareMessageEdit, messageCopyText };
