// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// macOS derives Dock and application switcher identity from the running bundle.
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// The build stamp covers source files. macOS reads the app's identity from
// the bundle itself, which can have been replaced since the last build.
export function macBundleInfo(app) {
  const plist = path.join(app, 'Contents/Info.plist');
  const result = spawnSync('/usr/bin/plutil', ['-convert','json','-o','-',plist], {encoding:'utf8'});
  if (result.status !== 0) return;
  const info = JSON.parse(result.stdout);
  if (info.CFBundleIdentifier === 'local.nethos.dashboard' &&
      ['CFBundleName','CFBundleDisplayName','CFBundleExecutable'].every(key => info[key] === 'Nethos'))
    return info;
}

/** Packaging and normal launch must use the same app, including the legacy override. */
export function packageOutput(env = process.env) {
  return path.resolve(env.NETHOS_PACKAGE_OUT || env.CROSSOVER_PACKAGE_OUT || 'release/desktop');
}

export function desktopBuildDigest(root = '.') {
  const hash = createHash('sha256');
  for (const file of ['package.json', 'package-lock.json', 'scripts/package.mjs', 'scripts/launch.mjs', 'scripts/notices.mjs',
    'bin/nethos', 'bin/crossover', 'LICENSE', 'assets/icon.icns', 'dist/main.cjs','dist/server.cjs','dist/cli.cjs',
    ...readdirSync(path.join(root,'dist/ui'),{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
      .map(e=>path.relative(root,path.join(e.parentPath,e.name))).sort()]) {
    const input = path.join(root,file);
    if (existsSync(input)) hash.update(file).update(readFileSync(input));
  }
  return hash.digest('hex');
}

/** Inspect only this bundle's executable; never stop an app to replace it. */
export function assertAppClosed(app, inspect = binary => spawnSync('/usr/sbin/lsof', ['-t', '--', binary], {encoding:'utf8'})) {
  const binary = path.join(app, 'Contents/MacOS/Nethos');
  if (!existsSync(binary)) return;
  const use = inspect(binary);
  if (use.error || use.status !== 1 || use.stdout || use.stderr)
    throw new Error('Could not confirm that Nethos is closed. Choose Nethos → Quit Nethos, then try again.');
}

export function isCurrentDesktop(app, stamp, digest) {
  return existsSync(path.join(app, 'Contents/MacOS/Nethos')) && existsSync(stamp) &&
    readFileSync(stamp, 'utf8') === digest && !!macBundleInfo(app);
}

export function desktop() {
  // Importing the development runtime can download an extra copy on first use.
  // A Mac should only build or reopen the branded application.
  if (process.platform !== 'darwin') return { binary: createRequire(import.meta.url)('electron'), args: ['.'] };
  const out = packageOutput();
  const app = path.join(out, 'Nethos-darwin-' + process.arch, 'Nethos.app');
  const binary = path.join(app, 'Contents/MacOS/Nethos');
  const stamp = path.join(out, 'build-' + process.arch);
  const digest = desktopBuildDigest();
  if (!isCurrentDesktop(app, stamp, digest)) {
    if (existsSync(binary)) {
      assertAppClosed(app);
    }
    console.log('Preparing Nethos.app for this Mac…');
    execFileSync(process.execPath,['scripts/package.mjs'],{stdio:'inherit',env:{...process.env,NETHOS_PACKAGE_OUT:out}});
  }
  return { app, binary, args: [] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    const {app,binary,args} = desktop();
    if (app) console.log('Opening', app);
    const result = spawnSync(binary,[...args,...process.argv.slice(2)],{stdio:'inherit'});
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error('Nethos could not start.', error.message);
    process.exitCode = 1;
  }
}
