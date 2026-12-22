// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { app, BrowserWindow, dialog, Menu, nativeTheme, Notification, powerMonitor, powerSaveBlocker, shell } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import pkg from '../../package.json';
import { PROFILE } from '../core/profile';
import { loadAppearance, type Appearance } from '../core/appearance';
import { startServer, type ServerHandle } from '../server';
import {phoneLauncher} from './phone-launcher';
declare const NETHOS_ADDON_DIGEST: string;

let handle: ServerHandle | undefined;
let startingServer: Promise<ServerHandle> | undefined;
let opening: Promise<BrowserWindow> | undefined;

// The operating system only receives fixed text. The destination stays in this process.
let nativeNotice: { notice: Notification; ids: string[] } | undefined;
async function revealNotice(ids: string[]) {
  const win = await showWorkspace();
  const target = ids.length === 1 ? ids[0] : 'center';
  if (target !== 'center' && !/^[0-9a-f-]{36}$/i.test(target)) return;
  if (!handle || new URL(win.webContents.getURL()).origin !== new URL(handle.url).origin) return;
  await win.webContents.executeJavaScript(`sessionStorage.setItem('nethos-notice-target',${JSON.stringify(target)}); window.dispatchEvent(new Event('nethos-open-notices')); void 0`);
}
function nativeAlerts() {
  if (process.platform !== 'darwin' || !Notification.isSupported()) return;
  return {
    show(ids: string[]) {
      if (BrowserWindow.getFocusedWindow()) return;
      const all = [...new Set([...(nativeNotice?.ids ?? []),...ids])];
      nativeNotice?.notice.close();
      const notice = new Notification({ title:'Nethos', body:'New activity is ready to review.', silent:true });
      nativeNotice = {notice,ids:all};
      notice.once('click', () => { void revealNotice(all).catch(() => {}); });
      const forget = () => { if (nativeNotice?.notice === notice) nativeNotice = undefined; };
      notice.once('close',forget);
      notice.once('failed',forget);
      try { notice.show(); } catch { forget(); }
    },
    reconcile(unread: Set<string>) {
      if (nativeNotice && nativeNotice.ids.every(id => !unread.has(id))) {
        nativeNotice.notice.close();
        nativeNotice = undefined;
      }
    },
  };
}

/** The page's own background, shown while it loads. */
const solid = () => (nativeTheme.shouldUseDarkColors ? '#101113' : '#f6f3ec');

/**
 * The theme goes to nativeTheme, which also sets the page's prefers-color-scheme. Glass is drawn
 * by the page over its own backdrop. The window is never transparent: Chromium doesn't clear a
 * transparent window between frames, so the old layout stays painted under the new one
 * (2026-11-05, macOS vibrancy behind a transparent page).
 */
function applyAppearance(win: BrowserWindow, a: Appearance): void {
  nativeTheme.themeSource = a.theme;
  win.setBackgroundColor(solid());
}

async function openWindow(): Promise<BrowserWindow> {
  startingServer ??= startServer({
    uiDir: path.join(__dirname, 'ui'),
    // A staged desktop preview can use a separate loopback origin, just like the standalone server.
    ...(process.argv.includes('--port=0') ? { port: 0 } : { preferPort: 4319 }),
    desktopAlerts: nativeAlerts(),
    folderAccess: process.platform === 'darwin' ? {
      openSettings: () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'),
      async chooseFolder(suggestedFolder) {
        const options = {
          title: 'Allow project folder access',
          buttonLabel: 'Use this folder',
          properties: ['openDirectory' as const],
          ...(suggestedFolder ? { defaultPath: suggestedFolder } : {}),
        };
        const owner = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
        const result = owner && !owner.isDestroyed() ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
        return { canceled: result.canceled, ...(!result.canceled && result.filePaths[0] ? { path: result.filePaths[0] } : {}) };
      },
    } : undefined,
    phoneLauncher: app.isPackaged && process.platform==='darwin' ? phoneLauncher(NETHOS_ADDON_DIGEST) : undefined,
    idleSleepBlocker: powerSaveBlocker,
    onAppearance: (a) => BrowserWindow.getAllWindows().forEach((w) => applyAppearance(w, a)),
  }).catch(error => { startingServer = undefined; throw error; });
  handle = await startingServer;
  nativeTheme.themeSource = loadAppearance().theme;
  const win = new BrowserWindow({
    show: false,
    width: 1480,
    height: 940,
    minWidth: 1040,
    minHeight: 640,
    title: pkg.productName,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 10, y: 19 },
    backgroundColor: solid(),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, disableHtmlFullscreenWindowResize: process.platform === 'darwin' },
  });
  // HTML fullscreen can exit before macOS finishes animating into a new Space.
  // A simple fullscreen window stays on this display and restores its previous size synchronously.
  if (process.platform === 'darwin') {
    let expandedHere = false;
    win.webContents.on('enter-html-full-screen', () => {
      if (win.isFullScreen() || win.isSimpleFullScreen()) return;
      win.setSimpleFullScreen(true);
      expandedHere = true;
    });
    const restore = () => {
      if (expandedHere && !win.isDestroyed()) win.setSimpleFullScreen(false);
      expandedHere = false;
    };
    win.webContents.on('leave-html-full-screen',restore);
    win.webContents.on('render-process-gone',restore);
  }
  // Links open in the default browser; the window itself never leaves the local UI.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${handle!.port}/`)) e.preventDefault();
  });
  try {
    await win.loadURL(handle.url);
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
  return win;
}

/** Launch, Dock activation and a second Terminal invocation can arrive together. */
async function showWorkspace() {
  if (quitting) throw new Error('Nethos is closing.');
  if (!opening && !BrowserWindow.getAllWindows().length)
    opening = openWindow().finally(() => { opening = undefined; });
  const win = opening ? await opening : BrowserWindow.getAllWindows()[0];
  if (quitting) throw new Error('Nethos is closing.');
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

function launchError(error: unknown) {
  if (quitting) return;
  // A load failure can include the private launch URL. Never put that URL in a dialog.
  const code = (error as NodeJS.ErrnoException)?.code;
  const blocked = (error as NodeJS.ErrnoException)?.path;
  const folder = typeof blocked === 'string' && ['Documents', 'Desktop', 'Downloads'].find(name => {
    const root = path.join(app.getPath('home'), name);
    return blocked === root || blocked.startsWith(root + path.sep);
  });
  const advice = code === 'ENOSPC' ? 'Free some disk space and reopen Nethos.' :
    code === 'EACCES' || code === 'EPERM' ? folder
      ? `Nethos couldn’t read a folder in ${folder}. Open System Settings → Privacy & Security → Files & Folders, review ${folder} Folder access for Nethos, then reopen the app. If access is already enabled, check the folder’s Sharing & Permissions in Finder.`
      : 'Nethos couldn’t access a required folder. Check its Sharing & Permissions in Finder, then reopen the app.' :
    'Reopen Nethos. If it still won’t start, quit the app and run npm ci and npm start in the source folder.';
  dialog.showErrorBox('Nethos couldn’t open', advice);
  app.quit();
}

/** The dock shows how many things wait on you, so you see it without opening the window. */
function badge(): void {
  const tick = () =>
    handle
      ?.waiting()
      .then((n) => app.dock?.setBadge(n ? String(n) : ''))
      .catch(() => {});
  setTimeout(tick, 15_000);
  setInterval(tick, 60_000);
}

async function openFieldGuide(): Promise<void> {
  try {
    const error = await shell.openPath(path.join(__dirname, 'ui', 'Nethos-Field-Guide.pdf'));
    if (error) dialog.showErrorBox('Couldn’t open the Nethos Field Guide', error);
  } catch (error) {
    dialog.showErrorBox('Couldn’t open the Nethos Field Guide', error instanceof Error ? error.message : String(error));
  }
}

function openHelpView(event: 'nethos-welcome' | 'nethos-handbook') {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  void window?.webContents.executeJavaScript(`window.dispatchEvent(new Event('${event}')); void 0`).catch(() => {});
}

app.setName(pkg.productName);
// Preserve the local preferences of upgrades without overriding a caller's isolated profile.
if (PROFILE.reuseDesktop && !app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', PROFILE.support);
}
function startDesktop() {
  app.setAboutPanelOptions({
    applicationName: pkg.productName,
    applicationVersion: pkg.version,
    copyright: pkg.copyright,
    credits: `Created by ${pkg.author}\n${pkg.license} License`,
  });
  powerMonitor.on('resume', () => handle?.resume());
  // Packaged builds get their icon from the bundle. Only app:dev uses the source asset.
  const devIcon = path.join(__dirname, '..', 'assets', 'icon.png');
  if (existsSync(devIcon)) app.dock?.setIcon(devIcon);
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const, label: pkg.productName }] : []),
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }],
      },
      { role: 'windowMenu' },
      { role: 'help', submenu: [
        { label: 'Nethos handbook', click: () => openHelpView('nethos-handbook') },
        { label: 'Welcome tour', click: () => openHelpView('nethos-welcome') },
        { label: 'Nethos Field Guide', click: openFieldGuide },
      ] },
    ]),
  );
  badge();
  app.on('activate', () => { void showWorkspace().catch(launchError); });
  return showWorkspace();
}
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
// Let the owned container finish cleanup before Electron closes the process.
let quitting = false;
app.on('before-quit', event => {
  if (!handle) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  // With no container running, cleanup can finish inside the original
  // before-quit event. Let Electron finish cancelling it before quitting again.
  void handle.close().finally(() => setImmediate(() => {
    handle = undefined;
    app.quit();
  }));
});

// Keep one desktop writer per browser profile. The demo supplies a separate user-data-dir.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => { void showWorkspace().catch(launchError); });
  void app.whenReady().then(startDesktop).catch(launchError);
} else {
  app.quit();
}
