const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseOsRelease, findBinary, detectPackageManager, installCommand, missingPackages, probeBwrap, linuxRemedy, apparmorCommand } = require('../electron/linux-deps.cjs');

const UBUNTU = 'NAME="Ubuntu"\nID=ubuntu\nID_LIKE=debian\nVERSION_ID="24.04"\n';
const FEDORA = 'NAME="Fedora Linux"\nID=fedora\n';

/** 构造只包含指定文件的只读文件系统替身。
 * @param {Set<string>} files 存在的文件路径。
 * @param {string} [release] /etc/os-release 内容。
 * @return {object} exists 与 readFile 替身。
 */
function fakeFs(files, release) {
  return {
    exists: file => files.has(file),
    readFile: file => {
      if (file === '/etc/os-release' && release) return release;
      const error = new Error(`ENOENT: ${file}`);
      error.code = 'ENOENT';
      throw error;
    }
  };
}

test('解析 os-release 取出发行版标识与兼容族', () => {
  assert.deepEqual(parseOsRelease(UBUNTU), { id: 'ubuntu', like: ['debian'] });
  assert.deepEqual(parseOsRelease(FEDORA), { id: 'fedora', like: [] });
  assert.deepEqual(parseOsRelease('ID=arch\nID_LIKE="arch  linux"\n'), { id: 'arch', like: ['arch', 'linux'] });
  assert.deepEqual(parseOsRelease(''), { id: '', like: [] });
});

test('包管理器优先按发行版识别，缺少 os-release 时按可执行文件兜底', () => {
  assert.equal(detectPackageManager({ platform: 'linux', ...fakeFs(new Set(), UBUNTU) }).id, 'apt');
  assert.equal(detectPackageManager({ platform: 'linux', ...fakeFs(new Set(), FEDORA) }).id, 'dnf');
  // 兼容族生效：ID 未知但 ID_LIKE=debian 仍使用 apt。
  assert.equal(detectPackageManager({ platform: 'linux', ...fakeFs(new Set(), 'ID=linuxmint-custom\nID_LIKE=ubuntu\n') }).id, 'apt');
  const zypper = fakeFs(new Set(['/usr/bin/zypper']));
  assert.equal(detectPackageManager({ platform: 'linux', ...zypper, pathValue: '/usr/local/bin:/usr/bin' }).id, 'zypper');
  assert.equal(detectPackageManager({ platform: 'linux', ...fakeFs(new Set()), pathValue: '/usr/bin' }), null);
  // 其它平台不做 Linux 组件推断。
  for (const platform of ['win32', 'darwin']) assert.equal(detectPackageManager({ platform, ...fakeFs(new Set(), UBUNTU) }), null);
  assert.equal(findBinary('bwrap', { pathValue: '/opt/bin:/usr/bin', exists: file => file === '/usr/bin/bwrap' }), '/usr/bin/bwrap');
});

test('安装命令按包管理器生成，root 用户不再重复提权', () => {
  const apt = { id: 'apt', refresh: 'apt-get update', install: 'apt-get install -y' };
  assert.equal(installCommand(apt, ['bubblewrap', 'socat']), 'sudo apt-get update && sudo apt-get install -y bubblewrap socat');
  assert.equal(installCommand(apt, ['bubblewrap'], { root: true }), 'apt-get update && apt-get install -y bubblewrap');
  const pacman = { id: 'pacman', refresh: '', install: 'pacman -S --needed --noconfirm' };
  assert.equal(installCommand(pacman, ['bubblewrap', 'socat']), 'sudo pacman -S --needed --noconfirm bubblewrap socat');
  assert.equal(installCommand(null, ['bubblewrap']), '');
  assert.equal(installCommand(apt, []), '');
});

test('只把“未安装/不可执行”识别为缺包，运行期报错不误判', () => {
  assert.deepEqual(missingPackages(['bubblewrap (bwrap) not installed']), ['bubblewrap']);
  assert.deepEqual(missingPackages(['socat not executable at /usr/bin/socat']), ['socat']);
  assert.deepEqual(missingPackages(['bubblewrap (bwrap) not installed', 'socat not installed']), ['bubblewrap', 'socat']);
  assert.deepEqual(missingPackages(['沙箱未执行或执行失败：bwrap: setting up uid map: Permission denied']), []);
  assert.deepEqual(missingPackages([]), []);
});

test('bwrap 探测把 AppArmor 限制与可用、缺失区分开', () => {
  const blockedRun = () => ({ status: 1, stderr: 'bwrap: setting up uid map: Permission denied\n' });
  const blocked = probeBwrap({ pathValue: '/usr/bin', exists: file => file === '/usr/bin/bwrap', run: blockedRun });
  assert.equal(blocked.binary, '/usr/bin/bwrap');
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.message, 'bwrap: setting up uid map: Permission denied');
  const works = probeBwrap({ pathValue: '/usr/bin', exists: file => file === '/usr/bin/bwrap', run: () => ({ status: 0, stderr: '' }) });
  assert.deepEqual(works, { binary: '/usr/bin/bwrap', blocked: false, message: '' });
  assert.deepEqual(probeBwrap({ pathValue: '/usr/bin', exists: () => false }), { binary: '', blocked: false, message: '' });
  // 探测本身失败（例如超时）不能当作内核拒绝。
  const failed = probeBwrap({ pathValue: '/usr/bin', exists: file => file === '/usr/bin/bwrap', run: () => ({ error: new Error('ETIMEDOUT'), status: null, stderr: '' }) });
  assert.equal(failed.blocked, false);
  const crashed = probeBwrap({ pathValue: '/usr/bin', exists: file => file === '/usr/bin/bwrap', run: () => { throw new Error('spawn EACCES'); } });
  assert.equal(crashed.blocked, false);
});

test('修复建议按缺包、被 AppArmor 拦住和已可用三种情况给出不同结论', () => {
  const osRelease = fakeFs(new Set(), UBUNTU);
  // 非 Linux 不需要系统组件建议。
  assert.equal(linuxRemedy({ platform: 'darwin', ...osRelease }), null);
  // 缺包：给出当前发行版的安装命令。
  const missing = linuxRemedy({ platform: 'linux', errors: ['bubblewrap (bwrap) not installed'], ...osRelease, pathValue: '/usr/bin', root: false });
  assert.equal(missing.kind, 'packages');
  assert.deepEqual(missing.packages, ['bubblewrap', 'socat']);
  assert.equal(missing.command, 'sudo apt-get update && sudo apt-get install -y bubblewrap socat');
  assert.match(missing.hint, /缺少系统组件：bubblewrap、socat/);
  // 已安装但被内核拒绝：给出放行 userns 的命令。
  const blocked = linuxRemedy({
    platform: 'linux',
    errors: [],
    ...osRelease,
    pathValue: '/usr/bin',
    root: false,
    exists: file => file === '/usr/bin/bwrap',
    run: () => ({ status: 1, stderr: 'bwrap: setting up uid map: Permission denied\n' })
  });
  assert.equal(blocked.kind, 'userns');
  assert.match(blocked.command, /sudo tee \/etc\/apparmor\.d\/bwrap/);
  assert.match(blocked.command, /profile bwrap \/usr\/bin\/bwrap flags=\(unconfined\) \{/);
  assert.match(blocked.command, /sudo systemctl reload apparmor$/);
  assert.match(blocked.hint, /Permission denied/);
  // 一切正常时没有建议。
  const healthy = linuxRemedy({
    platform: 'linux',
    errors: [],
    ...osRelease,
    pathValue: '/usr/bin',
    exists: file => file === '/usr/bin/bwrap',
    run: () => ({ status: 0, stderr: '' })
  });
  assert.equal(healthy, null);
  // 只缺 socat 时不重复安装 bubblewrap。
  const socatOnly = linuxRemedy({ platform: 'linux', errors: ['socat not installed'], ...osRelease, pathValue: '/usr/bin', exists: file => file === '/usr/bin/bwrap', run: () => ({ status: 0 }) });
  assert.deepEqual(socatOnly.packages, ['socat']);
  // root 用户执行时不再插入 sudo。
  assert(!apparmorCommand(true).includes('sudo'));
  assert(apparmorCommand(false).startsWith('sudo tee'));
});
