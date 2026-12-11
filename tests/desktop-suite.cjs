const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const SUITES = ['smoke', 'desktop-support-smoke', 'update-dialog-smoke', 'update-readiness-smoke', 'window-chrome-smoke', 'task-sidebar-smoke'];

/** 顺序使用真实应用执行相同功能集合，避免多个窗口竞争焦点。
 * @return {void} 所有验收成功，失败时设置非零退出码。
 * @throws {Error} 日志目录无法创建或日志写入失败。
 */
function main() {
  const root = path.resolve(__dirname, '..');
  fs.mkdirSync(path.join(root, 'test-output'), { recursive: true });
  for (const suite of SUITES) {
    console.log(`[desktop] ${process.platform}/${process.arch}: ${suite}`);
    const result = spawnSync(process.execPath, [path.join(__dirname, `${suite}.cjs`), '--packaged'], { cwd: root, env: process.env, encoding: 'utf8', timeout: 240000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    const log = `${result.stdout || ''}${result.stderr || ''}${result.error ? '\n' + result.error.stack : ''}`;
    fs.writeFileSync(path.join(root, 'test-output', `${suite}.txt`), log);
    process.stdout.write(log);
    if (result.error || result.signal || result.status !== 0) { process.exitCode = 1; return; }
  }
}
if (require.main === module) main();
module.exports = { SUITES };
