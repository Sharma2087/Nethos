// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

// A conservative inventory for packaged apps. Include all installed production
// dependencies, even when a bundler can eliminate their unused code.
export function notices() {
  const read = path => readFileSync(path, 'utf8');
  const lock = JSON.parse(read('package-lock.json'));
  const sections = [read('THIRD_PARTY_NOTICES.md')];
  for (const [dir, entry] of Object.entries(lock.packages)) {
    if (!dir || entry.dev) continue;
    const pkg = JSON.parse(read(join(dir, 'package.json')));
    if (pkg.version !== entry.version) throw Error('Reinstall locked dependencies with npm ci');
    const names = readdirSync(dir).filter(n => /^(licen[sc]e|copying|notice)([.-]|$)/i.test(n)
      && statSync(join(dir,n)).isFile()).sort();
    const files = names.map(n => join(dir,n));
    if (pkg.name === 'standardwebhooks' && !files.length) files.push('licenses/standardwebhooks-MIT.txt');
    if (!files.length) throw Error('Review missing license for ' + pkg.name);
    sections.push(pkg.name + '@' + pkg.version + '\n' + entry.resolved, ...files.map(read));
  }
  const fonts = 'docs/field-guide/fonts';
  for (const file of readdirSync(fonts).filter(f => f.endsWith('-OFL.txt')).sort()) {
    sections.push(file, read(join(fonts,file)));
  }
  sections.push('Electron',read('node_modules/electron/LICENSE'));
  writeFileSync('dist/THIRD_PARTY_NOTICES.txt', sections.join('\n\n'));
}
