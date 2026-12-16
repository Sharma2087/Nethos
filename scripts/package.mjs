// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Produces release/Nethos-darwin-<arch>/Nethos.app. Everything is bundled into dist/, so node_modules is left out.
import { packager } from '@electron/packager';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { notices } from './notices.mjs';
import pkg from '../package.json' with {type: 'json'};

notices();

const paths = await packager({
  dir: '.',
  // Staging lets a build be checked without replacing files beneath a running app.
  out: process.env.NETHOS_PACKAGE_OUT || process.env.CROSSOVER_PACKAGE_OUT || 'release',
  overwrite: true,
  platform: 'darwin',
  arch: process.arch,
  name: pkg.productName,
  appCopyright: pkg.copyright,
  appBundleId: 'local.nethos.dashboard',
  appCategoryType: 'public.app-category.developer-tools',
  icon: 'assets/icon.icns',
  usageDescription: {
    DesktopFolder: 'Nethos reads projects on your Desktop to show local branches and changes.',
    DocumentsFolder: 'Nethos reads projects in Documents to show local branches and changes.',
    DownloadsFolder: 'Nethos reads projects in Downloads to show local branches and changes.',
  },
  // Keep the CLI executable and PDF directly accessible to macOS.
  asar: false,
  prune: false,
  // Bundle only the runtime, its public assets and the command-line launchers.
  ignore: file => file !== '' && !/^\/(?:LICENSE|package\.json|bin(?:\/(?:nethos|crossover))?|dist(?:\/(?:main\.cjs|cli\.cjs|server\.cjs|THIRD_PARTY_NOTICES\.txt|ui(?:\/.*)?))?)$/.test(file),
});
const apps = paths.map(dir => path.join(dir, 'Nethos.app'));
// Changing the Electron bundle name invalidates its inherited signature.
// Use only a local ad hoc identity. Distribution signing is a separate release step.
if (process.platform === 'darwin') {
  for (const app of apps) {
    // app.setName alone cannot set the name or icon in Finder and the Dock.
    const info = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert','json','-o','-',path.join(app,'Contents/Info.plist')], {encoding:'utf8'}));
    if (['CFBundleName','CFBundleDisplayName','CFBundleExecutable'].some(key => info[key] !== 'Nethos') ||
        info.CFBundleIdentifier !== 'local.nethos.dashboard' ||
        !readFileSync(path.join(app, 'Contents/Resources', info.CFBundleIconFile)).equals(readFileSync('assets/icon.icns'))) {
      throw Error('Expected the Nethos name and icon in the Mac app. Check the bundle before launching.');
    }
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], {stdio: 'inherit'});
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], {stdio: 'inherit'});
  }
}
console.log('Packaged:', apps.join(', '));
