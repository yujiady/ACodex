const fs = require('node:fs/promises');
const path = require('node:path');
const { sandboxAssets, verifyBinary } = require('./sandbox-assets.cjs');
const { workerDependencyDirectories } = require('./worker-dependencies.cjs');
/** 校验目标平台与架构的沙箱资源，并设置 Unix 文件执行权限。
 * @param {object} context electron-builder 打包上下文。
 * @return {Promise<void>} 资源格式、架构与权限校验完成。
 * @throws {Error} 资源缺失、混入其它平台资源或权限设置失败。
 */
async function afterPack(context) {
  const platform = context.electronPlatformName;
  const arch = typeof context.arch === 'string' ? context.arch : require('builder-util').Arch[context.arch];
  const resources = platform === 'darwin' ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources') : path.join(context.appOutDir, 'resources');
  const expected = sandboxAssets(platform, arch);
  const sandboxDir = path.join(resources, 'sandbox');
  const entries = await fs.readdir(sandboxDir).catch(error => {
    if (error.code === 'ENOENT' && !expected.length) return [];
    throw error;
  });
  if (entries.some(name => !name.startsWith('LICENSE-') && !expected.includes(name))) throw new Error('安装包混入了非目标平台的沙箱资源');
  for (const name of expected) {
    const file = path.join(sandboxDir, name);
    await verifyBinary(file, platform, arch);
    if (platform !== 'win32') await fs.chmod(file, 0o755);
  }
  // ASAR 与外部资源同时检查，避免依赖自动收集又带入其它系统的可执行文件。
  const { listPackage } = require('@electron/asar');
  const paths = listPackage(path.join(resources, 'app.asar')).map(file => file.replaceAll('\\', '/'));
  if (paths.some(file => /sandbox-runtime\/vendor\/(srt-win|seccomp)\/.+/.test(file) || file.includes('@vscode/ripgrep-universal/'))) throw new Error('应用依赖内仍含有多平台沙箱资源，拒绝生成安装包');
  // 在真实解包目录重新解析，禁止由源码目录的 node_modules 替安装包补齐缺失依赖。
  workerDependencyDirectories(path.join(resources, 'app.asar.unpacked'));
  if (platform === 'darwin') await fs.chmod(path.join(context.packager.projectDir, 'build', 'dir.command'), 0o755);
}
module.exports = afterPack;
