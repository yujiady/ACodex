const { _electron: electron } = require('playwright-core');
const { desktopLaunch } = require('./desktop-launch.cjs');
const { defaultAppearance } = require('../electron/state.cjs');
const fs = require('node:fs/promises'); const path = require('node:path'); const http = require('node:http'); const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
/** 打开指定任务的三点菜单。
 * @param {object} page Electron 页面。
 * @param {string} id 任务 ID。
 * @return {Promise<void>} 菜单已打开。
 */
async function openMenu(page, id) { await page.locator(`[data-task-id="${id}"]`).hover(); await page.locator(`[data-task-menu="${id}"]`).click(); await page.locator('#task-menu').waitFor(); }
/** 在隔离数据中验证本地回退、模型标题与任务整理，不操作真实用户数据。
 * @return {Promise<void>} 全部断言和截图已完成。
 * @throws {Error} 窗口、菜单、持久化或标题生成行为不正确。
 */
async function main() {
  const output = path.join(root, 'test-output'); await fs.mkdir(output, { recursive: true });
  const data = await fs.mkdtemp(path.join(output, 'task-sidebar-')); const directory = path.join(data, 'cognexa'); await fs.mkdir(directory);
  let titleRequests = 0; const titleGate = Promise.withResolvers();
  const server = http.createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks));
    const title = body.messages[0]?.content?.startsWith('[ACODEX_TASK_TITLE]'); if (title) titleRequests++;
    if (title) {
      assert.equal(body.model, 'mock'); assert.equal(body.messages.length, 2);
      assert.equal(body.tools, undefined); assert.equal(body.max_tokens, 128);
      await titleGate.promise;
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.end('data: ' + JSON.stringify({ choices: [{ delta: { content: title ? '春天文档创作' : '文档内容已完成。' } }] }) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const now = Date.now();
  await fs.writeFile(path.join(data, 'state.json'), JSON.stringify({ profiles: [{ id: 'model', name: '本地测试', model: 'mock', protocol: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}/v1`, toolsEnabled: true }], selectedProfile: 'model', selectedProjectId: 'space', projects: [{ id: 'space', name: 'cognexa', path: directory }], appearance: { ...defaultAppearance, mode: 'dark' }, language: 'zh-CN', systemPrompt: '测试', chats: [
    { id: 'a', title: '核对 SQL 文件是否正确', titleSource: 'model', projectId: 'space', updatedAt: now - 3 * 86400000, messages: [{ role: 'user', content: '核对SQL', id: 'u-a' }, { role: 'assistant', content: '完成', id: 'a-a' }] },
    { id: 'b', title: '构建Windows安装包', titleSource: 'model', projectId: null, updatedAt: now - 10000, messages: [] },
    { id: 'c', title: '检查并优化pom.xml', titleSource: 'model', projectId: 'space', updatedAt: now - 6 * 86400000, messages: [] }
  ] }));
  let desktop;
  try {
    const env = { ...process.env, ACODEX_TEST_DATA: data, ACODEX_TEST_LOCALE: 'zh-CN' }; delete env.ELECTRON_RUN_AS_NODE;
    const launch = desktopLaunch(root, env);
    console.log('启动任务侧栏验收'); desktop = await electron.launch({ ...launch, env, timeout: 30000 });
    const page = await desktop.firstWindow(); page.setDefaultTimeout(10000); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.locator('[data-chat="a"]').waitFor();
    const formatted = timestamp => { const date = new Date(timestamp); return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };
    assert.equal(await page.locator('[data-task-id="a"] .task-time').textContent(), formatted(now - 3 * 86400000));
    assert.equal(await page.locator('[data-task-id="c"] .task-time').textContent(), formatted(now - 6 * 86400000));
    await page.locator('[data-chat="a"]').hover(); await page.locator('#task-info').waitFor();
    assert((await page.locator('#task-info').textContent()).includes('核对 SQL 文件是否正确')); assert((await page.locator('#task-info').textContent()).includes('cognexa'));
    await page.screenshot({ path: path.join(output, 'task-sidebar-info.png'), clip: { x: 0, y: 100, width: 580, height: 500 } });
    await openMenu(page, 'a'); assert.equal(await page.locator('#task-menu [role="menuitem"]').count(), 7);
    await page.screenshot({ path: path.join(output, 'task-sidebar-menu.png'), clip: { x: 0, y: 100, width: 580, height: 650 } });
    await page.locator('[data-task-action="pin"]').click();
    assert.equal((await page.evaluate(() => window.acodex.invoke('state:get'))).chats.find(chat => chat.id === 'a').pinned, true);
    await openMenu(page, 'a'); await page.locator('[data-task-action="rename"]').click(); await page.locator('#task-rename-input').fill('核对SQL正确性'); await page.locator('#task-rename-form button[type="submit"]').click();
    await page.locator('[data-chat="a"] .task-title').filter({ hasText: '核对SQL正确性' }).waitFor();
    await desktop.evaluate(({ shell }) => { globalThis.testFolders = []; shell.openPath = async folder => { globalThis.testFolders.push(folder); return ''; }; });
    await openMenu(page, 'a'); await page.locator('[data-task-action="folder"]').click();
    assert.deepEqual(await desktop.evaluate(() => globalThis.testFolders), [directory]);
    await openMenu(page, 'a');
    const childPromise = desktop.waitForEvent('window'); await page.locator('[data-task-action="window"]').click();
    const child = await childPromise; await child.locator('#chat-title').filter({ hasText: '核对SQL正确性' }).waitFor(); await child.close();
    await openMenu(page, 'a'); await page.locator('[data-task-action="archive"]').click();
    await page.locator('[data-chat="a"]').waitFor({ state: 'detached' }); await page.locator('#archived-tasks').click();
    await openMenu(page, 'a'); assert.equal(await page.locator('#task-archive-label').textContent(), '取消归档'); await page.locator('[data-task-action="archive"]').click();
    await page.locator('[data-chat="a"]').waitFor({ state: 'detached' }); await page.locator('#archived-tasks').click();
    await openMenu(page, 'a'); await page.locator('[data-task-action="batch"]').click(); await page.locator('[data-task-check="c"]').check();
    assert.equal(await page.locator('#batch-count').textContent(), '2'); await page.locator('#batch-archive').click();
    await page.locator('#task-batch-toolbar').waitFor({ state: 'hidden' }); await page.locator('#archived-tasks').click();
    await openMenu(page, 'a'); await page.locator('[data-task-action="batch"]').click(); await page.locator('#batch-select-all').click(); await page.locator('#batch-archive').click();
    await page.locator('#task-batch-toolbar').waitFor({ state: 'hidden' }); await page.locator('#archived-tasks').click();
    await openMenu(page, 'c'); page.once('dialog', dialog => dialog.accept()); await page.locator('[data-task-action="delete"]').click(); await page.locator('[data-chat="c"]').waitFor({ state: 'detached' });
    await page.locator('#new-chat').click(); await page.locator('#prompt').fill('请帮我撰写一份文档：\n\n春天'); await page.locator('#send').click();
    await page.locator('.task-title').filter({ hasText: '撰写春天文档' }).waitFor();
    await page.locator('#stop').waitFor({ state: 'hidden' });
    titleGate.resolve();
    await page.locator('.task-title').filter({ hasText: '春天文档创作' }).waitFor();
    const saved = await page.evaluate(() => window.acodex.invoke('state:get')); const generated = saved.chats.find(chat => chat.title === '春天文档创作');
    assert(generated && Array.from(generated.title).length <= 20); assert.equal(generated.titleSource, 'model'); assert.equal(titleRequests, 1);
    await page.locator('#prompt').fill('继续补充'); await page.locator('#send').click();
    await page.locator('#stop').waitFor({ state: 'hidden' });
    assert.equal(titleRequests, 1, '后续追问不得重复生成标题');
    const renamed = saved.chats.find(chat => chat.id === 'a'); assert.equal(renamed.titleSource, 'manual'); assert.equal(renamed.updatedAt, now - 3 * 86400000);
    await page.reload(); await page.locator('[data-chat="a"] .task-title').filter({ hasText: '核对SQL正确性' }).waitFor();
    await page.locator('.task-title').filter({ hasText: '春天文档创作' }).waitFor();
    assert.deepEqual(errors, []); console.log('PASS: 本地即时标题、后台模型标题不阻塞正文、后续追问不重复生成、标题落盘与重载、人工命名及任务整理。');
  } finally { titleGate.resolve(); if (desktop) await desktop.close(); server.closeAllConnections(); server.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
