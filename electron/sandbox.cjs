const { fork, spawn } = require('node:child_process');
const path = require('node:path');
const { executionEnv } = require('./permissions.cjs');

/** 终止执行器所在的整个进程树，不等待可能已损坏的 IPC 通道。
 * @param {object} worker 子进程对象。
 * @return {void} 已发出终止请求。
 */
function terminateTree(worker) {
  if (!worker.pid) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill', ['/pid', String(worker.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.on('error', () => worker.kill());
    killer.on('exit', code => {
      if (code) worker.kill();
    });
  } else {
    try {
      process.kill(-worker.pid, 'SIGKILL');
    } catch { /* 进程树可能已经退出。 */ }
  }
}

/** 构造沙箱客户端，允许测试使用可控执行器覆盖挂起和审批竞态。
 * @param {object} dependencies 子进程启动和整树终止实现。
 * @return {Function} 与 sandboxRequest 同签名的请求函数。
 */
function createSandboxClient({ launchWorker = fork, killTree = terminateTree } = {}) {
  /** 调用独立执行器，审批不计执行时限，超时和退出均有最终截止时间。
   * @param {object} request 命令、状态检查或安装请求。
   * @param {object} [options] 取消信号、审批与进度回调及各阶段时限。
   * @param {AbortSignal} [options.signal] 本次命令的取消信号。
   * @param {function({host: string, port: number}): Promise<boolean>} [options.approveNetwork] 接收目标并返回授权结果。
   * @param {function(string): void} [options.onProgress] 接收执行器阶段。
   * @return {Promise<object>} 命令结果，清理异常附在 cleanupWarning 中。
   * @throws {Error} 后端失败、取消、启动或命令执行超时。
   */
  return function sandboxRequest(request, {
    signal,
    approveNetwork = async (_request) => false,
    onProgress = (_phase) => {},
    timeoutMs = 60000,
    startupTimeoutMs = 180000,
    cleanupTimeoutMs = 15000,
    cancelGraceMs = 3000,
    killWaitMs = 2000
  } = {}) {
    if (signal?.aborted) return Promise.reject(new Error('任务已取消'));
    return new Promise((resolve, reject) => {
      const workerPath = path.join(__dirname.replace('app.asar', 'app.asar.unpacked'), 'sandbox-worker.cjs');
      const worker = launchWorker(workerPath, [], { execPath: process.execPath, execArgv: [], env: { ...executionEnv(), ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      let outcome;
      let failure;
      let stopped = false;
      let settled = false;
      let diagnostics = '';
      let output = '';
      let timer;
      let forced;
      let deadline;
      let expires;
      let remaining;
      let approvals = 0;
      let approvalGeneration = 0;
      let phase = request.action === 'run' ? 'initializing' : request.action;
      const report = value => {
        try {
          onProgress(value);
        } catch { /* 展示失败不能中断执行器的生命周期。 */ }
      };
      const send = message => {
        if (!worker.connected) return;
        try {
          worker.send(message, error => {
            if (error && !stopped && !settled) stop(error);
          });
        }
        catch (error) {
          if (!stopped && !settled) stop(error);
        }
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(forced);
        clearTimeout(deadline);
        signal?.removeEventListener('abort', abort);
        // 已完成的命令不能因清理失败伪装为“未执行”，否则模型可能重复执行有副作用的命令。
        if (outcome && !signal?.aborted) resolve(failure ? { ...outcome, cleanupWarning: failure.message } : outcome);
        else reject(failure || new Error(`沙箱执行器退出，命令未完成：${diagnostics}`));
      };
      const stop = error => {
        if (stopped || settled) return;
        stopped = true;
        failure ||= error;
        clearTimeout(timer);
        send({ type: 'cancel' });
        forced = setTimeout(() => {
          try {
            killTree(worker);
          } catch {
            worker.kill();
          }
        }, cancelGraceMs);
        // close 依赖整棵树及所有管道退出；不能再用它作为唯一的 Promise 完成条件。
        deadline = setTimeout(() => {
          try {
            worker.kill();
          } catch { /* 最终返回不能再依赖终止调用成功。 */ }
          finish();
        }, cancelGraceMs + killWaitMs);
      };
      const abort = () => stop(new Error('任务已取消'));
      const resume = () => {
        if (stopped || settled || approvals) return;
        expires = Date.now() + remaining;
        timer = setTimeout(() => {
          const error = new Error(phase === 'initializing' ? '沙箱初始化超时，命令尚未开始执行' : phase === 'running' ? `命令执行超时，已请求终止进程树${output ? '\n' + output : ''}` : phase === 'cleanup' ? '沙箱清理超时，已请求终止执行器' : '沙箱操作超时');
          error.code = phase === 'initializing' ? 'SANDBOX_STARTUP_TIMEOUT' : 'SANDBOX_TIMEOUT';
          stop(error);
        }, remaining);
      };
      const arm = (nextPhase, duration) => {
        clearTimeout(timer);
        phase = nextPhase;
        remaining = duration;
        report(phase);
        resume();
      };
      worker.stdout.on('data', () => {});
      worker.stderr.on('data', chunk => {
        diagnostics = (diagnostics + chunk.toString()).slice(-2000);
      });
      worker.on('message', message => {
        if (stopped || settled) return;
        if (message.type === 'phase' && message.phase === 'running') arm('running', timeoutMs);
        if (message.type === 'output') output = (output + message.text).slice(-24000);
        if (message.type === 'result') {
          outcome = message.result;
          approvals = 0;
          approvalGeneration++;
          arm('cleanup', cleanupTimeoutMs);
        }
        if (['error', 'cleanup-error'].includes(message.type)) {
          failure ||= Object.assign(new Error(message.message), { code: message.code || (phase === 'initializing' ? 'SANDBOX_INITIALIZATION_FAILED' : 'SANDBOX_EXECUTION_FAILED') });
          approvals = 0;
          approvalGeneration++;
          arm('cleanup', cleanupTimeoutMs);
        }
        if (message.type === 'network' && phase !== 'cleanup') {
          // 多个并发目标共享暂停；最后一个审批结束才恢复剩余时限，不能为每次审批重置预算。
          if (!approvals++) {
            remaining = Math.max(0, expires - Date.now());
            clearTimeout(timer);
            report('approval');
          }
          const generation = approvalGeneration;
          void Promise.resolve().then(() => approveNetwork(message)).catch(() => false).then(allow => {
            if (stopped || settled || generation !== approvalGeneration) return;
            send({ type: 'answer', id: message.id, allow: !signal?.aborted && allow === true });
            if (!--approvals) {
              report(phase);
              resume();
            }
          });
        }
      });
      worker.on('error', error => stop(error));
      worker.on('close', finish);
      signal?.addEventListener('abort', abort, { once: true });
      arm(phase, request.action === 'run' ? startupTimeoutMs : timeoutMs);
      if (signal?.aborted) {
        abort();
      } else {
        send({ type: 'start', request });
      }
    });
  };
}
const sandboxRequest = createSandboxClient();
module.exports = { sandboxRequest, createSandboxClient };
