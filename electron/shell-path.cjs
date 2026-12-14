const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
// 从 Finder、Dock 或桌面菜单启动的应用只继承桌面会话的最小 PATH（通常是 /usr/bin:/bin:/usr/sbin:/sbin），
// 用户自己安装的 node、npm、brew 工具都不在其中，终端命令会以 command not found 失败。
// 这里只在 PATH 看起来不完整时补齐，不覆盖已有项，也不改变查找优先级之外的任何行为。
const RICH_PATH_MARKERS = ['/opt/homebrew/bin', '/usr/local/bin'];

/** 合并多段 PATH，去掉空项与重复目录，保留先出现的顺序。
 * @param {string[]} values 待合并的 PATH 片段，空值会被跳过。
 * @param {string} [separator] 目录分隔符，默认按当前系统。
 * @return {string} 合并后的 PATH。
 */
function mergePath(values, separator = path.delimiter) {
  const seen = new Set();
  const parts = [];
  for (const value of values) {
    if (!value) continue;
    for (const entry of String(value).split(separator)) {
      const item = entry.trim();
      if (!item || seen.has(item)) continue;
      seen.add(item);
      parts.push(item);
    }
  }
  return parts.join(separator);
}

/** 各系统上由安装器写入、但图形会话 PATH 里经常缺失的目录。
 * @param {string} platform 运行平台。
 * @param {string} home 用户主目录。
 * @return {string[]} 需要补进 PATH 的目录，按优先级排列。
 */
function extraPaths(platform, home) {
  // 这些始终是 Unix 路径，不能随运行测试的系统变成反斜杠。
  const local = path.posix.join(home, '.local', 'bin');
  if (platform === 'darwin') return ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/local/sbin', local];
  return [local, '/usr/local/bin', '/snap/bin'];
}

/** 用登录 shell 读取真实 PATH。rc 文件可能打印横幅，只接受最后一行像 PATH 的内容。
 * @param {object} [options] 平台、shell 与命令执行器，测试可替换。
 * @param {string} [options.platform] 运行平台。
 * @param {string} [options.shell] 用户登录 shell，缺失时依次尝试常见 shell。
 * @param {Function} [options.run] 与 spawnSync 同签名的执行器。
 * @return {string} 登录 shell 的 PATH，读取失败返回空串。
 */
function loginShellPath({ platform = process.platform, shell = process.env.SHELL, run = spawnSync } = {}) {
  if (platform === 'win32') return '';
  const candidates = [...new Set([shell, '/bin/zsh', '/bin/bash', '/bin/sh'].filter(Boolean))];
  for (const candidate of candidates) {
    let result;
    try {
      result = run(candidate, ['-ilc', 'printf %s "$PATH"'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    } catch {
      // shell 不存在或拒绝启动时继续尝试下一个候选。
      continue;
    }
    const output = result?.status === 0 ? String(result.stdout || '').trim() : '';
    const line = output.split(/\r?\n/).pop() || '';
    if (line.includes('/') && !/\s/.test(line)) return line;
  }
  return '';
}

/** 补齐图形会话缺失的 PATH 并写回环境对象。Windows 与已含用户目录的会话不做改动。
 * @param {object} [options] 平台、主目录、环境对象与命令执行器，测试可替换。
 * @param {string} [options.platform] 运行平台。
 * @param {string} [options.home] 用户主目录。
 * @param {object} [options.source] 待修改的环境对象，默认 process.env。
 * @param {Function} [options.run] 与 spawnSync 同签名的执行器。
 * @return {string} 生效的 PATH。
 */
function ensureShellPath({
  platform = process.platform,
  home = os.homedir(),
  source = process.env,
  run = spawnSync
} = {}) {
  if (platform === 'win32') return source.PATH || '';
  const current = source.PATH || '';
  const entries = current.split(':');
  // 从终端启动（npm start、CI）时 PATH 已经完整，跳过登录 shell 探测，避免每次启动都多等一次 shell 初始化。
  const probe = RICH_PATH_MARKERS.some(dir => entries.includes(dir)) ? '' : loginShellPath({ platform, shell: source.SHELL, run });
  const merged = mergePath([probe, extraPaths(platform, home).join(':'), current], ':');
  if (merged) source.PATH = merged;
  return merged;
}

module.exports = { mergePath, extraPaths, loginShellPath, ensureShellPath };
