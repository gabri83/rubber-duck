// Narrow bridge between the duck's page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('duck', {
  toggle: () => ipcRenderer.invoke('duck:toggle'),
  setExpanded: (v) => ipcRenderer.invoke('duck:setExpanded', v),
  moveBy: (dx, dy) => ipcRenderer.send('duck:moveBy', { dx, dy }),
  contextMenu: () => ipcRenderer.send('duck:contextMenu'),
  onExpanded: on('duck:expanded'),
  onNewChat: on('duck:newChat'),
  onSettings: on('duck:settings'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  ask: (id, text, images) => ipcRenderer.invoke('chat:ask', { id, text, images }),
  reset: () => ipcRenderer.invoke('chat:reset'),
  onDelta: on('chat:delta'),
  onDone: on('chat:done'),
  onError: on('chat:error'),

  captureScreen: () => ipcRenderer.invoke('screen:capture'),
  onLook: on('duck:look'),

  requestMic: () => ipcRenderer.invoke('mic:request'),
});
