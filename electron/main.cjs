const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  globalShortcut,
  ipcMain,
  desktopCapturer,
  nativeImage,
  screen
} = require("electron");
const path = require("node:path");

const ignoreBrokenPipeErrors = (stream) => {
  stream?.on?.("error", (error) => {
    if (error?.code === "EPIPE") {
      return;
    }
    throw error;
  });
};

ignoreBrokenPipeErrors(process.stdout);
ignoreBrokenPipeErrors(process.stderr);

process.on("uncaughtException", (error) => {
  if (error?.code === "EPIPE") {
    return;
  }
  throw error;
});

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const defaultConfig = {
  workerUrl: "http://127.0.0.1:8787",
  transcriptionProvider: "openai",
  chatProvider: "openai",
  ttsProvider: "elevenlabs",
  shortcut: "Control+Option"
};

let tray;
let panelWindow;
let overlayWindow;
let appConfig = { ...defaultConfig };
let isPushToTalkPressed = false;
let cursorFollowTimer;

const getRendererUrl = () => {
  if (isDev) {
    return process.env.VITE_DEV_SERVER_URL;
  }
  return `file://${path.join(__dirname, "dist", "index.html")}`;
};

const createPanelWindow = () => {
  panelWindow = new BrowserWindow({
    width: 390,
    height: 620,
    show: false,
    resizable: false,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: "Clicky",
    backgroundColor: "#10131a",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  panelWindow.loadURL(getRendererUrl());
  panelWindow.on("blur", () => {
    if (!isDev) {
      panelWindow.hide();
    }
  });
};

const createOverlayWindow = () => {
  const primaryDisplay = screen.getPrimaryDisplay();
  overlayWindow = new BrowserWindow({
    x: primaryDisplay.bounds.x,
    y: primaryDisplay.bounds.y,
    width: primaryDisplay.bounds.width,
    height: primaryDisplay.bounds.height,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  overlayWindow.setIgnoreMouseEvents(true);
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.loadURL(`${getRendererUrl()}#overlay`);
};

const sendCursorPositionToOverlay = () => {
  if (!overlayWindow || overlayWindow.isDestroyed()) {
    return;
  }

  const cursorScreenPoint = screen.getCursorScreenPoint();
  const displayForCursor = screen.getDisplayNearestPoint(cursorScreenPoint);
  const overlayBounds = overlayWindow.getBounds();

  if (
    displayForCursor.bounds.x !== overlayBounds.x ||
    displayForCursor.bounds.y !== overlayBounds.y ||
    displayForCursor.bounds.width !== overlayBounds.width ||
    displayForCursor.bounds.height !== overlayBounds.height
  ) {
    overlayWindow.setBounds(displayForCursor.bounds, false);
  }

  overlayWindow.webContents.send("overlay:cursor-position", {
    x: Math.round(cursorScreenPoint.x - displayForCursor.bounds.x),
    y: Math.round(cursorScreenPoint.y - displayForCursor.bounds.y)
  });
};

const startCursorFollowing = () => {
  if (cursorFollowTimer) {
    return;
  }
  cursorFollowTimer = setInterval(sendCursorPositionToOverlay, 33);
  sendCursorPositionToOverlay();
};

const stopCursorFollowing = () => {
  if (!cursorFollowTimer) {
    return;
  }
  clearInterval(cursorFollowTimer);
  cursorFollowTimer = undefined;
};

const togglePanel = () => {
  if (!panelWindow) {
    return;
  }

  if (panelWindow.isVisible()) {
    panelWindow.hide();
    return;
  }

  const trayBounds = tray.getBounds();
  const panelBounds = panelWindow.getBounds();
  panelWindow.setPosition(
    Math.round(trayBounds.x + trayBounds.width / 2 - panelBounds.width / 2),
    Math.round(trayBounds.y + trayBounds.height + 8)
  );
  panelWindow.show();
};

const registerPushToTalkShortcut = () => {
  globalShortcut.unregisterAll();

  // Electron does not expose modifier-only release transitions cleanly across
  // all layouts. Control+Option+Space gives the MVP a reliable global toggle
  // without native helpers.
  globalShortcut.register("Control+Option+Space", () => {
    if (!isPushToTalkPressed) {
      isPushToTalkPressed = true;
      panelWindow?.webContents.send("push-to-talk:start");
      overlayWindow?.webContents.send("push-to-talk:start");
      overlayWindow?.showInactive();
      return;
    }

    isPushToTalkPressed = false;
    panelWindow?.webContents.send("push-to-talk:stop");
    overlayWindow?.webContents.send("push-to-talk:stop");
  });
};

const createTray = () => {
  const emptyIcon = nativeImage.createFromDataURL(
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAEklEQVR4AWP4//8/AyUYTFhAAABWpwP9V6M4AAAAAElFTkSuQmCC"
  );
  tray = new Tray(emptyIcon);
  tray.setToolTip("Clicky Electron");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open Clicky", click: togglePanel },
    { label: "Show Overlay", click: () => overlayWindow?.showInactive() },
    { label: "Hide Overlay", click: () => overlayWindow?.hide() },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() }
  ]));
  tray.on("click", togglePanel);
};

ipcMain.handle("config:get", () => appConfig);

ipcMain.handle("config:save", (_event, nextConfig) => {
  appConfig = {
    ...appConfig,
    ...nextConfig
  };
  return appConfig;
});

ipcMain.handle("overlay:set-text", (_event, text) => {
  overlayWindow?.webContents.send("overlay:text", String(text || ""));
  startCursorFollowing();
  overlayWindow?.showInactive();
});

ipcMain.handle("overlay:show", () => {
  startCursorFollowing();
  overlayWindow?.showInactive();
});

ipcMain.handle("overlay:hide", () => {
  stopCursorFollowing();
  overlayWindow?.hide();
});

ipcMain.handle("screen:capture", async () => {
  try {
    const primaryDisplay = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: {
        width: Math.round(primaryDisplay.size.width),
        height: Math.round(primaryDisplay.size.height)
      }
    });
    const primarySource = sources[0];
    if (!primarySource || primarySource.thumbnail.isEmpty()) {
      return {
        error: "No screen source was available. Check macOS Screen Recording permission for Electron."
      };
    }
    return {
      dataUrl: primarySource.thumbnail.toDataURL(),
      label: primarySource.name || "Primary screen"
    };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error)
    };
  }
});

app.whenReady().then(() => {
  app.dock?.hide();
  createPanelWindow();
  createOverlayWindow();
  createTray();
  registerPushToTalkShortcut();
});

app.on("will-quit", () => {
  stopCursorFollowing();
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", (event) => {
  event.preventDefault();
});
