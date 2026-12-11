const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { platformConfig, sandboxHelperPaths } = require('./sandbox-platform.cjs');
const { sandboxConfig } = require('./permissions.cjs');
const { assertPrivateProfile } = require('./sandbox-policy.cjs');
let child;
let runtime;
const controller = new AbortController();
const asks = new Map();
/** 向可信主进程发送消息，断开连接时不再写 IPC。
 * @param {object} data 消息内容。
 * @return {void} 无返回值。
 */
function send(data) {
  if (process.connected) process.send(data);
}
/** 请求主进程为单个网络目标授权，拒绝与取消都不会扩大允许列表。
 * @param {object} destination 网络主机及端口。
 * @return {Promise<boolean>} 本次访问是否获准。
 */
function askNetwork(destination) {
  const id = randomUUID();
  return new Promise(resolve => {
    asks.set(id, resolve);
    send({ type: 'network', id, host: destination.host, port: destination.port });
  });
}
/** 合并沙箱配置，并把助手所在目录加入读白名单。
 * Windows 使用独立账户隔离，助手位于程序目录，不需要额外扩大读取授权。
 * @param {string} root 空间目录。
 * @param {string} privateDir 应用私有目录。
 * @param {object} platform 平台配置。
 * @return {object} 交给官方运行时的完整配置。
 */
function sandboxPolicy(root, privateDir, platform) {
  const readPaths = process.platform === 'win32' ? [] : sandboxHelperPaths(platform).map(file => path.dirname(file));
  return { ...sandboxConfig(root, privateDir, { readPaths }), ...platform };
}
/** 初始化官方隔离后端并执行一次操作，失败时绝不改用宿主 shell。
 * @param {object} request 操作、命令、空间和应用私有目录。
 * @return {Promise<void>} 操作结果通过 IPC 返回。
 * @throws {Error} 后端不可用、初始化失败或命令启动失败。
 */
async function run(request) {
  runtime = await import('@anthropic-ai/sandbox-runtime');
  const platform = platformConfig();
  const windows = platform.windows;
  if (request.action === 'install') {
    if (process.platform !== 'win32') throw new Error('请重新运行当前系统的安装程序修复沙箱依赖');
    const srtWin = runtime.resolveSrtWin(windows.srtWin);
    const result = await runtime.installWindowsSandboxAsync({ skipProfileGrant: true, srtWin });
    if (result.cancelled) throw new Error('用户取消了系统授权');
    send({ type: 'result', result: { ready: true, message: 'Windows 隔离账户与网络规则已安装；首次命令会再次验证边界。' } });
    return;
  }
  if (request.action === 'status') {
    runtime.SandboxManager.updateConfig(sandboxPolicy(process.cwd(), request.privateDir, platform));
    const check = process.platform === 'win32' ? await runtime.checkWindowsDependenciesAsync({ srtWin: runtime.resolveSrtWin(windows.srtWin) }) : await runtime.SandboxManager.checkDependenciesAsync(platform.ripgrep);
    send({ type: 'result', result: { ready: check.errors.length === 0, message: check.errors.length ? (process.platform === 'win32' ? '隔离组件需要修复，请重新运行安装程序或点击「修复安装」。' : `缺少系统依赖：${check.errors.join('；')}`) : '沙箱组件可用，执行命令前会验证文件与网络隔离。', details: [...check.errors, ...check.warnings].join('\n'), platform: process.platform } });
    return;
  }
  process.chdir(request.root);
  const manager = runtime.SandboxManager;
  if (process.platform === 'win32') {
    // 不修改 C:\Users，也不撤销其他软件的共享授权；确认独立账户的默认用户目录隔离仍成立。
    const srtWin = runtime.resolveSrtWin(windows.srtWin);
    assertPrivateProfile(await runtime.getWindowsSandboxUserStatusAsync({ srtWin }), request);
  }
  if (controller.signal.aborted) throw new Error('任务已取消');
  await manager.initialize(sandboxPolicy(request.root, request.privateDir, platform), askNetwork);
  // 初始化会再次读取授权状态，覆盖预检之后其他进程恰好修改共享状态的竞态。
  if (process.platform === 'win32' && manager.getWindowsProfileRead() !== 'absent') assertPrivateProfile({ profileGrant: true });
  if (process.platform === 'win32') assertPrivateProfile(await runtime.getWindowsSandboxUserStatusAsync({ srtWin: runtime.resolveSrtWin(windows.srtWin) }), request);
  if (!manager.isSandboxingEnabled()) throw new Error('系统沙箱不可用，命令未执行。请在帮助菜单中检查沙箱状态。');
  const key = randomUUID();
  const { argv, env } = await manager.wrapWithSandboxArgv(request.command, process.platform === 'win32' ? 'powershell' : '/bin/sh', undefined, controller.signal, request.root, { commandId: key });
  if (controller.signal.aborted) throw new Error('任务已取消');
  send({ type: 'phase', phase: 'running' });
  const result = await new Promise((resolve, reject) => {
    child = spawn(argv[0], argv.slice(1), { cwd: request.root, env, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore','pipe','pipe'] });
    let output = '';
    const collect = chunk => {
      const text = chunk.toString();
      output = (output + text).slice(-24000);
      send({ type: 'output', text });
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', reject);
    child.on('close', code => resolve({ code, output: manager.annotateStderrWithSandboxFailures(key, output), cancelled: controller.signal.aborted, timedOut: false, sandboxed: true }));
  });
  send({ type: 'result', result });
}
/** 停止整个命令树，同时解除待处理的网络询问。
 * @return {void} 取消信号已发送。
 */
function cancel() {
  controller.abort();
  for (const resolve of asks.values()) resolve(false);
  asks.clear();
  if (!child?.pid) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }).on('error', () => child.kill());
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch { /* 命令可能已正常结束。 */ }
  }
}
process.on('disconnect', cancel);
process.on('message', message => {
  if (message.type === 'cancel') return cancel();
  if (message.type === 'answer') {
    asks.get(message.id)?.(message.allow === true);
    asks.delete(message.id);
    return;
  }
  if (message.type === 'start') {
    void run(message.request).catch(error => send({ type: 'error', code: error.code, message: `沙箱未执行或执行失败：${error.message}` })).finally(async () => {
      try {
        await runtime?.SandboxManager.reset();
      } catch (error) {
        send({ type: 'cleanup-error', message: error.message });
      }
      process.disconnect();
    });
  }
});
