/** 绑定模型选择器，所有修改通过主进程保存到模型本身。
 * @param {object} options 状态读取、保存回调和错误反馈。
 * @return {object} 刷新选择器和关闭弹层的方法。
 */
export function bindModelPicker({ getState, saveOptions, selectModel, configure, toast }) {
  const trigger = document.getElementById('model-trigger');
  const menu = document.getElementById('model-menu');
  const list = document.getElementById('model-picker-list');
  const card = document.getElementById('model-card');
  let hovered = '';
  let saving = false;
  let hideTimer;
  const safe = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  /** 将弹层放在模型按钮上方，并在窄窗口内保持可见。
   * @return {void} 弹层位置已更新。
   */
  function position() {
    if (!menu.matches(':popover-open')) return;
    const rect = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(12, Math.min(rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 12))}px`;
    menu.style.top = `${Math.max(12, rect.top - menu.offsetHeight - 8)}px`;
    if (card.matches(':popover-open')) {
      const row = [...list.querySelectorAll('[data-model-id]')].find(button => button.dataset.modelId === hovered);
      if (!row) return;
      const menuRect = menu.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const beside = menuRect.right + 8;
      const left = beside + card.offsetWidth < innerWidth ? beside : menuRect.left - card.offsetWidth - 8;
      card.style.left = `${Math.max(12, Math.min(left, innerWidth - card.offsetWidth - 12))}px`;
      card.style.top = `${Math.max(12, Math.min(rowRect.top, innerHeight - card.offsetHeight - 12))}px`;
    }
  }
  /** 收起悬浮卡片，释放手动弹层，列表仍可继续操作。
   * @return {void} 卡片已隐藏。
   */
  function hideCard() {
    clearTimeout(hideTimer);
    if (card.matches(':popover-open')) card.hidePopover();
    card.hidden = true;
    hovered = '';
    list.querySelectorAll('.previewed').forEach(row => row.classList.remove('previewed'));
  }
  /** 给鼠标跨过列表与卡片间距留出时间，离开整个区域后收起。
   * @return {void} 已安排收起。
   */
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideCard, 180);
  }
  /** 展示悬停模型的真实持久化选项，不改变当前使用的模型。
   * @param {string} id 待查看模型 ID。
   * @return {void} 模型卡片已刷新。
   */
  function showCard(id) {
    if (saving) return;
    clearTimeout(hideTimer);
    hovered = id;
    const p = getState().profiles.find(item => item.id === id);
    if (!p) return hideCard();
    list.querySelectorAll('[data-model-id]').forEach(row => row.classList.toggle('previewed', row.dataset.modelId === id));
    card.innerHTML = `<h3>${safe(p.name)}</h3><p class="model-card-id">${safe(p.model)}</p><span class="model-protocol">${p.protocol === 'anthropic' ? 'Anthropic Messages' : p.protocol === 'responses' ? 'OpenAI Responses' : 'OpenAI 兼容'}</span><hr>
      <label>思考强度<select id="reasoning-effort" ${p.thinkingEnabled === false ? 'disabled' : ''}>${[['default','服务默认'],['none','关闭'],['minimal','最少'],['low','低'],['medium','中'],['high','高'],['xhigh','极高'],['max','最大']].map(([value,label]) => `<option value="${value}" ${value === (p.reasoningEffort || 'default') ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      ${p.thinkingEnabled === false ? '<small>此模型已关闭思考模式</small>' : ''}
      <label>上下文窗口<input id="quick-input-tokens" type="number" min="1024" max="2097152" step="1" placeholder="服务默认" value="${p.inputTokens || ''}"></label>
      <div class="quick-token-presets">${[['','默认'],['32768','32K'],['131072','128K'],['262144','256K'],['1048576','1M']].map(([value,label]) => `<button type="button" data-context="${value}" aria-pressed="${String(p.inputTokens || '') === value}">${label}</button>`).join('')}</div>
      <p class="model-save-status" role="status">修改自动保存，与模型配置同步</p><button type="button" id="model-full-config">完整模型配置 ↗</button>`;
    card.querySelector('#reasoning-effort').onchange = event => void update({ reasoningEffort: event.target.value });
    card.querySelector('#quick-input-tokens').onchange = event => void update({ inputTokens: event.target.value });
    card.querySelectorAll('[data-context]').forEach(button => {
      button.onclick = () => void update({ inputTokens: button.dataset.context });
    });
    card.querySelector('#model-full-config').onclick = () => {
      menu.hidePopover();
      configure(id);
    };
    card.hidden = false;
    if (menu.matches(':popover-open') && !card.matches(':popover-open')) card.showPopover();
    position();
  }
  /** 保存白名单选项，失败时恢复真实配置，避免界面与磁盘不一致。
   * @param {object} changes 当前编辑字段。
   * @return {Promise<void>} 保存和双向刷新完成。
   */
  async function update(changes) {
    if (saving) return;
    saving = true;
    const id = hovered;
    card.querySelectorAll('input,select,button').forEach(control => {
      control.disabled = true;
    });
    try {
      await saveOptions({ id, ...changes });
    }
    catch (error) {
      toast(error.message);
    }
    finally {
      saving = false;
      refresh();
      if (hovered === id) showCard(id);
    }
  }
  /** 用最新状态同步按钮、模型列表及当前卡片。
   * @return {void} 选择器已刷新。
   */
  function refresh() {
    const state = getState();
    const selected = state.profiles.find(p => p.id === state.selectedProfile);
    trigger.dataset.i18nSkip = selected ? '' : 'false';
    document.getElementById('model-trigger-label').textContent = selected ? `${selected.name} · ${selected.model}` : '配置模型';
    list.innerHTML = state.profiles.map(p => `<button type="button" data-model-id="${safe(p.id)}" aria-pressed="${p.id === state.selectedProfile}"><span>◈</span><span>${safe(p.name)}<small>${safe(p.model)}</small></span><span class="model-check">${p.id === state.selectedProfile ? '✓' : ''}</span></button>`).join('');
    list.querySelectorAll('[data-model-id]').forEach(row => {
      row.onpointerenter = () => showCard(row.dataset.modelId);
      row.onpointerleave = scheduleHide;
      row.onfocus = () => showCard(row.dataset.modelId);
      row.onclick = async () => {
        if (saving) return;
        try {
          await selectModel(row.dataset.modelId);
          refresh();
        } catch (error) {
          toast(error.message);
        }
      };
    });
    if (hovered && menu.matches(':popover-open')) showCard(hovered);
  }
  trigger.onclick = () => {
    if (!getState().profiles.length) return configure('');
    if (menu.matches(':popover-open')) {
      menu.hidePopover();
      return;
    }
    hideCard();
    refresh();
    menu.showPopover();
    menu.focus({ preventScroll: true });
    position();
  };
  document.getElementById('picker-add-model').onclick = () => {
    menu.hidePopover();
    configure('');
  };
  menu.addEventListener('toggle', () => {
    trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open')));
    if (!menu.matches(':popover-open')) hideCard();
  });
  card.onpointerenter = () => clearTimeout(hideTimer);
  card.onpointerleave = scheduleHide;
  card.onfocusin = () => clearTimeout(hideTimer);
  menu.onkeydown = event => {
    if (event.key === 'Escape') hideCard();
  };
  window.addEventListener('resize', position);
  return { refresh, close: () => {
    if (menu.matches(':popover-open')) menu.hidePopover();
  } };
}
