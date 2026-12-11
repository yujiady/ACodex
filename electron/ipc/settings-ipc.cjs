const { normalizeBase } = require('../provider.cjs');
const { normalizeAppearance } = require('../state.cjs');
const { searchWeb } = require('../web.cjs');

/** 注册设置类通道：界面语言、外观、系统提示词与联网搜索配置。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @param {Function} options.refreshMenu 刷新原生菜单语言。
 * @return {void} 通道已注册。
 */
function registerSettingsIpc({ handle, runtime, refreshMenu }) {
  handle('language:save', async language => {
    if (!['system', 'zh-CN', 'en-US'].includes(language)) throw new Error('不支持的界面语言');
    runtime.state.language = language;
    await runtime.persist();
    refreshMenu();
    return runtime.publicState();
  });
  handle('settings:save', async data => {
    runtime.requireIdle('任务运行中');
    runtime.state.systemPrompt = String(data.systemPrompt).slice(0, 12000);
    await runtime.persist();
    return runtime.publicState();
  });
  handle('appearance:save', async data => {
    const appearance = data.inherit ? null : normalizeAppearance(data.appearance);
    if (data.projectId) {
      const project = runtime.state.projects.find(item => item.id === data.projectId);
      if (!project) throw new Error('项目不存在');
      project.appearance = appearance;
    } else {
      if (!appearance) throw new Error('全局外观不能继承');
      runtime.state.appearance = appearance;
    }
    await runtime.persist();
    return runtime.publicState();
  });
  handle('search:save', async data => {
    runtime.requireIdle('请先停止任务再修改搜索配置');
    if (!['bing', 'duckduckgo', 'tavily', 'searxng'].includes(data.provider)) throw new Error('不支持的搜索服务');
    const builtin = data.provider === 'bing' ? 'https://www.bing.com' : data.provider === 'duckduckgo' ? 'https://html.duckduckgo.com' : normalizeBase(data.baseUrl);
    const search = { provider: data.provider, baseUrl: builtin, encryptedKey: data.clearKey ? '' : runtime.state.search.encryptedKey || '' };
    if (data.apiKey) search.encryptedKey = runtime.encryptKey(data.apiKey);
    runtime.state.search = search;
    await runtime.persist();
    return runtime.publicState();
  });
  handle('search:test', async () => searchWeb({ ...runtime.state.search, apiKey: runtime.decryptKey(runtime.state.search.encryptedKey) }, 'ACodex connection test', AbortSignal.timeout(20000)));
}

module.exports = { registerSettingsIpc };
