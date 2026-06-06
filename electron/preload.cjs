const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("clicky", {
  getAppConfig: () => ipcRenderer.invoke("config:get"),
  saveAppConfig: (config) => ipcRenderer.invoke("config:save", config),
  captureScreen: () => ipcRenderer.invoke("screen:capture"),
  setOverlayText: (text) => ipcRenderer.invoke("overlay:set-text", text),
  showOverlay: () => ipcRenderer.invoke("overlay:show"),
  hideOverlay: () => ipcRenderer.invoke("overlay:hide"),
  onPushToTalkStart: (callback) => {
    ipcRenderer.on("push-to-talk:start", callback);
    return () => ipcRenderer.removeListener("push-to-talk:start", callback);
  },
  onPushToTalkStop: (callback) => {
    ipcRenderer.on("push-to-talk:stop", callback);
    return () => ipcRenderer.removeListener("push-to-talk:stop", callback);
  },
  onOverlayText: (callback) => {
    ipcRenderer.on("overlay:text", (_event, text) => callback(text));
    return () => ipcRenderer.removeAllListeners("overlay:text");
  },
  onOverlayCursorPosition: (callback) => {
    ipcRenderer.on("overlay:cursor-position", (_event, position) => callback(position));
    return () => ipcRenderer.removeAllListeners("overlay:cursor-position");
  }
});
