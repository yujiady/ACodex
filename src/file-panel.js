import { byId, toast, perform } from './dom.js';
import { t } from './i18n.js';

/** 绑定文件面板：目录树、文件搜索、编辑器与会话导出。
 * 面板自己持有当前打开的文件，切换项目时由外部调用 refresh 重新加载。
 * @param {object} options 依赖注入项。
 * @param {Function} options.api 主进程调用入口。
 * @param {Function} options.getState 读取当前界面状态。
 * @param {Function} options.getChatId 读取当前任务 ID。
 * @param {Function} options.isBusy 当前是否有任务在运行。
 * @param {Function} options.syncSendButton 同步输入区按钮状态。
 * @return {object} 面板刷新与编辑器状态查询入口。
 */
export function bindFilePanel({ api, getState, getChatId, isBusy, syncSendButton }) {
  let openedFile = '';
  let originalFile = '';

  /** 刷新当前 Git 分支，未管理的目录不显示分支入口。
   * @return {Promise<void>} 分支标签已同步。
   */
  async function refreshGitBranch() {
    const root = getState().workspace;
    const result = await api('workspace:git');
    if (getState().workspace !== root) return;
    byId('git-branch').hidden = !result;
    byId('git-branch-name').textContent = result ? `${result.detached ? '游离 · ' : ''}${result.branch}` : '';
    byId('git-branch').title = result ? `当前 Git ${result.detached ? '提交' : '分支'}：${result.branch}` : '';
  }

  /** 打开文件编辑器，切换前确认未保存修改。
   * @param {string} relative 空间相对路径。
   * @return {Promise<void>} 文件已打开。
   */
  async function open(relative) {
    const content = await api('workspace:read', relative);
    openedFile = relative;
    originalFile = content;
    byId('editor-path').textContent = relative;
    byId('file-content').value = content;
    byId('editor').showModal();
  }

  /** 逐层加载目录，避免一次递归遍历大型仓库。
   * @param {Array} entries 文件条目。
   * @param {HTMLElement} container 父级容器。
   * @return {void} 无返回值。
   */
  function appendEntries(entries, container) {
    for (const entry of entries) {
      const row = document.createElement('button');
      row.className = `file-entry ${entry.directory ? 'file-dir' : ''}`;
      row.textContent = `${entry.directory ? '▸' : '·'}  ${entry.name}`;
      row.title = entry.path;
      container.append(row);
      if (entry.directory) {
        const children = document.createElement('div');
        children.className = 'file-children';
        children.hidden = true;
        container.append(children);
        row.onclick = () => perform(async () => {
          if (!children.childElementCount) appendEntries(await api('workspace:list', entry.path), children);
          children.hidden = !children.hidden;
          row.textContent = `${children.hidden ? '▸' : '▾'}  ${entry.name}`;
        });
      } else {
        row.onclick = () => perform(() => open(entry.path));
      }
    }
  }

  /** 刷新根目录文件。
   * @return {Promise<void>} 树视图已刷新。
   */
  async function refresh() {
    await refreshGitBranch();
    const entries = await api('workspace:list', '.');
    byId('file-tree').replaceChildren();
    appendEntries(entries, byId('file-tree'));
    document.querySelector('.context-note').hidden = Boolean(getState().workspace);
  }

  /** 阻止意外丢失编辑内容。
   * @return {boolean} 是否允许关闭。
   */
  function canClose() {
    return byId('file-content').value === originalFile || window.confirm(t('有未保存的修改，确认放弃？'));
  }

  /** 返回未保存的编辑器内容，供重启更新前确认。
   * @return {Array|null} [路径, 内容]，没有未保存修改时返回 null。
   */
  function dirtyEditor() {
    return byId('editor').open && byId('file-content').value !== originalFile ? [openedFile, byId('file-content').value] : null;
  }

  byId('refresh-files').onclick = () => perform(refresh);
  byId('toggle-project').onclick = () => byId('project-panel').classList.toggle('collapsed');
  byId('search-files').onclick = () => perform(async () => {
    const result = await api('workspace:search', byId('file-query').value);
    byId('file-tree').replaceChildren();
    for (const match of result.matches) {
      const button = document.createElement('button');
      button.className = 'file-entry';
      button.textContent = `${match.path}:${match.line}  ${match.text}`;
      button.title = match.text;
      button.onclick = () => perform(() => open(match.path));
      byId('file-tree').append(button);
    }
    if (!result.matches.length) toast('没有找到匹配内容');
    if (result.truncated) toast('结果已截断，请缩小搜索范围');
  });
  byId('file-query').onkeydown = event => {
    if (event.key === 'Enter') byId('search-files').click();
  };
  byId('close-editor').onclick = () => {
    if (canClose()) byId('editor').close();
  };
  byId('editor').addEventListener('cancel', event => {
    if (!canClose()) event.preventDefault();
  });
  byId('save-file').onclick = event => perform(async () => {
    const content = byId('file-content').value;
    await api('workspace:write', { path: openedFile, content });
    originalFile = content;
    toast('文件已保存，原内容已备份');
  }, event.currentTarget);
  byId('attach-file').onclick = () => {
    const content = byId('file-content').value;
    if (content.length > 45000) {
      toast('文件太大，请选择所需片段后粘贴');
      return;
    }
    byId('prompt').value += `\n\n文件上下文（${openedFile}）：\n\`\`\`\n${content}\n\`\`\`\n`;
    byId('editor').close();
    syncSendButton();
    toast('文件内容已加入输入框；发送后会传给所选模型');
  };
  byId('export-chat').onclick = () => perform(async () => {
    if (!getChatId()) throw new Error('请先创建会话');
    if (await api('chat:export', getChatId())) toast('会话已导出');
  });
  // 窗口重新获得焦点时刷新分支，不打扰正在运行的任务。
  window.addEventListener('focus', () => {
    if (getState() && !isBusy()) void perform(refreshGitBranch);
  });

  return { refresh, refreshGitBranch, open, canClose, dirtyEditor };
}
