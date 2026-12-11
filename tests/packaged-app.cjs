const path = require('node:path');

/** 定位当前目标的应用，禁止回退到其它系统或架构的旧包。
 * @param {string} root 项目根目录。
 * @param {string} platform win32、darwin 或 linux。
 * @param {string} arch x64 或 arm64。
 * @param {boolean} local 是否使用 npm run pack 的本地输出目录。
 * @return {string} 应用可执行文件的绝对路径。
 * @throws {Error} 系统或架构不受支持。
 */
function packagedExecutable(root, platform, arch, local = false) {
  const platforms = { win32: 'windows', darwin: 'macos', linux: 'linux' };
  if (!Object.hasOwn(platforms, platform) || !['x64', 'arm64'].includes(arch)) throw new Error(`不支持的验收目标：${platform}/${arch}`);
  const output = local ? path.join(root, 'artifacts', 'build', 'local') : path.join(root, 'artifacts', 'build', platforms[platform], arch);
  // electron-builder 默认省略 x64 后缀，ARM64 保留后缀；macOS 使用 .app 目录。
  const suffix = arch === 'x64' ? '' : '-arm64';
  if (platform === 'darwin') return path.join(output, `mac${suffix}`, 'ACodex.app', 'Contents', 'MacOS', 'ACodex');
  return path.join(output, `${platform === 'win32' ? 'win' : 'linux'}${suffix}-unpacked`, platform === 'win32' ? 'ACodex.exe' : 'acodex');
}

/** 根据目标架构定位 electron-builder 输出的 Windows 应用。
 * @param {string} root 项目根目录。
 * @param {string} arch 目标架构，支持 x64 和 arm64。
 * @param {boolean} local 是否使用 npm run pack 的本地输出目录。
 * @return {string} 打包版 ACodex.exe 的绝对路径。
 * @throws {Error} 目标架构不受支持。
 */
function windowsPackagedExecutable(root, arch, local = false) {
  return packagedExecutable(root, 'win32', arch, local);
}

module.exports = { packagedExecutable, windowsPackagedExecutable };
