const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const legacyName = 'ACode';
/** 将旧版数据复制到新目录，原始数据保留，已有新版数据绝不覆盖。
 * @param {string} appData 系统应用数据根目录。
 * @param {string} destination 新版数据目录。
 * @return {Promise<boolean>} 是否完成首次迁移。
 * @throws {Error} 旧数据损坏、包含链接或复制失败。
 */
async function migrateBrandData(appData, destination) {
  const source = path.join(appData, legacyName);
  try {
    await fs.access(path.join(destination, 'state.json'));
    return false;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let state;
  try {
    state = JSON.parse(await fs.readFile(path.join(source, 'state.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (!Array.isArray(state.profiles) || !Array.isArray(state.chats)) throw new Error('旧版数据结构损坏，请先备份并修复');
  const staging = `${destination}.migration-${randomUUID()}`;
  // 只迁移业务数据，不复制浏览器缓存、运行锁或其它系统生成文件。
  await fs.mkdir(staging, { recursive: false });
  try {
    for (const name of ['state.json', 'attachments', 'backups']) {
      const input = path.join(source, name);
      try {
        await fs.cp(input,
          path.join(staging, name),
          { recursive: true, errorOnExist: true, force: false, filter: async file => {
            if ((await fs.lstat(file)).isSymbolicLink()) throw new Error('旧版数据包含符号链接，已停止自动迁移');
            return true;
          } });
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    if (typeof state.systemPrompt === 'string' && state.systemPrompt.startsWith(`你是 ${legacyName}，一个可靠的 AI 编程与办公助手。`)) state.systemPrompt = state.systemPrompt.replace(legacyName, 'ACodex');
    await fs.writeFile(path.join(staging, 'state.json'), JSON.stringify(state, null, 2), { mode: 0o600 });
    // Electron 可能提前创建缓存目录；仅在业务文件都不存在时并入，状态文件最后提交。
    await fs.mkdir(destination, { recursive: true });
    for (const name of ['attachments', 'backups']) {
      try {
        await fs.access(path.join(destination, name));
        throw new Error('新版业务数据已存在，停止自动合并');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    for (const name of ['attachments', 'backups']) {
      try {
        await fs.rename(path.join(staging, name), path.join(destination, name));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    await fs.copyFile(path.join(staging, 'state.json'), path.join(destination, 'state.json'), require('node:fs').constants.COPYFILE_EXCL);
    await fs.rm(staging, { recursive: true, force: true });
    return true;
  } catch (error) {
    // 临时目录由本函数在目标旁创建，失败只清理自己的副本，不改动旧数据。
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
  }
}
module.exports = { migrateBrandData };
