/** 执行已校验的置顶、命名、归档或删除，失败时不部分修改任务。
 * @param {object} state 本地状态。
 * @param {object} data 操作名、任务 ID 列表和可选新标题。
 * @param {string|null} activeId 正在运行的任务 ID。
 * @return {object[]} 被删除的任务，供调用方清理未共享附件。
 * @throws {Error} 操作、任务或新标题无效，或归档/删除涉及运行中的任务。
 */
function applyTaskAction(state, { action, ids, title }, activeId = null) {
  if (!['pin', 'rename', 'archive', 'restore', 'delete'].includes(action)) throw new Error('任务操作无效');
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length) throw new Error('请选择1到100个不同任务');
  const chats = ids.map(id => state.chats.find(chat => chat.id === id));
  if (chats.some(chat => !chat)) throw new Error('任务不存在');
  if (['archive', 'delete'].includes(action) && ids.includes(activeId)) throw new Error('请先停止此任务');
  if (action === 'rename' && (ids.length !== 1 || typeof title !== 'string' || !title.trim() || Array.from(title.trim()).length > 20 || /[\r\n]/.test(title))) throw new Error('任务标题需要为1到20个字');
  if (action === 'pin') for (const chat of chats) chat.pinned = !chat.pinned;
  if (action === 'rename') Object.assign(chats[0], { title: title.trim(), titleSource: 'manual' });
  if (action === 'archive' || action === 'restore') for (const chat of chats) chat.archived = action === 'archive';
  if (action === 'delete') state.chats = state.chats.filter(chat => !ids.includes(chat.id));
  return action === 'delete' ? chats : [];
}
module.exports = { applyTaskAction };
