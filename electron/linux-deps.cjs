const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

// bubblewrap 与 socat 在五个主流生态里包名一致，只有命令前缀和是否需要刷新索引不同。
const MANAGERS = {
  apt: { refresh: 'apt-get update', install: 'apt-get install -y' },
  dnf: { refresh: '', install: 'dnf install -y' },
  zypper: { refresh: '', install: 'zypper --non-interactive install' },
  pacman: { refresh: '', install: 'pacman -S --needed --noconfirm' },
  apk: { refresh: '', install: 'apk add' }
};
const DISTROS = {
  ubuntu: 'apt', debian: 'apt', linuxmint: 'apt', pop: 'apt', elementary: 'apt', kali: 'apt', raspbian: 'apt', neon: 'apt', deepin: 'apt',
  fedora: 'dnf', rhel: 'dnf', centos: 'dnf', rocky: 'dnf', almalinux: 'dnf', ol: 'dnf', amzn: 'dnf',
  opensuse: 'zypper', 'opensuse-leap': 'zypper', 'opensuse-tumbleweed': 'zypper', sles: 'zypper', sled: 'zypper',
  arch: 'pacman', manjaro: 'pacman', endeavouros: 'pacman', garuda: 'pacman',
  alpine: 'apk', postmarketos: 'apk'
};
const PROBES = [['apt-get', 'apt'], ['dnf', 'dnf'], ['zypper', 'zypper'], ['pacman', 'pacman'], ['apk', 'apk']];
// Ubuntu 23.10 起默认开启 apparmor_restrict_unprivileged_userns，bwrap 需要单独放行才能创建用户命名空间。
const APPARMOR_BODY = [
  'abi <abi/4.0>,',
  'include <tunables/global>',
  '',
  'profile bwrap /usr/bin/bwrap flags=(unconfined) {',
  '  userns,',
  '  include if exists <local/bwrap>',
  '}'
];

/** 生成写入 AppArmor 配置并重新加载的命令，root 用户不再重复提权。
 * @param {boolean} root 是否以 root 运行。
 * @return {string} 可整段粘贴到终端的命令。
 */
function apparmorCommand(root) {
  const sudo = root ? '' : 'sudo ';
  return [`${sudo}tee /etc/apparmor.d/bwrap >/dev/null <<'EOF'`, ...APPARMOR_BODY, 'EOF', `${sudo}systemctl reload apparmor`].join('\n');
}

/** 解析 /etc/os-release，取出发行版标识与兼容族。
 * @param {string} text 文件内容。
 * @return {{id: string, like: string[]}} 小写标识与兼容族列表。
 */
function parseOsRelease(text) {
  const values = {};
  for (const line of String(text).split(/\r?\n/)) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (!match) continue;
    values[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return { id: (values.ID || '').toLowerCase(), like: (values.ID_LIKE || '').toLowerCase().split(/\s+/).filter(Boolean) };
}

/** 在 PATH 中定位可执行文件，不依赖宿主是否安装 which。
 * 只在 Linux 使用，因此固定按 POSIX 分隔符与路径拼接，避免在其它平台被测试或误用时解析错误。
 * @param {string} name 可执行文件名。
 * @param {object} options PATH 值与存在性判断。
 * @return {string} 绝对路径，未找到时为空字符串。
 */
function findBinary(name, { pathValue = process.env.PATH, exists = fs.existsSync } = {}) {
  for (const directory of String(pathValue || '').split(':')) {
    if (!directory) continue;
    const file = path.posix.join(directory, name);
    if (exists(file)) return file;
  }
  return '';
}

/** 识别发行版使用的包管理器，先看 os-release，再按可执行文件兜底。
 * @param {object} options 运行平台、文件读取与 PATH。
 * @return {{id: string, refresh: string, install: string}|null} 非 Linux 返回 null。
 */
function detectPackageManager({
  platform = process.platform,
  readFile = fs.readFileSync,
  exists = fs.existsSync,
  pathValue = process.env.PATH
} = {}) {
  if (platform !== 'linux') return null;
  let distro = '';
  try {
    const release = parseOsRelease(readFile('/etc/os-release', 'utf8'));
    distro = [release.id, ...release.like].find(name => DISTROS[name]) || '';
  } catch { /* 精简容器可能没有 os-release，继续按可执行文件判断。 */ }
  const id = DISTROS[distro] || PROBES.find(([binary]) => findBinary(binary, { pathValue, exists }))?.[1];
  return id ? { id, ...MANAGERS[id] } : null;
}

/** 生成带提权的安装命令；root 用户不再重复 sudo。
 * @param {object} manager 包管理器描述。
 * @param {string[]} packages 需要安装的包名。
 * @param {object} options 是否以 root 运行。
 * @return {string} 可直接粘贴到终端的命令，无法生成时为空字符串。
 */
function installCommand(manager, packages, { root = false } = {}) {
  if (!manager || !packages.length) return '';
  const prefix = root ? '' : 'sudo ';
  const install = `${prefix}${manager.install} ${packages.join(' ')}`;
  return manager.refresh ? `${prefix}${manager.refresh} && ${install}` : install;
}

/** 从运行时错误文案中识别缺失的系统组件，只认“未安装/不可执行”，避免把运行期报错误判为缺包。
 * @param {string[]} errors 检查结果中的错误行。
 * @return {string[]} 需要安装的包名。
 */
function missingPackages(errors = []) {
  const packages = new Set();
  for (const error of errors) {
    if (/bubblewrap \(bwrap\) not (installed|executable)/i.test(error)) packages.add('bubblewrap');
    if (/socat not (installed|executable)/i.test(error)) packages.add('socat');
  }
  return [...packages];
}

/** 实际探测 bwrap 能否创建用户命名空间，把 AppArmor 限制与“未安装”区分开。
 * @param {object} options PATH、存在性判断与执行器。
 * @return {{binary: string, blocked: boolean, message: string}} 探测结果。
 */
function probeBwrap({ pathValue = process.env.PATH, exists = fs.existsSync, run = spawnSync, timeout = 5000 } = {}) {
  const binary = findBinary('bwrap', { pathValue, exists });
  if (!binary) return { binary: '', blocked: false, message: '' };
  let probe;
  try {
    probe = run(binary, ['--unshare-user', '--dev-bind', '/', '/', 'true'], { timeout, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  } catch (error) {
    return { binary, blocked: false, message: error.message };
  }
  if (!probe || probe.error || probe.status === 0) return { binary, blocked: false, message: '' };
  const message = String(probe.stderr || '').trim().split(/\r?\n/)[0];
  return { binary, blocked: /uid map|permission denied|operation not permitted/i.test(message), message };
}

/** 汇总 Linux 上让命令恢复可执行的建议：缺包给出安装命令，被 AppArmor 拦住给出放行命令。
 * @param {object} options 平台、错误行、文件读取、PATH 与探测实现。
 * @return {{kind: string, packages: string[], command: string, hint: string}|null} 无需修复时返回 null。
 */
function linuxRemedy({
  platform = process.platform,
  errors = [],
  readFile,
  exists,
  pathValue,
  run,
  root = process.getuid?.() === 0
} = {}) {
  if (platform !== 'linux') return null;
  const manager = detectPackageManager({ platform, readFile, exists, pathValue });
  const probe = probeBwrap({ pathValue, exists, run });
  // PATH 里完全没有 bwrap 时等价于未安装，即使调用方只拿到一条运行期报错也要给出安装命令。
  const packages = missingPackages(errors)
    .concat(probe.binary ? [] : ['bubblewrap', 'socat'])
    .filter((name, index, list) => list.indexOf(name) === index);
  if (packages.length) {
    const command = installCommand(manager, packages, { root });
    return {
      kind: 'packages',
      packages,
      command,
      hint: command
        ? `缺少系统组件：${packages.join('、')}。请执行下面的命令安装，然后重新检查。`
        : `缺少系统组件：${packages.join('、')}，未识别到受支持的包管理器。请用发行版自带的工具安装后重新检查。`
    };
  }
  if (!probe.blocked) return null;
  return {
    kind: 'userns',
    packages: [],
    command: apparmorCommand(root),
    hint: `系统已安装 bubblewrap，但内核拒绝了非特权用户命名空间（${probe.message || 'bwrap 无法创建用户命名空间'}）。`
      + '请执行下面的命令为 bwrap 放行，然后重新检查。'
  };
}

module.exports = {
  parseOsRelease,
  findBinary,
  detectPackageManager,
  installCommand,
  missingPackages,
  probeBwrap,
  linuxRemedy,
  apparmorCommand
};
