// 源码与 Release 合并到同一公开仓库，更新检查与安装包下载都指向这里。
const RELEASE_REPOSITORY = 'yujiady/ACodex';
const UPDATE_DOWNLOAD_ROOT = `https://github.com/${RELEASE_REPOSITORY}/releases`;
/** 取得各系统和架构互不覆盖的更新清单文件名。
 * @param {string} platform win32、darwin 或 linux。
 * @param {string} arch x64 或 arm64。
 * @return {string} 与 electron-updater 命名规则一致的 YAML 文件名。
 * @throws {Error} 平台或架构不受支持。
 */
function updateManifestName(platform, arch) {
  if (!['win32', 'darwin', 'linux'].includes(platform) || !['x64', 'arm64'].includes(arch)) throw new Error('当前系统或架构不支持自动更新');
  const suffix = platform === 'darwin' ? '-mac' : platform === 'linux' ? `-linux${arch === 'arm64' ? '-arm64' : ''}` : '';
  return `latest-${arch}${suffix}.yml`;
}
/** 将已验证的稳定版固定到其发布目录，避免下载过程中最新版指向改变。
 * @param {string} version 不带 v 前缀的正式版本号。
 * @param {string} arch 当前应用的架构。
 * @return {object} electron-updater 的只读服务配置。
 * @throws {Error} 版本或架构不合法。
 */
function updateProvider(version, arch) {
  if (!/^\d+\.\d+\.\d+$/.test(version) || !['x64', 'arm64'].includes(arch)) throw new Error('更新版本或架构无效');
  return { provider: 'generic', url: `${UPDATE_DOWNLOAD_ROOT}/download/v${version}/`, channel: `latest-${arch}`, useMultipleRangeRequest: false };
}
module.exports = { RELEASE_REPOSITORY, UPDATE_DOWNLOAD_ROOT, updateManifestName, updateProvider };
