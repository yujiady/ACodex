const { registerAppIpc } = require('./app-ipc.cjs');
const { registerSettingsIpc } = require('./settings-ipc.cjs');
const { registerProjectIpc } = require('./project-ipc.cjs');
const { registerProfileIpc } = require('./profile-ipc.cjs');
const { registerChatIpc } = require('./chat-ipc.cjs');
const { registerAttachmentIpc } = require('./attachment-ipc.cjs');
const { registerUpdateIpc } = require('./update-ipc.cjs');
const { registerOutputIpc } = require('./output-ipc.cjs');

/** 注册全部 IPC 通道。
 * 按领域拆分后在此统一装配，通道名称与 preload 白名单一一对应。
 * @param {object} options 依赖注入项，按领域分发给各注册函数。
 * @return {void} 通道已全部注册。
 */
function registerIpc(options) {
  registerAppIpc(options);
  registerSettingsIpc(options);
  registerProjectIpc(options);
  registerProfileIpc(options);
  registerChatIpc(options);
  registerAttachmentIpc(options);
  registerUpdateIpc(options);
  registerOutputIpc(options);
}

module.exports = { registerIpc };
