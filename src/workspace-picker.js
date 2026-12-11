/** 绑定工作空间菜单及其搜索、选择和文件夹操作。
 * @param {object} options 状态读取、空间切换、文件夹选择和错误提示回调。
 * @return {object} 刷新菜单与关闭弹层的方法。
 */
export function bindWorkspacePicker({ getState, selectWorkspace, openWorkspace, toast }) {
  const trigger = document.getElementById('workspace-trigger');
  const menu = document.getElementById('workspace-menu');
  const search = document.getElementById('workspace-search');
  const list = document.getElementById('workspace-picker-list');
  let saving = false;
  /** 根据按钮位置将菜单放在上方，避免被输入框容器裁切。
   * @return {void} 弹层保持在窗口内。
   */
  function position() {
    if (!menu.matches(':popover-open')) return;
    const rect = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(12, Math.min(rect.left, innerWidth - menu.offsetWidth - 12))}px`;
    menu.style.top = `${Math.max(12, rect.top - menu.offsetHeight - 8)}px`;
  }
  /** 收起菜单并同步可访问状态。
   * @return {void} 菜单已关闭。
   */
  function close() {
    if (menu.matches(':popover-open')) menu.hidePopover();
  }
  /** 串行执行空间切换，错误可见且不保留虚假的选中状态。
   * @param {Function} action 当前用户选择的空间操作。
   * @return {Promise<void>} 操作完成，失败时显示提示。
   */
  async function choose(action) {
    if (saving) return;
    saving = true;
    close();
    trigger.disabled = true;
    try {
      await action();
    }
    catch (error) {
      toast(error.message);
    }
    finally {
      saving = false;
      trigger.disabled = false;
      refresh();
    }
  }
  /** 按搜索内容重建列表，用户的空间名称只通过 textContent 写入。
   * @return {void} 列表和当前空间文案已同步。
   */
  function refresh() {
    const state = getState();
    if (!state) return;
    const current = state.projects.find(project => project.id === state.selectedProjectId);
    const label = document.getElementById('workspace-label');
    label.dataset.i18nSkip = current ? '' : 'false';
    label.textContent = current?.name || '选择工作空间';
    list.replaceChildren();
    const keyword = search.value.trim().toLocaleLowerCase();
    const projects = state.projects.filter(project => project.name.toLocaleLowerCase().includes(keyword));
    for (const project of projects) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.draftSpaceId = project.id;
      button.setAttribute('role', 'menuitemradio');
      button.setAttribute('aria-checked', String(project.id === state.selectedProjectId));
      const icon = document.createElement('span');
      icon.className = 'control-icon folder-icon';
      icon.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.dataset.i18nSkip = '';
      name.textContent = project.name;
      button.append(icon, name);
      button.onclick = () => choose(() => selectWorkspace(project.id));
      list.append(button);
    }
    if (!projects.length) {
      const empty = document.createElement('p');
      empty.className = 'workspace-empty';
      empty.textContent = search.value ? '未找到工作空间' : '暂无工作空间';
      list.append(empty);
    }
    document.getElementById('workspace-clear').hidden = !state.selectedProjectId;
    position();
  }
  trigger.onclick = () => {
    if (menu.matches(':popover-open')) {
      close();
      return;
    }
    search.value = '';
    refresh();
    menu.showPopover();
    position();
    search.focus();
  };
  search.oninput = refresh;
  menu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));
  menu.addEventListener('keydown', event => {
    const buttons = [...menu.querySelectorAll('button:not([hidden])')];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement);
      buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    }
    if (event.key === 'Escape') {
      close();
      trigger.focus();
    }
    if (event.key === 'Enter' && event.target === search && list.querySelector('button')) {
      event.preventDefault();
      list.querySelector('button').click();
    }
  });
  document.getElementById('workspace-clear').onclick = () => choose(() => selectWorkspace(null));
  document.getElementById('workspace-create').onclick = () => choose(() => openWorkspace(true));
  document.getElementById('workspace-open').onclick = () => choose(() => openWorkspace(false));
  window.addEventListener('resize', position);
  return { refresh, close };
}
