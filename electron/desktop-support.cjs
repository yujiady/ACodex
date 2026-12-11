const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

/** 判断是否能使用真正的系统密钥加密，Linux 明文后端不能报告为安全可用。
 * @param {object} safeStorage Electron 密钥存储接口。
 * @param {string} platform 当前系统，测试可提供目标系统。
 * @return {boolean} 凭据是否可安全持久化。
 */
function encryptedStorageAvailable(safeStorage, platform = process.platform) {
  return safeStorage.isEncryptionAvailable() && (platform !== 'linux' || typeof safeStorage.getSelectedStorageBackend === 'function' && safeStorage.getSelectedStorageBackend() !== 'basic_text');
}

/** 将 Electron 统计归并为界面模块，缺失的指标保留为空值。
 * @param {Array<object>} metrics Electron 进程指标。
 * @param {object} system 系统总内存与空闲内存（字节）。
 * @return {object} 模块统计和采样时间；内存统一为字节。
 */
function resourceSnapshot(metrics, system = { total: os.totalmem(), free: os.freemem() }) {
  const names = { Browser: '主程序', Tab: '界面', GPU: '图形加速', Utility: '后台服务', 'Sandbox helper': '沙箱辅助进程', Zygote: '辅助进程' };
  const groups = new Map();
  for (const metric of metrics) {
    const name = names[metric.type] || '其他';
    if (!groups.has(name)) groups.set(name, { name, count: 0, memory: 0, cpu: 0 });
    const group = groups.get(name);
    group.count++;
    // 缺失值不能当成零，避免向用户展示虚假的低占用。
    const memory = metric.memory?.workingSetSize;
    const cpu = metric.cpu?.percentCPUUsage;
    const usable = group.memory !== null && Number.isFinite(memory) && memory >= 0;
    group.memory = usable ? group.memory + memory * 1024 : null;
    group.cpu = group.cpu !== null && Number.isFinite(cpu) && cpu >= 0 ? group.cpu + cpu : null;
  }
  const rows = [...groups.values()].sort((a, b) => (b.memory || 0) - (a.memory || 0));
  return { sampledAt: new Date().toISOString(),
    total: system.total,
    free: system.free,
    rows,
    memory: rows.every(row => row.memory !== null) ? rows.reduce((sum, row) => sum + row.memory, 0) : null,
    cpu: rows.every(row => row.cpu !== null) ? rows.reduce((sum, row) => sum + row.cpu, 0) : null };
}

/** 创建支持服务，日志仅记录固定事件与错误代码，避免记录密钥和会话正文。
 * @param {object} options Electron 能力及应用状态读取函数。
 * @return {object} 日志、资源和诊断方法。
 */
function createDesktopSupport({ app, safeStorage, getContext }) {
  const directory = path.join(app.getPath('userData'), 'logs');
  let queue = Promise.resolve();
  /** 串行记录事件并在超过 1MB 时轮换，日志失败不影响任务执行。
   * @param {string} event 固定事件名称。
   * @param {string|number} code 错误代码或退出码，不接受原始错误正文。
   * @return {Promise<void>} 写入完成或安全忽略写入失败。
   */
  function log(event, code = '') {
    queue = queue.catch(() => {}).then(async () => {
      await fs.mkdir(directory, { recursive: true });
      const file = path.join(directory, 'desktop.log');
      const stat = await fs.stat(file).catch(() => null);
      if (stat?.size > 1024 * 1024) {
        await fs.rm(file + '.1', { force: true });
        await fs.rename(file, file + '.1');
      }
      await fs.appendFile(file, `${new Date().toISOString()} ${String(event).replace(/[^\w:.-]/g, '').slice(0, 80)} ${String(code).replace(/[^\w:.-]/g, '').slice(0, 80)}\n`, { mode: 0o600 });
    }).catch(() => {});
    return queue;
  }
  /** 读取实际运行环境并验证数据目录可写，不访问模型接口。
   * @return {Promise<object>} 不包含密钥、会话、模型地址或工作区路径的诊断信息。
   */
  async function diagnostics() {
    let dataWritable = false;
    // 使用独立临时目录实际验证写入，避免 access 在 ACL 环境中误判。
    let probe;
    try {
      probe = await fs.mkdtemp(path.join(app.getPath('userData'), '.diagnostic-'));
      await fs.writeFile(path.join(probe, 'probe'), 'ok');
      dataWritable = true;
    }
    catch { /* 目录不可写会在诊断结果中明确显示。 */ }
    finally {
      if (probe) await fs.rm(probe, { recursive: true, force: true }).catch(() => {});
    }
    const context = getContext();
    await log('diagnostics', dataWritable ? 'ok' : 'data-unwritable');
    return { version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      os: os.release(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      packaged: app.isPackaged,
      dataWritable,
      encryptedStorage: encryptedStorageAvailable(safeStorage),
      models: context.models,
      workspaceOpen: context.workspaceOpen,
      taskRunning: context.taskRunning };
  }
  return { directory, log, diagnostics,
    /** 读取当前进程资源；CPU 是距离上次调用的平均值。
     * @return {object} 当前资源快照。
     */
    resources() {
      return resourceSnapshot(app.getAppMetrics());
    }
  };
}
module.exports = { resourceSnapshot, createDesktopSupport, encryptedStorageAvailable };
