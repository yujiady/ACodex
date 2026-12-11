const path = require('node:path');
const { packagedExecutable } = require('./packaged-app.cjs');

/** 选择当前原生架构的应用，Linux 强制使用真实密钥环验证加密持久化。
 * @param {string} root 项目根目录。
 * @param {object} env 测试进程环境。
 * @param {object} options 平台、架构和命令行参数，测试可显式提供。
 * @return {object} Playwright Electron 启动配置。
 * @throws {Error} 打包目标不受支持。
 */
function desktopLaunch(root, env = process.env, { platform = process.platform, arch = process.arch, args = process.argv } = {}) {
  const packaged = args.includes('--packaged') || args.includes('--packaged-local');
  const executablePath = env.ACODEX_TEST_EXECUTABLE || (packaged ? packagedExecutable(root, platform, arch, args.includes('--packaged-local')) : undefined);
  const childEnv = { ...env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  // Linux CI 必须验证 libsecret 加密，不允许退回 basic_text 让凭据测试假通过。
  return { ...(executablePath ? { executablePath } : {}), args: [...(platform === 'linux' ? ['--password-store=gnome-libsecret'] : []), ...(executablePath ? [] : [path.resolve(root)])], env: childEnv };
}
module.exports = { desktopLaunch };
