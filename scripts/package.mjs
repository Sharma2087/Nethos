// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Produces release/Nethos-darwin-<arch>/Nethos.app. Everything is bundled into dist/, so node_modules is left out.
import { packager } from '@electron/packager';
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { notices } from './notices.mjs';
import { assertAppClosed, desktopBuildDigest, macBundleInfo, packageOutput } from './launch.mjs';
import pkg from '../package.json' with {type: 'json'};

notices();
const out = packageOutput();
assertAppClosed(path.join(out, 'Nethos-darwin-' + process.arch, 'Nethos.app'));
const digest = desktopBuildDigest();

const paths = await packager({
  dir: '.',
  // Staging lets a build be checked without replacing files beneath a running app.
  out,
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
    const info = macBundleInfo(app);
    if (!info?.CFBundleIconFile ||
        !readFileSync(path.join(app, 'Contents/Resources', info.CFBundleIconFile)).equals(readFileSync('assets/icon.icns'))) {
      throw Error('Expected the Nethos name and icon in the Mac app. Check the bundle before launching.');
    }
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], {stdio: 'inherit'});
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], {stdio: 'inherit'});
  }
}
if (desktopBuildDigest() !== digest) throw Error('Build inputs changed while packaging. Run npm run package again.');
writeFileSync(path.join(out, 'build-' + process.arch), digest);
writeFileSync(path.join(out, 'current-build.json'), JSON.stringify({
  version: 1, product: pkg.productName, productVersion: pkg.version,
  packagedAt: new Date().toISOString(), buildHash: digest,
  app: path.relative(out, apps[0]),
}, null, 2) + '\n');
console.log('Packaged:', apps.join(', '));
