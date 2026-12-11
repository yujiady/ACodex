const path = require('node:path');
/** 拒绝已共享用户目录的环境，避免通过删除宽泛 DENY 规则扩大终端读取权限。
 * @param {object} status 官方后端返回的独立账户状态。
 * @param {object} options 当前空间与私有数据目录，用于检查历史持久授权是否暴露数据。
 * @return {void} 未发现用户目录共享授权。
 * @throws {Error} 其他软件已为共享沙箱账户启用 profile read grant。
 */
function assertPrivateProfile(status, { root, privateDir } = {}) {
  const inside = (child, parent) => {
    const relative = path.win32.relative(parent, child);
    return !path.win32.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..\\');
  };
  // 旧工作区授权可能也包含 AppData，不能只检查 profile grant 标记就认定私有目录不可读。
  const persistent = status.persistentGrants;
  const privateExposed = root && privateDir && !inside(privateDir,
    root) && persistent?.roots?.some(granted => inside(privateDir, granted));
  if (status.profileGrant || persistent?.state === 'unknown' || privateExposed) {
    throw Object.assign(new Error('Windows 沙箱账户存在用户目录共享授权，或无法确认私有数据的隔离边界。为保护当前用户资料，本次命令未执行。请使用独立隔离账户环境，或经确认后移除该共享授权；也可为本次命令单独申请扩大访问。'), { code: 'WINDOWS_PROFILE_SHARED' });
  }
}
module.exports = { assertPrivateProfile };
