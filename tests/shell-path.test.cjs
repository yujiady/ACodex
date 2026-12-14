const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mergePath, extraPaths, loginShellPath, ensureShellPath } = require('../electron/shell-path.cjs');

/** 构造可控的 shell 执行器，记录调用并按顺序返回预设结果。
 * @param {Array<object>} results 依次返回的 spawnSync 结果。
 * @return {object} calls 为调用记录，run 为执行器。
 */
function fakeShell(results) {
  const calls = [];
  const run = (bin, args) => {
    calls.push({ bin, args });
    return results[Math.min(calls.length - 1, results.length - 1)];
  };
  return { calls, run };
}

test('PATH 合并去掉空项与重复目录，保留先出现的顺序', () => {
  assert.equal(mergePath(['/a:/b', '/b:/c', ''], ':'), '/a:/b:/c');
  assert.equal(mergePath(['', '', ''], ':'), '');
  assert.equal(mergePath([':/a::/a:'], ':'), '/a');
});

test('Windows 不改动 PATH，也不启动登录 shell', () => {
  const { calls, run } = fakeShell([{ status: 0, stdout: '/usr/bin' }]);
  const source = { PATH: 'C:\\Windows\\system32;C:\\Windows' };
  assert.equal(ensureShellPath({ platform: 'win32', source, run }), 'C:\\Windows\\system32;C:\\Windows');
  assert.deepEqual(calls, []);
});

test('图形会话的最小 PATH 补上登录 shell 与 Homebrew 目录', () => {
  // 从 Dock 启动时 PATH 只有系统目录，登录 shell 才知道 brew 装在哪里。
  const { calls, run } = fakeShell([{ status: 0, stdout: '/opt/homebrew/bin:/usr/bin:/bin\n' }]);
  const source = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', SHELL: '/bin/zsh' };
  const pathValue = ensureShellPath({ platform: 'darwin', home: '/Users/me', source, run });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].args, ['-ilc', 'printf %s "$PATH"']);
  assert.equal(source.PATH, pathValue);
  const entries = pathValue.split(':');
  assert(entries.includes('/opt/homebrew/bin'));
  assert(entries.includes('/usr/local/bin'));
  assert(entries.includes('/Users/me/.local/bin'));
  assert(entries.includes('/usr/sbin'), '系统目录不能被替换掉');
  assert.equal(entries.filter(entry => entry === '/usr/bin').length, 1, '重复目录只保留一次');
  assert(entries.indexOf('/opt/homebrew/bin') < entries.indexOf('/usr/bin'), '用户目录优先于系统目录');
});

test('PATH 已含用户目录时跳过 shell 探测，避免每次启动都等 shell 初始化', () => {
  const { calls, run } = fakeShell([{ status: 0, stdout: '/opt/homebrew/bin' }]);
  const source = { PATH: '/opt/homebrew/bin:/usr/bin:/bin' };
  const pathValue = ensureShellPath({ platform: 'darwin', home: '/Users/me', source, run });
  assert.deepEqual(calls, []);
  assert(pathValue.startsWith('/opt/homebrew/bin:'));
  assert(pathValue.includes('/usr/bin:/bin'));
  assert.equal(pathValue.split(':').filter(entry => entry === '/opt/homebrew/bin').length, 1);
});

test('登录 shell 失败或只输出横幅时仍补上常见目录', () => {
  const { run } = fakeShell([{ status: 1, stdout: 'Last login: Mon Dec 14\n' }]);
  const source = { PATH: '/usr/bin:/bin' };
  const pathValue = ensureShellPath({ platform: 'linux', home: '/home/me', source, run });
  assert(pathValue.startsWith('/home/me/.local/bin:/usr/local/bin:/snap/bin'));
  assert(pathValue.endsWith('/usr/bin:/bin'));
});

test('只接受最后一行像 PATH 的输出，横幅与提示不会混进 PATH', () => {
  const { run } = fakeShell([{ status: 0, stdout: 'Restored session: Mon Dec 14 09:48:57\n/usr/local/bin:/usr/bin\n' }]);
  assert.equal(loginShellPath({ platform: 'darwin', shell: '/bin/zsh', run }), '/usr/local/bin:/usr/bin');
  const { run: noisy } = fakeShell([{ status: 0, stdout: 'welcome to zsh\n$ ' }]);
  assert.equal(loginShellPath({ platform: 'darwin', shell: '/bin/zsh', run: noisy }), '');
});

test('Linux 补的是 .local/bin 与 snap 目录，不带 macOS 的 Homebrew 路径', () => {
  assert.deepEqual(extraPaths('linux', '/home/me'), ['/home/me/.local/bin', '/usr/local/bin', '/snap/bin']);
  assert.deepEqual(extraPaths('darwin', '/Users/me'), ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/usr/local/sbin', '/Users/me/.local/bin']);
});
