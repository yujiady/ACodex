const fs = require('node:fs/promises');
const { shell, clipboard } = require('electron');
const { randomUUID } = require('node:crypto');
const { applyTaskAction } = require('../task-actions.cjs');
const { messageCopyText } = require('../message-history.cjs');

/** 注册任务与 Agent 通道：会话增删改、导出、独立窗口与运行控制。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @param {object} options.approvals 审批代理。
 * @param {Function} options.startRun 启动 Agent 循环。
 * @param {Function} options.openTaskWindow 打开独立任务窗口。
 * @return {void} 通道已注册。
 */
function registerChatIpc({ handle, runtime, approvals, startRun, openTaskWindow }) {
  handle('chat:select', async id => {
    const chat = runtime.state.chats.find(item => item.id === id);
    if (!chat) throw new Error('会话不存在');
    await runtime.activateProject(chat.projectId || null);
    await runtime.persist();
    return runtime.publicState();
  });
  handle('chat:create', async () => {
    runtime.requireIdle();
    const chat = { id: randomUUID(), projectId: runtime.state.selectedProjectId, title: '新会话', messages: [], updatedAt: Date.now() };
    runtime.state.chats.unshift(chat);
    await runtime.persist();
    return chat;
  });
  handle('chat:action', async data => {
    const removed = applyTaskAction(runtime.state, data, runtime.active?.chatId);
    await runtime.persist();
    const attachmentIds = chat => chat.messages.flatMap(message => (message.attachments || []).map(file => file.id));
    const files = removed.flatMap(attachmentIds);
    await runtime.discardUnusedAttachments(files);
    return runtime.publicState();
  });
  handle('chat:open-folder', async id => {
    const chat = runtime.state.chats.find(item => item.id === id);
    const project = runtime.state.projects.find(item => item.id === chat?.projectId);
    if (!chat || !project) throw new Error('任务未关联工作空间');
    const error = await shell.openPath(project.path);
    if (error) throw new Error(error);
    return true;
  });
  handle('chat:open-window', id => openTaskWindow(id));
  handle('message:copy', data => {
    const chat = runtime.state.chats.find(item => item.id === data?.chatId);
    if (!chat) throw new Error('会话不存在');
    clipboard.writeText(messageCopyText(chat.messages, data.messageId));
    return true;
  });
  handle('chat:delete', async id => {
    if (runtime.active?.chatId === id) throw new Error('请先停止此会话');
    const target = runtime.state.chats.find(item => item.id === id);
    const ids = (target?.messages || []).flatMap(message => (message.attachments || []).map(file => file.id));
    runtime.state.chats = runtime.state.chats.filter(item => item.id !== id);
    await runtime.persist();
    await runtime.discardUnusedAttachments(ids);
    return runtime.publicState();
  });
  handle('chat:export', async id => {
    const chat = runtime.state.chats.find(item => item.id === id);
    if (!chat) throw new Error('会话不存在');
    const target = await runtime.dialog.showSaveDialog(runtime.win, { defaultPath: 'ACodex-chat.md', filters: [{ name: 'Markdown', extensions: ['md'] }] });
    if (!target.canceled) {
      const body = chat.messages.map(message => `## ${message.role}\n\n${message.content || ''}${message.attachments?.length ? `\n\n附件：${message.attachments.map(file => file.name).join('、')}` : ''}`).join('\n\n');
      await fs.writeFile(target.filePath, `# ${chat.title}\n\n${body}`);
    }
    return !target.canceled;
  });
  handle('agent:start', startRun);
  handle('agent:stop', () => {
    runtime.active?.controller.abort();
    approvals.cancel();
  });
  handle('agent:approval', () => approvals.snapshot());
  handle('agent:approve', payload => approvals.answer(payload));
}

module.exports = { registerChatIpc };
