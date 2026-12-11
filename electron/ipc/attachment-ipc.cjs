const fs = require('node:fs/promises');
const path = require('node:path');
const { classify } = require('../attachments.cjs');

const MAX_FILE_SIZE = 16 * 1024 * 1024;
const MAX_PASTE_SIZE = 7 * 1024 * 1024;

/** 注册附件通道：选择、粘贴与回收。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @return {void} 通道已注册。
 */
function registerAttachmentIpc({ handle, runtime }) {
  handle('attachment:discard', id => runtime.discardUnusedAttachments([id]));
  handle('attachment:pick', async () => {
    runtime.requireIdle('请先停止任务后添加附件');
    const result = await runtime.dialog.showOpenDialog(runtime.win, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '图片、PDF、Office、文本和代码',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'csv', 'json', 'js', 'ts', 'py', 'yaml', 'yml', 'html', 'css', 'log']
        },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.canceled) return [];
    if (result.filePaths.length > 6) throw new Error('一次最多选择 6 个附件');
    const projectId = runtime.state.selectedProjectId;
    const imported = [];
    for (const file of result.filePaths) {
      if ((await fs.stat(file)).size > MAX_FILE_SIZE) throw new Error('附件不能超过 16MB');
      imported.push(await runtime.attachments.save(path.basename(file), await fs.readFile(file), projectId));
    }
    return imported;
  });
  handle('attachment:paste', async payload => {
    runtime.requireIdle('请先停止任务后添加附件');
    if (typeof payload.data !== 'string' || payload.data.length > MAX_PASTE_SIZE || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload.data)) {
      throw new Error('粘贴图片无效或超过 5MB');
    }
    const bytes = Buffer.from(payload.data, 'base64');
    const name = String(payload.name || '截图.png');
    if (classify(name, bytes).kind !== 'image') throw new Error('剪贴板只支持图片');
    return runtime.attachments.save(name, bytes, runtime.state.selectedProjectId);
  });
}

module.exports = { registerAttachmentIpc };
