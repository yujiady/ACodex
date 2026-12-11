const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, shell } = require('electron');

const MAX_HTML_BYTES = 4 * 1024 * 1024;
const PREVIEW_TTL = 24 * 60 * 60 * 1000;

/** 校验待处理的 HTML，避免把空内容或超大文本写进磁盘。
 * @param {unknown} html 渲染前的 HTML 源码。
 * @return {string} 通过校验的 HTML 源码。
 * @throws {Error} 内容为空或超过 4MB。
 */
function requireHtml(html) {
  if (typeof html !== 'string' || !html.trim()) throw new Error('没有可预览的 HTML 内容');
  if (Buffer.byteLength(html) > MAX_HTML_BYTES) throw new Error('HTML 内容超过 4MB，无法预览或导出');
  return html;
}

/** 由会话标题或页面标题生成安全的文件名，去掉路径分隔符和保留字符。
 * @param {unknown} name 建议名称。
 * @return {string} 可直接用于文件名和保存对话框的名称。
 */
function safeName(name) {
  const cleaned = String(name || '').replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return cleaned || 'ACodex 输出';
}

/** 清理超过一天的历史预览文件，避免临时目录无限增长。
 * @param {string} dir 预览目录。
 * @return {Promise<void>} 清理完成，失败时保持原样。
 */
async function prunePreviews(dir) {
  try {
    const cutoff = Date.now() - PREVIEW_TTL;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
      const file = path.join(dir, entry.name);
      if ((await fs.stat(file)).mtimeMs < cutoff) await fs.unlink(file);
    }
  } catch {
    // 临时目录不可读或文件被占用时忽略，不影响本次预览。
  }
}

/** 注册 HTML 输出通道：内置预览窗口与另存为本地文件。
 * 预览窗口是独立的沙箱窗口，页面脚本按输出原样运行，不受渲染层 CSP 限制。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @return {void} 通道已注册。
 */
function registerOutputIpc({ handle, runtime }) {
  /** 同一文件复用已打开的预览窗口，重复点击只刷新内容。
   * @type {Map<string, object>}
   */
  const previews = new Map();

  /** 打开或刷新内置预览窗口。
   * @param {string} file 已写入磁盘的 HTML 文件。
   * @param {string} title 窗口标题。
   * @return {Promise<boolean>} 窗口已显示。
   */
  async function openPreview(file, title) {
    const opened = previews.get(file);
    if (opened && !opened.isDestroyed()) {
      await opened.loadFile(file);
      opened.show();
      opened.focus();
      return true;
    }
    const win = new BrowserWindow({
      width: 1100,
      height: 820,
      minWidth: 480,
      minHeight: 360,
      title,
      backgroundColor: '#ffffff',
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }
    });
    win.setMenuBarVisibility(false);
    const local = pathToFileURL(file).href;
    // 预览页里的外链交给系统浏览器，窗口本身始终停留在输出页面上。
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      if (url === local) return;
      event.preventDefault();
      if (/^https?:/i.test(url)) void shell.openExternal(url);
    });
    win.on('closed', () => previews.delete(file));
    previews.set(file, win);
    await win.loadFile(file);
    win.show();
    win.focus();
    return true;
  }

  /** 把输出写进预览临时目录，同名文件直接覆盖。
   * @param {unknown} data 渲染层传来的 HTML 与建议名称。
   * @return {Promise<{file: string, name: string, html: string}>} 写入结果。
   */
  async function writePreview(data) {
    const html = requireHtml(data?.html);
    const name = safeName(data?.name);
    const dir = path.join(app.getPath('temp'), 'acodex-preview');
    await fs.mkdir(dir, { recursive: true });
    await prunePreviews(dir);
    const file = path.join(dir, `${name}.html`);
    await fs.writeFile(file, html, 'utf8');
    return { file, name, html };
  }

  handle('output:preview-html', async data => {
    const { file, name } = await writePreview(data);
    return openPreview(file, name);
  });
  // 想用自己配置的浏览器（插件、调试工具）时走这条通道，交给系统默认程序打开。
  handle('output:open-html', async data => {
    const { file } = await writePreview(data);
    const error = await shell.openPath(file);
    if (error) throw new Error(error);
    return true;
  });
  handle('output:export-html', async (data, owner) => {
    const html = requireHtml(data?.html);
    const name = safeName(data?.name);
    const result = await runtime.dialog.showSaveDialog(owner || runtime.win, {
      title: '导出 HTML',
      defaultPath: path.join(app.getPath('documents'), `${name}.html`),
      filters: [{ name: 'HTML 文件', extensions: ['html'] }]
    });
    if (result.canceled || !result.filePath) return '';
    await fs.writeFile(result.filePath, html, 'utf8');
    return result.filePath;
  });
}

module.exports = { registerOutputIpc, safeName };
