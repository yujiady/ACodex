const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

/** 删除本次运行创建的唯一临时目录，越界路径一律拒绝。
 * 独立成函数是为了让调用方的 finally 只做清理，不吞掉原始错误。
 * @param {string} dir 待删除目录的绝对路径。
 * @param {string} prefix 允许删除的目录名前缀。
 * @return {Promise<void>} 目录已删除。
 * @throws {Error} 目标不在系统临时目录下，或不是单层唯一目录。
 */
async function removeTempDir(dir, prefix) {
  const relative = path.relative(os.tmpdir(), dir);
  if (!relative.startsWith(prefix) || relative.includes(path.sep)) throw new Error('拒绝清理系统临时目录之外的路径');
  await fs.rm(dir, { recursive: true, force: true });
}

module.exports = { removeTempDir };
