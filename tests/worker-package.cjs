const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { executionEnv } = require('../electron/permissions.cjs');
const { removeTempDir } = require('./temp-dir.cjs');
const execute = promisify(execFile);

/** 将真实解包目录复制到独立临时目录，再用打包版 Electron 的 Node 模式加载工作模块。
 * @param {string} executablePath 打包版应用可执行文件的绝对路径。
 * @return {Promise<void>} 沙箱和文档工作进程均可独立加载。
 * @throws {Error} 解包资源缺失、依赖无法加载或验证进程超时。
 */
async function verifyIsolatedWorkers(executablePath) {
  const resources = process.platform === 'darwin' ? path.resolve(path.dirname(executablePath), '..', 'Resources') : path.join(path.dirname(executablePath), 'resources');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-worker-package-'));
  try {
    await fs.cp(path.join(resources, 'app.asar.unpacked'), path.join(temp, 'app'), { recursive: true });
    const script = path.join(temp, 'probe.cjs');
    await fs.writeFile(script,
      'const path = require("node:path"); const { pathToFileURL } = require("node:url");\n' +
      '(async () => { await import(pathToFileURL(path.join(__dirname, "app/node_modules/@anthropic-ai/sandbox-runtime/dist/index.js")).href); require("./app/electron/document-parser.cjs"); require("./app/node_modules/@napi-rs/canvas"); await import(pathToFileURL(path.join(__dirname, "app/node_modules/pdfjs-dist/legacy/build/pdf.mjs")).href); console.log("ISOLATED_WORKERS_OK"); })().catch(error => { console.error(error); process.exitCode = 1; });\n');
    const result = await execute(executablePath, [script], { cwd: temp, windowsHide: true, timeout: 30000, env: { ...executionEnv(), ELECTRON_RUN_AS_NODE: '1' } });
    if (!result.stdout.includes('ISOLATED_WORKERS_OK')) throw new Error('独立工作进程没有完成依赖加载验证');
  } finally {
    // 只清理本函数在系统临时目录创建的唯一目录，不沿用户传入的可执行文件路径删除。
    await removeTempDir(temp, 'acodex-worker-package-');
  }
}
if (require.main === module) {
  const { packagedExecutable } = require('./packaged-app.cjs');
  const executable = packagedExecutable(path.resolve(__dirname, '..'), process.platform, process.arch);
  verifyIsolatedWorkers(executable).then(() => console.log(`PASS: 独立工作进程可加载 ${process.platform}/${process.arch}`)).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { verifyIsolatedWorkers };
