const fs = require('node:fs/promises');
const path = require('node:path');
const { createWorkspace } = require('./workspace.cjs');
const { encryptedStorageAvailable } = require('./desktop-support.cjs');

/** 创建主进程共享运行时。
 * 集中保存会话状态、当前项目、运行中任务与持久化队列，其他模块只通过该对象读写，
 * 避免模块之间互相引用私有变量，也保证多窗口场景下状态只有一份。
 * @param {object} options 依赖注入项。
 * @param {object} options.app Electron app 实例。
 * @param {object} options.nativeDialog Electron dialog 模块。
 * @param {object} options.safeStorage Electron 安全存储模块。
 * @param {object} options.attachments 附件存储实例。
 * @return {object} 运行时对象。
 */
function createRuntime({ app, nativeDialog, safeStorage, attachments }) {
  const runtime = {
    app,
    attachments,
    safeStorage,
    state: null,
    workspace: null,
    active: null,
    win: null,
    taskWindows: new Set(),
    restartingForUpdate: false,
    fullGrants: new Map(),
    systemLocale: 'en-US',
    desktopSupport: null,
    translate: value => value,
    saveQueue: Promise.resolve()
  };

  /** 翻译对话框标题与按钮，过滤器的显示名同样跟随界面语言。
   * @param {object} options 原生对话框选项。
   * @return {object} 已翻译的选项。
   */
  function localizedOptions(options) {
    return {
      ...options,
      title: runtime.translate(options.title),
      message: runtime.translate(options.message),
      detail: runtime.translate(options.detail),
      ...(options.buttons ? { buttons: options.buttons.map(runtime.translate) } : {}),
      ...(options.filters
        ? { filters: options.filters.map(filter => ({ ...filter, name: runtime.translate(filter.name) })) }
        : {})
    };
  }

  // 通过动态读取原生方法保留 Electron 的对话框行为，同时让授权提示跟随应用语言。
  runtime.dialog = new Proxy(nativeDialog, {
    get(target, key) {
      if (['showMessageBox', 'showOpenDialog', 'showSaveDialog'].includes(key)) {
        return (window, options) => target[key](window, localizedOptions(options));
      }
      if (key === 'showErrorBox') return (title, content) => target[key](runtime.translate(title), runtime.translate(content));
      return target[key];
    }
  });

  /** 原子保存配置，避免意外退出破坏整个历史。
   * @return {Promise<void>} 持久化完成。
   */
  async function persist() {
    // 串行写入快照，避免会话操作与 Agent 进度争用同一个临时文件。
    const snapshot = JSON.stringify(runtime.state, null, 2);
    runtime.saveQueue = runtime.saveQueue.catch(() => {}).then(async () => {
      const dest = path.join(app.getPath('userData'), 'state.json');
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(`${dest}.tmp`, snapshot, { mode: 0o600 });
      await fs.rename(`${dest}.tmp`, dest);
    });
    return runtime.saveQueue;
  }

  /** 返回不含密钥的前端状态。
   * @return {object} 会话、模型元数据与项目状态。
   */
  function publicState() {
    const { encryptedKey, ...search } = runtime.state.search;
    return {
      ...runtime.state,
      systemLocale: runtime.systemLocale,
      search: { ...search, hasKey: Boolean(encryptedKey) },
      profiles: runtime.state.profiles.map(({ encryptedKey: key, ...profile }) => ({
        ...profile,
        hasKey: Boolean(key)
      })),
      workspace: runtime.workspace?.root || null,
      running: runtime.active?.chatId || null,
      version: app.getVersion()
    };
  }

  /** 断言当前没有运行中的任务，运行中则抛出统一文案。
   * @param {string} [message] 具体场景的提示文案。
   * @return {void} 空闲时正常返回。
   * @throws {Error} 存在运行中的任务。
   */
  function requireIdle(message = '请先停止当前任务') {
    if (runtime.active) throw new Error(message);
  }

  /** 解密 base64 存储的密钥，空值直接返回空串。
   * @param {string} encrypted base64 密文。
   * @return {string} 明文密钥。
   */
  function decryptKey(encrypted) {
    // 此同步入口在事务状态建立前读取密钥；异步迁移需要同时调整并发保护，不能只替换 API。
    // noinspection JSDeprecatedSymbols
    return encrypted ? runtime.safeStorage.decryptString(Buffer.from(encrypted, 'base64')) : '';
  }

  /** 在事务内同步加密密钥，统一拒绝不可用或明文存储后端。
   * @param {string} key 用户填写的明文密钥。
   * @param {string} [message] 当前配置入口的错误提示。
   * @return {string} 可持久化的 base64 密文。
   * @throws {Error} 系统安全存储不可用或加密失败。
   */
  function encryptKey(key, message = '系统安全密钥存储不可用') {
    if (!encryptedStorageAvailable(runtime.safeStorage)) throw new Error(message);
    // 加密与配置更新属于同一同步事务，不能让异步存储操作越过任务启动检查。
    // noinspection JSDeprecatedSymbols
    return runtime.safeStorage.encryptString(key).toString('base64');
  }

  /** 删除消息已不再引用的附件，避免多个会话共享同一附件时误删。
   * @param {string[]} ids 候选附件 ID。
   * @return {Promise<void>} 未引用的附件和派生缓存已清理。
   * @throws {Error} 附件存储清理失败。
   */
  async function discardUnusedAttachments(ids) {
    for (const id of new Set(ids)) {
      const referenced = runtime.state.chats.some(chat => chat.messages.some(message => (
        message.attachments?.some(file => file.id === id)
      )));
      if (!referenced) await attachments.remove(id);
    }
  }

  /** 激活项目目录，先验证再改变上下文，避免失败时串用其他项目。
   * @param {string|null} id 已登记项目 ID；null 表示通用会话。
   * @return {Promise<void>} 工作区切换完成。
   * @throws {Error} 当前任务运行中、项目不存在或目录不可访问。
   */
  async function activateProject(id) {
    requireIdle('请先停止当前任务再切换项目');
    const project = id ? runtime.state.projects.find(item => item.id === id) : null;
    if (id && !project) throw new Error('项目不存在');
    let next = null;
    if (project) {
      // 非目录与目录读取失败都需要转换为同一条项目恢复提示。
      try {
        const root = await fs.realpath(project.path);
        if (!(await fs.stat(root)).isDirectory()) {
          // noinspection ExceptionCaughtLocallyJS
          throw new Error('不是目录');
        }
        next = createWorkspace(root);
      } catch {
        throw new Error(`项目目录不可访问：${project.path}。请恢复目录或重新打开项目。`);
      }
    }
    runtime.workspace = next;
    runtime.state.selectedProjectId = project?.id || null;
  }

  /** 向所有任务窗口发送 Agent 状态。
   * @param {object} event 可序列化的进度事件。
   * @return {void} 无返回值。
   */
  function emit(event) {
    for (const window of runtime.taskWindows) {
      if (!window.isDestroyed()) window.webContents.send('agent:event', { chatId: runtime.active?.chatId, ...event });
    }
  }

  Object.assign(runtime, {
    persist,
    publicState,
    requireIdle,
    decryptKey,
    encryptKey,
    discardUnusedAttachments,
    activateProject,
    emit
  });
  return runtime;
}

module.exports = { createRuntime };
