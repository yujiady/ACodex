const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');

const ROOT = path.resolve(__dirname, '..');
// 主进程只向渲染层推送这些事件，不对应 ipcMain.handle 处理器。
const EVENT_CHANNELS = new Set(['app:prepare-update', 'app:menu', 'agent:event', 'app:update-event']);

/** 用最小 Electron 桩加载主进程，收集实际注册的 IPC 通道。
 * @return {Promise<Set<string>>} 已注册的通道名称。
 */
async function collectChannels() {
  const registered = new Set();
  const noop = () => {};
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      this.webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: noop, send: noop });
    }

    static getFocusedWindow() { return null; }

    isDestroyed() { return false; }

    isFullScreen() { return false; }

    setFullScreen() {}

    setMenuBarVisibility() {}

    setTitleBarOverlay() {}

    getContentBounds() { return { width: 1000, height: 800 }; }

    loadURL() { return Promise.resolve(); }
  }
  const app = {
    setName: noop,
    setPath: noop,
    getPath: name => path.join(process.env.TEMP || '.', 'acodex-ipc-test', name),
    getVersion: () => '0.0.0',
    getAppPath: () => ROOT,
    getPreferredSystemLanguages: () => ['zh-CN'],
    getLocale: () => 'zh-CN',
    whenReady: () => Promise.resolve(),
    on: noop,
    quit: noop
  };
  const stub = {
    app,
    BrowserWindow: FakeWindow,
    Menu: { setApplicationMenu: noop, buildFromTemplate: () => ({}), getApplicationMenu: () => null },
    ipcMain: { handle: name => registered.add(name) },
    dialog: { showMessageBox: noop, showOpenDialog: noop, showSaveDialog: noop, showErrorBox: noop },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(value), decryptString: value => String(value) },
    session: { defaultSession: { setPermissionRequestHandler: noop } },
    protocol: { registerSchemesAsPrivileged: noop, handle: noop },
    net: { fetch: noop },
    shell: { openExternal: noop, openPath: noop },
    clipboard: { writeText: noop },
    contextBridge: { exposeInMainWorld: noop },
    ipcRenderer: { invoke: noop, on: noop, removeListener: noop }
  };
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (request === 'electron') return stub;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    require(path.join(ROOT, 'electron', 'main.cjs'));
    // 通道在 app.whenReady 之后注册，等待启动流程完成。
    await new Promise(resolve => setTimeout(resolve, 300));
  } finally {
    Module._load = originalLoad;
  }
  return registered;
}

/** 读取 preload 暴露的通道白名单。
 * @return {Set<string>} 允许渲染层调用的通道。
 */
function preloadChannels() {
  const source = fs.readFileSync(path.join(ROOT, 'electron', 'preload.cjs'), 'utf8');
  return new Set([...source.matchAll(/'([a-z-]+:[a-z-]+)'/g)].map(match => match[1]).filter(name => !EVENT_CHANNELS.has(name)));
}

test('主进程注册的 IPC 通道与 preload 白名单完全一致', async () => {
  const registered = await collectChannels();
  const whitelist = preloadChannels();
  const missing = [...whitelist].filter(name => !registered.has(name));
  const extra = [...registered].filter(name => !whitelist.has(name));
  assert.deepEqual(missing, [], `缺少注册：${missing.join(', ')}`);
  assert.deepEqual(extra, [], `未在放行列表：${extra.join(', ')}`);
});
