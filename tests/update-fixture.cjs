/** 在 Electron 主进程绑定真实模块，并切换为不下载文件的手动更新测试。
 * @param {object} electron Electron 模块对象，提供 app.getAppPath。
 * @return {void} 将主进程实际引用的模块导出绑定到测试全局。
 * @throws {Error} 应用主模块或更新模块未加载。
 */
function bindUpdateFixture({ app }) {
  // 此函数会被 Playwright 序列化到 Electron 进程，依赖必须在函数内获取。
  const { createRequire } = process.getBuiltinModule('node:module');
  const { realpathSync } = process.getBuiltinModule('node:fs');
  const appPath = app.getAppPath();
  const localRequire = createRequire(appPath + '/package.json');
  const normalize = value => {
    // macOS 的临时目录可同时以 /var 和 /private/var 出现，缓存使用的是解析后的真实路径。
    // 使用 Electron 修补的 realpathSync，保留对打包后 app.asar 内路径的支持。
    let canonical = value;
    try { canonical = realpathSync(value); } catch (error) {
      // 尚未加载或不存在的应用仍由下面的绑定检查给出明确诊断。
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    }
    const normalized = canonical.replaceAll('\\', '/');
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  };
  // 缓存中可能存在 filename 为空的内部模块条目（如动态编译的模块），跳过后再比较路径。
  const main = Object.values(localRequire.cache).find(module => module.filename && normalize(module.filename) === normalize(appPath + '/electron/main.cjs'));
  // Windows 的路径大小写会产生不同缓存键，重新 require 可能只修改到模块副本。
  // 从主模块的 children 取对象，确保修改的是应用闭包中实际持有的同一份导出。
  const updates = main?.children.find(module => module.filename && normalize(module.filename) === normalize(appPath + '/electron/auto-updates.cjs'));
  if (!updates) throw new Error('无法定位主进程已加载的更新模块，拒绝使用未生效的更新测试替身');
  globalThis.testAutomaticUpdates = updates.exports;
  globalThis.testAutomaticUpdates.updateCapability = async () => ({ kind: 'manual', reason: '开发模式请安装正式安装包后使用应用内更新。' });
}

module.exports = { bindUpdateFixture };
