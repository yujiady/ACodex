const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
/** 保存应用本地生成的数据，审批期间发生变化则拒绝覆盖。
 * @param {object} workspace 已选定的工作区访问器。
 * @param {string} relative 项目内的JSON或JS文件路径。
 * @param {object} dataset 本地生成的内容及行列规模。
 * @param {object} options 审批回调、备份目录和取消信号。
 * @return {Promise<object>} 路径、行列与字节数，不包含原始明细。
 * @throws {Error} 审批拒绝、目标变化、越界、取消或磁盘错误。
 */
async function saveDataset(workspace, relative, dataset, options) {
  if (!workspace) throw new Error('请先打开项目');
  if (typeof relative !== 'string' || !(options.dashboard ? /\.html$/i : /\.(?:json|js)$/i).test(relative)) throw new Error(options.dashboard ? '看板文件必须为.html' : '数据文件必须为.json或.js');
  const bytes = Buffer.byteLength(dataset.content);
  if (bytes > 64 * 1024 * 1024) throw new Error('本地数据导出超过64MB，请选择需要的字段');
  const target = await workspace.resolve(relative, true, true);
  /** 读取受限本地快照，摘要用于防止审批后覆盖未审阅版本。
   * @return {Promise<object|null>} 原内容及校验值；不存在时为null。
   * @throws {Error} 文件过大、类型无效或无法读取。
   */
  async function snapshot() {
    if (await workspace.resolve(relative, true, true) !== target) throw new Error('导出路径发生变化');
    try {
      const stat = await fs.stat(target);
      if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Error('已有导出目标不是可备份的数据文件');
      const content = await fs.readFile(target);
      return { content, hash: createHash('sha256').update(content).digest('hex') };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  const before = await snapshot();
  if (options.signal?.aborted) throw new Error('任务已取消');
  if (!await options.approve({ target: relative, title: options.dashboard ? `允许生成本地看板 ${relative}？` : `允许导出本地看板数据到 ${relative}？`, detail: `工作表：${dataset.sheet}\n全量数据：${dataset.rows} 行、${dataset.columns} 列，${bytes.toLocaleString()} 字节。\n${options.dashboard ? '生成可离线打开的单文件HTML，包含全量本地明细、分类图、数值统计、筛选与CSV导出。' : ''}\n明细仅写入当前项目，不发送给模型。缺少的父目录在批准后创建。${before ? '已有文件会备份后替换。' : '将创建新文件。'}` })) throw new Error('用户取消了数据导出');
  if (options.signal?.aborted) throw new Error('任务已取消');
  const current = await snapshot();
  if (current?.hash !== before?.hash) throw new Error('文件已被外部修改，请重新提交导出');
  if (before) {
    await fs.mkdir(options.backupDir, { recursive: true });
    const id = `${Date.now()}-${randomUUID()}`;
    await fs.writeFile(path.join(options.backupDir, id + '.data'), before.content, { mode: 0o600 });
    await fs.writeFile(path.join(options.backupDir, id + '.json'), JSON.stringify({ root: workspace.root, path: relative, dataFile: id + '.data' }), { mode: 0o600 });
  }
  if (options.signal?.aborted) throw new Error('任务已取消');
  await workspace.writeDataset(relative, dataset.content, { createParents: true, signal: options.signal });
  return { path: relative, sheet: dataset.sheet, rows: dataset.rows, columns: dataset.columns, bytes, localOnly: true,
    ...(options.dashboard ? { format: '单文件离线HTML；全量数据与交互逻辑已完整写入，不需要再读取大文件或运行终端。' } : dataset.fields ? { fields: dataset.fields, format: path.extname(relative).toLowerCase() === '.js' ? 'window.ACODEX_DATA = {columns:[{key,name}],rows:[[value,...]],rowCount,sourceRows,formulaCache}; 列索引以fields为准，直接加载此JS，不必read_file或终端重新读取明细。' : 'JSON对象包含columns、rows、rowCount、sourceRows、formulaCache；列索引以fields为准。' } : {}) };
}
module.exports = { saveDataset };
