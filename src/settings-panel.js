import { bindAppearance } from './appearance.js';
import { byId, escape, toast, perform } from './dom.js';
import { t } from './i18n.js';

/** 设置面板：模型连接、联网搜索、外观与关于页。
 * 只负责设置对话框内的表单读写与校验，状态变更通过注入的回调交回应用层。
 * @param {object} options 依赖注入项。
 * @param {Function} options.api 主进程调用入口。
 * @param {Function} options.getState 读取当前界面状态。
 * @param {Function} options.applyState 应用主进程返回的新状态。
 * @param {Function} options.getProfileId 读取当前选中的模型连接 ID。
 * @param {Function} options.renderShell 重新渲染外壳。
 * @param {Function} options.renderUpdate 同步更新状态。
 * @return {object} 设置面板操作入口。
 */
export function createSettingsPanel({ api, getState, applyState, getProfileId, renderShell, renderUpdate }) {
  let editProfile = '';

  // 回调由导入的界面模块调用；静态检查无法追踪解构参数的跨模块引用。
  // noinspection JSUnusedGlobalSymbols
  const appearance = bindAppearance({
    getState,
    onSave: next => {
      applyState(next);
      renderShell();
    },
    toast
  });

  /** 打开设置并装入选中的配置。
   * @return {void} 无返回值。
   */
  function open() {
    load(getProfileId());
    byId('system-prompt').value = getState().systemPrompt;
    selectTab('model');
    if (!byId('settings').open) byId('settings').showModal();
    // showModal 会恢复焦点并滚动到旧控件，需要在它完成后复位首屏。
    byId('settings').querySelector('.settings-body').scrollTop = 0;
  }

  /** 切换设置分页，并恢复未保存的外观预览。
   * @param {string} tab model、search、appearance、prefs 或 about。
   * @return {void} 无返回值。
   */
  function selectTab(tab) {
    const state = getState();
    const appearanceTab = tab === 'appearance';
    const search = tab === 'search';
    for (const name of ['model', 'search', 'appearance', 'prefs', 'about']) {
      byId(name === 'model' ? 'profile-form' : `${name}-form`).hidden = name !== tab;
      byId(`tab-${name}`).classList.toggle('active', name === tab);
    }
    byId('model-list-section').hidden = tab !== 'model';
    byId('settings-heading').textContent = { model: '模型连接', appearance: '外观', search: '联网搜索', prefs: '偏好', about: '关于与更新' }[tab];
    if (tab === 'prefs') byId('system-prompt').value = state.systemPrompt;
    if (tab === 'about') void perform(loadAbout);
    if (search) {
      byId('search-provider').value = state.search.provider;
      byId('search-url').value = state.search.baseUrl;
      byId('search-key').value = '';
      byId('search-clear-key').checked = false;
      byId('search-key-note').textContent = state.search.hasKey ? '已加密保存密钥；留空保留。' : '搜索密钥与模型密钥独立，使用系统密钥存储加密。';
      syncSearchProvider();
    }
    if (appearanceTab) appearance.load();
    else appearance.restore();
    byId('settings').querySelector('.settings-body').scrollTop = 0;
  }

  /** 同步搜索表单，内置服务不要求用户填写地址或密钥。
   * @return {void} 高级搜索字段已同步。
   */
  function syncSearchProvider() {
    const builtin = ['bing', 'duckduckgo'].includes(byId('search-provider').value);
    for (const id of ['search-url', 'search-key', 'search-clear-key']) {
      byId(id).disabled = builtin;
      byId(id).closest('label').hidden = builtin;
    }
  }

  /** 根据接口协议显示专属参数，保留切换前填写的值。
   * @return {void} 参数可见性、校验状态和地址提示已同步。
   */
  function syncProfileProtocol() {
    const protocol = byId('profile-protocol').value;
    const anthropic = protocol === 'anthropic';
    const responses = protocol === 'responses';
    const thinking = byId('profile-reasoning').checked;
    for (const [id, visible] of [['profile-effort', thinking], ['profile-thinking', thinking && anthropic]]) {
      const control = byId(id);
      control.closest('label').hidden = !visible;
      // 隐藏字段仍会参与原生表单校验，必须同时禁用，避免拦住另一协议的保存和测试。
      control.disabled = !visible;
    }
    const suffix = anthropic ? '/messages' : responses ? '/responses' : '/chat/completions';
    byId('profile-url-note').textContent = byId('profile-custom-endpoint').checked
      ? '按此地址原样发送请求，请填写完整接口路径。'
      : `支持基础地址或以 ${suffix} 结尾的完整接口地址。`;
    // Responses 完成事件固定携带用量，stream_options 开关对该协议不适用。
    byId('profile-stream-usage').disabled = responses;
    byId('output-tokens-label').textContent = anthropic ? '输出上限（含思考 tokens）' : '输出上限（tokens）';
    syncTokenPresets();
  }

  /** 同步 token 快捷值选中状态，兼容手动输入和恢复默认。
   * @return {void} 快捷按钮的可访问状态已更新。
   */
  function syncTokenPresets() {
    document.querySelectorAll('[data-token-target]').forEach(button => {
      button.setAttribute('aria-pressed', String(byId(button.dataset.tokenTarget).value === button.dataset.tokenValue));
    });
  }

  /** 装入当前运行版本及系统架构。
   * @return {Promise<void>} 版本信息已显示。
   */
  async function loadAbout() {
    const info = await api('app:info');
    byId('app-version').textContent = `v${info.version}`;
    const platform = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[info.platform] || info.platform;
    byId('app-platform').textContent = `${platform} · ${info.arch}`;
    renderUpdate(await api('app:update-status'));
  }

  /** 追加一行可选的模型 ID，仅新增连接时展示。
   * @param {string} [value] 初始模型 ID。
   * @return {HTMLInputElement} 新增行的输入框。
   */
  function addModelIdRow(value = '') {
    const row = document.createElement('div');
    row.className = 'model-id-row';
    const input = document.createElement('input');
    input.className = 'extra-model-id';
    input.type = 'text';
    input.maxLength = 160;
    input.value = value;
    input.placeholder = t('例如 qwen3:8b');
    input.setAttribute('aria-label', t('模型名称 / ID'));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.removeModelId = '';
    remove.textContent = '✕';
    remove.title = t('移除 Model ID');
    remove.setAttribute('aria-label', t('移除 Model ID'));
    row.append(input, remove);
    byId('model-id-extras').append(row);
    return input;
  }

  /** 取第一个有内容的候选值，缺省时回落到默认值。
   * 与 `||` 的区别是保留 0 这类合法值，只有空字符串和空值才跳过。
   * @param {...unknown} values 候选值。
   * @return {unknown} 首个非空值，全为空时返回空字符串。
   */
  function firstFilled(...values) {
    const found = values.find(value => value !== undefined && value !== null && value !== '');
    return found === undefined ? '' : found;
  }

  /** 把连接元数据装入表单控件。
   * @param {object} [profile] 连接配置，未提供表示新增。
   * @return {void} 表单值已填充。
   */
  function fillProfileInputs(profile) {
    /** 读取字段，缺省或空字符串时回落到默认值。 */
    const read = (key, fallback) => firstFilled(profile?.[key], fallback);
    /** 只有显式关闭才算关闭，缺省视为开启。 */
    const enabled = key => profile?.[key] !== false;
    const values = {
      'profile-name': read('name'),
      'profile-model': read('model'),
      'profile-url': read('baseUrl'),
      'profile-protocol': read('protocol', 'openai'),
      'profile-effort': read('reasoningEffort', 'default'),
      'profile-thinking': read('thinkingMode', 'adaptive'),
      'profile-pdf-mode': 'local',
      'profile-input-tokens': read('inputTokens')
    };
    for (const [id, value] of Object.entries(values)) byId(id).value = value;
    const checks = {
      'clear-key': false,
      'profile-tools': enabled('toolsEnabled'),
      'profile-images': enabled('imagesEnabled'),
      'profile-reasoning': enabled('thinkingEnabled'),
      'profile-cache': enabled('cacheEnabled'),
      'profile-stream-usage': enabled('streamUsage'),
      'profile-custom-endpoint': profile?.customEndpoint === true
    };
    for (const [id, checked] of Object.entries(checks)) byId(id).checked = checked;
    // 输出上限沿用旧值优先语义：显式保存过就照原样回填，否则按协议取上限。
    const saved = profile?.outputTokens;
    const fallback = profile?.protocol === 'anthropic' ? profile?.maxTokens || '' : '';
    byId('profile-output-tokens').value = saved ?? fallback;
  }

  /** 将连接元数据装入表单，密钥始终不会回填。
   * @param {string} [id] 连接 ID，空字符串表示新增。
   * @return {void} 无返回值。
   */
  function load(id = '') {
    const state = getState();
    const profile = state.profiles.find(item => item.id === id);
    editProfile = profile?.id || '';
    byId('profile-heading').textContent = profile ? '编辑模型连接' : '添加模型连接';
    fillProfileInputs(profile);
    byId('profile-key').value = '';
    byId('profile-key').type = 'password';
    byId('toggle-profile-key').textContent = '显示';
    byId('toggle-profile-key').setAttribute('aria-label', '显示 API Key');
    byId('toggle-profile-key').setAttribute('aria-pressed', 'false');
    // 编辑已保存的连接时只保留单行，批量新增的行不会带进编辑表单。
    byId('model-id-extras').replaceChildren();
    byId('add-model-id').hidden = Boolean(profile);
    byId('model-id-note').textContent = t(profile
      ? '编辑仅影响当前这一条模型配置；如需添加其它模型，请点击「添加模型」。'
      : '可一次为同一供应商添加多个模型，保存后各自成为独立配置。');
    syncProfileProtocol();
    byId('key-note').textContent = profile?.hasKey ? '已安全保存密钥。留空保留原密钥，输入新值可替换。' : '本机 Ollama 可不填写密钥。';
    byId('delete-profile').hidden = !profile;
    byId('connection-status').textContent = '';
    // 每条连接同时显示连接名称与模型 ID，并提供悬停可见的快捷删除入口。
    byId('profile-list').innerHTML = state.profiles.map(item => `<div class="profile-item${item.id === editProfile ? ' profile-selected' : ''}"><button type="button" class="profile-open" data-profile="${item.id}" title="${escape(item.name)} · ${escape(item.model)}"><span class="profile-item-name">${escape(item.name)}</span><span class="profile-item-model">${escape(item.model)}</span></button><button type="button" class="profile-remove" data-profile-delete="${item.id}" title="${t('删除连接')}" aria-label="${t('删除连接')} ${escape(item.name)}">✕</button></div>`).join('');
    // 更换或新增连接时回到快捷入口，避免沿用上一份长表单的滚动位置。
    byId('settings').querySelector('.settings-body').scrollTop = 0;
  }

  /** 读取当前模型表单，供保存和临时连接测试共用。
   * @return {object} 包含未保存修改的连接配置。
   */
  function readProfileForm() {
    const protocol = byId('profile-protocol').value;
    // 专属参数仅随对应协议提交，隐藏字段中的草稿不应影响其他协议。
    const protocolOptions = protocol === 'anthropic' ? { thinkingMode: byId('profile-thinking').value } : {};
    const model = byId('profile-model').value.trim();
    const extras = [...byId('model-id-extras').querySelectorAll('.extra-model-id')].map(input => input.value.trim());
    return {
      id: editProfile,
      name: byId('profile-name').value.trim(),
      protocol,
      models: editProfile ? [model] : [model, ...extras],
      model,
      baseUrl: byId('profile-url').value.trim(),
      apiKey: byId('profile-key').value.trim(),
      clearKey: byId('clear-key').checked,
      reasoningEffort: byId('profile-reasoning').checked ? byId('profile-effort').value : 'default',
      toolsEnabled: byId('profile-tools').checked,
      imagesEnabled: byId('profile-images').checked,
      thinkingEnabled: byId('profile-reasoning').checked,
      cacheEnabled: byId('profile-cache').checked,
      streamUsage: byId('profile-stream-usage').checked,
      pdfMode: byId('profile-pdf-mode').value,
      customEndpoint: byId('profile-custom-endpoint').checked,
      inputTokens: byId('profile-input-tokens').value,
      outputTokens: byId('profile-output-tokens').value,
      ...protocolOptions
    };
  }

  /** 从表单保存模型连接。
   * @return {Promise<void>} 配置持久化完成。
   */
  async function saveProfile() {
    const input = readProfileForm();
    const previousIds = getState().profiles.map(profile => profile.id);
    const next = await api('profile:save', input);
    applyState(next);
    renderShell();
    load(input.id || next.profiles.find(profile => !previousIds.includes(profile.id))?.id);
    byId('connection-status').textContent = '配置已保存。可以测试连接或直接开始对话。';
  }

  /** 表单中的连接被其他入口修改后重新装入，避免显示过期字段。
   * @param {string} id 被修改的连接 ID。
   * @return {void} 无返回值。
   */
  function refreshIfEditing(id) {
    if (byId('settings').open && editProfile === id) load(id);
  }

  /** 用预设模板填充新增连接表单。
   * @param {string} preset 预设标识。
   * @return {void} 无返回值。
   */
  function applyPreset(preset) {
    const presets = {
      deepseek: ['DeepSeek', 'https://api.deepseek.com', 'deepseek-flash', 'openai'],
      ollama: ['Ollama 本地', 'http://127.0.0.1:11434/v1', 'qwen3:8b', 'openai'],
      anthropic: ['Anthropic', 'https://api.anthropic.com/v1', '', 'anthropic'],
      openai: ['OpenAI', 'https://api.openai.com/v1', '', 'openai'],
      'openai-responses': ['OpenAI Responses', 'https://api.openai.com/v1', '', 'responses']
    };
    const [name, url, model, protocol] = presets[preset];
    load();
    byId('profile-name').value = name;
    byId('profile-url').value = url;
    byId('profile-model').value = model;
    byId('profile-protocol').value = protocol;
    syncProfileProtocol();
  }

  return {
    appearance,
    /** 当前表单对应的连接 ID，空字符串表示新增。
     * @return {string} 正在编辑的连接 ID。
     */
    currentProfileId: () => editProfile,
    open,
    selectTab,
    syncSearchProvider,
    syncProfileProtocol,
    syncTokenPresets,
    loadAbout,
    addModelIdRow,
    load,
    readProfileForm,
    saveProfile,
    refreshIfEditing,
    applyPreset
  };
}
