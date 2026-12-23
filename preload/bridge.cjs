const { contextBridge, ipcRenderer } = require('electron');

const COMMAND_CHANNEL = 'whim:command';
const RESPONSE_CHANNEL = 'whim:response';
const HOST_READY_CHANNEL = 'whim:host-ready';

contextBridge.exposeInMainWorld('__whimBridge', {
  onCommand(callback) {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on(COMMAND_CHANNEL, listener);
    return () => ipcRenderer.removeListener(COMMAND_CHANNEL, listener);
  },
  sendResponse(message) {
    ipcRenderer.send(RESPONSE_CHANNEL, message);
  },
  hostReady() {
    ipcRenderer.send(HOST_READY_CHANNEL);
  },
});
