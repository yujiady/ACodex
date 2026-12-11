const { randomUUID } = require('node:crypto');
const { PROTOCOLS, normalizeBase, completion } = require('../provider.cjs');
const { EFFORTS, normalizeModelOptions, normalizeModelIds } = require('../model-options.cjs');

/** 注册模型连接通道：保存、快捷调整、选择、删除与连接测试。
 * @param {object} options 依赖注入项。
 * @param {Function} options.handle 通道注册函数。
 * @param {object} options.runtime 主进程运行时。
 * @return {void} 通道已注册。
 */
function registerProfileIpc({ handle, runtime }) {
  handle('profile:save', async data => {
    runtime.requireIdle('请先停止任务再修改模型配置');
    if (!data.name?.trim()) throw new Error('名称和模型 ID 不能为空');
    const existing = runtime.state.profiles.find(profile => profile.id === data.id);
    const modelIds = normalizeModelIds(data);
    // 同一供应商的多个 Model ID 共用连接信息，但各自成为可独立编辑的连接。
    const shared = {
      name: data.name.slice(0, 80),
      protocol: PROTOCOLS.includes(data.protocol) ? data.protocol : 'openai',
      baseUrl: normalizeBase(data.baseUrl),
      encryptedKey: existing?.encryptedKey || '',
      ...normalizeModelOptions(data)
    };
    if (!EFFORTS.includes(data.reasoningEffort || 'default')) throw new Error('思考强度无效');
    shared.reasoningEffort = data.reasoningEffort || 'default';
    shared.thinkingMode = data.thinkingMode === 'budget' ? 'budget' : 'adaptive';
    shared.maxTokens = Number(data.maxTokens || 32768);
    if (!Number.isInteger(shared.maxTokens) || shared.maxTokens < 2048 || shared.maxTokens > 131072) {
      throw new Error('Anthropic 输出上限需要在 2048 到 131072 之间');
    }
    if (data.clearKey) shared.encryptedKey = '';
    if (data.apiKey) shared.encryptedKey = runtime.encryptKey(data.apiKey, '系统密钥存储不可用，无法安全保存 API Key。请启用系统密钥环。');
    // 编辑保持顺序，新增不覆盖最近一次明确选择的全局模型。
    if (existing) {
      runtime.state.profiles = runtime.state.profiles.map(profile => (
        profile.id === existing.id ? { ...shared, id: existing.id, model: modelIds[0] } : profile
      ));
    } else {
      for (const model of modelIds) runtime.state.profiles.push({ ...shared, id: randomUUID(), model });
    }
    if (!runtime.state.profiles.some(profile => profile.id === runtime.state.selectedProfile)) {
      runtime.state.selectedProfile = runtime.state.profiles[0]?.id || '';
    }
    await runtime.persist();
    return runtime.publicState();
  });
  // 快捷设置只更新白名单字段，连接信息和密钥始终由主进程保留。
  handle('profile:options', async data => {
    runtime.requireIdle('请先停止任务再修改模型配置');
    const profile = runtime.state.profiles.find(item => item.id === data.id);
    if (!profile) throw new Error('模型连接不存在');
    const changes = Object.fromEntries(['reasoningEffort', 'inputTokens'].filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]]));
    const next = { ...profile, ...changes };
    if (!EFFORTS.includes(next.reasoningEffort || 'default')) throw new Error('思考强度无效');
    Object.assign(profile, changes, normalizeModelOptions(next));
    await runtime.persist();
    return runtime.publicState();
  });
  handle('profile:select', async id => {
    runtime.requireIdle('请先停止任务再切换模型');
    if (!runtime.state.profiles.some(profile => profile.id === id)) throw new Error('模型连接不存在');
    runtime.state.selectedProfile = id;
    await runtime.persist();
    return runtime.publicState();
  });
  handle('profile:delete', async id => {
    runtime.requireIdle('任务运行中');
    runtime.state.profiles = runtime.state.profiles.filter(profile => profile.id !== id);
    if (!runtime.state.profiles.some(profile => profile.id === runtime.state.selectedProfile)) {
      runtime.state.selectedProfile = runtime.state.profiles[0]?.id || '';
    }
    await runtime.persist();
    return runtime.publicState();
  });
  handle('profile:test', async data => {
    // 兼容旧客户端的 ID 请求；新客户端传入草稿，测试不修改已保存配置。
    const existing = runtime.state.profiles.find(profile => profile.id === (typeof data === 'string' ? data : data?.id));
    const profile = typeof data === 'string' ? existing : data;
    if (!profile?.model?.trim()) throw new Error('模型 ID 不能为空');
    normalizeBase(profile.baseUrl);
    if (!PROTOCOLS.includes(profile.protocol || 'openai')) throw new Error('接口协议无效');
    if (!EFFORTS.includes(profile.reasoningEffort || 'default')) throw new Error('思考强度无效');
    const maxTokens = Number(profile.maxTokens || 32768);
    if (!Number.isInteger(maxTokens) || maxTokens < 2048 || maxTokens > 131072) throw new Error('Anthropic 输出上限需要在 2048 到 131072 之间');
    // 留空沿用系统密钥；勾选清除时不得意外使用旧密钥。
    const apiKey = profile.apiKey || (!profile.clearKey && existing?.encryptedKey ? runtime.decryptKey(existing.encryptedKey) : '');
    const config = { ...profile, ...normalizeModelOptions(profile), maxTokens, apiKey };
    try {
      const result = await completion(config, [{ role: 'user', content: 'Reply only: OK' }], [], AbortSignal.timeout(30000), () => {});
      return result.content || '连接成功';
    } catch (error) {
      if (error.name === 'TimeoutError') throw new Error('连接测试超时（30 秒），请检查网络、服务地址或稍后重试');
      throw new Error(String(error.message).replaceAll(apiKey || '\0', '[REDACTED]'));
    }
  });
}

module.exports = { registerProfileIpc };
