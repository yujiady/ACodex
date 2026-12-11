const path = require('node:path');
const fs = require('node:fs');
/** 选择当前平台和架构的助手，安装包中不回退寻找其它平台的二进制。
 * @param {object} options 运行平台、架构和安装资源目录。
 * @return {object} 与通用权限配置合并的平台配置。
 * @throws {Error} 平台或 CPU 架构不受支持。
 */
function platformConfig({ platform = process.platform, arch = process.arch, resources = process.resourcesPath, packaged = __dirname.includes('app.asar') } = {}) {
  if (!['win32', 'linux', 'darwin'].includes(platform) || !['x64', 'arm64'].includes(arch)) throw new Error('当前系统或架构不支持安全执行');
  const bundled = name => path.join(resources, 'sandbox', name);
  const runtime = path.dirname(require.resolve('@anthropic-ai/sandbox-runtime/package.json'));
  if (platform === 'win32') return { windows: { srtWin: { path: packaged ? bundled('srt-win.exe') : path.join(runtime, 'vendor', 'srt-win', arch, 'srt-win.exe') } } };
  if (platform === 'darwin') return {};
  const result = { seccomp: { applyPath: packaged ? bundled('apply-seccomp') : path.join(runtime, 'vendor', 'seccomp', arch, 'apply-seccomp') } };
  if (packaged) result.ripgrep = { command: bundled('rg') };
  // 开发环境可直接使用系统 ripgrep，正式包始终使用随包验证的目标架构版本。
  else {
    const rg = path.join(__dirname, '..', 'node_modules', '@vscode', 'ripgrep-universal');
    if (fs.existsSync(rg)) result.ripgrep = { command: require(rg).binPathFor({ os: 'linux', arch }) };
  }
  return result;
}
/** 列出必须始终可读的沙箱助手文件。应用安装在用户主目录内时，
 * 主目录的读拒绝会把助手一起遮蔽，命令会因为找不到助手而失败。
 * @param {object} config platformConfig 的返回值。
 * @return {string[]} 助手文件的绝对路径。
 */
function sandboxHelperPaths(config = {}) {
  return [config.windows?.srtWin?.path, config.seccomp?.applyPath, config.ripgrep?.command].filter(Boolean);
}
module.exports = { platformConfig, sandboxHelperPaths };
