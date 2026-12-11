const { randomUUID } = require('node:crypto');
const { localTaskTitle } = require('./task-titles.cjs');
const defaultAppearance = Object.freeze({ mode: 'system', theme: 'graphite', accent: '#4785ff', background: '', foreground: '', font: 'system', fontSize: 13, density: 'comfortable' });
/** 校验外观选项，避免无效样式或任意 CSS 写入界面。
 * @param {object} input 完整外观配置。
 * @return {object} 规范化的可持久化外观配置。
 * @throws {Error} 模式、颜色、字号或字体不受支持。
 */
function normalizeAppearance(input) {
  if (!input || typeof input !== 'object') throw new Error('外观设置无效');
  const result = { ...defaultAppearance, ...input };
  for (const [key, choices] of Object.entries({ mode: ['system', 'light', 'dark'], theme: ['graphite', 'violet', 'ocean'], font: ['system', 'sans', 'mono'], density: ['comfortable', 'compact'] })) if (!choices.includes(result[key])) throw new Error(`外观选项 ${key} 无效`);
  for (const key of ['accent', 'background', 'foreground']) if (!(key !== 'accent' && result[key] === '') && !/^#[\da-f]{6}$/i.test(result[key])) throw new Error('颜色必须为六位十六进制色值');
  if (!Number.isInteger(result.fontSize) || result.fontSize < 12 || result.fontSize > 18) throw new Error('字号需要在 12 到 18 之间');
  // 仅返回白名单字段，避免历史配置中的未知属性污染界面样式。
  return Object.fromEntries(Object.keys(defaultAppearance).map(key => [key, result[key]]));
}
/** 为旧版会话补齐项目和外观字段，不删除消息或凭据。
 * @param {object} state 磁盘中的应用状态。
 * @return {object} 完成迁移的状态。
 * @throws {Error} 必需的数据结构损坏。
 */
function migrateState(state) {
  if (!state || !Array.isArray(state.profiles) || !Array.isArray(state.chats)) throw new Error('本地状态结构无效');
  state.projects ??= [];
  state.selectedProjectId ??= null;
  if (!Array.isArray(state.projects)) throw new Error('项目数据无效');
  // 模型为全局偏好；旧空间的默认模型不再参与选择，缺失时按配置顺序使用第一个。
  for (const project of state.projects) delete project.defaultProfileId;
  if (!state.profiles.some(p => p.id && p.id === state.selectedProfile)) state.selectedProfile = state.profiles[0]?.id || '';
  for (const chat of state.chats) {
    chat.projectId ??= null;
    if (!Array.isArray(chat.messages)) throw new Error('会话数据无效');
    // 历史消息补充稳定标识用于编辑和复制；旧记录没有准确时间，不能用迁移时间冒充。
    for (const message of chat.messages) message.id ||= randomUUID();
    if (!chat.titleSource) {
      chat.title = localTaskTitle(chat.messages.find(message => message.role === 'user')?.content || chat.title);
      chat.titleSource = 'local';
    }
    chat.pinned = chat.pinned === true;
    chat.archived = chat.archived === true;
  }
  // 未配置密钥的旧安装自动启用免费搜索，保留已配置的服务。
  if (!state.search || (state.search.provider === 'tavily' && !state.search.encryptedKey)) state.search = { provider: 'bing', baseUrl: 'https://www.bing.com', encryptedKey: '' };
  for (const profile of state.profiles) delete profile.webEnabled;
  for (const chat of state.chats) {
    if (chat.requestOptions) {
      delete chat.requestOptions.webEnabled;
      chat.requestOptions.permissionMode = ['auto', 'ask'].includes(chat.requestOptions.permissionMode) ? chat.requestOptions.permissionMode : 'ask';
    }
  }
  state.language = ['system', 'zh-CN', 'en-US'].includes(state.language) ? state.language : 'system';
  // 固定发行仓库后丢弃旧地址，防止历史配置覆盖安装包中的发布地址。
  delete state.updateSource;
  state.appearance = normalizeAppearance(state.appearance || defaultAppearance);
  state.schemaVersion = 4;
  return state;
}
module.exports = { defaultAppearance, normalizeAppearance, migrateState };
