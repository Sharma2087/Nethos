// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// macOS derives Dock and application switcher identity from the running bundle.
import { spawnSync, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import electron from 'electron';

export function desktop() {
  if (process.platform !== 'darwin') return { binary: electron, args: ['.'] };
  const out = path.resolve(process.env.NETHOS_PACKAGE_OUT || 'release/desktop');
  const app = path.join(out, 'Nethos-darwin-' + process.arch, 'Nethos.app');
  const binary = path.join(app, 'Contents/MacOS/Nethos');
  const stamp = path.join(out, 'build-' + process.arch);
  const hash = createHash('sha256');
  for (const file of ['package.json', 'package-lock.json', 'scripts/package.mjs', 'scripts/notices.mjs',
    'bin/nethos', 'bin/crossover', 'LICENSE', 'assets/icon.icns', 'dist/main.cjs','dist/server.cjs','dist/cli.cjs',
    ...readdirSync('dist/ui',{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name)).sort()]) {
    if (existsSync(file)) hash.update(file).update(readFileSync(file));
  }
  const digest = hash.digest('hex');
  if (!existsSync(binary) || !existsSync(stamp) || readFileSync(stamp,'utf8') !== digest) {
    if (existsSync(binary) && execFileSync('/bin/ps',['-axo','comm='],{encoding:'utf8'}).split('\n').includes(binary))
      throw new Error('Quit the running Nethos build and try again to load the update.');
    execFileSync(process.execPath,['scripts/package.mjs'],{stdio:'inherit',env:{...process.env,NETHOS_PACKAGE_OUT:out}});
    writeFileSync(stamp,digest);
  }
  return { binary, args: [] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const {binary,args} = desktop();
  const result = spawnSync(binary,[...args,...process.argv.slice(2)],{stdio:'inherit'});
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
