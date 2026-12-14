const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureShellPath, loginShellPath } = require('../electron/shell-path.cjs');
const { findBinary, probeBwrap, linuxRemedy, detectPackageManager } = require('../electron/linux-deps.cjs');

// 这些用例直接跑在真实系统上，补足替身测试无法覆盖的部分：
// 登录 shell 是否真的能读出 PATH、bwrap 探测是否真的按 stderr 判定。
const unix = process.platform === 'darwin' || process.platform === 'linux';

test('图形会话的最小 PATH 由真实登录 shell 补齐', { skip: unix ? false : '仅在 macOS/Linux 上验证' }, () => {
  const source = { PATH: '/usr/bin:/bin' };
  const value = ensureShellPath({ source });
  const entries = value.split(':');
  // 原有目录必须保留且不重复，否则会改变命令解析结果。
  for (const directory of ['/usr/bin', '/bin']) assert(entries.includes(directory), `缺少 ${directory}：${value}`);
  assert.equal(new Set(entries).size, entries.length, `PATH 出现重复项：${value}`);
  const expected = process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : ['/usr/local/bin'];
  for (const directory of expected) assert(entries.includes(directory), `缺少 ${directory}：${value}`);
  assert.equal(source.PATH, value);
  // 登录 shell 本身必须可用，否则补齐逻辑在真实环境里拿不到用户 PATH。
  const login = loginShellPath();
  assert(login === '' || login.includes('/'), login);
});

test('Linux 沙箱依赖诊断与真实发行版一致', { skip: process.platform === 'linux' ? false : '仅在 Linux 上验证' }, async () => {
  const manager = detectPackageManager({ platform: 'linux' });
  assert(manager, '必须识别出当前发行版的包管理器');
  assert(['apt', 'dnf', 'zypper', 'pacman', 'apk'].includes(manager.id), manager.id);
  // 缺包时给出的命令必须使用本机真实存在的包管理器。
  const missing = linuxRemedy({ platform: 'linux', errors: ['bubblewrap (bwrap) not installed'], pathValue: '/nonexistent' });
  assert.equal(missing.kind, 'packages');
  assert(missing.command.includes(manager.install), missing.command);
  assert(missing.command.includes('bubblewrap'), missing.command);
  // 装了 bwrap 就必须能在 PATH 里找到，且“是否被拒绝”与修复建议互相一致。
  const bwrap = findBinary('bwrap');
  if (bwrap) {
    const probe = probeBwrap();
    assert.equal(probe.binary, bwrap);
    const remedy = linuxRemedy({ errors: [] });
    if (probe.blocked) {
      assert.equal(remedy?.kind, 'userns');
      assert.match(remedy.command, /profile bwrap \/usr\/bin\/bwrap/);
      assert.match(remedy.hint, /命名空间/);
    } else {
      assert.equal(remedy, null);
    }
  }
  // 用一个真实脚本模拟内核拒绝，验证 stderr 解析与命令生成不依赖特权。
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'acodex-bwrap-'));
  try {
    const fake = path.join(directory, 'bwrap');
    await fs.promises.writeFile(fake, '#!/bin/sh\nprintf "bwrap: setting up uid map: Permission denied\\n" >&2\nexit 1\n', { mode: 0o755 });
    const blocked = probeBwrap({ pathValue: directory });
    assert.equal(blocked.binary, fake);
    assert.equal(blocked.blocked, true);
    assert.match(blocked.message, /setting up uid map/);
    const remedy = linuxRemedy({ platform: 'linux', errors: [], pathValue: directory });
    assert.equal(remedy.kind, 'userns');
    assert.match(remedy.command, /systemctl reload apparmor/);
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});
