const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { desktopLaunch } = require('./desktop-launch.cjs');
/** 使用隔离窗口验证布局、原生菜单路由和面板状态。
 * @return {Promise<void>} 所有断言通过并保存主题截图。
 * @throws {Error} 窗口、布局或交互不符合预期。
 */
async function main() {
  const root = path.resolve(__dirname, '..'); const output = path.join(root, 'test-output');
  await fs.mkdir(output, { recursive: true });
  const profile = await fs.mkdtemp(path.join(output, 'window-chrome-'));
  const desktop = await electron.launch(desktopLaunch(root, { ...process.env, ACODEX_TEST_DATA: profile, ACODEX_TEST_LOCALE: 'zh-CN' }));
  try {
    const page = await desktop.firstWindow(); const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.waitForFunction(() => document.querySelector('#workbench-version').textContent.includes('v'));
    if (process.platform !== 'darwin') assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible()), false);
    else await page.locator('#app-chrome.mac-chrome').waitFor();
    const sidebarButton = page.locator('#toggle-sidebar');
    assert.equal(await sidebarButton.evaluate(element => element.closest('#app-chrome') !== null), true);
    assert.equal((await sidebarButton.boundingBox()).y < 36, true);
    await sidebarButton.click(); assert.equal(await page.locator('#main-sidebar').isVisible(), false);
    assert.equal(await sidebarButton.getAttribute('aria-expanded'), 'false');
    await page.screenshot({ path: path.join(output, 'window-chrome-collapsed.png') });
    await sidebarButton.click(); assert.equal(await page.locator('#main-sidebar').isVisible(), true);
    await page.locator('#toggle-project').click();
    await page.waitForFunction(() => document.querySelector('#toggle-project').getAttribute('aria-expanded') === 'true');
    assert.equal(await page.locator('#project-panel').isVisible(), true);
    await page.locator('#toggle-project').click();
    await desktop.evaluate(({ Menu }) => {
      // 替换弹出动作以检查 renderer 实际使用的 IPC 路由；保留真实菜单项与系统角色。
      for (const id of ['file', 'edit', 'view', 'window', 'help']) Menu.getApplicationMenu().getMenuItemById(`app-menu-${id}`).submenu.popup = options => { globalThis.lastChromeMenu = { id, x: options.x, y: options.y }; options.callback(); };
    });
    for (const id of ['file', 'edit', 'view', 'window', 'help']) {
      await page.locator(`[data-window-menu="${id}"]`).click();
      assert.equal((await desktop.evaluate(() => globalThis.lastChromeMenu)).id, id);
    }
    await assert.rejects(() => page.evaluate(() => window.acodex.invoke('window:menu', { id: 'invalid' })), /无效菜单/);
    await page.mouse.move(800, 400);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: path.join(output, 'window-chrome-dark.png') });
    // macOS runner 的屏幕可小于默认窗口宽度，截图区域应跟随真实视口。
    const width = await page.evaluate(() => Math.min(1440, innerWidth));
    await page.screenshot({ path: path.join(output, 'window-chrome-top.png'), clip: { x: 0, y: 0, width, height: 180 } });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.documentElement.dataset.mode === 'light');
    await page.screenshot({ path: path.join(output, 'window-chrome-light.png') });
    assert.deepEqual(errors, []);
    console.log('PASS: 顶部菜单、侧栏折叠、右侧面板、原生菜单 IPC 与明暗主题。');
  } finally { await desktop.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
