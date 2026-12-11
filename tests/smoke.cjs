const { makePdf } = require('./document-fixtures.cjs');
const { measureTaskRows } = require('./sidebar-geometry.cjs');
const { bindUpdateFixture } = require('./update-fixture.cjs');
const { desktopLaunch } = require('./desktop-launch.cjs');
const { verifyIsolatedWorkers } = require('./worker-package.cjs');
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const root = path.resolve(__dirname, '..');

/** 启动测试应用并输出每次重启的进度。
 * @param {object} options Playwright 启动配置。
 * @return {Promise<object>} 已启动的 ElectronApplication。
 * @throws {Error} 启动失败。
 */
async function launchDesktop(options) {
  console.log('[UI] 正在启动应用：' + (options.executablePath || '开发版 Electron'));
  const desktop = await electron.launch(options);
  desktop.context().setDefaultTimeout(15000);
  // 回归沿用原生对话框夹具，覆盖审批流程的主要交互。
  await desktop.evaluate(({ app, dialog }) => {
    const cache = process.getBuiltinModule('node:module').createRequire(app.getAppPath() + '/package.json').cache;
    const broker = Object.values(cache).find(module => String(module.filename || '').replaceAll('\\', '/').endsWith('/electron/approval-broker.cjs'))?.exports.approvals;
    if (!broker) throw new Error('实际加载的审批代理未找到');
    broker.request = request => dialog.showMessageBox({ title: request.title, message: request.title, detail: request.detail, buttons: ['拒绝', '允许'] });
  });
  console.log('[UI] 应用已启动，PID=' + desktop.process().pid);
  return desktop;
}

/** 展开空间并通过任务条目进入其上下文，空间标题只负责折叠。
 * @param {object} page Electron 页面。
 * @param {string} spaceId 空间 ID。
 * @param {string} taskId 需要打开的任务 ID。
 * @return {Promise<void>} 任务已打开。
 */
async function openSpaceTask(page, spaceId, taskId) {
  const header = page.locator(`[data-project="${spaceId}"]`);
  if (await header.getAttribute('aria-expanded') === 'false') await header.click();
  await page.locator(`[data-chat="${taskId}"]`).click();
  // Playwright 的 click 不等待异步 IPC；确认新侧栏选中态后才执行后续操作。
  await page.locator(`[data-chat="${taskId}"][aria-current="page"]`).waitFor();
  await page.waitForFunction(id => document.getElementById('draft-space').value === id, spaceId);
}

/** 打开指定空间的新任务页，等待 IPC、界面渲染和输入焦点全部就绪。
 * @param {object} page Electron 页面。
 * @param {string|null} spaceId 预选空间，null 表示不指定空间。
 * @return {Promise<void>} 新任务准备完成，后续断言不再读取旧空间状态。
 * @throws {Error} 空间切换失败或界面未在超时内就绪。
 */
async function startDraft(page, spaceId = null) {
  await page.locator(spaceId ? `[data-project-new="${spaceId}"]` : '#new-chat').click();
  // newChat 最后才聚焦输入框；用实际完成信号等待，避免依赖 CI 磁盘或网络速度。
  await page.waitForFunction(id => document.getElementById('draft-space').value === (id || '')
    && !document.querySelector('[data-chat][aria-current="page"]')
    && document.activeElement === document.getElementById('prompt'), spaceId);
}

/** 通过可见菜单选择草稿空间，验证实际点击入口。
 * @param {object} page Electron 页面。
 * @param {string} id 目标空间 ID。
 * @return {Promise<void>} 目标空间已选中且菜单操作完成。
 */
async function selectDraftSpace(page, id) {
  await page.locator('#workspace-trigger').click();
  await page.locator(`[data-draft-space-id="${id}"]`).click();
  await page.waitForFunction(value => document.getElementById('draft-space').value === value && !document.getElementById('workspace-trigger').disabled, id);
}

/** 使用隔离数据目录验证 UI、模型调用、权限拒绝和持久化。
 * @return {Promise<void>} 全部断言通过。
 * @throws {Error} 页面错误、行为错误或启动失败。
 */
async function main() {
  const output = path.join(root, 'test-output'); await fs.mkdir(output, { recursive: true });
  const sessionParent = await fs.mkdtemp(path.join(output, 'session-'));
  const data = path.join(sessionParent, 'profile'); await fs.mkdir(data); const project = path.join(data, 'project'); await fs.mkdir(project); await fs.writeFile(path.join(project, 'sample.txt'), 'original sample');
  require('node:child_process').execFileSync('git', ['init', '-b', 'main', project], { stdio: 'ignore' }); const modelRequests = []; const searchRequests = [];
  const draftResponse = Promise.withResolvers();
  // 仅测试夹具支持延迟，用于复现命令超过普通 UI 等待时间的 CI 场景。
  const commandDelay = Number(process.env.ACODEX_TEST_COMMAND_DELAY_SECONDS || 0);
  if (!Number.isInteger(commandDelay) || commandDelay < 0 || commandDelay > 30) throw new Error('测试命令延迟必须为 0 至 30 秒的整数');
  const commandFixture = process.platform === 'win32'
    ? `${commandDelay ? `Start-Sleep -Seconds ${commandDelay}; ` : ''}Write-Output 'ACODEX_COMMAND_OK'`
    : `${commandDelay ? `sleep ${commandDelay}; ` : ''}printf ACODEX_COMMAND_OK`;
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/broken.json') { res.writeHead(503); res.end('{}'); return; }
      res.end(JSON.stringify({ version: req.url === '/latest.json' ? require('../package.json').version : '99.0.0', notes: '界面验收更新说明', downloads: { [`${process.platform}-${process.arch}`]: 'https://example.com/acodex-installer' } })); return;
    }
    const chunks = []; for await (const chunk of req) chunks.push(chunk); const body = JSON.parse(Buffer.concat(chunks));
    if (body.messages?.[0]?.content?.startsWith('[ACODEX_TASK_TITLE]')) { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: '工作台任务验收' } }] }) + '\n\ndata: [DONE]\n\n'); return; }
    if (req.url === '/search') { searchRequests.push({ query: body.query, authorization: req.headers.authorization }); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ results: [{ title: 'ACodex Search Source', url: 'https://example.com/acodex', content: '测试搜索结果' }] })); return; }
    modelRequests.push(body);
    if (body.model === 'rejected-model') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'invalid API key' } })); return; }
    // 界面确认等待状态后再回复，避免机器调度速度导致定时延迟断言偶发失败。
    if (body.model === 'draft-model') await draftResponse.promise;
    const last = body.messages.at(-1); res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const userText = Array.isArray(last.content) ? last.content.find(p => p.type === 'text')?.text : last.content;
    const event = delta => res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
    if (last.role === 'user' && last.content === 'cancel-me') { event({ content: '正在等待' }); const timer = setTimeout(() => res.end('data: [DONE]\n\n'), 30000); res.on('close', () => clearTimeout(timer)); return; }
    if (userText === '截图联网测试') event({ tool_calls: [{ index: 0, id: 'web1', type: 'function', function: { name: 'web_search', arguments: '{"query":"来自截图查询"}' } }] });
    else if (last.role === 'tool' && last.name === 'web_search') event({ content: '结合截图与文件完成分析。[来源](https://example.com/acodex)' });
    else if (last.role === 'tool' && last.name === 'run_command' && last.content.includes('初始化超时')) event({ content: '已收到沙箱失败结果，继续处理完成。' });
    else if (last.role === 'user' && last.content === 'sandbox-timeout-test') event({ tool_calls: [{ index: 0, id: 'sandbox-timeout', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ command: commandFixture, access: 'sandbox' }) } }] });
    else if (body.tools?.some(t => t.function.name === 'read_file') && last.role === 'user' && last.content === 'command-test') event({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'run_command', arguments: JSON.stringify({ access: process.argv.includes('--sandbox-command') ? 'sandbox' : 'expanded', reason: '验证经过用户明确批准的命令路径', command: commandFixture }) } }] });
    else if (body.tools?.some(t => t.function.name === 'read_file') && last.role === 'user') event({ tool_calls: [{ index: 0, id: 'r1', type: 'function', function: { name: 'read_file', arguments: '{"path":"sample.txt"}' } }, { index: 1, id: 'w1', type: 'function', function: { name: 'write_file', arguments: '{"path":"sample.txt","content":"modified"}' } }] });
    else { event({ content: '你好，' }); event({ content: '**ACodex** 已连接。' }); }
    res.write('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 2000, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 1500 } } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let desktop;
  try {
    const env = { ...process.env, ACODEX_TEST_DATA: data, ACODEX_TEST_LOCALE: 'zh-CN' }; delete env.ELECTRON_RUN_AS_NODE;
    const launchOptions = desktopLaunch(root, env);
    // Windows 经 shell 启动时，缺失程序可能只返回笼统的 Playwright 错误；提前保留具体路径。
    if (launchOptions.executablePath) await fs.access(launchOptions.executablePath);
    if (launchOptions.executablePath) {
      console.log('[UI] 在源码目录之外验证独立工作进程依赖');
      await verifyIsolatedWorkers(launchOptions.executablePath);
    }
    desktop = await launchDesktop(launchOptions); desktop.context().setDefaultTimeout(15000); await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); });
    const page = await desktop.firstWindow(); page.setDefaultTimeout(15000); const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.locator('.welcome h1').waitFor(); await page.screenshot({ path: path.join(output, 'welcome.png') });
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
    assert.equal(await page.locator('#mode').count(), 0); assert.equal(await page.locator('#send').isDisabled(), true); await page.locator('#prompt').fill('   '); assert.equal(await page.locator('#send').isDisabled(), true); await page.locator('#prompt').fill('有内容'); assert.equal(await page.locator('#send').isEnabled(), true); await page.locator('#prompt').fill('');
    console.log('[UI] 主窗口可用，验证沙箱、更新与模型设置');
    const sandboxStatus = await page.evaluate(() => window.acodex.invoke('sandbox:status')); assert.equal(typeof sandboxStatus.ready, 'boolean'); assert(!/ENOENT|no srt-win path configured|srt-win binary not found/i.test(sandboxStatus.details || ''));
    await page.locator('#settings-button').click(); await page.locator('#tab-about').click();
    await page.locator('#app-version').filter({ hasText: require('../package.json').version }).waitFor();
    await desktop.evaluate(bindUpdateFixture);
    assert.equal(await page.locator('#update-source').count(), 0);
    assert.equal((await page.evaluate(() => window.acodex.invoke('app:info'))).source, undefined);
    // 只在测试主进程替换固定 GitHub 地址的响应，不给生产应用增加可配置的更新入口。
    await desktop.evaluate(() => {
      const originalFetch = globalThis.fetch; globalThis.updateFixture = 'new'; globalThis.updateRequests = [];
      globalThis.fetch = (input, options) => {
        if (String(input) === 'https://api.github.com/repos/yujiady/ACodex') return Promise.resolve(Response.json({ private: false }));
        if (String(input) !== 'https://api.github.com/repos/yujiady/ACodex/releases/latest') return originalFetch(input, options);
        globalThis.updateRequests.push(String(input));
        if (globalThis.updateFixture === 'broken') return Promise.resolve(new Response('{}', { status: 503 }));
        if (globalThis.updateFixture === 'empty') return Promise.resolve(new Response('{}', { status: 404 }));
        // 当前包可能是 beta；正式源返回较旧的正式版才能验证“无更新”，不能伪造 beta 正式发布。
        return Promise.resolve(Response.json({ tag_name: globalThis.updateFixture === 'latest' ? 'v0.0.0' : 'v99.0.0', body: '界面验收更新说明', html_url: 'https://github.com/yujiady/ACodex/releases/latest' }));
      };
    });
    await page.locator('#check-updates').click();
    await page.waitForFunction(async () => !['idle', 'checking'].includes((await window.acodex.invoke('app:update-status')).phase));
    const manualUpdate = await page.evaluate(() => window.acodex.invoke('app:update-status'));
    console.log('[UI] 模拟更新检查结果：' + JSON.stringify(manualUpdate));
    assert.equal(manualUpdate.phase, 'manual', JSON.stringify(manualUpdate));
    await page.locator('#update-status').filter({ hasText: '发现新版本 v99.0.0' }).waitFor(); assert.equal(await page.locator('#download-update').isVisible(), true);
    await page.screenshot({ path: path.join(output, 'acodex-updates.png') });
    await page.locator('#close-update').click();
    await desktop.evaluate(() => { globalThis.updateFixture = 'latest'; }); await page.locator('#check-updates').click();
    await page.locator('#update-status').filter({ hasText: '当前已是最新' }).waitFor(); assert.equal(await page.locator('#download-update').isVisible(), false);
    await page.locator('#close-update').click();
    await desktop.evaluate(() => { globalThis.updateFixture = 'broken'; }); await page.locator('#check-updates').click();
    await page.locator('#update-status').filter({ hasText: '更新失败' }).waitFor(); assert.equal(await page.locator('#check-updates').isEnabled(), true);
    await page.locator('#close-update').click();
    await desktop.evaluate(() => { globalThis.updateFixture = 'empty'; }); await page.locator('#check-updates').click();
    await page.locator('#update-status').filter({ hasText: '尚未发布正式版本' }).waitFor(); assert.equal(await page.locator('#download-update').isVisible(), false);
    assert.equal((await desktop.evaluate(() => globalThis.updateRequests)).length, 4);
    await page.locator('#close-update').click();
    await page.locator('#tab-model').click();
    // 新增连接允许追加多行 Model ID，删除按钮逐行生效。
    assert.equal(await page.locator('#add-model-id').isVisible(), true);
    await page.locator('#add-model-id').click(); assert.equal(await page.locator('#model-id-extras .extra-model-id').count(), 1);
    await page.locator('#model-id-extras [data-remove-model-id]').first().click(); assert.equal(await page.locator('#model-id-extras .extra-model-id').count(), 0);
    await page.locator('#profile-protocol').selectOption('anthropic');
    assert.equal(await page.locator('#profile-thinking').isVisible(), true); await page.locator('#profile-reasoning').uncheck(); assert.equal(await page.locator('#profile-thinking').isVisible(), false);
    await page.locator('#profile-reasoning').check(); await page.locator('#profile-protocol').selectOption('openai'); assert.equal(await page.locator('#profile-thinking').isVisible(), false);
    await page.locator('#profile-protocol').selectOption('responses');
    assert.match(await page.locator('#profile-url-note').textContent(), /\/responses/);
    assert.equal(await page.locator('#profile-stream-usage').isDisabled(), true);
    await page.locator('#profile-protocol').selectOption('openai');
    assert.match(await page.locator('#profile-url-note').textContent(), /\/chat\/completions/);
    assert.equal(await page.locator('#profile-stream-usage').isDisabled(), false);
    await page.locator('[data-token-target="profile-input-tokens"][data-token-value="262144"]').click(); await page.locator('[data-token-target="profile-output-tokens"][data-token-value="65536"]').click();
    await page.locator('#profile-name').fill('Local test'); await page.locator('#profile-model').fill('mock-model'); await page.locator('#profile-url').fill(`http://127.0.0.1:${server.address().port}/v1/chat/completions`); await page.locator('#profile-key').fill('forge-test-secret');
    await page.locator('#toggle-profile-key').click(); assert.equal(await page.locator('#profile-key').getAttribute('type'), 'text'); await page.locator('#toggle-profile-key').click();
    await page.locator('#profile-model').fill('draft-model'); await page.locator('#test-profile').click();
    assert.equal(await page.locator('#test-profile').isDisabled(), true); assert.equal(await page.locator('#test-profile').textContent(), '测试中…');
    draftResponse.resolve();
    await page.locator('#connection-status').filter({ hasText: '连接成功' }).waitFor();
    assert.equal(modelRequests.at(-1).model, 'draft-model');
    assert.equal((await page.evaluate(() => window.acodex.invoke('state:get'))).profiles.length, 0);
    assert.equal(await page.locator('#profile-key').inputValue(), 'forge-test-secret');
    await page.locator('#profile-model').fill('rejected-model'); await page.locator('#test-profile').click();
    await page.locator('#connection-status').filter({ hasText: '连接失败' }).waitFor();
    assert((await page.locator('#connection-status').textContent()).includes('401')); assert.equal(await page.locator('#test-profile').isEnabled(), true);
    await page.locator('#profile-model').fill('mock-model');
    await page.locator('#profile-form button[type="submit"]').click(); await page.locator('#connection-status').filter({ hasText: '配置已保存' }).waitFor();
    const publicProfile = await page.evaluate(async () => (await window.acodex.invoke('state:get')).profiles[0]); assert.equal(publicProfile.hasKey, true); assert.equal(publicProfile.encryptedKey, undefined); assert(!(await fs.readFile(path.join(data, 'state.json'), 'utf8')).includes('forge-test-secret'));
    assert.equal(publicProfile.inputTokens, 262144); assert.equal(publicProfile.outputTokens, 65536); assert.equal(modelRequests.at(-1).max_tokens, 65536);
    await page.locator('#profile-model').fill('draft-model'); await page.locator('#test-profile').click(); await page.locator('#connection-status').filter({ hasText: '连接成功' }).waitFor();
    assert.equal(modelRequests.at(-1).model, 'draft-model'); assert.equal((await page.evaluate(() => window.acodex.invoke('state:get'))).profiles[0].model, 'mock-model');
    await page.locator('#profile-model').fill('mock-model'); await page.screenshot({ path: path.join(output, 'settings.png') }); await page.locator('#close-settings').click();
    // 在两个入口来回修改，验证持久化字段一致且不损坏凭据。
    assert.equal((await page.evaluate(() => window.acodex.invoke('state:get'))).search.provider, 'bing');
    assert.equal(await page.locator('.request-menu').count(), 0);
    await page.locator('#model-trigger').click(); assert.equal(await page.locator('#model-card').isVisible(), false); await page.screenshot({ path: path.join(output, 'model-list-only.png') }); await page.locator('[data-model-id]').first().hover(); await page.locator('#model-card').waitFor({ state:'visible' });
    await page.locator('#reasoning-effort').selectOption('high'); await page.waitForFunction(() => !document.getElementById('reasoning-effort').disabled);
    await page.locator('[data-context="131072"]').click(); await page.waitForFunction(() => !document.getElementById('quick-input-tokens').disabled);
    assert.equal(await page.locator('#web-enabled').count(), 0);
    await page.screenshot({ path: path.join(output, 'model-hover-settings.png') });
    await page.locator('#model-full-config').click();
    assert.equal(await page.locator('#profile-effort').inputValue(), 'high'); assert.equal(await page.locator('#profile-input-tokens').inputValue(), '131072'); assert.equal(await page.locator('#profile-web').count(), 0);
    await page.locator('#profile-effort').selectOption('medium'); await page.locator('#profile-input-tokens').fill('262144');
    await page.locator('#profile-form button[type="submit"]').click(); await page.locator('#connection-status').filter({ hasText: '配置已保存' }).waitFor(); await page.locator('#close-settings').click();
    await page.locator('#model-trigger').click(); await page.locator('[data-model-id]').first().hover(); assert.equal(await page.locator('#reasoning-effort').inputValue(), 'medium'); assert.equal(await page.locator('#quick-input-tokens').inputValue(), '262144'); assert.equal(await page.locator('#web-enabled').count(), 0);
    await page.locator('[data-context="32768"]').click(); await page.waitForFunction(() => !document.getElementById('quick-input-tokens').disabled);
    assert.equal(await page.locator('#quick-input-tokens').inputValue(), '262144'); assert((await page.locator('#toast').textContent()).includes('输出上限'));
    const afterQuickEdit = await page.evaluate(async () => (await window.acodex.invoke('state:get')).profiles[0]); assert.equal(afterQuickEdit.hasKey, true); assert.equal(afterQuickEdit.model, 'mock-model');
    await page.locator('#model-trigger').hover(); await page.locator('#model-card').waitFor({ state:'hidden' }); await page.locator('#model-trigger').click();
    console.log('[UI] 设置验收完成，验证会话、权限与重启恢复');
    await page.locator('#prompt').fill('你好'); await page.locator('#send').click(); await page.locator('.message-content strong').filter({ hasText: 'ACodex' }).waitFor(); await page.waitForFunction(() => document.getElementById('stop').hidden);
    await desktop.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); dialog.showMessageBox = async () => ({ response: 0 }); }, project);
    await page.locator('#add-project').click(); await page.locator('#git-branch').waitFor({ state:'visible' }); assert.equal(await page.locator('#git-branch-name').textContent(), 'main'); await page.locator('.file-entry').filter({ hasText: 'sample.txt' }).waitFor(); await page.locator('.file-entry').filter({ hasText: 'sample.txt' }).click(); await page.locator('#editor').waitFor({ state: 'visible' }); assert.equal(await page.locator('#file-content').inputValue(), 'original sample'); await page.locator('#close-editor').click();
    await page.locator('#prompt').fill('请分析并修改 sample.txt'); await page.locator('#send').click(); await page.waitForFunction(() => document.querySelectorAll('.tool-result').length === 2); await page.waitForFunction(() => document.getElementById('stop').hidden);
    assert.equal(await fs.readFile(path.join(project, 'sample.txt'), 'utf8'), 'original sample'); assert((await page.locator('.tool-result').nth(1).textContent()).includes('用户取消'));
    await page.screenshot({ path: path.join(output, 'conversation.png') });
    // 仅在测试进程中批准写入临时夹具，不触碰真实项目文件。
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await page.locator('#prompt').fill('批准修改测试'); await page.locator('#send').click(); await page.waitForFunction(() => document.querySelectorAll('.tool-result').length === 4); await page.waitForFunction(() => document.getElementById('stop').hidden);
    assert.equal(await fs.readFile(path.join(project, 'sample.txt'), 'utf8'), 'modified'); const backups = await fs.readdir(path.join(data, 'backups')); assert.equal(backups.length, 1); assert.equal(JSON.parse(await fs.readFile(path.join(data, 'backups', backups[0]), 'utf8')).content, 'original sample');
    console.log('[UI] 开始命令工具验收，等待真实命令完成');
    await page.locator('#prompt').fill('command-test'); await page.locator('#send').click();
    // 命令执行层已有自己的结束/取消机制；不能用普通 UI 的 15 秒等待提前判定失败。
    // 同时等到任务结束，确保断言失败时命令已经结束，正常关闭应用不会被运行中任务阻止。
    await page.waitForFunction(() => document.querySelectorAll('.tool-result').length === 5 && document.getElementById('stop').hidden, null, { timeout: 0 });
    const commandOutput = await page.locator('.tool-result').last().locator('pre').last().textContent();
    console.log('[UI] 命令工具结果：' + commandOutput);
    const commandResult = JSON.parse(commandOutput);
    assert.equal(commandResult.code, 0, commandOutput);
    assert.equal(commandResult.timedOut, false, commandOutput);
    assert.equal(commandResult.cancelled, false, commandOutput);
    if (process.argv.includes('--sandbox-command')) assert.equal(commandResult.sandboxed, true, '必须经由真实系统沙箱执行');
    const commandRequest = modelRequests.find(request => request.messages.at(-1)?.content === 'command-test');
    assert(commandRequest.messages[0].content.includes(process.platform === 'win32' ? 'Windows PowerShell 5.1' : '/bin/sh'));
    // 在真正的审批、工具和模型循环间注入不退出的执行器，覆盖“同意后超时却不继续”的故障。
    await desktop.evaluate(({ app }) => {
      const { createRequire } = process.getBuiltinModule('node:module');
      const localRequire = createRequire(app.getAppPath() + '/package.json');
      // 开发版 Electron 会放入没有 filename 的内部缓存条目，不能将其当成项目模块。
      const main = Object.values(localRequire.cache).find(module => String(module.filename || '').replaceAll('\\', '/').endsWith('/electron/main.cjs'));
      const sandbox = main.children.find(module => String(module.filename || '').replaceAll('\\', '/').endsWith('/electron/sandbox.cjs')).exports;
      const { EventEmitter } = process.getBuiltinModule('node:events');
      globalThis.originalSandboxRequest = sandbox.sandboxRequest;
      const client = sandbox.createSandboxClient({ launchWorker: () => {
        const worker = new EventEmitter(); worker.stdout = new EventEmitter(); worker.stderr = new EventEmitter();
        worker.connected = true; worker.send = (_message, callback) => callback?.(null); worker.kill = () => {};
        return worker;
      }, killTree: () => {} });
      sandbox.sandboxRequest = (request, options) => client(request, { ...options, startupTimeoutMs: 20, cancelGraceMs: 2, killWaitMs: 2 });
      globalThis.restoreSandboxRequest = () => { sandbox.sandboxRequest = globalThis.originalSandboxRequest; };
    });
    await page.evaluate(() => { globalThis.commandProgress = []; window.acodex.onEvent(event => { if (event.type === 'tool-progress') globalThis.commandProgress.push(event.message); }); });
    await page.locator('#prompt').fill('sandbox-timeout-test'); await page.locator('#send').click();
    await page.locator('.message-content').filter({ hasText: '已收到沙箱失败结果，继续处理完成。' }).waitFor();
    await page.waitForFunction(() => document.getElementById('stop').hidden);
    assert((await page.locator('.tool-result').last().textContent()).includes('初始化超时'));
    const progress = await page.evaluate(() => globalThis.commandProgress);
    assert(progress.includes('等待终端命令授权')); assert(progress.includes('正在初始化系统沙箱'));
    await desktop.evaluate(() => globalThis.restoreSandboxRequest());
    assert.match(commandResult.output, /ACODEX_COMMAND_OK/);
    await page.locator('#prompt').fill('cancel-me'); await page.locator('#send').click(); await page.getByText('正在等待', { exact: true }).waitFor(); assert(await page.locator('#stop').isVisible()); assert(await page.locator('#send').isHidden()); await page.screenshot({ path:path.join(output,'composer-running.png') }); await page.locator('#stop').click(); await page.waitForFunction(() => document.getElementById('stop').hidden);
    assert.deepEqual(errors, []); const saved = JSON.parse(await fs.readFile(path.join(data, 'state.json'), 'utf8')); assert.equal(saved.profiles.length, 1); assert(saved.chats[0].messages.some(m => m.role === 'tool'));
    await desktop.close(); desktop = await launchDesktop(launchOptions); desktop.context().setDefaultTimeout(15000); await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }); const restored = await desktop.firstWindow(); restored.on('pageerror', error => errors.push(error.message)); await restored.locator('.message-content strong').first().waitFor(); assert((await restored.locator('#model-select').textContent()).includes('Local test'));
    const projectOneId = saved.projects[0].id; const secondFolder = path.join(data, 'second-project'); await fs.mkdir(secondFolder); await fs.writeFile(path.join(secondFolder, 'different.txt'), 'second project');
    const projectOneTaskId = saved.chats.find(c => c.projectId === projectOneId).id;
    await openSpaceTask(restored, projectOneId, projectOneTaskId); await restored.locator('#toggle-project').click(); await restored.locator('.file-entry').filter({ hasText: 'sample.txt' }).waitFor();
    await desktop.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, secondFolder);
    await restored.locator('#add-project').click(); await restored.locator('.file-entry').filter({ hasText: 'different.txt' }).waitFor(); await restored.locator('.welcome h1').waitFor(); assert.equal(await restored.locator('.message').count(), 0);
    await restored.locator('#prompt').fill('这是第二个项目的独立会话'); await restored.locator('#send').click(); await restored.locator('.message-content strong').first().waitFor(); await restored.waitForFunction(() => document.getElementById('stop').hidden);
    const secondState = await restored.evaluate(() => window.acodex.invoke('state:get')); const projectTwoId = secondState.selectedProjectId;
    assert.notEqual(projectOneId, projectTwoId); assert.equal(secondState.chats[0].projectId, projectTwoId);
    const wrongContext = await restored.evaluate(async oldChatId => { try { const state = await window.acodex.invoke('state:get'); await window.acodex.invoke('agent:start', { chatId: oldChatId, profileId: state.profiles[0].id, text: 'must reject', mode: 'agent' }); return ''; } catch (error) { return error.message; } }, saved.chats[0].id); assert(wrongContext.includes('项目不一致'));
    await restored.locator(`[data-project-settings="${projectTwoId}"]`).click(); await restored.locator('#project-name').fill('ACodex 测试项目'); assert.equal(await restored.locator('#project-default-model').count(), 0); await restored.locator('#project-form button[type="submit"]').click(); await restored.locator('#project-settings').waitFor({ state: 'hidden' });
    await restored.locator('#settings-button').click(); await restored.locator('#tab-appearance').click(); await restored.locator('[data-appearance-mode="light"]').click(); await restored.locator('#appearance-size').fill('15'); await restored.locator('#save-appearance').click(); await restored.waitForFunction(() => document.documentElement.dataset.mode === 'light'); await restored.locator('#close-settings').click(); await restored.screenshot({ path: path.join(output, 'acodex-light.png') });
    await restored.locator('#settings-button').click(); await restored.locator('#tab-appearance').click(); await restored.locator('#appearance-scope').selectOption('project'); await restored.locator('#appearance-inherit').uncheck(); await restored.locator('[data-appearance-mode="dark"]').click(); await restored.locator('#appearance-theme').selectOption('ocean'); await restored.locator('#save-appearance').click(); await restored.waitForFunction(() => document.documentElement.dataset.mode === 'dark'); await restored.screenshot({ path: path.join(output, 'acodex-appearance.png') }); await restored.locator('#close-settings').click();
    // 新增失败后继续场景也会保存工具结果；重启后应恢复全部结果，而非固定旧用例数量。
    await openSpaceTask(restored, projectOneId, projectOneTaskId); await restored.waitForFunction(() => document.documentElement.dataset.mode === 'light'); await restored.locator('.file-entry').filter({ hasText: 'sample.txt' }).waitFor(); assert.equal(await restored.locator('.tool-result').count(), saved.chats.find(chat => chat.id === projectOneTaskId).messages.filter(message => message.role === 'tool').length);
    await openSpaceTask(restored, projectTwoId, secondState.chats[0].id); await restored.waitForFunction(() => document.documentElement.dataset.mode === 'dark'); await restored.locator('.file-entry').filter({ hasText: 'different.txt' }).waitFor(); assert.equal(await restored.locator('.message.assistant .message-heading').count(), 1); await restored.screenshot({ path: path.join(output, 'acodex-projects.png') });
    const preferences = await restored.evaluate(() => window.acodex.invoke('state:get')); assert.equal(preferences.appearance.mode, 'light'); assert.equal(preferences.projects.find(p => p.id === projectTwoId).appearance.mode, 'dark'); assert.equal(preferences.projects.find(p => p.id === projectTwoId).defaultProfileId, undefined);
    await desktop.close(); desktop = await launchDesktop(launchOptions); desktop.context().setDefaultTimeout(15000); await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }); const finalPage = await desktop.firstWindow(); await finalPage.locator('.message-content strong').first().waitFor(); assert.equal(await finalPage.evaluate(() => document.documentElement.dataset.mode), 'dark'); const afterRestart = await finalPage.evaluate(() => window.acodex.invoke('state:get')); assert.equal(afterRestart.selectedProjectId, projectTwoId); assert.equal(afterRestart.workspace, null); assert.equal(afterRestart.appearance.fontSize, 15); assert.deepEqual(errors, []);
    finalPage.on('pageerror', error => errors.push(error.message));
    await finalPage.locator('#settings-button').click(); await finalPage.locator('#tab-search').click(); await finalPage.locator('#search-provider').selectOption('tavily'); await finalPage.locator('#search-url').fill(`http://127.0.0.1:${server.address().port}`); await finalPage.locator('#search-key').fill('acodex-search-secret'); await finalPage.locator('#search-form button[type="submit"]').click(); await finalPage.locator('#search-status').filter({ hasText: '配置已保存' }).waitFor(); await finalPage.locator('#test-search').click(); await finalPage.locator('#search-status').filter({ hasText: '连接成功' }).waitFor(); await finalPage.screenshot({ path: path.join(output, 'acodex-search.png') }); await finalPage.locator('#close-settings').click();
    await finalPage.locator('#general-space').click(); await finalPage.locator('#general-space.active').waitFor(); await startDraft(finalPage);
    // 关闭工具调用时也要提供搜索资料，且不能把 tools 参数发给该模型。
    await finalPage.evaluate(async () => { const state = await window.acodex.invoke('state:get'); await window.acodex.invoke('profile:save', { ...state.profiles[0], toolsEnabled: false }); });
    await finalPage.reload(); await startDraft(finalPage);
    await finalPage.locator('#prompt').fill('无工具模型联网验收'); await finalPage.locator('#send').click(); await finalPage.waitForFunction(() => document.getElementById('stop').hidden);
    const withoutTools = modelRequests.find(r => r.messages.at(-1)?.content === '无工具模型联网验收'); assert(withoutTools); assert.equal(withoutTools.tools, undefined); assert(withoutTools.messages[0].content.includes('https://example.com/acodex')); assert(searchRequests.some(r => r.query === '无工具模型联网验收'));
    await finalPage.evaluate(async () => { const state = await window.acodex.invoke('state:get'); await window.acodex.invoke('profile:save', { ...state.profiles[0], toolsEnabled: true }); });
    await finalPage.reload(); await startDraft(finalPage);
    const screenshot = path.join(data, '截图.png'); const note = path.join(data, '说明.md'); const pdf = path.join(data, '参考.pdf'); await fs.copyFile(path.join(root, 'build', 'icon.png'), screenshot); await fs.writeFile(note, '根据截图理解任务并核实来源。'); await fs.writeFile(pdf, makePdf('File recognition fixture', 80));
    await desktop.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }); }, [screenshot, note, pdf]);
    await finalPage.locator('#add-attachment').click(); await finalPage.waitForFunction(() => document.querySelectorAll('#attachment-list .attachment-chip').length === 3);
    const pastedImage = (await fs.readFile(screenshot)).toString('base64'); await finalPage.evaluate(data => { const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); const transfer = new DataTransfer(); transfer.items.add(new File([bytes], 'paste.png', { type: 'image/png' })); document.getElementById('prompt').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true })); }, pastedImage); await finalPage.waitForFunction(() => document.querySelectorAll('#attachment-list .attachment-chip').length === 4);
    await finalPage.waitForFunction(() => [...document.querySelectorAll('#attachment-list img')].every(img => img.complete && img.naturalWidth > 0));
    await finalPage.locator('#model-trigger').click(); await finalPage.locator('[data-model-id]').first().hover(); await finalPage.locator('#reasoning-effort').selectOption('high'); await finalPage.waitForFunction(() => !document.getElementById('reasoning-effort').disabled); assert.equal(await finalPage.locator('#web-enabled').count(), 0); await finalPage.locator('#model-trigger').click(); await finalPage.locator('#prompt').fill('截图联网测试'); await finalPage.screenshot({ path: path.join(output, 'acodex-multimodal.png') }); await finalPage.locator('#send').click(); await finalPage.locator('.message-content a').filter({ hasText: '来源' }).waitFor(); await finalPage.waitForFunction(() => document.getElementById('stop').hidden);
    const sent = modelRequests.find(r => Array.isArray(r.messages.at(-1)?.content) && r.messages.at(-1).content[0]?.text === '截图联网测试'); assert(sent); assert.equal(sent.reasoning_effort, 'high'); assert(sent.messages.at(-1).content.some(p => p.type === 'image_url')); assert(!sent.messages.at(-1).content.some(p => p.type === 'file')); assert(sent.messages.at(-1).content.some(p => p.type === 'text' && p.text.includes('File recognition fixture') && !p.text.includes('PAGE_80')));
    assert.equal(sent.messages.at(-1).content.filter(p => p.type === 'image_url').length, 2, '长文字PDF不能为每页重复附加图片，仅保留上传和粘贴的两张截图'); assert(sent.messages.at(-1).content.some(p => p.type === 'text' && p.text.includes('根据截图理解任务'))); assert.equal(sent.tools.length, 4); assert(sent.tools.some(tool => tool.function.name === 'search_documents')); assert(searchRequests.some(r => r.query === '来自截图查询' && r.authorization === 'Bearer acodex-search-secret'));
    const inputState = await finalPage.evaluate(() => window.acodex.invoke('state:get')); assert.equal(inputState.search.encryptedKey, undefined); assert.equal(inputState.search.hasKey, true); assert.equal(inputState.chats[0].messages[0].attachments.length, 4); assert(!(await fs.readFile(path.join(data, 'state.json'), 'utf8')).includes('acodex-search-secret')); assert.equal(inputState.chats[0].messages.at(-1).cacheUsage.hitRatio, 0.75); assert.equal(await finalPage.locator('.cache-usage').count(), 0); assert.equal(await finalPage.locator('.message.assistant .message-heading').count(), 1); await finalPage.screenshot({ path: path.join(output, 'acodex-web-answer.png') });
    await desktop.close(); desktop = await launchDesktop(launchOptions); desktop.context().setDefaultTimeout(15000); await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }); const attachmentsRestored = await desktop.firstWindow(); await attachmentsRestored.locator('.message-content a').waitFor(); await attachmentsRestored.waitForFunction(() => [...document.querySelectorAll('.message-content img')].length === 2 && [...document.querySelectorAll('.message-content img')].every(img => img.naturalWidth > 0)); assert.equal((await attachmentsRestored.evaluate(() => window.acodex.invoke('state:get'))).profiles[0].reasoningEffort, 'high'); assert.equal(await attachmentsRestored.locator('#web-enabled').count(), 0); assert.deepEqual(errors, []);
    const removedIds = inputState.chats[0].messages[0].attachments.map(a => a.id); await attachmentsRestored.evaluate(id => window.acodex.invoke('chat:delete', id), inputState.chats[0].id); for (const id of removedIds) await assert.rejects(() => fs.access(path.join(data, 'attachments', `${id}.json`))); assert.equal((await fs.readdir(path.join(data, 'attachments', 'parsed'))).length, 0);
    await attachmentsRestored.locator(`[data-project="${projectOneId}"]`).click(); await startDraft(attachmentsRestored); await selectDraftSpace(attachmentsRestored, projectOneId); await attachmentsRestored.waitForFunction(id => document.getElementById('draft-space').value === id && !document.getElementById('draft-space').disabled, projectOneId);
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); });
    await attachmentsRestored.locator('#permission-trigger').click(); await attachmentsRestored.locator('[data-permission=\"ask\"]').click();
    await attachmentsRestored.locator('#prompt').fill('询问权限验收'); await attachmentsRestored.locator('#send').click();
    await attachmentsRestored.waitForFunction(() => document.querySelectorAll('.tool-result').length === 2 && document.getElementById('stop').hidden);
    const readOnlyRequest = modelRequests.find(r => r.messages.at(-1)?.content === '询问权限验收');
    assert(readOnlyRequest.tools.some(t => t.function.name === 'write_file'));
    assert((await attachmentsRestored.locator('.tool-result').last().textContent()).includes('用户取消'));
    assert.equal(await fs.readFile(path.join(project, 'sample.txt'), 'utf8'), 'modified');
    await attachmentsRestored.reload(); await attachmentsRestored.locator('.tool-group').first().waitFor(); assert.equal(await attachmentsRestored.locator('#permission-mode').inputValue(), 'ask');
    // 通过实际应用状态构造与参考图一致的双空间、单轮对话视图，供视觉验收。
    await attachmentsRestored.evaluate(async ids => {
      const state = await window.acodex.invoke('state:get');
      await window.acodex.invoke('appearance:save', { projectId: null, appearance: { ...state.appearance, mode: 'dark', fontSize: 13 } });
      await window.acodex.invoke('project:update', { id: ids[0], name: 'multi-agent-strategy' });
      await window.acodex.invoke('project:update', { id: ids[1], name: 'cognexa' });
      for (const chat of state.chats.filter(c => !c.projectId)) await window.acodex.invoke('chat:delete', chat.id);
    }, [projectOneId, projectTwoId]);
    await attachmentsRestored.locator('#general-space').click(); await attachmentsRestored.locator('#general-space.active').waitFor(); await startDraft(attachmentsRestored);
    await attachmentsRestored.locator('#prompt').fill('你好'); await attachmentsRestored.locator('#send').click(); await attachmentsRestored.locator('.message-content strong').filter({ hasText: 'ACodex' }).waitFor(); await attachmentsRestored.waitForFunction(() => document.getElementById('stop').hidden);
    await attachmentsRestored.locator('#project-panel').evaluate(el => el.classList.add('collapsed'));
    for (const id of [projectOneId, projectTwoId]) { const button = attachmentsRestored.locator(`[data-collapse="${id}"]`); if (await button.getAttribute('aria-expanded') === 'true') await button.click(); }
    await attachmentsRestored.setViewportSize({ width: 1694, height: 990 });
    await attachmentsRestored.screenshot({ path: path.join(output, 'workbench-reference.png') });
    await attachmentsRestored.locator('#main-sidebar').screenshot({ path: path.join(output, 'workbench-sidebar-detail.png') });
    await attachmentsRestored.locator('.composer').screenshot({ path: path.join(output, 'workbench-composer-detail.png') });
    const positions = await attachmentsRestored.evaluate(() => {
      const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      return { tasks: rect('#general-space'), spaces: rect('.space-heading'), user: rect('.message.user .message-content'), assistant: rect('.message.assistant .message-content'), permissions: rect('#permission-trigger'), model: rect('#model-trigger') };
    });
    assert(positions.tasks.top < positions.spaces.top); assert(positions.user.left > positions.assistant.left); assert(positions.permissions.right < positions.model.left);
    assert.deepEqual(errors, []);
    const spaceHeader = attachmentsRestored.locator(`[data-project="${projectOneId}"]`);
    const beforeHeader = await attachmentsRestored.evaluate(() => window.acodex.invoke('state:get')); const currentTitle = await attachmentsRestored.locator('#chat-title').textContent();
    await attachmentsRestored.locator('#prompt').fill('折叠空间不能丢失的草稿');
    await spaceHeader.locator('.space-name').click(); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'true');
    await spaceHeader.locator('.ui-icon').click(); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'false');
    await spaceHeader.focus(); await spaceHeader.press('Enter'); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'true');
    assert.equal((await attachmentsRestored.evaluate(() => window.acodex.invoke('state:get'))).selectedProjectId, beforeHeader.selectedProjectId);
    assert.equal(await attachmentsRestored.locator('#chat-title').textContent(), currentTitle); assert.equal(await attachmentsRestored.locator('#prompt').inputValue(), '折叠空间不能丢失的草稿');
    const spaceGroup = spaceHeader.locator('..').locator('..'); const taskRows = spaceGroup.locator('.chat-row');
    // evaluateAll 的查询与回调之间存在协议往返，异步切换任务可能在其间替换整组节点。
    const rowGeometry = () => attachmentsRestored.evaluate(measureTaskRows, projectOneId);
    const restingRows = await rowGeometry(); assert(restingRows.every(row => row.height === 32));
    await taskRows.first().hover(); assert.deepEqual(await rowGeometry(), restingRows);
    await taskRows.first().locator('.chat-name').focus(); assert.deepEqual(await rowGeometry(), restingRows);
    const targetTask = taskRows.last().locator('.chat-name');
    const targetTaskId = await targetTask.getAttribute('data-chat');
    await targetTask.click();
    // click 完成只代表事件已派发，必须等 IPC 返回后的新侧栏确认选中，才能测量选中布局。
    await attachmentsRestored.locator(`[data-chat="${targetTaskId}"][aria-current="page"]`).waitFor();
    const selectedRows = await rowGeometry(); assert.deepEqual(selectedRows.map(({ top, height, width }) => ({ top, height, width })), restingRows.map(({ top, height, width }) => ({ top, height, width })));
    assert.equal(await taskRows.last().locator('.chat-name').getAttribute('aria-current'), 'page');
    await attachmentsRestored.mouse.move(300, 25); await spaceGroup.screenshot({ path: path.join(output, 'sidebar-task-selection.png') });
    await attachmentsRestored.locator(`[data-project-settings="${projectOneId}"]`).click(); await attachmentsRestored.locator('#project-settings').waitFor({ state: 'visible' }); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'true'); await attachmentsRestored.locator('#close-project-settings').click();
    await attachmentsRestored.locator('#chat-filter').fill('multi-agent'); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'true'); await spaceHeader.click(); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'false'); await spaceHeader.click(); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'true'); await attachmentsRestored.locator('#chat-filter').fill('');
    await startDraft(attachmentsRestored, projectOneId); assert.equal(await spaceHeader.getAttribute('aria-expanded'), 'true'); assert.equal(await attachmentsRestored.locator('#draft-space').inputValue(), projectOneId);
    const firstProfileId = (await attachmentsRestored.evaluate(() => window.acodex.invoke('state:get'))).profiles[0].id;
    await attachmentsRestored.locator('#settings-button').click(); await attachmentsRestored.locator('#add-profile').click();
    await attachmentsRestored.locator('#profile-name').fill('Secondary model'); await attachmentsRestored.locator('#profile-model').fill('mock-secondary'); await attachmentsRestored.locator('#profile-url').fill(`http://127.0.0.1:${server.address().port}/v1`);
    await attachmentsRestored.locator('#profile-form button[type="submit"]').click(); await attachmentsRestored.locator('#connection-status').filter({ hasText: '配置已保存' }).waitFor();
    const withSecond = await attachmentsRestored.evaluate(() => window.acodex.invoke('state:get')); const secondProfileId = withSecond.profiles[1].id;
    assert.equal(withSecond.selectedProfile, firstProfileId);
    await attachmentsRestored.locator('#close-settings').click(); await attachmentsRestored.locator('#model-trigger').click(); await attachmentsRestored.locator(`[data-model-id="${secondProfileId}"]`).click(); await attachmentsRestored.locator('#model-trigger').click();
    await attachmentsRestored.waitForFunction(id => document.getElementById('model-select').value === id && !document.getElementById('model-select').disabled, secondProfileId);
    await attachmentsRestored.locator('#settings-button').click(); await attachmentsRestored.locator(`[data-profile="${firstProfileId}"]`).click(); await attachmentsRestored.locator('#profile-name').fill('Primary model');
    await attachmentsRestored.locator('#profile-form button[type="submit"]').click(); await attachmentsRestored.locator('#connection-status').filter({ hasText: '配置已保存' }).waitFor(); await attachmentsRestored.locator('#close-settings').click();
    const edited = await attachmentsRestored.evaluate(() => window.acodex.invoke('state:get')); assert.equal(edited.selectedProfile, secondProfileId); assert.equal(edited.profiles[0].id, firstProfileId);
    await openSpaceTask(attachmentsRestored, projectOneId, edited.chats.find(c => c.projectId === projectOneId).id); assert.equal(await attachmentsRestored.locator('#model-select').inputValue(), secondProfileId);
    const countBeforeDraft = edited.chats.length;
    // 主动暂停一次状态写入，稳定复现 CI 上点击已完成、空间 IPC 仍未返回的窗口。
    await desktop.evaluate(({ app }) => {
      const filesystem = process.getBuiltinModule('node:fs').promises;
      const destination = process.getBuiltinModule('node:path').join(app.getPath('userData'), 'state.json.tmp');
      globalThis.draftSaveEntered = Promise.withResolvers(); globalThis.resumeDraftSave = Promise.withResolvers();
      globalThis.originalDraftWrite = filesystem.writeFile;
      filesystem.writeFile = async (...args) => {
        if (args[0] === destination) { globalThis.draftSaveEntered.resolve(); await globalThis.resumeDraftSave.promise; }
        return globalThis.originalDraftWrite(...args);
      };
    });
    const openingDraft = startDraft(attachmentsRestored);
    try {
      await desktop.evaluate(() => globalThis.draftSaveEntered.promise);
      assert.equal(await attachmentsRestored.locator('#draft-space').inputValue(), projectOneId, 'IPC 未返回时界面仍应保留原空间，不能提前断言为空');
    } finally {
      await desktop.evaluate(() => { process.getBuiltinModule('node:fs').promises.writeFile = globalThis.originalDraftWrite; globalThis.resumeDraftSave.resolve(); });
      await openingDraft;
    }
    assert.equal(await attachmentsRestored.locator('#draft-space').inputValue(), '');
    await attachmentsRestored.locator('#permission-trigger').click(); await attachmentsRestored.locator('[data-permission=\"ask\"]').click(); await attachmentsRestored.locator('#prompt').fill('待创建的任务内容');
    await selectDraftSpace(attachmentsRestored, projectTwoId); await attachmentsRestored.waitForFunction(() => !document.getElementById('draft-space').disabled);
    assert.equal(await attachmentsRestored.locator('#prompt').inputValue(), '待创建的任务内容'); assert.equal(await attachmentsRestored.locator('#permission-mode').inputValue(), 'ask');
    assert.equal(await attachmentsRestored.locator('#model-select').inputValue(), secondProfileId);
    const draftState = await attachmentsRestored.evaluate(() => window.acodex.invoke('state:get')); assert.equal(draftState.chats.length, countBeforeDraft); assert.equal(draftState.selectedProjectId, projectTwoId);
    await attachmentsRestored.locator('[data-draft-category="development"]').click(); await attachmentsRestored.locator('[data-draft-template="0"]').click(); assert((await attachmentsRestored.locator('#prompt').inputValue()).includes('代码结构'));
    await attachmentsRestored.locator('[data-draft-category="office"]').click(); await attachmentsRestored.locator('#prompt').fill('');
    await selectDraftSpace(attachmentsRestored, projectOneId); await attachmentsRestored.waitForFunction(() => !document.getElementById('draft-space').disabled); await attachmentsRestored.locator('#permission-trigger').click(); await attachmentsRestored.locator('[data-permission=\"ask\"]').click();
    await attachmentsRestored.setViewportSize({ width: 1735, height: 640 });
    await attachmentsRestored.screenshot({ path: path.join(output, 'new-task-reference.png') });
    await attachmentsRestored.locator('#draft-controls').screenshot({ path: path.join(output, 'new-task-controls-detail.png') });
    await desktop.close(); desktop = await launchDesktop(launchOptions); desktop.context().setDefaultTimeout(15000); await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }); const globalRestored = await desktop.firstWindow();
    await globalRestored.waitForFunction(id => document.getElementById('model-select').value === id, secondProfileId);
    await startDraft(globalRestored); await selectDraftSpace(globalRestored, projectOneId); await globalRestored.waitForFunction(() => !document.getElementById('draft-space').disabled);
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); }); await globalRestored.locator('#permission-trigger').click(); await globalRestored.locator('[data-permission=\"ask\"]').click(); await globalRestored.locator('#prompt').fill('新任务空间验收'); await globalRestored.locator('#send').click();
    await globalRestored.locator('.message-content strong').filter({ hasText: 'ACodex' }).waitFor(); await globalRestored.waitForFunction(() => document.getElementById('stop').hidden);
    const created = await globalRestored.evaluate(() => window.acodex.invoke('state:get')); assert.equal(created.chats.length, countBeforeDraft + 1); assert.equal(created.chats[0].projectId, projectOneId); assert.equal(created.chats[0].requestOptions.permissionMode, 'ask'); assert.equal(modelRequests.find(r => r.messages.at(-1)?.content === '新任务空间验收').model, 'mock-secondary');
    await globalRestored.evaluate(id => window.acodex.invoke('profile:delete', id), secondProfileId); await globalRestored.reload();
    await globalRestored.waitForFunction(id => document.getElementById('model-select').value === id, firstProfileId);
    assert.equal((await globalRestored.evaluate(() => window.acodex.invoke('state:get'))).selectedProfile, firstProfileId);
    // 自动批准直接保存空间文件；完全访问必须取得主进程签发的临时授权。
    await startDraft(globalRestored); await selectDraftSpace(globalRestored, projectOneId); await globalRestored.waitForFunction(() => !document.getElementById('draft-space').disabled);
    await globalRestored.locator('#permission-trigger').click(); await globalRestored.locator('[data-permission="auto"]').click();
    await desktop.evaluate(({ dialog }) => { globalThis.permissionDialogs = 0; dialog.showMessageBox = async () => { globalThis.permissionDialogs++; return { response: 0 }; }; });
    await globalRestored.locator('#prompt').fill('自动批准空间修改验收'); await globalRestored.locator('#send').click(); await globalRestored.waitForFunction(() => document.getElementById('stop').hidden);
    assert.equal(await desktop.evaluate(() => globalThis.permissionDialogs), 0);
    assert((await globalRestored.locator('.tool-result').last().textContent()).includes('已写入'));
    const forged = await globalRestored.evaluate(async () => { const state = await window.acodex.invoke('state:get'); try { await window.acodex.invoke('agent:start', { chatId: state.chats[0].id, profileId: state.selectedProfile, text: '不应执行', mode: 'agent', permissionMode: 'full', permissionGrant: 'forged' }); return ''; } catch (error) { return error.message; } });
    assert(forged.includes('授权已失效'));
    await globalRestored.locator('#permission-trigger').click(); assert.equal(await globalRestored.locator('[data-permission]').count(), 3); await globalRestored.locator('[data-permission="full"]').click(); assert.equal(await globalRestored.locator('#permission-mode').inputValue(), 'auto');
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await globalRestored.locator('#permission-trigger').click(); await globalRestored.locator('[data-permission="full"]').click(); assert.equal(await globalRestored.locator('#permission-mode').inputValue(), 'full');
    await globalRestored.locator('#permission-trigger').click(); await globalRestored.locator('[data-permission="ask"]').click(); await globalRestored.locator('#permission-trigger').click(); await globalRestored.screenshot({ path: path.join(output, 'permissions-menu.png') }); await globalRestored.locator('#permission-trigger').click();
    // 在真实会话上切换语言，确保消息、用户名称和未保存的输入不会被翻译或清空。
    console.log('[UI] 会话与权限验收完成，验证语言切换');
    const originalMessages = await globalRestored.locator('.assistant-segment').allTextContents();
    await globalRestored.locator('#prompt').fill('不要修改的中文草稿');
    await globalRestored.locator('#settings-button').click(); await globalRestored.locator('#profile-name').fill('未保存的模型名');
    await globalRestored.locator('#tab-appearance').click(); await globalRestored.locator('#interface-language').selectOption('en-US');
    await globalRestored.waitForFunction(() => document.documentElement.lang === 'en-US');
    assert.equal(await globalRestored.locator('#settings-button span').textContent(), 'Settings');
    assert.equal(await globalRestored.locator('#prompt').inputValue(), '不要修改的中文草稿');
    assert.equal(await globalRestored.locator('#profile-name').inputValue(), '未保存的模型名');
    assert.deepEqual(await globalRestored.locator('.assistant-segment').allTextContents(), originalMessages);
    await globalRestored.locator('#appearance-size').fill('18');
    const sizes = await globalRestored.locator('body, h1, h2, h3, label, small, button, input, textarea, select, .task-time, .assistant-segment p').evaluateAll(elements => [...new Set(elements.map(element => getComputedStyle(element).fontSize))]);
    assert.deepEqual(sizes, ['18px']);
    await globalRestored.screenshot({ path: path.join(output, 'settings-english.png') });
    await globalRestored.locator('#tab-model').click(); await globalRestored.screenshot({ path: path.join(output, 'models-english.png') });
    await globalRestored.locator('#tab-about').click(); await globalRestored.screenshot({ path: path.join(output, 'about-english.png') });
    await globalRestored.locator('#close-settings').click(); await globalRestored.locator('#permission-trigger').click();
    assert((await globalRestored.locator('[data-permission="ask"]').textContent()).includes('Ask every time'));
    await globalRestored.screenshot({ path: path.join(output, 'permissions-english.png') }); await globalRestored.locator('#permission-trigger').click();
    await desktop.close(); desktop = await launchDesktop(launchOptions); const englishRestored = await desktop.firstWindow();
    await englishRestored.waitForFunction(() => document.documentElement.lang === 'en-US');
    assert.equal((await englishRestored.evaluate(() => window.acodex.invoke('state:get'))).language, 'en-US');
    await englishRestored.locator('#settings-button').click(); await englishRestored.locator('#tab-appearance').click(); await englishRestored.locator('#interface-language').selectOption('zh-CN');
    await englishRestored.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.equal(await englishRestored.locator('#settings-button span').textContent(), '设置');
    // 使用全新数据验证首次安装按系统语言选择，而不是沿用开发机器的语言。
    const freshData = await fs.mkdtemp(path.join(output, 'locale-'));
    await desktop.close(); desktop = await launchDesktop({ ...launchOptions, env: { ...env, ACODEX_TEST_DATA: freshData, ACODEX_TEST_LOCALE: 'en-GB' } });
    const firstEnglish = await desktop.firstWindow(); await firstEnglish.waitForFunction(() => document.documentElement.lang === 'en-US');
    assert.equal((await firstEnglish.evaluate(() => window.acodex.invoke('state:get'))).language, 'system');
    await firstEnglish.locator('#settings-button').click(); await firstEnglish.locator('#tab-appearance').click(); assert.equal(await firstEnglish.locator('#interface-language').inputValue(), 'system');
    await firstEnglish.screenshot({ path: path.join(output, 'first-install-english.png') });
    const untranslated = await firstEnglish.evaluate(() => {
      const nodes = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT); const remaining = [];
      while (nodes.nextNode()) {
        const node = nodes.currentNode;
        if (/[\u3400-\u9fff]/u.test(node.nodeValue) && !node.parentElement.closest('option[value="zh-CN"], textarea, [data-i18n-skip]')) remaining.push(node.nodeValue.trim());
      }
      return remaining;
    });
    assert.deepEqual(untranslated, []);
    await firstEnglish.locator('#close-settings').click();
    await desktop.evaluate(({ dialog }) => { dialog.showMessageBox = async (_window, options) => { globalThis.lastDialog = options; return { response: 0 }; }; });
    await firstEnglish.locator('#permission-trigger').click(); await firstEnglish.locator('[data-permission="full"]').click();
    const englishDialog = await desktop.evaluate(() => globalThis.lastDialog);
    assert.equal(englishDialog.title, 'Enable full access'); assert.deepEqual(englishDialog.buttons, ['Cancel', 'Enable full access']);
    assert(!/[\u3400-\u9fff]/u.test(englishDialog.detail));
    console.log('[UI] 语言验收完成，验证更新下载与重启入口');
    // 在主进程替换更新器依赖，覆盖 IPC/事件/UI 全链路；绝不执行真实安装或关闭用户应用。
    await desktop.evaluate(bindUpdateFixture);
    await desktop.evaluate(() => {
      const automaticUpdates = globalThis.testAutomaticUpdates; const { EventEmitter } = process.getBuiltinModule('node:events');
      automaticUpdates.updateCapability = async () => ({ kind: { win32: 'nsis', darwin: 'mac', linux: 'appimage' }[process.platform] });
      globalThis.downloadFixture = Promise.withResolvers(); globalThis.updateChecks = 0; globalThis.installCalls = [];
      automaticUpdates.makeUpdater = () => {
        const engine = new EventEmitter(); globalThis.updateEngine = engine;
        const osName = { win32: 'win', darwin: 'mac', linux: 'linux' }[process.platform]; const extension = { win32: 'exe', darwin: 'zip', linux: 'AppImage' }[process.platform];
        engine.checkForUpdates = async () => { globalThis.updateChecks++; return { isUpdateAvailable: true, updateInfo: { version: '99.0.0', files: [{ url: `ACodex-99.0.0-${osName}-${process.arch}.${extension}`, size: 100, ...(process.platform === 'win32' ? { isAdminRightsRequired: true } : {}), sha512: Buffer.alloc(64).toString('base64') }] } }; };
        engine.downloadUpdate = () => globalThis.downloadFixture.promise;
        engine.quitAndInstall = (...args) => {globalThis.installCalls.push(args); engine.emit('error', new Error('fixture installer blocked'));};
        return engine;
      };
      const originalFetch = globalThis.fetch;
      globalThis.fetch = (input, options) => String(input) === 'https://api.github.com/repos/yujiady/ACodex/releases/latest' ? Promise.resolve(Response.json({ tag_name: 'v99.0.0', html_url: 'https://github.com/yujiady/ACodex/releases/latest' })) : originalFetch(input, options);
    });
    await firstEnglish.locator('#settings-button').click(); await firstEnglish.locator('#tab-about').click(); await firstEnglish.locator('#check-updates').click();
    await firstEnglish.locator('#update-dialog[data-phase="available"]').waitFor();
    assert.equal(await desktop.evaluate(() => globalThis.updateChecks), 0);
    await firstEnglish.locator('#install-update').click();
    await firstEnglish.locator('#update-progress').waitFor({ state: 'visible' }); assert.equal(await firstEnglish.locator('#check-updates').isDisabled(), true);
    await desktop.evaluate(() => globalThis.updateEngine.emit('download-progress', { percent: 73, transferred: 73, total: 100 }));
    await firstEnglish.locator('#update-status').filter({ hasText: 'Downloading 99.0.0: 73%' }).waitFor();
    assert.equal(await firstEnglish.locator('#update-progress').getAttribute('value'), '73'); assert.equal(await firstEnglish.locator('#install-update').isVisible(), false);
    await firstEnglish.evaluate(() => window.acodex.invoke('app:check-updates')); assert.equal(await desktop.evaluate(() => globalThis.updateChecks), 1);
    await firstEnglish.screenshot({ path: path.join(output, 'update-downloading.png') });
    // 下载校验完成后无需第二次点击，安装夹具会记录调用并报告测试错误。
    await desktop.evaluate(() => globalThis.downloadFixture.resolve(['verified-installer.exe']));
    await firstEnglish.locator('#update-status').filter({ hasText: 'fixture installer blocked' }).waitFor();
    await firstEnglish.screenshot({ path: path.join(output, 'update-ready.png') });
    // Windows 必须显示原生安装进度；其他平台继续由各自更新器自动安装。
    assert.deepEqual(await desktop.evaluate(() => globalThis.installCalls), [[process.platform !== 'win32', true]], '安装模式应为 Windows 可见安装，其他平台自动安装，完成后允许运行新版');

    // 批量新增：同一供应商的三个 Model ID 成为独立连接，编辑只影响其中一条。
    const batch = await firstEnglish.evaluate(async url => {
      const before = (await window.acodex.invoke('state:get')).profiles.length;
      const draft = { name: 'SenseNova', protocol: 'openai', baseUrl: url, model: 'model-a', models: ['model-a', 'model-b', 'model-c'], maxTokens: 32768, toolsEnabled: true, imagesEnabled: true, thinkingEnabled: true, cacheEnabled: true, streamUsage: true };
      const next = await window.acodex.invoke('profile:save', draft);
      const created = next.profiles.slice(-3);
      const edited = await window.acodex.invoke('profile:save', { ...created[1], baseUrl: url, model: 'model-b-edit', models: ['model-b-edit'], maxTokens: 32768 });
      return { before, after: next.profiles.length, models: created.map(p => p.model), ids: new Set(created.map(p => p.id)).size, editedModels: edited.profiles.slice(-3).map(p => p.model) };
    }, `http://127.0.0.1:${server.address().port}/v1`);
    assert.equal(batch.after - batch.before, 3);
    assert.equal(batch.ids, 3);
    assert.deepEqual(batch.models, ['model-a', 'model-b', 'model-c']);
    assert.deepEqual(batch.editedModels, ['model-a', 'model-b-edit', 'model-c']);

    assert.deepEqual(errors, []);
    console.log('PASS: 固定更新仓库、简化更新界面、统一字号、中英切换与重启、首次系统语言、应用内更新进度/校验/重启入口、批量新增模型及原有工作台回归。');
  } catch (error) {
    // 先记录原始错误，避免退出阶段被阻止后只剩一段没有结论的启动日志。
    console.error('[UI] 验收失败：', error);
    await fs.writeFile(path.join(output, 'ui-error.txt'), error.stack || String(error));
    const page = desktop?.windows().find(window => !window.isClosed());
    if (page) console.error('[UI] 更新界面状态：', await page.locator('#update-status').textContent().catch(() => '不可读取'));
    if (page) await page.screenshot({ path: path.join(output, 'ui-failure.png'), timeout: 5000 }).catch(() => {});
    throw error;
  } finally {
    if (desktop) await desktop.close();
    server.closeAllConnections();
    server.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
