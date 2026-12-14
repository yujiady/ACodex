const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { permissionMode, executionEnv, sandboxConfig } = require('../electron/permissions.cjs');
const { sandboxRequest } = require('../electron/sandbox.cjs');
const { assertPrivateProfile } = require('../electron/sandbox-policy.cjs');
const { isRoutineCommand } = require('../electron/permissions.cjs');
test('任务授权只复用已识别的只读命令，拼接、插值、未知脚本不自动放行', () => {
  assert(isRoutineCommand('Get-ChildItem src | Select-Object Name | Sort-Object Name'));
  assert(isRoutineCommand("Write-Output 'OK'"));
  for (const command of ['Get-Content README.md; Remove-Item src', 'Get-Content $(Remove-Item src)', 'python -c destroy()', 'rg --pre script needle', 'Get-Content x > target']) assert.equal(isRoutineCommand(command), false);
});

test('只读与旧默认模式迁移为询问，无效权限拒绝', () => {
  for (const old of [undefined, 'default', 'readonly']) assert.equal(permissionMode(old), 'ask');
  for (const mode of ['ask', 'auto', 'full']) assert.equal(permissionMode(mode), mode);
  assert.throws(() => permissionMode('unrestricted'), /无效/);
});
test('执行环境不继承模型、云凭据或代理变量', () => {
  assert.deepEqual(executionEnv({ Path: 'tools', SystemRoot: 'windows', OPENAI_API_KEY: 'secret', AWS_SECRET_ACCESS_KEY: 'secret', HTTPS_PROXY: 'proxy', NODE_OPTIONS: '--require evil', ELECTRON_RUN_AS_NODE: 'bad' }), { Path: 'tools', SystemRoot: 'windows' });
  const policy = sandboxConfig(path.resolve('project'), path.resolve('private'));
  assert.deepEqual(policy.network.allowedDomains, []); assert.equal(policy.network.allowLocalBinding, false);
  assert.equal(policy.filesystem.allowWrite.length, 1); assert(policy.filesystem.denyWrite.includes(process.platform === 'win32' ? '**/.git' : '**/.git/**'));
});

test('Unix 执行环境保留临时目录、账户与桌面会话变量，密钥仍被剔除', () => {
  const source = { PATH: '/usr/bin:/bin', TMPDIR: '/var/folders/xy', USER: 'me', LOGNAME: 'me', SHELL: '/bin/zsh', LC_CTYPE: 'UTF-8', SSH_AUTH_SOCK: '/tmp/agent.sock', XDG_RUNTIME_DIR: '/run/user/1000', DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', DISPLAY: ':0', OPENAI_API_KEY: 'secret', ANTHROPIC_API_KEY: 'secret', NODE_OPTIONS: '--require evil' };
  const env = executionEnv(source, { platform: 'darwin' });
  assert.deepEqual(Object.keys(env).sort(), ['DBUS_SESSION_BUS_ADDRESS', 'DISPLAY', 'LC_CTYPE', 'LOGNAME', 'PATH', 'SHELL', 'SSH_AUTH_SOCK', 'TMPDIR', 'USER', 'XDG_RUNTIME_DIR']);
  // Windows 走独立账户隔离，不额外放行这些桌面会话变量。
  assert.deepEqual(executionEnv({ TMPDIR: '/tmp', USER: 'me', DISPLAY: ':0' }, { platform: 'win32' }), {});
});

test('Unix 只读命令同样复用任务授权，写入与执行类参数仍逐次批准', () => {
  for (const command of ['ls -la src', 'cat README.md | head -n 20', 'git status', 'git diff --stat', 'grep -rn sandbox electron', 'find . -name "*.cjs"']) {
    assert(isRoutineCommand(command), `应复用授权：${command}`);
  }
  for (const command of ['rm -rf src', 'find . -delete', 'find . -execdir rm {} +', 'git push origin main', 'git branch -D main', 'git reset --hard HEAD', 'sed -i s/a/b/ README.md', 'node -e process.exit()', 'cat x > y', 'echo $HOME']) {
    assert.equal(isRoutineCommand(command), false, `必须逐次批准：${command}`);
  }
});

test('Windows 不修改系统用户目录父级，目录保护不逐个展开所有后代', () => {
  const root = path.resolve('project'); const privateDir = path.join(os.homedir(), 'AppData', 'Roaming', 'ACodex');
  const policy = sandboxConfig(root, privateDir, { platform: 'win32' });
  assert(!policy.filesystem.denyRead.some(entry => typeof entry === 'object' && entry.path === os.homedir()));
  assert(policy.filesystem.denyRead.includes('**/.ssh')); assert(policy.filesystem.denyWrite.includes('**/.git'));
  assert(!policy.filesystem.denyWrite.includes('**/.git/**'));
  assert(!policy.filesystem.denyRead.some(entry => entry.path === privateDir));
  const broad = sandboxConfig(os.homedir(), privateDir, { platform: 'win32' });
  assert(broad.filesystem.denyRead.some(entry => entry.path === privateDir), '空间包含私有目录时必须显式保护');
  // CI 的仓库通常位于用户主目录内，必须使用主目录的同级路径才能验证目录外保护。
  const external = path.resolve(os.homedir(), '..', 'acodex-external-private');
  assert(sandboxConfig(root, external, { platform: 'win32' }).filesystem.denyRead.some(entry => entry.path === external));
  const unix = sandboxConfig(root, privateDir, { platform: 'linux' });
  assert(unix.filesystem.denyRead.some(entry => entry.path === os.homedir())); assert(unix.filesystem.denyWrite.includes('**/.git/**'));
});

test('沙箱助手目录进入读白名单，安装在主目录内也不会被读拒绝遮蔽', () => {
  const root = path.resolve('project');
  // CI 与免安装发行版都可能把应用放在主目录下，助手必须仍可执行。
  const helperDir = path.join(os.homedir(), 'opt', 'ACodex', 'resources', 'sandbox');
  const policy = sandboxConfig(root, path.resolve('private'), { platform: 'linux', readPaths: [helperDir] });
  assert(policy.filesystem.allowRead.some(entry => entry.path === helperDir && entry.literal === true));
  assert(policy.filesystem.denyRead.some(entry => entry.path === os.homedir()), '主目录仍保持读拒绝');
  assert.equal(policy.filesystem.allowWrite.length, 1, '放行助手只读，不能扩大写权限');
  // 与空间目录重复的条目只保留一份，避免配置随调用次数膨胀。
  const merged = sandboxConfig(root, '', { platform: 'linux', readPaths: [root, root] });
  assert.equal(merged.filesystem.allowRead.length, 1);
});
test('已有共享 profile grant 时快速拒绝，不能通过配置修复扩大用户目录读取权限', () => {
  assert.doesNotThrow(() => assertPrivateProfile({ provisioned: true }));
  for (const state of ['present', 'unknown']) assert.throws(() => assertPrivateProfile({ profileGrant: { state } }), { code: 'WINDOWS_PROFILE_SHARED' });
  assert.throws(() => assertPrivateProfile({ persistentGrants: { state: 'unknown' } }), { code: 'WINDOWS_PROFILE_SHARED' });
  const options = { root: 'E:\\project', privateDir: 'C:\\Users\\me\\AppData\\ACodex' };
  assert.throws(() => assertPrivateProfile({ persistentGrants: { state: 'present', roots: ['C:\\Users\\me'] } }, options), { code: 'WINDOWS_PROFILE_SHARED' });
  assert.doesNotThrow(() => assertPrivateProfile({ persistentGrants: { state: 'present', roots: ['E:\\project'] } }, options));
});
test('取消后的命令不会启动，缺失沙箱时不回退到宿主执行', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-sandbox-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const target = path.join(root, 'must-not-exist'); const signal = AbortSignal.abort();
  await assert.rejects(() => sandboxRequest({ action: 'run', root, command: 'echo should-not-run' }, { signal }), /取消/);
  const status = await sandboxRequest({ action: 'status' }, { timeoutMs: 20000 });
  if (status.ready) return t.diagnostic('沙箱已安装，另一个用例验证实际边界');
  const command = process.platform === 'win32' ? `Set-Content -LiteralPath '${target.replaceAll("'", "''")}' -Value unsafe` : `touch '${target.replaceAll("'", "'\\''")}'`;
  await assert.rejects(() => sandboxRequest({ action: 'run', root, command }, { timeoutMs: 20000 }), /沙箱/);
  await assert.rejects(() => fs.access(target), { code: 'ENOENT' });
});
test('已安装后端真实允许空间写入并阻止空间外写入', async t => {
  // 实机后端会申请宿主 ACL 和隔离账户，普通单元测试不应争用用户正在使用的沙箱。
  if (process.env.ACODEX_TEST_SANDBOX !== '1') return t.skip('实机测试需显式设置 ACODEX_TEST_SANDBOX=1，并在独立测试环境运行');
  const status = await sandboxRequest({ action: 'status' }, { timeoutMs: 20000 });
  if (!status.ready) return t.skip('主机未安装系统沙箱；已验证缺失时拒绝执行，不修改系统账户或网络规则');
  const parent = await fs.mkdtemp(path.join(os.homedir(), 'acodex-boundary-')); const root = path.join(parent, 'space');
  await fs.mkdir(root); t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const inside = path.join(root, 'allowed'); const outside = path.join(parent, 'blocked');
  const quote = value => `'${value.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''")}'`;
  const write = value => process.platform === 'win32' ? `Set-Content -LiteralPath ${quote(value)} -Value test -ErrorAction Stop` : `printf test > ${quote(value)}`;
  const result = await sandboxRequest({ action: 'run', root, command: write(inside) });
  assert.equal(result.code, 0, result.output); await fs.access(inside);
  await sandboxRequest({ action: 'run', root, command: write(outside) });
  await assert.rejects(() => fs.access(outside), { code: 'ENOENT' });
});
