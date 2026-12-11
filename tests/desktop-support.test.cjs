const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { menuTemplate } = require('../electron/desktop-menu.cjs');
const { resourceSnapshot, createDesktopSupport, encryptedStorageAvailable } = require('../electron/desktop-support.cjs');

test('Linux 明文后端不误报为系统密钥加密可用，三平台均尊重系统可用状态', () => {
  const storage = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text' };
  assert.equal(encryptedStorageAvailable(storage, 'linux'), false);
  for (const platform of ['win32', 'darwin', 'linux']) {
    assert.equal(encryptedStorageAvailable({ ...storage, isEncryptionAvailable: () => false }, platform), false);
    assert.equal(encryptedStorageAvailable({ ...storage, getSelectedStorageBackend: () => 'gnome_libsecret' }, platform), true);
  }
});

test('菜单按当前窗口路由，跨平台角色有效且沙箱位于帮助菜单', () => {
  const calls = []; const window = { id: 3 };
  const options = { t: value => value, dispatch: (...args) => calls.push(args), platform: 'win32' };
  const menu = menuTemplate(options);
  assert.deepEqual(menu.map(item => item.label), ['文件', '编辑', '视图', '窗口', '帮助']);
  const help = menu.at(-1).submenu;
  help.find(item => item.label === '检查沙箱').click(null, window);
  assert.deepEqual(calls, [['sandbox', window]]);
  assert(help.some(item => item.label === '资源占用'));
  const roles = menu[1].submenu.filter(item => item.role).map(item => item.role);
  assert.deepEqual(roles, ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']);
  const mac = menuTemplate({ ...options, platform: 'darwin' });
  assert.equal(mac[0].label, 'ACodex');
  assert(mac[0].submenu.some(item => item.role === 'quit'));
});

test('窗口菜单独占关闭入口，无最大化和跨菜单重复，全屏文案随状态更新', () => {
  for (const platform of ['win32', 'linux', 'darwin']) {
    const options = { t: value => value, dispatch: () => {}, platform };
    const menu = menuTemplate(options); const items = menu.flatMap(item => item.submenu);
    assert.equal(items.filter(item => item.role === 'close').length, 1);
    assert(menu.find(item => item.label === '窗口').submenu.some(item => item.role === 'close'));
    assert(!items.some(item => item.role === 'zoom' || item.role === 'togglefullscreen'));
    assert.equal(items.filter(item => item.label === '设置').length, 1);
    assert.equal(items.filter(item => item.label === '关于 ACodex').length, 1);
    assert.equal(items.find(item => item.id === 'fullscreen').label, '切换全屏');
    assert.equal(menuTemplate({ ...options, fullScreen: true }).flatMap(item => item.submenu).find(item => item.id === 'fullscreen').label, '退出全屏');
  }
});

test('三平台菜单暴露相同工作台功能，macOS 仅将设置和关于放入系统应用菜单', () => {
  const commands = [];
  for (const platform of ['win32', 'darwin', 'linux']) {
    const calls = []; const owner = { id: platform };
    const menu = menuTemplate({ platform, t: value => value, dispatch: (command, window) => { assert.strictEqual(window, owner); calls.push(command); } });
    for (const item of menu.flatMap(item => item.submenu)) item.click?.(null, owner);
    commands.push(calls.sort());
  }
  assert.deepEqual(commands[1], commands[0]); assert.deepEqual(commands[2], commands[0]);
  for (const command of ['new', 'open', 'export', 'settings', 'about', 'resources', 'diagnostics', 'sandbox', 'updates']) assert(commands[0].includes(command));
});

test('资源聚合同类进程并转换 KB，CPU 不截断多核值，缺失指标不伪装为零', () => {
  const snapshot = resourceSnapshot([
    { type: 'Tab', memory: { workingSetSize: 200 }, cpu: { percentCPUUsage: 80 } },
    { type: 'Tab', memory: { workingSetSize: 100 }, cpu: { percentCPUUsage: 60 } },
    { type: 'Browser', memory: { workingSetSize: 50 }, cpu: { percentCPUUsage: 10 } }
  ], { total: 1000000, free: 500000 });
  assert.equal(snapshot.memory, 350 * 1024); assert.equal(snapshot.cpu, 150);
  assert.equal(snapshot.rows[0].count, 2); assert.equal(snapshot.rows[0].name, '界面');
  const unavailable = resourceSnapshot([{ type: 'Unknown', memory: {}, cpu: {} }]);
  assert.equal(unavailable.memory, null); assert.equal(unavailable.cpu, null);
});

test('诊断实际验证目录写入，日志轮换且不写入原始错误正文，结果不泄露上下文', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'acodex-support-'));
  try {
    const service = createDesktopSupport({ app: { getPath: () => directory, getVersion: () => '1.0.0', isPackaged: false, getAppMetrics: () => [] }, safeStorage: { isEncryptionAvailable: () => true }, getContext: () => ({ models: 2, workspaceOpen: true, taskRunning: false, secret: 'test-secret' }) });
    const diagnostics = await service.diagnostics();
    assert.equal(diagnostics.dataWritable, true); assert.equal(diagnostics.models, 2);
    assert(!JSON.stringify(diagnostics).includes('test-secret'));
    assert(!(await fs.readdir(directory)).some(name => name.startsWith('.diagnostic-')));
    await fs.writeFile(path.join(service.directory, 'desktop.log'), 'x'.repeat(1024 * 1024 + 1));
    await service.log('ipc:sandbox:status', 'EACCES');
    assert((await fs.readFile(path.join(service.directory, 'desktop.log'), 'utf8')).includes('EACCES'));
    assert.equal((await fs.stat(path.join(service.directory, 'desktop.log.1'))).size, 1024 * 1024 + 1);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
