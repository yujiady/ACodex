const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { UPDATE_REPOSITORY, checkUpdates } = require('./updates.cjs');
const { updateProvider } = require('./update-config.cjs');
const executeFile = promisify(execFile);

/** 判断当前安装形式可否由系统支持的更新器直接替换。
 * @param {object} options Electron 应用、平台及运行环境。
 * @return {Promise<object>} 更新器类型，或必须手动安装的原因。
 */
async function updateCapability({
  app,
  platform = process.platform,
  env = process.env,
  resources = process.resourcesPath
}) {
  if (!app.isPackaged) return { kind: 'manual', reason: '开发模式请安装正式安装包后使用应用内更新。' };
  if (platform === 'win32') return { kind: 'nsis' };
  if (platform === 'darwin') {
    try {
      const bundle = path.resolve(app.getAppPath(), '../../..');
      await executeFile('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 10000 });
      const result = await executeFile('/usr/bin/codesign', ['--display', '--verbose=4', bundle], { timeout: 10000 });
      // 临时 ad-hoc 签名不具备稳定发布者身份，不能声称可通过 Squirrel.Mac 的更新签名校验。
      if (/^TeamIdentifier=[A-Z0-9]{10}$/m.test(result.stderr)) return { kind: 'mac' };
    } catch { /* 未签名版本保留下载入口，绝不绕过系统签名校验。 */ }
    return { kind: 'manual', reason: '此 macOS 安装包未配置发布签名，请下载安装新版。' };
  }
  if (platform === 'linux') {
    if (env.APPIMAGE && !env.SNAP) return { kind: 'appimage' };
    const type = await fs.readFile(path.join(resources, 'package-type'), 'utf8').catch(() => '');
    if (type.trim() === 'deb') return { kind: 'deb' };
    return { kind: 'manual', reason: '此安装形式请使用系统软件管理器或安装包更新。' };
  }
  return { kind: 'manual', reason: '当前系统或架构不支持自动更新' };
}

/** 创建官方更新器，保持差分下载、完整包回退和 SHA512 校验。
 * @param {object} options 安装类型、目标版本和架构。
 * @return {object} electron-updater 的平台更新器。
 * @throws {Error} 类型不受支持或配置错误。
 */
function makeUpdater({ kind, version, arch }) {
  const library = require('electron-updater');
  const Constructor = { nsis: library.NsisUpdater,
    mac: library.MacUpdater,
    appimage: library.AppImageUpdater,
    deb: library.DebUpdater }[kind];
  if (!Constructor) throw new Error('当前安装形式不支持应用内更新');
  const updater = new Constructor(updateProvider(version, arch));
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.autoRunAppAfterInstall = true;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.disableDifferentialDownload = false;
  updater.disableWebInstaller = true;
  return updater;
}

/** 校验下载清单版本和每个文件的系统、架构及摘要，防止通道误配后装错包。
 * @param {object} info 更新器解析的 YAML 信息。
 * @param {object} expected 目标版本、平台和架构。
 * @return {void} 清单有效。
 * @throws {Error} 版本不一致、文件不属于当前目标或缺少 SHA512。
 */
function validateUpdateInfo(info, { version, platform, arch }) {
  const os = { win32: 'win', darwin: 'mac', linux: 'linux' }[platform];
  const extensions = { win32: ['exe'], darwin: ['dmg', 'zip'], linux: ['AppImage', 'deb'] }[platform] || [];
  if (info?.version !== version || !Array.isArray(info.files) || !info.files.length) throw new Error('更新清单与目标版本不一致');
  for (const file of info.files) {
    if (!extensions.some(ext => file.url === `ACodex-${version}-${os}-${arch}.${ext}`) || !Number.isSafeInteger(file.size) || file.size <= 0 || typeof file.sha512 !== 'string' || Buffer.from(file.sha512, 'base64').length !== 64 || Buffer.from(file.sha512, 'base64').toString('base64') !== file.sha512 || (platform === 'win32' && file.isAdminRightsRequired !== true)) throw new Error('更新清单的文件、架构或校验和无效');
  }
}

/** 管理单个更新事务，点击立即更新后下载并自动安装，不打断正在运行的任务。
 * @param {object} options 版本、能力检测、工厂、持久化与通知回调；测试可注入独立更新器。
 * @return {object} 状态读取、检查及重启安装方法。
 */
function createUpdateController({
  current,
  platform = process.platform,
  arch = process.arch,
  capability,
  factory = makeUpdater,
  inspect = checkUpdates,
  notify = () => {},
  canRestart = () => true,
  prepareRestart = async () => {},
  schedule = callback => setTimeout(callback, 1800)
}) {
  let state = { phase: 'idle', current, platform, arch, sequence: 0 };
  let engine;
  let checkPromise;
  let startPromise;
  let installing = false;
  /** 发布不可变快照，序号防止 IPC 返回值覆盖更新的下载进度事件。
   * @param {object} changes 状态变更。
   * @return {object} 最新快照。
   */
  function publish(changes) {
    state = { ...state, ...changes, sequence: state.sequence + 1 };
    const snapshot = { ...state };
    notify(snapshot);
    return snapshot;
  }
  /** 记录有限长度的错误，保留重新检查入口。
   * @param {Error} error 更新失败原因。
   * @return {object} 失败状态。
   */
  function fail(error) {
    installing = false;
    const known = { ERR_UPDATER_CHANNEL_FILE_NOT_FOUND: '此版本尚未提供当前系统的更新清单，请稍后重试或手动下载安装。', ERR_CHECKSUM_MISMATCH: '更新文件校验失败，请重新检查更新。' };
    return publish({ phase: 'error', error: known[error.code] || String(error.message || error).split('\n')[0].slice(0, 300) });
  }
  /** 查询版本与平台能力，下载必须等待用户点击立即更新。
   * @return {Promise<object>} 查询结果。
   */
  async function discover() {
    publish({ phase: 'checking', error: '', percent: 0, latest: '', notes: '', url: '', reason: '' });
    try {
      const release = await inspect({ source: UPDATE_REPOSITORY, current, platform, arch });
      if (!release.available) return publish({ ...release, phase: release.unpublished ? 'unpublished' : 'latest' });
      publish({ ...release });
      const support = await capability();
      if (support.kind === 'manual') return publish({ ...release, phase: 'manual', reason: support.reason });
      return publish({ ...release, phase: 'available', kind: support.kind, visibleInstaller: platform === 'win32' && support.kind === 'nsis' });
    } catch (error) {
      return fail(error);
    }
  }
  /** 校验更新清单后开始下载，完整包校验通过才自动启动安装。
   * @return {Promise<object>} 下载状态或失败原因。
   */
  async function beginDownload() {
    const release = { ...state };
    try {
      publish({ phase: 'downloading', percent: 0, error: '' });
      // 已失败的旧下载可能迟到一个 error；保留空监听，防止它成为未捕获异常。
      if (engine) {
        engine.removeAllListeners();
        engine.on('error', () => {});
      }
      engine = factory({ kind: release.kind, version: release.latest, arch });
      const downloadingEngine = engine;
      engine.on('error', error => {
        if (engine === downloadingEngine) fail(error);
      });
      engine.on('download-progress', progress => {
        if (engine === downloadingEngine && state.phase === 'downloading') publish({ percent: Math.max(0, Math.min(100, Number(progress.percent) || 0)), transferred: progress.transferred, total: progress.total });
      });
      const result = await engine.checkForUpdates();
      if (state.phase === 'error') return { ...state };
      validateUpdateInfo(result?.updateInfo, { version: release.latest, platform, arch });
      if (!result.isUpdateAvailable) return publish({ ...release, phase: 'manual', reason: '此版本暂不适用于当前系统。', url: '' });
      publish({ phase: 'downloading' });
      // downloadUpdate 仅在完整校验成功后 resolve；拒绝时不进入可安装状态。
      void engine.downloadUpdate().then(async () => {
        if (engine !== downloadingEngine || state.phase !== 'downloading') return;
        publish({ phase: 'downloaded', percent: 100 });
        try {
          await install();
        }
        // 保存失败或任务尚未结束时保留已校验的包，允许用户稍后继续安装。
        catch (error) {
          publish({ phase: 'downloaded', error: error.message });
        }
      }).catch(error => {
        if (engine === downloadingEngine) fail(error);
      });
      return { ...state };
    } catch (error) {
      return fail(error);
    }
  }
  /** 保存数据并安排安装，仅复用已经完整校验的更新包。
   * @return {Promise<object>} 安装状态。
   * @throws {Error} 下载未完成、任务运行中或保存失败。
   */
  async function install() {
    if (installing) return { ...state };
    if (state.phase !== 'downloaded' || !engine) throw new Error('更新尚未下载完成');
    if (!canRestart()) throw new Error('请先停止当前任务，再重启更新。');
    installing = true;
    try {
      await prepareRestart();
      publish({ phase: 'installing', error: '' });
      // Windows 静默安装会在旧应用退出后长时间没有窗口；显示 NSIS 原生进度页。
      // 安装由独立进程接管，应用内只能展示交接状态，不能伪造安装百分比。
      schedule(() => {
        try {
          engine.quitAndInstall(!state.visibleInstaller, true);
        } catch (error) {
          fail(error);
        }
      });
      return { ...state };
    } catch (error) {
      installing = false;
      throw error;
    }
  }
  return {
    /** 读取当前更新快照，打开设置窗口不会启动重复下载。
     * @return {object} 当前状态。
     */
    status() {
      return { ...state };
    },
    /** 检查固定仓库的可用版本，进行中的下载或安装不重复查询。
     * @return {Promise<object>} 当前状态或查询结果。
     */
    check() {
      if (['downloading', 'downloaded', 'installing'].includes(state.phase)) return Promise.resolve({ ...state });
      if (!checkPromise) {
        checkPromise = discover().finally(() => {
          checkPromise = null;
        });
      }
      return checkPromise;
    },
    /** 用户点击立即更新后启动下载，重复点击复用同一事务。
     * @return {Promise<object>} 下载或安装状态。
     * @throws {Error} 未发现可自动更新的版本或任务正在运行。
     */
    start() {
      if (startPromise) return startPromise;
      if (['downloading', 'installing'].includes(state.phase)) return Promise.resolve({ ...state });
      if (state.phase === 'downloaded') return install();
      if (state.phase !== 'available') return Promise.reject(new Error(state.reason || '请先检查可用更新'));
      if (!canRestart()) return Promise.reject(new Error('请先停止当前任务，再重启更新。'));
      startPromise = beginDownload().finally(() => {
        startPromise = null;
      });
      return startPromise;
    },
    install
  };
}
module.exports = { updateCapability, makeUpdater, validateUpdateInfo, createUpdateController };
