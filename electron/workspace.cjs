const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const ignored = new Set(['node_modules', '.git', 'dist', 'release', 'target', '.next', '.venv']);
// 仅约束递归搜索，显式读取构建日志等路径仍然可用。
const searchIgnored = new Set(['artifacts', 'test-output', 'coverage', 'playwright-report', 'test-results', '.cache', '.npm', '.pnpm-store', 'out']);
const sensitive = /(^|[\\/])(\.env(?:\..*)?|\.ssh|\.aws|id_rsa|id_ed25519|credentials|.*\.(?:pem|key|p12|pfx))$/i;

/** 创建工作区访问器，拒绝越界、符号链接和密钥文件。
 * @param {string} root 用户选定的项目目录。
 * @return {object} 文件操作接口。
 */
function createWorkspace(root) {
  /** 逐级验证路径，避免符号链接将项目操作导向目录外。
   * @param {string} relative 项目相对路径。
   * @param {boolean} allowNew 是否允许新建最后一级文件。
   * @param {boolean} allowParents 是否只规划尚未创建的父目录，不进行磁盘修改。
   * @return {Promise<string>} 已验证的绝对路径。
   * @throws {Error} 路径越界、敏感文件或符号链接。
   */
  async function resolve(relative = '.', allowNew = false, allowParents = false) {
    if ((await fs.lstat(root)).isSymbolicLink()) throw new Error('项目根目录不能是符号链接');
    if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\0')) throw new Error('需要项目内相对路径');
    const full = path.resolve(root, relative);
    const rel = path.relative(root, full);
    if (rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) throw new Error('禁止访问项目目录外的文件');
    if (sensitive.test(rel)) throw new Error('为保护凭据，禁止访问密钥或环境变量文件');
    let current = root;
    const parts = rel.split(path.sep).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      if (ignored.has(parts[i]) || sensitive.test(parts[i])) throw new Error('该目录或敏感文件不参与工作区访问');
      current = path.join(current, parts[i]);
      try {
        if ((await fs.lstat(current)).isSymbolicLink()) throw new Error('不支持访问符号链接');
      }
      catch (error) {
        if (!(allowNew && (i === parts.length - 1 || allowParents) && error.code === 'ENOENT')) throw error;
      }
    }
    return full;
  }
  /** 列出目录，隐藏依赖和敏感文件。
   * @param {string} relative 项目相对目录。
   * @return {Promise<Array>} 目录优先的文件条目。
   * @throws {Error} 路径不是目录或无法访问。
   */
  async function list(relative = '.') {
    const full = await resolve(relative);
    // 明确路径类型，让调用者纠正工具选择，避免把 ENOTDIR 误诊为环境故障。
    if (!(await fs.stat(full)).isDirectory()) throw Object.assign(new Error(`${relative} 是文件，请使用 read_file 读取内容`), { code: 'ENOTDIR' });
    const entries = await fs.readdir(full, { withFileTypes: true });
    return entries.filter(e => !ignored.has(e.name) && !e.isSymbolicLink() && !sensitive.test(e.name))
      .map(e => ({ name: e.name, path: path.posix.join(relative.replaceAll('\\', '/'), e.name), directory: e.isDirectory() }))
      .sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name)).slice(0, 500);
  }
  /** 读取小型文本文件，避免二进制或超大文件进入模型上下文。
   * @param {string} relative 项目相对路径。
   * @return {Promise<string>} UTF-8 文本。
   * @throws {Error} 文件超过 1MB 或包含二进制数据。
   */
  async function read(relative) {
    const full = await resolve(relative);
    if ((await fs.stat(full)).size > 1024 * 1024) throw new Error('仅支持读取 1MB 以内的文本文件');
    const content = await fs.readFile(full, 'utf8');
    if (content.includes('\0')) throw new Error('无法打开二进制文件');
    return content;
  }
  /** 写入文本，调用者负责先获得用户批准并保存备份。
   * @param {string} relative 文件相对路径。
   * @param {string} content 完整文件内容。
   * @return {Promise<void>} 写入完成。
   */
  async function write(relative, content) {
    if (typeof content !== 'string' || Buffer.byteLength(content) > 1024 * 1024) throw new Error('写入内容不能超过 1MB');
    await fs.writeFile(await resolve(relative, true), content, 'utf8');
  }
  /** 原子保存本地解析生成的数据，独立于模型代码的1MB写入预算。
   * @param {string} relative 已批准的数据文件相对路径。
   * @param {string} content 应用本地序列化的内容，不能直接接收模型生成的大文本。
   * @param {object} options 是否在批准之后创建缺少的父目录，以及取消信号。
   * @return {Promise<void>} 数据完整落盘。
   * @throws {Error} 路径无效、实际内容超过64MB或磁盘操作失败。
   */
  async function writeDataset(relative, content, options = {}) {
    if (typeof content !== 'string' || Buffer.byteLength(content) > 64 * 1024 * 1024) throw new Error('本地数据导出超过64MB，请选择需要的字段');
    if (options.signal?.aborted) throw new Error('任务已取消');
    const target = await resolve(relative, true, Boolean(options.createParents));
    if (options.createParents) {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await resolve(relative, true);
    }
    const temporary = path.join(path.dirname(target), `.acodex-${randomUUID()}.tmp`);
    try {
      await fs.writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      // 审批后再次验证边界；原子替换避免部分内容落盘，也不沿已有硬链接改写其他文件。
      if (await resolve(relative, true) !== target) throw new Error('导出目标发生变化');
      if (options.signal?.aborted) throw new Error('任务已取消');
      await fs.rename(temporary, target);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  }
  /** 有界搜索文本，避免大型仓库长期阻塞界面。
   * @param {string} query 区分大小写的搜索文本。
   * @return {Promise<object>} 匹配行及是否达到扫描上限。
   */
  async function search(query) {
    if (typeof query !== 'string' || !query.trim()) throw new Error('搜索内容不能为空');
    const matches = [];
    let scanned = 0;
    async function visit(dir) {
      for (const entry of await list(dir)) {
        if (scanned >= 1500 || matches.length >= 80) return;
        if (entry.directory) {
          if (!searchIgnored.has(path.basename(entry.path))) await visit(entry.path);
        }
        else {
          scanned++;
          try {
            const lines = (await read(entry.path)).split('\n');
            for (let i = 0; i < lines.length && matches.length < 80; i += 1) {
              if (!lines[i].includes(query)) continue;
              matches.push({ path: entry.path, line: i + 1, text: lines[i].slice(0, 300) });
            }
          } catch { /* 二进制、过大或权限受限文件不参与文本搜索。 */ }
        }
      }
    }
    await visit('.');
    return { matches, truncated: scanned >= 1500 || matches.length >= 80 };
  }
  return { root, resolve, list, read, write, writeDataset, search };
}
module.exports = { createWorkspace };
