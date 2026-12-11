const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

/** 执行打包进程并保留末尾日志，用于判断失败是否属于临时网络故障。
 * @param {string} command 可执行程序路径。
 * @param {string[]} args 程序参数。
 * @param {string} cwd 项目根目录。
 * @return {Promise<object>} 退出状态、信号与末尾日志。
 * @throws {Error} 程序无法启动。
 */
async function spawnBuilder(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['inherit', 'pipe', 'pipe'] });
    let output = '';
    for (const [stream, destination] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {
      stream.pipe(destination, { end: false });
      // 仅需识别末尾的 ASCII 网络错误，限制保留长度避免长日志占用过多内存。
      stream.on('data', chunk => {
        output = (output + chunk.toString('utf8')).slice(-65536);
      });
    }
    child.once('error', reject);
    child.once('close', (status, signal) => resolve({ status, signal, output }));
  });
}

/** 临时网络故障时最多执行三次构建，其他打包错误立即失败。
 * @param {string} command 打包程序路径。
 * @param {string[]} args 打包参数。
 * @param {object} options 工作目录及可替换的进程、等待、日志依赖。
 * @return {Promise<void>} 打包进程成功退出。
 * @throws {Error} 非网络错误、程序无法启动或三次尝试仍失败。
 */
async function runBuilder(command, args, { cwd, run = spawnBuilder, wait = sleep, warn = console.warn } = {}) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = await run(command, args, cwd);
    if (result.status === 0) return;
    // 只匹配明确的下载网络错误；配置、资源缺失、校验失败和退出信号不能靠重跑掩盖。
    const transient = /Response code (?:429|502|503|504)\b|\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b/.test(result.output || '');
    if (result.signal || !transient || attempt === 3) throw new Error(`打包失败，退出码 ${result.status}${result.signal ? `，信号 ${result.signal}` : ''}`);
    const delayMs = attempt * 5000;
    warn(`[build] 下载遇到临时网络故障，${delayMs / 1000} 秒后重试（第 ${attempt + 1}/3 次），复用已下载的缓存。`);
    await wait(delayMs);
  }
}

module.exports = { runBuilder };
