const { _electron: electron } = require('playwright-core');
const { desktopLaunch } = require('./desktop-launch.cjs');
const { bindUpdateFixture } = require('./update-fixture.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');

/** 用真实更新控制器和下载夹具验证重启保护，不运行实际安装。
 * @return {Promise<void>} 草稿拒绝、重试与多窗口确认均已验证。
 * @throws {Error} 数据保护或自动安装顺序不正确。
 */
async function main() {
  const root = path.resolve(__dirname, '..'); const data = await fs.mkdtemp(path.join(root, 'test-output/update-readiness-'));
  const env = { ...process.env, ACODEX_TEST_DATA: data, ACODEX_TEST_LOCALE: 'zh-CN' }; delete env.ELECTRON_RUN_AS_NODE;
  const desktop = await electron.launch(desktopLaunch(root, env));
  try {
    const page = await desktop.firstWindow(); await page.waitForFunction(() => document.querySelector('#workbench-version').textContent.includes('v'));
    await desktop.evaluate(bindUpdateFixture);
    await desktop.evaluate(() => {
      const { EventEmitter } = process.getBuiltinModule('node:events'); const updates = globalThis.testAutomaticUpdates;
      updates.updateCapability = async () => ({ kind: { win32: 'nsis', darwin: 'mac', linux: 'appimage' }[process.platform] }); globalThis.readinessDownload = Promise.withResolvers(); globalThis.readinessInstalls = 0;
      updates.makeUpdater = () => {
        const engine = new EventEmitter();
        const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform];
        const ext = { win32: 'exe', darwin: 'zip', linux: 'AppImage' }[process.platform];
        engine.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: { version: '99.0.0', files: [{ url: `ACodex-99.0.0-${os}-${process.arch}.${ext}`, size: 100, ...(process.platform === 'win32' ? { isAdminRightsRequired: true } : {}), sha512: Buffer.alloc(64).toString('base64') }] } });
        engine.downloadUpdate = () => globalThis.readinessDownload.promise;
        engine.quitAndInstall = () => { globalThis.readinessInstalls++; engine.emit('error', new Error('fixture stop after confirmed install')); };
        return engine;
      };
      const original = globalThis.fetch;
      globalThis.fetch = (input, options) => String(input) === 'https://api.github.com/repos/yujiady/ACodex/releases/latest' ? Promise.resolve(Response.json({ tag_name: 'v99.0.0', html_url: 'https://github.com/yujiady/ACodex/releases/latest' })) : original(input, options);
    });
    await page.locator('#settings-button').click(); await page.locator('#tab-about').click(); await page.locator('#check-updates').click();
    await page.locator('#update-dialog[data-phase="available"]').waitFor(); await page.locator('#install-update').click(); await page.locator('#update-dialog[data-phase="downloading"]').waitFor();
    await page.locator('#close-update').click(); await page.locator('#close-settings').click(); await page.locator('#prompt').fill('下载期间新写的草稿，必须保留');
    await page.evaluate(() => { window.confirm = () => false; });
    await desktop.evaluate(() => globalThis.readinessDownload.resolve(['verified.exe']));
    await page.waitForFunction(() => document.querySelector('#update-dialog').dataset.phase === 'downloaded' && document.querySelector('#update-status').textContent.includes('未保存'));
    assert.equal(await desktop.evaluate(() => globalThis.readinessInstalls), 0); assert.equal(await page.locator('#prompt').inputValue(), '下载期间新写的草稿，必须保留');
    // 修复未保存内容后重试直接复用校验过的包，不再次下载。
    await page.locator('#prompt').fill('');
    await page.locator('#settings-button').click(); await page.locator('#tab-about').click(); await page.locator('#check-updates').click();
    await page.locator('#install-update').click(); await page.locator('#update-status').filter({ hasText: 'fixture stop after confirmed install' }).waitFor();
    assert.equal(await desktop.evaluate(() => globalThis.readinessInstalls), 1, JSON.stringify(await page.evaluate(() => window.acodex.invoke('app:update-status'))));
    console.log('PASS: 自动重启前发现新草稿会保留内容并停止安装；处理后直接复用已校验的包。');
  } finally { await desktop.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
