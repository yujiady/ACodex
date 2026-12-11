const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { desktopLaunch } = require('./desktop-launch.cjs');

/** 通过真实原生菜单打开更新弹窗。
 * @param {object} desktop 测试应用。
 * @param {string} language 当前界面语言。
 * @return {Promise<void>} 菜单操作已触发。
 */
async function openMenu(desktop, language = 'zh-CN') {
  await desktop.evaluate(({ Menu, BrowserWindow }, english) => {
    const help = Menu.getApplicationMenu().items.find(item => item.label === (english ? 'Help' : '帮助'));
    help.submenu.items.find(item => item.label.toLowerCase() === (english ? 'check for updates' : '检查更新')).click(undefined, BrowserWindow.getAllWindows()[0]);
  }, language === 'en-US');
}

/** 广播递增快照，以相同 IPC 订阅验证下载过程和迟到事件。
 * @param {object} desktop 测试应用。
 * @param {object} changes 更新状态变更。
 * @return {Promise<void>} 事件已广播。
 */
async function publish(desktop, changes) {
  await desktop.evaluate(({ BrowserWindow }, next) => {
    globalThis.updateViewState = { ...globalThis.updateViewState, ...next, sequence: globalThis.updateViewState.sequence + 1 };
    BrowserWindow.getAllWindows()[0].webContents.send('app:update-event', globalThis.updateViewState);
  }, changes);
}

/** 使用隔离数据和无下载夹具验证更新弹窗，不启动安装程序。
 * @return {Promise<void>} 所有更新分支断言通过。
 * @throws {Error} 更新窗口状态或操作路由错误。
 */
async function main() {
  const root = path.resolve(__dirname, '..'); const output = path.join(root, 'test-output'); await fs.mkdir(output, { recursive: true });
  const profile = await fs.mkdtemp(path.join(output, 'update-dialog-'));
  /** @type {{executablePath?: string, args: string[]}} */
  const desktop = await electron.launch(desktopLaunch(root, { ...process.env, ACODEX_TEST_DATA: profile, ACODEX_TEST_LOCALE: 'zh-CN' }));
  let page;
  try {
    page = await desktop.firstWindow(); const errors = []; page.on('pageerror', error => errors.push(error.message));
    // 等待启动模块完成并移走旧页面，确保它不会在夹具安装后才发出后台检查。
    await page.evaluate(() => import('./app.js').then(() => undefined));
    await page.waitForFunction(() => document.querySelector('#workbench-version').textContent.includes('v'));
    await page.emulateMedia({ colorScheme: 'dark' });
    const appURL = page.url();
    await page.goto('about:blank');
    await desktop.evaluate(({ ipcMain, app, BrowserWindow }) => {
      // 启动时的真实后台检查可能仍在返回；夹具用更高序号隔离迟到的真实事件。
      globalThis.updateViewState = { phase: 'idle', sequence: 1000000, current: app.getVersion() }; globalThis.updateViewMode = 'latest'; globalThis.updateViewChecks = 0;
      for (const channel of ['app:check-updates', 'app:update-status', 'app:start-update', 'app:install-update', 'app:open-update']) ipcMain.removeHandler(channel);
      ipcMain.handle('app:update-status', () => globalThis.updateViewState);
      ipcMain.removeHandler('app:update-history');
      ipcMain.handle('app:update-history', (_event, page) => {
        globalThis.updateHistoryCalls = (globalThis.updateHistoryCalls || 0) + 1;
        if (globalThis.updateHistoryFails) throw new Error('fixture history offline');
        return { entries: [{ version: page === 1 ? app.getVersion() : '0.0.1', publishedAt: '2026-11-06T00:00:00Z', notes: '新增功能\n• 支持更新历史\n<img alt="" src="data:image/png;base64,invalid" onclick=alert(1)>', url: 'https://example.com/history' }], nextPage: page === 1 ? 2 : null };
      });
      ipcMain.handle('app:check-updates', async () => {
        globalThis.updateViewChecks++;
        const send = changes => { globalThis.updateViewState = { ...globalThis.updateViewState, ...changes, sequence: globalThis.updateViewState.sequence + 1 }; BrowserWindow.getAllWindows()[0].webContents.send('app:update-event', globalThis.updateViewState); return globalThis.updateViewState; };
        if (globalThis.updateViewMode === 'throw') throw new Error('fixture connection failed');
        send({ phase: 'checking', available: false, latest: '', notes: '', url: '', reason: '' });
        await new Promise(resolve => setTimeout(resolve, 150));
        const mode = globalThis.updateViewMode;
        return send(mode === 'latest' ? { phase: 'latest', available: false, latest: app.getVersion() } : mode === 'error' ? { phase: 'error', error: '无法连接发布源' } : mode === 'unpublished' ? { phase: 'unpublished' } : { phase: 'available', available: true, latest: '9.0.0', notes: '新增功能\n• 优化空间与任务\n• 改进稳定性\n<img alt="" src="data:image/png;base64,invalid" onclick=alert(1)>', url: 'https://example.com/update', reason: '' });
      });
      ipcMain.handle('app:open-update', (_event, url) => { globalThis.updateViewURL = url; });
      ipcMain.handle('app:install-update', () => { globalThis.updateViewInstalls = (globalThis.updateViewInstalls || 0) + 1; globalThis.updateViewState = { ...globalThis.updateViewState, phase: 'installing', sequence: globalThis.updateViewState.sequence + 1 }; return globalThis.updateViewState; });
      ipcMain.handle('app:start-update', () => {
        const installing = globalThis.updateViewState.phase === 'downloaded';
        if (installing) globalThis.updateViewInstalls = (globalThis.updateViewInstalls || 0) + 1;
        globalThis.updateViewState = { ...globalThis.updateViewState, phase: installing ? 'installing' : 'downloading', percent: 0, sequence: globalThis.updateViewState.sequence + 1 };
        return globalThis.updateViewState;
      });
    });
    await desktop.evaluate(() => { globalThis.updateViewMode = 'manual'; });
    await page.goto(appURL); await page.locator('#workbench-update').waitFor();
    assert.equal(await desktop.evaluate(() => globalThis.updateViewChecks), 1);
    assert.equal(await page.locator('#update-dialog').isVisible(), false);
    assert.equal(await page.locator('#workbench-update').innerText(), '有新版本');
    assert((await page.locator('#workbench-update').getAttribute('aria-label')).includes('9.0.0'));
    await page.locator('.brand').screenshot({ path: path.join(output, 'update-startup-badge.png') });
    await page.locator('#workbench-update').focus(); await page.keyboard.press('Enter');
    await page.locator('#update-dialog[data-phase="available"]').waitFor();
    await page.locator('#close-update').click();
    await desktop.evaluate(() => { globalThis.updateViewMode = 'latest'; });
    await page.reload(); await page.waitForFunction(() => document.querySelector('#update-dialog').dataset.phase === 'latest');
    assert.equal(await page.locator('#workbench-update').isVisible(), false);
    assert.equal(await page.locator('#update-dialog').isVisible(), false);
    await desktop.evaluate(() => { globalThis.updateViewMode = 'error'; });
    await page.reload(); await page.waitForFunction(() => document.querySelector('#update-dialog').dataset.phase === 'error');
    assert.equal(await page.locator('#workbench-update').isVisible(), false);
    assert.equal(await page.locator('#update-dialog').isVisible(), false);
    assert((await page.locator('#workbench-version').innerText()).includes('v'));
    await desktop.evaluate(() => { globalThis.updateViewMode = 'latest'; });
    await openMenu(desktop); await page.locator('#update-dialog[data-phase="latest"]').waitFor();
    assert.equal(await page.locator('#settings').getAttribute('open'), null);
    assert((await page.locator('#update-heading').innerText()).includes('已是最新版本'));
    assert.equal(await page.locator('#update-release').isVisible(), false);
    await page.locator('#update-dialog').screenshot({ path: path.join(output, 'update-dialog-latest.png') });
    await page.locator('#update-dismiss').click();
    await page.locator('#settings-button').click(); await page.locator('#tab-about').click();
    await desktop.evaluate(() => { globalThis.updateHistoryFails = true; });
    await page.locator('#view-update-history').click(); await page.locator('#update-history-retry').waitFor();
    assert((await page.locator('#update-history-status').innerText()).includes('加载失败'));
    await desktop.evaluate(() => { globalThis.updateHistoryFails = false; });
    await page.locator('#update-history-retry').click(); await page.locator('.update-history-entry').waitFor();
    assert((await page.locator('.update-history-entry h3').innerText()).includes('当前版本'));
    assert.equal(await page.locator('#update-history-list img').count(), 0);
    assert((await page.locator('.update-history-notes').innerText()).includes('<img'));
    await page.locator('#update-history-more').click(); await page.waitForFunction(() => document.querySelectorAll('.update-history-entry').length === 2);
    assert.equal(await page.locator('#update-history-more').isVisible(), false);
    await page.locator('.update-history-entry button').first().click();
    assert.equal(await desktop.evaluate(() => globalThis.updateViewURL), 'https://example.com/history');
    await page.locator('#update-history-dialog').screenshot({ path: path.join(output, 'update-history.png') });
    await page.locator('#close-update-history').click(); await page.locator('#close-settings').click();
    await page.locator('#settings-button').click(); await page.locator('#tab-about').click(); await page.locator('#check-updates').click();
    await page.locator('#update-dialog[data-phase="latest"]').waitFor(); await page.locator('#close-update').click(); assert(await page.locator('#settings').isVisible()); await page.locator('#close-settings').click();
    await desktop.evaluate(() => { globalThis.updateViewMode = 'manual'; });
    await openMenu(desktop); await page.locator('#update-dialog[data-phase="available"]').waitFor();
    assert.equal(await page.locator('#update-heading').innerText(), '发现新版本');
    assert((await page.locator('#update-notes').innerText()).includes('<img')); assert.equal(await page.locator('#update-notes img').count(), 0);
    assert.equal(await page.locator('#install-update').innerText(), '立即更新');
    assert.equal(await page.locator('#download-update').isVisible(), false);
    await publish(desktop, { notes: '新增功能\n• 优化工作空间与任务管理\n• 改进应用稳定性\n• 完善桌面菜单与诊断工具' });
    await page.waitForFunction(() => document.querySelector('#update-notes').textContent.includes('完善桌面菜单'));
    await page.locator('#update-dialog').screenshot({ path: path.join(output, 'update-dialog-available.png') });
    await page.locator('#install-update').click(); await page.locator('#update-dialog[data-phase="downloading"]').waitFor();
    await publish(desktop, { phase: 'downloading', percent: 67 }); await page.locator('#update-dialog[data-phase="downloading"]').waitFor(); assert.equal(await page.locator('#update-progress').getAttribute('value'), '67');
    await page.locator('#update-dialog').screenshot({ path: path.join(output, 'update-dialog-progress.png') });
    await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('app:update-event', { phase: 'latest', sequence: 0, current: '0.0.1' }));
    assert.equal(await page.locator('#update-dialog').getAttribute('data-phase'), 'downloading');
    const checks = await desktop.evaluate(() => globalThis.updateViewChecks);
    await page.locator('#update-dismiss').click(); await page.locator('#workbench-update').click(); assert.equal(await desktop.evaluate(() => globalThis.updateViewChecks), checks);
    await publish(desktop, { phase: 'downloaded', percent: 100, error: '模拟保存失败', visibleInstaller: true }); await page.locator('#install-update').waitFor();
    await page.locator('#update-dialog').screenshot({ path: path.join(output, 'update-dialog-ready.png') });
    await page.locator('#install-update').click(); await page.locator('#update-dialog[data-phase="installing"]').waitFor(); assert.equal(await desktop.evaluate(() => globalThis.updateViewInstalls), 1);
    assert((await page.locator('#update-status').innerText()).includes('启动安装程序'));
    assert.equal(await page.locator('#update-progress').getAttribute('value'), null);
    await page.locator('#update-dialog').screenshot({ path: path.join(output, 'update-dialog-installing.png') });
    await publish(desktop, { phase: 'error', error: '模拟安装失败', url: '' }); await page.locator('#update-retry').waitFor();
    await desktop.evaluate(() => { globalThis.updateViewMode = 'latest'; }); await page.locator('#update-retry').click(); await page.locator('#update-dialog[data-phase="latest"]').waitFor();
    await page.locator('#close-update').click(); await desktop.evaluate(() => { globalThis.updateViewMode = 'throw'; }); await openMenu(desktop); await page.locator('#update-dialog[data-phase="error"]').waitFor(); assert((await page.locator('#update-status').innerText()).includes('fixture connection failed'));
    await page.locator('#update-dialog').screenshot({ path: path.join(output, 'update-dialog-error.png') });
    await desktop.evaluate(() => { globalThis.updateViewMode = 'unpublished'; }); await page.locator('#update-retry').click(); await page.locator('#update-dialog[data-phase="unpublished"]').waitFor(); await page.locator('#close-update').click();
    await page.evaluate(() => window.acodex.invoke('language:save', 'en-US')); await page.reload(); await page.waitForFunction(() => document.documentElement.lang === 'en-US');
    await desktop.evaluate(() => { globalThis.updateViewMode = 'latest'; }); await openMenu(desktop, 'en-US'); await page.locator('#update-dialog[data-phase="latest"]').waitFor(); assert((await page.locator('#update-heading').innerText()).includes('is up to date'));
    await page.emulateMedia({ colorScheme: 'light' }); await page.locator('#update-dialog').screenshot({ path: path.join(output, 'update-dialog-light-en.png') });
    assert.deepEqual(errors, []); console.log('更新弹窗：菜单/设置入口、最新/新版本、说明安全、进度、后台下载、安装、重试、中英文与主题验收通过。');
  } catch (error) { if (page) { console.error(await page.locator('#update-dialog').innerText().catch(() => '窗口未打开')); await page.screenshot({ path: path.join(output, 'update-dialog-failure.png') }).catch(() => {}); } throw error; }
  finally { await desktop.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
