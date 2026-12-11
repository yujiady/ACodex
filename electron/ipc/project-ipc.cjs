const fs = require('node:fs/promises');
const path = require('node:path');
const { shell } = require('electron');
const { randomUUID } = require('node:crypto');
const { gitBranch } = require('../git-status.cjs');

/** 注册项目与工作区通道：项目登记、目录切换与项目内文件操作。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @param {Function} options.approvedWrite 经审批的文件写入。
 * @return {void} 通道已注册。
 */
function registerProjectIpc({ handle, runtime, approvedWrite }) {
  handle('project:select', async id => {
    await runtime.activateProject(id);
    await runtime.persist();
    return runtime.publicState();
  });
  handle('project:update', async data => {
    runtime.requireIdle('请先停止任务再修改项目');
    const project = runtime.state.projects.find(item => item.id === data.id);
    if (!project) throw new Error('项目不存在');
    if (data.name !== undefined) {
      if (!String(data.name).trim()) throw new Error('项目名称不能为空');
      project.name = String(data.name).trim().slice(0, 80);
    }
    await runtime.persist();
    return runtime.publicState();
  });
  handle('project:remove', async id => {
    runtime.requireIdle();
    if (runtime.state.selectedProjectId === id) {
      runtime.workspace = null;
      runtime.state.selectedProjectId = null;
    }
    runtime.state.projects = runtime.state.projects.filter(item => item.id !== id);
    // 移除登记仅改变应用内组织关系，保留会话并归入通用空间。
    for (const chat of runtime.state.chats) {
      if (chat.projectId === id) chat.projectId = null;
    }
    await runtime.persist();
    return runtime.publicState();
  });
  handle('workspace:open', async payload => {
    if (runtime.active) throw new Error('请先停止任务再切换项目');
    const result = await runtime.dialog.showOpenDialog(runtime.win, {
      title: payload?.create === true ? '新建工作空间：新建或选择文件夹' : '打开本地文件夹',
      properties: ['openDirectory', 'createDirectory']
    });
    if (!result.canceled) {
      const root = await fs.realpath(result.filePaths[0]);
      const same = value => (process.platform === 'win32' ? value.toLowerCase() : value);
      let project = runtime.state.projects.find(item => same(item.path) === same(root));
      if (!project) {
        project = { id: randomUUID(), name: path.basename(root), path: root, appearance: null };
        runtime.state.projects.push(project);
      }
      await runtime.activateProject(project.id);
      await runtime.persist();
    }
    return runtime.publicState();
  });
  handle('workspace:git', () => gitBranch(runtime.workspace?.root || null));
  handle('workspace:list', relative => (runtime.workspace ? runtime.workspace.list(relative) : []));
  handle('workspace:read', relative => {
    if (!runtime.workspace) throw new Error('请先打开项目');
    return runtime.workspace.read(relative);
  });
  handle('workspace:write', async data => {
    runtime.requireIdle('请先停止 Agent 再手动保存');
    return approvedWrite(data.path, data.content);
  });
  handle('workspace:search', query => {
    if (!runtime.workspace) throw new Error('请先打开项目');
    return runtime.workspace.search(query);
  });
  handle('workspace:open-output', async data => {
    const chat = runtime.state.chats.find(item => item.id === data.chatId);
    if (!runtime.workspace || !chat || chat.projectId !== runtime.state.selectedProjectId) throw new Error('请先打开输出所属项目');
    const result = chat.messages.find(message => message.role === 'tool' && message.tool_call_id === data.callId && message.name === 'create_spreadsheet_dashboard');
    if (!result || /^工具失败：/.test(result.content)) throw new Error('当前会话没有此看板输出');
    const metadata = JSON.parse(result.content);
    if (!metadata.localOnly || !/\.html$/i.test(metadata.path)) throw new Error('看板输出格式无效');
    const target = await runtime.workspace.resolve(metadata.path);
    const error = await shell.openPath(target);
    if (error) throw new Error(error);
    return true;
  });
}

module.exports = { registerProjectIpc };
