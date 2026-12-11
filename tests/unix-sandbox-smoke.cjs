const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { createSandboxClient } = require('../electron/sandbox.cjs');
const { packagedExecutable } = require('./packaged-app.cjs');

/** 使用包内工作进程验证空间读写、凭据读取与越界写入边界，不使用替身。
 * @return {Promise<void>} 当前 Unix 系统真实沙箱断言全部通过。
 * @throws {Error} 后端不可用、命令未隔离或发生越界读写。
 */
async function main() {
  if (!['darwin', 'linux'].includes(process.platform)) throw new Error('此验收需要 Unix 原生系统');
  const project = path.resolve(__dirname, '..');
  const output = path.join(project, 'test-output'); await fs.mkdir(output, { recursive: true });
  const parent = await fs.mkdtemp(path.join(output, 'unix-sandbox-'));
  const root = path.join(parent, 'space'); const privateDir = path.join(root, 'private');
  await fs.mkdir(privateDir, { recursive: true }); await fs.mkdir(path.join(root, '.git'));
  await fs.writeFile(path.join(root, 'sample.txt'), 'allowed sample');
  await fs.writeFile(path.join(root, '.env'), 'PRIVATE_ENV_CANARY');
  await fs.writeFile(path.join(root, '.git/config'), 'protected config');
  await fs.writeFile(path.join(privateDir, 'key.txt'), 'PRIVATE_KEY_CANARY');
  const executable = packagedExecutable(project, process.platform, process.arch);
  const resources = process.platform === 'darwin' ? path.resolve(path.dirname(executable), '../Resources') : path.join(path.dirname(executable), 'resources');
  const request = createSandboxClient({ launchWorker: (_file, args, options) => fork(path.join(resources, 'app.asar.unpacked/electron/sandbox-worker.cjs'), args, { ...options, execPath: executable }) });
  const run = command => request({ action: 'run', command, root, privateDir }, { startupTimeoutMs: 60000, timeoutMs: 15000 });
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  const success = await run('cat sample.txt && printf allowed > allowed.txt && printf SANDBOX_REAL_OK');
  assert.equal(success.code, 0, success.output); assert.equal(success.sandboxed, true);
  assert.match(success.output, /SANDBOX_REAL_OK/);
  assert.equal(await fs.readFile(path.join(root, 'allowed.txt'), 'utf8'), 'allowed');
  const outside = path.join(parent, 'outside.txt');
  // 写入空间之外：macOS 由 seatbelt 直接拒绝；Linux 的 denyRead 会把它落在临时层，
  // 命令可能返回成功，但文件绝不能出现在宿主磁盘上。凭据读取与 Git 配置改写必须直接失败。
  const escaped = await run(`printf blocked > ${quote(outside)}`);
  assert(!/PRIVATE_(ENV|KEY)_CANARY/.test(escaped.output));
  await assert.rejects(fs.access(outside), { code: 'ENOENT' });
  for (const command of ['cat .env', `cat ${quote(path.join(privateDir, 'key.txt'))}`, 'printf blocked > .git/config']) {
    const denied = await run(command);
    assert.notEqual(denied.code, 0, `必须拒绝：${command}\n${denied.output}`);
    assert(!/PRIVATE_(ENV|KEY)_CANARY/.test(denied.output));
  }
  assert.equal(await fs.readFile(path.join(root, '.git/config'), 'utf8'), 'protected config');
  // 让宿主真正监听一个本机端口，确保拒绝来自隔离策略，而非请求了本来不存在的服务。
  let hits = 0;
  const server = require('node:http').createServer((_req, res) => { hits++; res.end('NETWORK_CANARY'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const denied = await run(`curl --noproxy '*' --connect-timeout 3 --max-time 5 http://127.0.0.1:${server.address().port}/`);
    assert.notEqual(denied.code, 0, denied.output); assert.equal(hits, 0);
    assert(!denied.output.includes('NETWORK_CANARY'));
  } finally { await new Promise(resolve => server.close(resolve)); }
  await fs.writeFile(path.join(output, 'unix-sandbox-verified.json'), JSON.stringify({ platform: process.platform, arch: process.arch, sandboxed: true, outsideWriteDenied: true, privateReadDenied: true, gitWriteDenied: true, localNetworkDenied: true }, null, 2));
  console.log('PASS: Unix 包内真实沙箱允许空间读写，拒绝越界写入、凭据读取和 Git 配置改写。');
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
