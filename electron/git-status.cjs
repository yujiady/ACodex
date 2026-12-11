const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { executionEnv } = require('./permissions.cjs');
const execute = promisify(execFile);
/** 返回真实分支，非 Git 目录或 Git 不可用时不显示占位分支。
 * @param {string|null} root 已授权的空间目录。
 * @return {Promise<object|null>} 分支信息，或 null。
 */
async function gitBranch(root) {
  if (!root) return null;
  const options = { env: { ...executionEnv(), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }, cwd: root, windowsHide: true, timeout: 3000, maxBuffer: 8192 };
  try {
    const { stdout } = await execute('git', ['symbolic-ref', '--quiet', '--short', 'HEAD'], options);
    const branch = stdout.trim();
    return branch ? { branch, detached: false } : null;
  } catch (error) {
    // detached HEAD 没有分支名；使用真实提交号，普通目录或权限错误则隐藏。
    if (error.code !== 1) return null;
    try {
      const { stdout } = await execute('git', ['rev-parse', '--short', 'HEAD'], options);
      return { branch: stdout.trim(), detached: true };
    } catch {
      return null;
    }
  }
}
module.exports = { gitBranch };
