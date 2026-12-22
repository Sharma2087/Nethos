// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import type { FolderAccessCallbacks } from '../src/server/folder-access';

// Exercise the desktop entry point with a fake Mac shell and no real windows, profile or server.
const esbuild = createRequire(path.resolve('package.json'))('esbuild') as typeof import('esbuild');
const entry = esbuild.transformSync(readFileSync('src/desktop/main.ts','utf8'), {loader:'ts',format:'cjs'}).code;

function launch(ownsProfile: boolean, fail = false, fixture: { platform?: string; serverError?: unknown; canceled?: boolean; filePaths?: string[] } = {}) {
  const state = { name:'', menuName:'', servers:0, created:0, shown:0, quits:0, closes:0, error:'', external: [] as string[], dialogs: [] as unknown[] };
  let serverOptions: { folderAccess?: FolderAccessCallbacks } | undefined;
  const app = Object.assign(new EventEmitter(), {
    setName: (name:string) => { state.name = name; },
    setAboutPanelOptions: () => {},
    requestSingleInstanceLock: () => ownsProfile,
    getPath: () => '/Users/fixture',
    whenReady: async () => {},
    quit: () => { state.quits++; },
  });
  class Window {
    static windows: Window[] = [];
    static getAllWindows() { return Window.windows; }
    static getFocusedWindow() { return undefined; }
    webContents = Object.assign(new EventEmitter(), {setWindowOpenHandler() {}});
    constructor(public options: {title:string;show:boolean}) {
      state.created++;
      Window.windows.push(this);
    }
    isDestroyed() { return false; }
    destroy() { Window.windows = []; }
    isMinimized() { return false; }
    async loadURL(url:string) { if (fail) throw Error(url); }
    show() { state.shown++; }
    focus() {}
  }
  const imports: Record<string,unknown> = {
    'electron': { app, BrowserWindow:Window, powerMonitor:new EventEmitter(), nativeTheme:{},
      Menu:{
        buildFromTemplate(items:{role?:string;label?:string}[]) { return items; },
        setApplicationMenu(items:{role?:string;label?:string}[]) {
          if (items[0]?.role==='appMenu') state.menuName=items[0].label ?? '';
        },
      }, Notification:{isSupported:()=>false},
      shell:{openExternal:async(url:string)=>{ state.external.push(url); }},
      dialog:{
        showErrorBox:(title:string, message:string)=>{ state.error = title + message; },
        showOpenDialog:async(...args:unknown[])=>{
          state.dialogs.push(args[args.length-1]);
          return {canceled:fixture.canceled ?? false,filePaths:fixture.filePaths ?? ['/Users/fixture/Documents/Project']};
        },
      } },
    'node:fs': {existsSync:()=>false},
    'node:path':path,
    '../../package.json':JSON.parse(readFileSync('package.json','utf8')),
    '../core/profile':{PROFILE:{}},
    '../core/appearance':{loadAppearance:()=>({theme:'system'})},
    '../server':{startServer:async(options:{folderAccess?:FolderAccessCallbacks})=>{ state.servers++; serverOptions = options; if (fixture.serverError) throw fixture.serverError; return {
      url:'http://127.0.0.1:4319/#token=private-fixture',
      close:async()=>{ state.closes++; },
    }; }},
    './phone-launcher':{},
  };
  runInNewContext(entry, {require:(id:string)=>imports[id], __dirname:'.',
    process:{platform:fixture.platform ?? 'darwin', argv:[]}, setTimeout:()=>{}, setInterval:()=>{}, setImmediate:globalThis.setImmediate});
  return {state, app, Window, serverOptions:()=>serverOptions};
}

test('a second launch reopens one branded desktop without starting another profile writer',async()=>{
  const secondary = launch(false);
  const {state,app,Window} = launch(true);
  await Promise.resolve();
  app.emit('activate');
  app.emit('second-instance');
  await setImmediate();
  assert.equal(secondary.state.quits,1);
  assert.equal(secondary.state.servers,0);
  assert.equal(state.name,'Nethos');
  assert.equal(state.menuName,'Nethos');
  assert.equal(state.created,1);
  assert.equal(Window.windows[0].options.title,'Nethos');
  assert.ok(state.shown>0);
  Window.windows[0].destroy();
  app.emit('second-instance');
  await setImmediate();
  assert.equal(state.created,2);
  assert.equal(state.servers,1);
});

test('the Mac launcher rejects a cached bundle with the developer runtime identity', {skip:process.platform!=='darwin'}, async t=>{
  const {macBundleInfo}=await import(pathToFileURL(path.resolve('scripts/launch.mjs')).href);
  const app=mkdtempSync(path.join(tmpdir(),'nethos-identity-'));
  t.after(()=>rmSync(app,{recursive:true,force:true}));
  mkdirSync(path.join(app,'Contents'));
  const plist=path.join(app,'Contents/Info.plist');
  const info={CFBundleName:'Nethos',CFBundleDisplayName:'Nethos',CFBundleExecutable:'Nethos',CFBundleIdentifier:'local.nethos.dashboard'};
  assert.equal(macBundleInfo(app),undefined);
  writeFileSync(plist,JSON.stringify(info));
  assert.deepEqual(macBundleInfo(app),info);
  for (const key of Object.keys(info)) {
    writeFileSync(plist,JSON.stringify({...info,[key]:'Electron'}));
    assert.equal(macBundleInfo(app),undefined,key);
  }
});

test('packaging and launch share one output with consistent preview overrides', async()=>{
  const {packageOutput}=await import(pathToFileURL(path.resolve('scripts/launch.mjs')).href);
  assert.equal(packageOutput({}),path.resolve('release/desktop'));
  assert.equal(packageOutput({CROSSOVER_PACKAGE_OUT:'legacy-preview'}),path.resolve('legacy-preview'));
  assert.equal(packageOutput({NETHOS_PACKAGE_OUT:'preview',CROSSOVER_PACKAGE_OUT:'legacy-preview'}),path.resolve('preview'));
});

test('a valid build is reused and a changed input or bundle identity invalidates it', {skip:process.platform!=='darwin'}, async t=>{
  const {desktopBuildDigest,isCurrentDesktop}=await import(pathToFileURL(path.resolve('scripts/launch.mjs')).href);
  const dir=mkdtempSync(path.join(tmpdir(),'nethos-build-cache-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const app=path.join(dir,'Nethos.app');
  mkdirSync(path.join(app,'Contents/MacOS'),{recursive:true});
  writeFileSync(path.join(app,'Contents/MacOS/Nethos'),'fixture');
  const info={CFBundleName:'Nethos',CFBundleDisplayName:'Nethos',CFBundleExecutable:'Nethos',CFBundleIdentifier:'local.nethos.dashboard'};
  writeFileSync(path.join(app,'Contents/Info.plist'),JSON.stringify(info));
  const stamp=path.join(dir,'build');
  mkdirSync(path.join(dir,'dist/ui'),{recursive:true});
  const input=path.join(dir,'dist/ui/index.html');
  writeFileSync(input,'original');
  const digest=desktopBuildDigest(dir);
  writeFileSync(stamp,digest);
  assert.equal(isCurrentDesktop(app,stamp,digest),true);
  writeFileSync(input,'updated');
  const changed=desktopBuildDigest(dir);
  assert.notEqual(changed,digest);
  assert.equal(isCurrentDesktop(app,stamp,changed),false);
  writeFileSync(path.join(app,'Contents/Info.plist'),JSON.stringify({...info,CFBundleName:'Electron'}));
  assert.equal(isCurrentDesktop(app,stamp,digest),false);
});

test('packaging refuses an active or uninspectable exact app without stopping it', async t=>{
  const {assertAppClosed}=await import(pathToFileURL(path.resolve('scripts/launch.mjs')).href);
  const dir=mkdtempSync(path.join(tmpdir(),'nethos-build-in-use-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(path.join(dir,'Contents/MacOS'),{recursive:true});
  const binary=path.join(dir,'Contents/MacOS/Nethos');
  writeFileSync(binary,'fixture');
  const inspect=(result:unknown)=>(target:string)=>{ assert.equal(target,binary); return result; };
  assert.doesNotThrow(()=>assertAppClosed(dir,inspect({status:1,stdout:'',stderr:''})));
  for (const result of [{status:0,stdout:'123\n',stderr:''},{status:1,stdout:'',stderr:'denied'},{status:null,error:Error('denied')}]) {
    assert.throws(()=>assertAppClosed(dir,inspect(result)),/confirm that Nethos is closed/);
  }
});

test('the bare source CLI prefers the current desktop bundle over a legacy copy', async t=>{
  const dir=mkdtempSync(path.join(tmpdir(),'nethos-source-launch-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  mkdirSync(path.join(dir,'bin'));
  mkdirSync(path.join(dir,'dist'));
  writeFileSync(path.join(dir,'bin/nethos'),readFileSync('bin/nethos'),{mode:0o755});
  writeFileSync(path.join(dir,'dist/cli.cjs'),'fixture');
  for (const [folder,label] of [['release/desktop','current'],['release','legacy']]) {
    const binary=path.join(dir,folder,'Nethos-darwin-arm64/Nethos.app/Contents/MacOS/Nethos');
    mkdirSync(path.dirname(binary),{recursive:true});
    writeFileSync(binary,`#!/bin/sh\nprintf '${label}\\n'\n`,{mode:0o755});
  }
  const result=spawnSync('/bin/sh',[path.join(dir,'bin/nethos'),'version'],{encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:dir}});
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout,'current\n');
});

test('quit waits a turn for native cancellation and ignores Dock activation during cleanup',async()=>{
  const {state,app,Window} = launch(true);
  await setImmediate();
  let prevented = 0;
  const event = {preventDefault(){ prevented++; }};
  app.emit('before-quit',event);
  app.emit('before-quit',event);
  Window.windows[0].destroy();
  app.emit('activate');
  app.emit('second-instance');
  await Promise.resolve();
  assert.equal(state.quits,0);
  await setImmediate();
  assert.equal(state.closes,1);
  assert.equal(state.created,1);
  assert.equal(state.quits,1);
  assert.equal(state.error,'');
  app.emit('before-quit',event);
  assert.equal(prevented,2);
});

test('a failed launch leaves no hidden window or private launch URL in the error dialog',async()=>{
  const {state,Window} = launch(true,true);
  await setImmediate();
  assert.equal(state.quits,1);
  assert.equal(Window.windows.length,0);
  assert.match(state.error,/Nethos/);
  assert.doesNotMatch(state.error,/token|private-fixture|127\.0\.0\.1/);
});

test('desktop folder recovery only opens fixed settings and a user-controlled directory picker', async () => {
  const desktop = launch(true);
  await setImmediate();
  const callbacks = desktop.serverOptions()?.folderAccess;
  assert.ok(callbacks?.openSettings && callbacks.chooseFolder);
  assert.equal(desktop.state.external.length, 0);
  assert.equal(desktop.state.dialogs.length, 0, 'startup never requests or grants folder access');
  await callbacks.openSettings();
  assert.deepEqual(desktop.state.external, ['x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders']);
  const selected = await callbacks.chooseFolder('/Users/fixture/Documents/Project');
  assert.deepEqual(JSON.parse(JSON.stringify(selected)), { canceled: false, path: '/Users/fixture/Documents/Project' });
  const options = JSON.parse(JSON.stringify(desktop.state.dialogs[0]));
  assert.deepEqual(options.properties, ['openDirectory']);
  assert.equal(options.defaultPath, '/Users/fixture/Documents/Project');

  const canceled = launch(true, false, { canceled: true, filePaths: [] });
  await setImmediate();
  assert.deepEqual(JSON.parse(JSON.stringify(await canceled.serverOptions()?.folderAccess?.chooseFolder?.())), { canceled: true });
  const other = launch(true, false, { platform: 'linux' });
  await setImmediate();
  assert.equal(other.serverOptions()?.folderAccess, undefined);
});

test('native launch errors distinguish protected project folders from a profile problem without exposing the path', async () => {
  for (const code of ['EPERM', 'EACCES']) {
    const failure = Object.assign(Error('sensitive fixture error'), {code,path:'/Users/fixture/Documents/PrivateProject/.git'});
    const desktop = launch(true, false, { serverError: failure });
    await setImmediate();
    assert.match(desktop.state.error, /Documents/);
    assert.match(desktop.state.error, /Files & Folders/);
    assert.doesNotMatch(desktop.state.error, /PrivateProject|sensitive fixture error|profile|Full Disk/);
    assert.equal(desktop.state.external.length, 0);
    assert.equal(desktop.state.dialogs.length, 0);
  }
});
