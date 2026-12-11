const $ = id => document.getElementById(id);
const systemMode = matchMedia('(prefers-color-scheme: dark)');
let applied;
/** 将外观选项应用于 CSS 变量，无需重启应用。
 * @param {object} appearance 已校验或来自表单白名单的外观配置。
 * @return {void} 无返回值。
 */
export function applyAppearance(appearance) {
  if (!appearance) return;
  applied = appearance;
  const root = document.documentElement;
  root.dataset.mode = appearance.mode === 'system' ? (systemMode.matches ? 'dark' : 'light') : appearance.mode;
  root.dataset.theme = appearance.theme;
  root.dataset.density = appearance.density;
  root.style.setProperty('--accent', appearance.accent);
  root.style.setProperty('--ui-size', `${appearance.fontSize}px`);
  root.style.setProperty('--ui-font', { system: '"Segoe UI", "Microsoft YaHei", sans-serif', sans: 'Arial, "Microsoft YaHei", sans-serif', mono: 'Consolas, "Cascadia Code", "Microsoft YaHei", monospace' }[appearance.font]);
  for (const [key, variable] of [['background', '--custom-bg'], ['foreground', '--custom-fg']]) {
    if (appearance[key]) {
      root.style.setProperty(variable, appearance[key]);
    } else {
      root.style.removeProperty(variable);
    }
  }
}
systemMode.addEventListener('change', () => {
  if (applied?.mode === 'system') applyAppearance(applied);
});
/** 取得当前空间的有效外观，未覆盖时继承全局设置。
 * @param {object} state 应用公开状态。
 * @return {object} 有效外观配置。
 */
export function effectiveAppearance(state) {
  return state.projects.find(p => p.id === state.selectedProjectId)?.appearance || state.appearance;
}
/** 连接外观表单与桌面持久化接口。
 * @param {object} options 状态读取、保存回调与反馈函数。
 * @return {object} 加载表单和恢复已保存外观的方法。
 */
export function bindAppearance({ getState, onSave, toast }) {
  let draft;
  let mode;
  function selectedProject() {
    return getState().projects.find(p => p.id === getState().selectedProjectId);
  }
  function readForm() {
    return { ...draft, mode, theme: $('appearance-theme').value, accent: $('appearance-accent').value,
      background: $('custom-background').checked ? $('appearance-background').value : '', foreground: $('custom-foreground').checked ? $('appearance-foreground').value : '',
      font: $('appearance-font').value, fontSize: Number($('appearance-size').value), density: $('appearance-density').value };
  }
  function preview() {
    draft = readForm();
    applyAppearance(draft);
    $('font-size-value').textContent = `${draft.fontSize} px`;
    $('appearance-background').disabled = !$('custom-background').checked;
    $('appearance-foreground').disabled = !$('custom-foreground').checked;
  }
  function load() {
    const state = getState();
    const project = selectedProject();
    $('interface-language').value = state.language || 'system';
    $('appearance-project-option').disabled = !project;
    $('appearance-project-option').textContent = project ? `仅此空间 · ${project.name}` : '仅此空间（请先选择空间）';
    if (!project) $('appearance-scope').value = 'global';
    const projectScope = $('appearance-scope').value === 'project';
    draft = { ...(projectScope ? project.appearance || state.appearance : state.appearance) };
    mode = draft.mode;
    $('appearance-inherit-row').hidden = !projectScope;
    $('appearance-inherit').checked = projectScope && !project.appearance;
    $('appearance-controls').disabled = projectScope && !project.appearance;
    for (const button of document.querySelectorAll('[data-appearance-mode]')) button.setAttribute('aria-pressed', String(button.dataset.appearanceMode === mode));
    for (const field of ['theme', 'accent', 'font', 'density']) $(`appearance-${field}`).value = draft[field];
    $('appearance-size').value = draft.fontSize;
    $('font-size-value').textContent = `${draft.fontSize} px`;
    $('custom-background').checked = Boolean(draft.background);
    $('custom-foreground').checked = Boolean(draft.foreground);
    $('appearance-background').disabled = !draft.background;
    $('appearance-foreground').disabled = !draft.foreground;
    $('appearance-background').value = draft.background || (document.documentElement.dataset.mode === 'dark' ? '#181818' : '#ffffff');
    $('appearance-foreground').value = draft.foreground || (document.documentElement.dataset.mode === 'dark' ? '#ffffff' : '#202124');
  }
  $('appearance-scope').onchange = () => {
    applyAppearance(effectiveAppearance(getState()));
    load();
  };
  $('appearance-inherit').onchange = () => {
    $('appearance-controls').disabled = $('appearance-inherit').checked;
    applyAppearance($('appearance-inherit').checked ? getState().appearance : readForm());
  };
  document.querySelectorAll('[data-appearance-mode]').forEach(button => {
    button.onclick = () => {
      mode = button.dataset.appearanceMode;
      document.querySelectorAll('[data-appearance-mode]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      preview();
    };
  });
  $('appearance-controls').addEventListener('input', preview);
  $('appearance-theme').onchange = () => {
    $('appearance-accent').value = { graphite: '#4785ff', violet: '#b3a1fa', ocean: '#28a9bb' }[$('appearance-theme').value];
    preview();
  };
  $('appearance-form').onsubmit = async event => {
    event.preventDefault();
    const button = $('save-appearance');
    button.disabled = true;
    try {
      const state = await window.acodex.invoke('appearance:save', { projectId: $('appearance-scope').value === 'project' ? selectedProject()?.id : null, inherit: $('appearance-scope').value === 'project' && $('appearance-inherit').checked, appearance: readForm() });
      onSave(state);
      applyAppearance(effectiveAppearance(state));
      toast('外观已保存');
    }
    catch (error) {
      toast(error.message);
    } finally {
      button.disabled = false;
    }
  };
  $('reset-appearance').onclick = async () => {
    try {
      const state = await window.acodex.invoke('appearance:save', { projectId: $('appearance-scope').value === 'project' ? selectedProject()?.id : null, inherit: $('appearance-scope').value === 'project', appearance: { mode: 'system', theme: 'graphite', accent: '#4785ff', background: '', foreground: '', font: 'system', fontSize: 13, density: 'comfortable' } });
      onSave(state);
      applyAppearance(effectiveAppearance(state));
      load();
      toast('已恢复默认外观');
    } catch (error) {
      toast(error.message);
    }
  };
  return { load, restore: () => applyAppearance(effectiveAppearance(getState())) };
}
