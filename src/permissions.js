/** 绑定权限菜单，完全访问需主进程签发临时授权。
 * @param {object} options 桌面调用与错误提示。
 * @return {object} 同步菜单和读取授权的方法。
 */
export function bindPermissions({ api, toast }) {
  const select = document.getElementById('permission-mode');
  const trigger = document.getElementById('permission-trigger');
  const menu = document.getElementById('permission-menu');
  let grant = '';
  let confirmed = 'ask';
  const labels = { ask: '每次询问', auto: '自动批准', full: '完全访问' };
  /** 同步按钮文字与选中状态，不从历史记录恢复完全访问授权。
   * @return {void} 菜单已同步。
   */
  function sync() {
    if (!labels[select.value] || (select.value === 'full' && !grant)) select.value = 'ask';
    confirmed = select.value;
    document.getElementById('permission-trigger-label').textContent = labels[select.value];
    trigger.classList.toggle('full-access', select.value === 'full');
    menu.querySelectorAll('[data-permission]').forEach(button => button.setAttribute('aria-checked', String(button.dataset.permission === select.value)));
  }
  select.onchange = async () => {
    const next = select.value;
    select.disabled = true;
    trigger.disabled = true;
    try {
      if (next === 'full') {
        grant = await api('permission:full');
        if (!grant) select.value = confirmed;
      }
    }
    catch (error) {
      select.value = confirmed;
      toast(error.message);
    }
    finally {
      select.disabled = false;
      trigger.disabled = false;
      sync();
    }
  };
  menu.querySelectorAll('[data-permission]').forEach(button => {
    button.onclick = async () => {
      select.value = button.dataset.permission;
      await select.onchange();
      menu.hidePopover();
    };
  });
  trigger.onclick = () => {
    if (menu.matches(':popover-open')) {
      menu.hidePopover();
      return;
    }
    menu.showPopover();
    const rect = trigger.getBoundingClientRect();
    menu.style.left = `${Math.max(12, Math.min(rect.left, innerWidth - menu.offsetWidth - 12))}px`;
    menu.style.top = `${Math.max(12, rect.top - menu.offsetHeight - 8)}px`;
  };
  menu.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open'))));
  sync();
  return { sync, grant: () => grant, close: () => {
    if (menu.matches(':popover-open')) menu.hidePopover();
  } };
}
