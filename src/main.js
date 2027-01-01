// Rubber Duck: Electron main process.
// Owns the floating window, settings, global hotkey and the AI providers.

const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  screen,
  Menu,
  safeStorage,
  systemPreferences,
  session,
  desktopCapturer,
  Tray,
  nativeImage,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { createProvider, DUCK_SYSTEM_PROMPT, compatibleEndpoint } = require('./providers');

// The installed app never runs with remote debugging, which would let other software
// drive the page and use its microphone and screen access. Fine when run from source.
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe'].some((s) => app.commandLine.hasSwitch(s))) {
  console.error('Rubber Duck does not run with remote debugging.');
  app.exit(1);
}

const COLLAPSED = { width: 150, height: 150 };
const EXPANDED = { width: 420, height: 640 };
const HOTKEY = 'CommandOrControl+Shift+D';
const LOOK_HOTKEY = 'CommandOrControl+Shift+L';
const HIDE_HOTKEY = 'CommandOrControl+Alt+D'; // hide or show, e.g. before sharing your screen
const MAX_SHOT_EDGE = 1568; // larger images just cost more tokens

let win = null;
let tray = null;
let expanded = false;
let provider = null;
let settings = null;

// ---------- settings ----------

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');

const DEFAULT_SETTINGS = {
  duckName: '', // asked for on first launch
  duckMode: 'ask', // ask: one question per reply; answer: cause and fix
  provider: 'copilot', // copilot | claude | compatible | ollama
  copilotModel: 'auto',
  claudeModel: 'claude-sonnet-5-5',
  claudeKeyEnc: '', // encrypted with the macOS keychain via safeStorage
  compatibleUrl: '',
  compatibleModel: '',
  compatibleKeyEnc: '',
  ollamaModel: 'qwen2.5-coder:7b',
  ollamaUrl: 'http://localhost:11434',
  whisperModel: 'Xenova/whisper-base.en',
};

function loadSettings() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return { ...DEFAULT_SETTINGS, ...raw };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
  fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
}

function getClaudeKey() {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  return decryptKey(settings.claudeKeyEnc);
}

function decryptKey(encrypted) {
  if (!encrypted) return '';
  try {
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  } catch {
    return '';
  }
}

// What the renderer is allowed to see (never the key itself).
function publicSettings() {
  const { claudeKeyEnc, compatibleKeyEnc, ...rest } = settings;
  return { ...rest, hasClaudeKey: Boolean(getClaudeKey()), hasCompatibleKey: Boolean(compatibleKeyEnc) };
}

async function rebuildProvider() {
  if (provider) await provider.dispose().catch(() => {});
  provider = createProvider(settings.provider, {
    copilotModel: settings.copilotModel,
    claudeModel: settings.claudeModel,
    claudeKey: getClaudeKey(),
    compatibleUrl: settings.compatibleUrl,
    compatibleModel: settings.compatibleModel,
    compatibleKey: settings.provider === 'compatible' ? decryptKey(settings.compatibleKeyEnc) : '',
    ollamaModel: settings.ollamaModel,
    ollamaUrl: settings.ollamaUrl,
    systemPrompt: settings.duckName
      ? `${DUCK_SYSTEM_PROMPT}\n- Your name is ${settings.duckName}. Use it if they ask, and sign off with it now and then.`
      : DUCK_SYSTEM_PROMPT,
    log: (msg) => console.log(`[duck] ${msg}`),
  });
}

// ---------- window ----------

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    width: COLLAPSED.width,
    height: COLLAPSED.height,
    x: workArea.x + workArea.width - COLLAPSED.width - 24,
    y: workArea.y + workArea.height - COLLAPSED.height - 24,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    fullscreenable: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  // Float above full screen apps and across all desktops, like a real desk toy.
  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// Resize while keeping the bottom right corner fixed, so the duck stays put.
function setExpanded(next) {
  if (!win) return;
  expanded = next;
  const size = expanded ? EXPANDED : COLLAPSED;
  const b = win.getBounds();
  const right = b.x + b.width;
  const bottom = b.y + b.height;
  const area = screen.getDisplayMatching(b).workArea;
  let x = right - size.width;
  let y = bottom - size.height;
  x = Math.max(area.x, Math.min(x, area.x + area.width - size.width));
  y = Math.max(area.y, Math.min(y, area.y + area.height - size.height));
  win.setBounds({ x, y, width: size.width, height: size.height });
  win.webContents.send('duck:expanded', expanded);
  if (expanded) win.focus();
}

// ---------- screen ----------

// Screenshot of the display the duck is on, with the duck itself hidden.
// Only ever runs when the user asks (button, menu or hotkey).
async function captureScreen() {
  if (process.platform === 'darwin' && systemPreferences.getMediaAccessStatus('screen') === 'denied') {
    throw new Error('Screen Recording is off for Rubber Duck. Turn it on in System Settings > Privacy & Security > Screen & System Audio Recording, then restart the duck.');
  }
  const display = screen.getDisplayMatching(win.getBounds());
  const scale = Math.min(1, MAX_SHOT_EDGE / Math.max(display.size.width, display.size.height));
  const thumbnailSize = {
    width: Math.round(display.size.width * scale),
    height: Math.round(display.size.height * scale),
  };
  win.setOpacity(0);
  await new Promise((r) => setTimeout(r, 120));
  let sources;
  try {
    sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
  } finally {
    win.setOpacity(1);
  }
  const source = sources.find((s) => s.display_id === String(display.id)) || sources[0];
  if (!source || source.thumbnail.isEmpty()) {
    throw new Error('Could not capture the screen. On macOS, allow Rubber Duck under Screen & System Audio Recording, then restart it.');
  }
  return {
    data: source.thumbnail.toJPEG(80).toString('base64'),
    mimeType: 'image/jpeg',
    width: source.thumbnail.getSize().width,
    height: source.thumbnail.getSize().height,
  };
}

// ---------- hide and show ----------
// macOS 15+ ignores "exclude from capture" for most screen sharing apps,
// so the reliable way to keep the duck out of a call is to hide it.

function setDuckVisible(visible) {
  if (!win) return;
  if (visible) win.showInactive();
  else win.hide();
  updateTray();
}

function toggleDuck() {
  if (win) setDuckVisible(!win.isVisible());
}

function updateTray() {
  if (!tray || !win) return;
  const visible = win.isVisible();
  tray.setToolTip(visible ? 'Rubber Duck' : 'Rubber Duck (hidden)');
  if (process.platform === 'darwin') tray.setImage(trayIcon(visible));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: visible ? 'Hide duck' : 'Show duck', accelerator: HIDE_HOTKEY, click: toggleDuck },
      {
        label: 'Open chat',
        accelerator: HOTKEY,
        click: () => {
          setDuckVisible(true);
          setExpanded(true);
        },
      },
      { label: 'Look at my screen', accelerator: LOOK_HOTKEY, click: () => lookAtScreen() },
      { type: 'separator' },
      { label: 'Quit Rubber Duck', click: () => app.quit() },
    ])
  );
}

// Template images: macOS colours them to suit a light or dark menu bar.
// Drawn in build/tray/*.svg.
function trayIcon(visible) {
  return nativeImage.createFromPath(path.join(__dirname, 'assets', visible ? 'trayTemplate.png' : 'trayHiddenTemplate.png'));
}

function createTray() {
  // Elsewhere a small yellow dot.
  const icon =
    process.platform === 'darwin'
      ? trayIcon(true)
      : nativeImage.createFromDataURL(
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAYElEQVR4XmNgGGjAiMsBD1Yw/EeWU4jArhbDAJhGeS17FLMfXjsI5qMbhGIASDO6RnQAMgjZECZKwxBuADG2gwDIhcjhQz0XkAuo5wJQyMKiCh+geixQNyEhA2KT8sADAGbhJBQwaoRSAAAAAElFTkSuQmCC'
        );
  tray = new Tray(icon);
  updateTray();
}

// Hotkey and menu path: open the chat and attach a screenshot.
function lookAtScreen() {
  if (!win) return;
  if (!win.isVisible()) setDuckVisible(true);
  if (!expanded) setExpanded(true);
  win.webContents.send('duck:look');
}

// ---------- IPC ----------

function registerIpc() {
  ipcMain.handle('duck:toggle', () => setExpanded(!expanded));
  ipcMain.handle('duck:setExpanded', (_e, v) => setExpanded(Boolean(v)));

  ipcMain.on('duck:moveBy', (_e, { dx, dy }) => {
    if (!win) return;
    const [x, y] = win.getPosition();
    win.setPosition(Math.round(x + dx), Math.round(y + dy));
  });

  ipcMain.on('duck:contextMenu', () => {
    const menu = Menu.buildFromTemplate([
      { label: expanded ? 'Hide chat' : 'Open chat', click: () => setExpanded(!expanded) },
      { label: 'New conversation', click: () => win.webContents.send('duck:newChat') },
      { label: 'Look at my screen', accelerator: LOOK_HOTKEY, click: () => lookAtScreen() },
      { label: 'Hide duck', accelerator: HIDE_HOTKEY, click: () => setDuckVisible(false) },
      { type: 'separator' },
      {
        label: 'Brain',
        submenu: ['copilot', 'claude', 'compatible', 'ollama'].map((p) => ({
          label: { copilot: 'GitHub Copilot', claude: 'Claude API', compatible: 'OpenAI-compatible', ollama: 'Ollama (local)' }[p],
          type: 'radio',
          checked: settings.provider === p,
          click: async () => {
            settings.provider = p;
            saveSettings();
            await rebuildProvider();
            win.webContents.send('duck:settings', publicSettings());
          },
        })),
      },
      { type: 'separator' },
      { label: 'Quit Rubber Duck', click: () => app.quit() },
    ]);
    menu.popup({ window: win });
  });

  ipcMain.handle('settings:get', () => publicSettings());

  ipcMain.handle('settings:set', async (_e, patch) => {
    // Bind a saved key to the entire base URL, including a gateway's path.
    if (patch.provider === 'compatible') {
      const url = patch.compatibleUrl?.trim();
      compatibleEndpoint(url);
      if (!patch.compatibleModel?.trim()) throw new Error('Enter the model ID in Settings.');
      const key = patch.compatibleKey?.trim();
      if (key) {
        settings.compatibleKeyEnc = safeStorage.encryptString(key).toString('base64');
      } else if (patch.clearCompatibleKey || url !== settings.compatibleUrl) {
        settings.compatibleKeyEnc = '';
      }
      settings.compatibleUrl = url;
      settings.compatibleModel = patch.compatibleModel.trim();
    }
    const allowed = ['duckName', 'provider', 'copilotModel', 'claudeModel', 'ollamaModel', 'ollamaUrl', 'whisperModel'];
    const before = JSON.stringify(allowed.map((k) => settings[k]));
    for (const k of allowed) if (k in patch && typeof patch[k] === 'string') settings[k] = patch[k].trim();
    let rebuild = patch.provider === 'compatible' || JSON.stringify(allowed.map((k) => settings[k])) !== before;
    if (typeof patch.claudeKey === 'string' && patch.claudeKey.trim()) {
      settings.claudeKeyEnc = safeStorage.encryptString(patch.claudeKey.trim()).toString('base64');
      rebuild = true;
    }
    // Switching between Ask me and Just answer keeps the conversation going.
    if (patch.duckMode === 'ask' || patch.duckMode === 'answer') settings.duckMode = patch.duckMode;
    saveSettings();
    if (rebuild) await rebuildProvider();
    return publicSettings();
  });

  // One question to the duck. Streams deltas back on duck:delta.
  ipcMain.handle('chat:ask', async (e, { id, text, images }) => {
    const send = (channel, payload) => {
      if (!e.sender.isDestroyed()) e.sender.send(channel, { id, ...payload });
    };
    try {
      await provider.ask(text, Array.isArray(images) ? images : [], (delta) => send('chat:delta', { delta }));
      send('chat:done', {});
    } catch (err) {
      send('chat:error', { message: err && err.message ? err.message : String(err) });
    }
  });

  ipcMain.handle('chat:reset', async () => {
    await provider.reset();
  });

  ipcMain.handle('screen:capture', () => captureScreen());

  ipcMain.handle('mic:request', async () => {
    if (process.platform !== 'darwin') return true;
    if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true;
    return systemPreferences.askForMediaAccess('microphone');
  });
}

// ---------- lifecycle ----------

app.whenReady().then(async () => {
  settings = loadSettings();
  await rebuildProvider();

  // Allow the microphone for our own window only.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'media');
  });

  // A desk toy, not a regular app: no Dock icon.
  if (process.platform === 'darwin' && app.dock) app.dock.hide();

  registerIpc();
  createWindow();

  createTray();

  globalShortcut.register(HOTKEY, () => {
    if (!win) return;
    if (!win.isVisible()) setDuckVisible(true);
    setExpanded(!expanded);
  });
  globalShortcut.register(LOOK_HOTKEY, lookAtScreen);
  globalShortcut.register(HIDE_HOTKEY, toggleDuck);
});

app.on('will-quit', async () => {
  globalShortcut.unregisterAll();
  if (provider) await provider.dispose().catch(() => {});
});

app.on('window-all-closed', () => app.quit());
