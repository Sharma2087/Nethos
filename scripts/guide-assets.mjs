// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { lstatSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const publicRoot = 'ui/public/';
const manual = publicRoot + 'Nethos-Manual.md';
const types = { '.md':'text/markdown; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg' };
const outputPath = name => name.startsWith(publicRoot) ? name.slice(publicRoot.length) : name;

// Follow only links from the public manual. The development docs folder also
// contains private notes. Never copy it wholesale or include source/test files.
function collect() {
  const listed = new Set(readFileSync(root + 'scripts/public-files.txt', 'utf8').trim().split(/\r?\n/));
  const assets = new Map();
  const queue = new Set([manual]);
  for (const name of queue) {
    const file = root + name;
    const out = outputPath(name);
    const type = types[path.extname(name)];
    if (!type || !listed.has(name) || !lstatSync(file).isFile()) throw Error('Unexpected guide asset: ' + name);
    if (!name.endsWith('.md')) {
      assets.set(out, { type, source:readFileSync(file) });
      continue;
    }
    const source = readFileSync(file,'utf8').replace(/\[([^\]\n]*)\]\(([^\s)]+)\)/g, (match, label, url) => {
      if (/^(?:https?:|mailto:|#)/.test(url)) return match;
      const [relative, fragment] = url.split('#');
      const target = path.join(path.dirname(name), relative);
      if (!listed.has(target)) throw Error('Unlisted guide link in ' + name + ' → ' + target);
      if (/^(?:src|test)\/.+\.ts$/.test(target)) return '`' + target + '`';
      const dest = outputPath(target);
      if (!target.startsWith(publicRoot) && !listed.has(publicRoot + dest)) {
        if (!target.startsWith('docs/') && target !== 'SECURITY.md') throw Error('Unexpected guide link: ' + target);
        queue.add(target);
      }
      const link = path.relative(path.dirname(out), dest);
      return '[' + label + '](' + link + (fragment ? '#' + fragment : '') + ')';
    });
    assets.set(out, {type,source});
  }
  return assets;
}

export function guideAssets() {
  return {
    name:'nethos-guides',
    configureServer(server) {
      const assets = collect();
      server.middlewares.use((req, res, next) => {
        const asset = assets.get(req.url?.split('?')[0].slice(1));
        if (!asset) return next();
        res.setHeader('Content-Type', asset.type);
        res.end(asset.source);
      });
    },
    generateBundle() {
      for (const [fileName, {source}] of collect()) this.emitFile({type:'asset',fileName,source});
    },
  };
}
