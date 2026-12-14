const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { desktopLaunch } = require('./desktop-launch.cjs');

/** 通过原生菜单执行窗口操作，而不是直接调用界面内部函数。
 * @param {object} desktop Electron 测试应用。
 * @param {Array<string>} labels 菜单层级名称。
 * @return {Promise<void>} 原生菜单操作已触发。
 * @throws {Error} 菜单未在期限内同步到预期语言。
 */
async function clickMenu(desktop, labels) {
  await desktop.evaluate(async ({ Menu, BrowserWindow }, route) => {
    let item; let available;
    const deadline = Date.now() + 5000;
    // 原生菜单与渲染页面通过不同事件循环更新；等待真实标签，仍严格验证中英文菜单。
    while (true) {
      let menu = Menu.getApplicationMenu(); item = undefined;
      for (const label of route) {
        available = menu?.items.map(candidate => candidate.label) || [];
        item = menu?.items.find(candidate => candidate.label === label);
        if (!item) break;
        menu = item.submenu;
      }
      if (item) break;
      if (Date.now() >= deadline) throw new Error(`菜单未就绪：${route.join(' → ')}；实际标签：${JSON.stringify(available)}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    item.click(undefined, BrowserWindow.getAllWindows()[0]);
  }, labels);
}

/** 验证资源采样生命周期、诊断复制、沙箱迁移、修复入口及中英菜单。
 * @return {Promise<void>} 所有 UI 断言通过。
 * @throws {Error} 菜单路由、资源、诊断或窗口行为不符合预期。
 */
async function main() {
  const root = path.resolve(__dirname, '..'); const output = path.join(root, 'test-output');
  await fs.mkdir(output, { recursive: true }); const profile = await fs.mkdtemp(path.join(output, 'desktop-support-'));
  const desktop = await electron.launch(desktopLaunch(root, { ...process.env, ACODEX_TEST_DATA: profile, ACODEX_TEST_LOCALE: 'zh-CN' }));
  try {
    const page = await desktop.firstWindow(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    // 版本号在初始化中途就会出现，必须等整个模块完成，避免迟到的状态覆盖语言选择。
    await page.evaluate(() => import('./app.js').then(() => undefined));
    await page.waitForFunction(() => document.querySelector('#workbench-version').textContent.includes('v'));
    assert.equal(await page.evaluate(async () => (await import('./i18n.js')).currentLanguage()), 'zh-CN');
    const encryption = await desktop.evaluate(({ safeStorage }) => ({ available: safeStorage.isEncryptionAvailable(), backend: process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : '' }));
    assert.equal(encryption.available, true, '原生系统密钥存储必须可用');
    assert.notEqual(encryption.backend, 'basic_text', 'Linux CI 必须使用真实密钥环');
    if (process.platform !== 'darwin') assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible()), false);
    assert(await page.locator('#app-chrome [data-window-menu="help"]').isVisible());
    await desktop.evaluate(({ app }) => { const original = app.getAppMetrics.bind(app); app.supportSamples = 0; app.getAppMetrics = () => { app.supportSamples++; return original(); }; });
    await clickMenu(desktop, ['帮助', '资源占用']);
    await page.waitForFunction(() => document.querySelectorAll('.support-table tbody tr').length > 0);
    await page.waitForFunction(() => !document.querySelector('.support-summary').textContent.includes('采样中'));
    assert((await page.locator('.support-table').innerText()).includes('主程序'));
    await page.screenshot({ path: path.join(output, 'desktop-resources.png') });
    await page.locator('#support-copy').click();
    const clipboard = await desktop.evaluate(({ clipboard }) => clipboard.readText()); assert(JSON.parse(clipboard).rows.length > 0);
    await page.locator('#support-close').click();
    const samples = await desktop.evaluate(({ app }) => app.supportSamples);
    await page.waitForTimeout(2300); assert.equal(await desktop.evaluate(({ app }) => app.supportSamples), samples);
    await clickMenu(desktop, ['帮助', '诊断工具']);
    await page.waitForFunction(() => document.querySelector('.support-facts')?.textContent.includes('数据目录可写'));
    await page.locator('#support-copy').click();
    const diagnostic = await desktop.evaluate(({ clipboard }) => clipboard.readText()); assert(diagnostic.includes('数据目录可写: 是')); assert(!diagnostic.includes(profile));
    await page.screenshot({ path: path.join(output, 'desktop-diagnostics.png') });
    await page.locator('#support-close').click();
    await clickMenu(desktop, ['帮助', '检查沙箱']);
    await page.waitForFunction(() => !document.querySelector('#support-refresh').disabled, null, { timeout: 45000 });
    assert.equal(await page.locator('#support-title').innerText(), '检查沙箱');
    await page.screenshot({ path: path.join(output, 'desktop-sandbox.png') });
    // 仅替换安装夹具，测试绝不创建系统账户或更改网络规则。
    await desktop.evaluate(({ ipcMain, app }) => {
      ipcMain.removeHandler('sandbox:status'); ipcMain.removeHandler('sandbox:install');
      app.supportRepairs = 0;
      ipcMain.handle('sandbox:status', () => ({ ready: app.supportRepairs > 0, platform: 'win32', message: app.supportRepairs ? '修复完成' : '<test>缺少组件', details: '' }));
      ipcMain.handle('sandbox:install', () => { app.supportRepairs++; });
    });
    await page.locator('#support-refresh').click(); await page.waitForFunction(() => !document.querySelector('#support-repair').hidden);
    assert((await page.locator('.support-facts').innerText()).includes('<test>缺少组件'));
    assert.equal(await page.locator('.support-facts test').count(), 0);
    await page.locator('#support-repair').click(); await page.waitForFunction(() => document.querySelector('#support-repair').hidden);
    assert.equal(await desktop.evaluate(({ app }) => app.supportRepairs), 1);
    // Linux 的系统组件由发行版提供：只展示可复制的修复命令，不出现 Windows 的修复按钮。
    await desktop.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('sandbox:status');
      ipcMain.handle('sandbox:status', () => ({
        ready: false,
        platform: 'linux',
        message: '缺少系统依赖：bubblewrap (bwrap) not installed',
        details: '',
        remedy: {
          kind: 'packages',
          packages: ['bubblewrap', 'socat'],
          command: 'sudo apt-get update && sudo apt-get install -y bubblewrap socat',
          hint: '缺少系统组件：bubblewrap、socat。请执行下面的命令安装，然后重新检查。'
        }
      }));
    });
    await page.locator('#support-refresh').click();
    await page.waitForFunction(() => !document.querySelector('#support-remedy').hidden);
    assert.equal(await page.locator('#support-repair').isHidden(), true);
    assert((await page.locator('.support-command').innerText()).includes('apt-get install -y bubblewrap socat'));
    await page.screenshot({ path: path.join(output, 'desktop-sandbox-linux.png') });
    await page.locator('#support-remedy').click();
    assert.equal(await desktop.evaluate(({ clipboard }) => clipboard.readText()), 'sudo apt-get update && sudo apt-get install -y bubblewrap socat');
    await page.locator('#support-close').click();
    await page.locator('#permission-trigger').click(); assert.equal(await page.locator('#permission-menu [data-permission]').count(), 3); assert.equal(await page.locator('#permission-menu #sandbox-status').count(), 0);
    await page.locator('#permission-trigger').click();
    await clickMenu(desktop, [process.platform === 'darwin' ? 'ACodex' : '文件', '设置']); await page.waitForFunction(() => document.querySelector('#settings').open); await page.locator('#close-settings').click();
    await clickMenu(desktop, [process.platform === 'darwin' ? 'ACodex' : '帮助', '关于 ACodex']); await page.waitForFunction(() => document.querySelector('#about-form')?.hidden === false); await page.locator('#close-settings').click();
    await page.locator('#settings-button').click(); await page.locator('#tab-appearance').click();
    await page.locator('#interface-language').selectOption('en-US');
    await page.waitForFunction(async () => (await import('./i18n.js')).currentLanguage() === 'en-US');
    await page.locator('#interface-language').selectOption('system');
    await page.waitForFunction(async () => (await import('./i18n.js')).currentLanguage() === 'zh-CN');
    await page.locator('#interface-language').selectOption('en-US');
    await page.waitForFunction(async () => (await import('./i18n.js')).currentLanguage() === 'en-US');
    await page.reload();
    await page.evaluate(() => import('./app.js').then(() => undefined));
    await page.waitForFunction(() => document.documentElement.lang === 'en-US');
    assert.equal(await page.evaluate(async () => (await import('./i18n.js')).currentLanguage()), 'en-US');
    await clickMenu(desktop, ['Help', 'Resource Usage']); await page.waitForFunction(() => document.querySelector('.support-table'));
    assert.equal(await page.locator('#support-title').innerText(), 'Resource Usage');
    await page.screenshot({ path: path.join(output, 'desktop-resources-en.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark');
    await page.screenshot({ path: path.join(output, 'desktop-resources-dark.png') });
    assert.deepEqual(errors, []);
    console.log('桌面菜单、资源采样停止、诊断复制、沙箱检查与修复入口、中英菜单验收通过。');
  } catch (error) {
    const pages = desktop.windows();
    if (pages[0]) { console.error(await pages[0].locator('#desktop-support').innerText().catch(() => '窗口尚未就绪')); await pages[0].screenshot({ path: path.join(output, 'desktop-support-failure.png') }).catch(() => {}); }
    throw error;
  } finally { await desktop.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
