/** 生成菜单模板，应用操作发往当前窗口，编辑操作使用系统角色。
 * @param {object} options 翻译、窗口操作回调与平台信息。
 * @return {Array<object>} Electron 菜单模板。
 */
function menuTemplate({ t, dispatch, platform = process.platform, fullScreen = false }) {
  const action = (label, command, accelerator) => ({
    label: t(label),
    ...(accelerator ? { accelerator } : {}),
    click: (_item, window) => dispatch(command, window)
  });
  const role = (label, value) => ({ label: t(label), role: value });
  const separator = { type: 'separator' };
  return [
    ...(platform === 'darwin' ? [{ label: 'ACodex', submenu: [action('关于 ACodex', 'about'), action('设置', 'settings', 'CmdOrCtrl+,'), separator, { role: 'services' }, separator, { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, separator, { role: 'quit' }] }] : []),
    { id: 'app-menu-file', label: t('文件'), submenu: [action('新建任务', 'new', 'CmdOrCtrl+N'), action('打开文件夹', 'open', 'CmdOrCtrl+O'), action('导出会话', 'export'), ...(platform === 'darwin' ? [] : [separator, action('设置', 'settings', 'CmdOrCtrl+,')])] },
    { id: 'app-menu-edit', label: t('编辑'), submenu: [role('撤销', 'undo'), role('重做', 'redo'), separator, role('剪切', 'cut'), role('复制', 'copy'), role('粘贴', 'paste'), role('全选', 'selectAll')] },
    { id: 'app-menu-view', label: t('视图'), submenu: [action('切换侧边栏', 'sidebar'), action('切换空间面板', 'project-panel'), separator, role('放大', 'zoomIn'), role('缩小', 'zoomOut'), role('重置缩放', 'resetZoom'), separator, { id: 'fullscreen', ...action(fullScreen ? '退出全屏' : '切换全屏', 'fullscreen', 'F11') }] },
    { id: 'app-menu-window', label: t('窗口'), submenu: [role('最小化', 'minimize'), role('关闭窗口', 'close'), ...(platform === 'darwin' ? [separator, { role: 'front' }] : [])] },
    { id: 'app-menu-help', label: t('帮助'), submenu: [action('使用文档', 'docs'), separator, action('诊断工具', 'diagnostics'), action('资源占用', 'resources'), action('检查沙箱', 'sandbox'), action('打开日志目录', 'logs'), separator, action('意见反馈', 'feedback'), action('检查更新', 'updates'), ...(platform === 'darwin' ? [] : [action('关于 ACodex', 'about')])] }
  ];
}
module.exports = { menuTemplate };
