// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Check the distributable source and the built UI as separate file trees.
// A path that happens to exist outside dist/ui will fail in a desktop install.
import { readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

function check(root, pages, allowed) {
  const read = file => readFileSync(join(root,file),'utf8');
  let links = 0;
  for (const page of pages) {
    for (const [, url] of read(page).matchAll(/\]\(([^\s)]+)\)/g)) {
      if (/^(?:https?:|mailto:)/.test(url)) continue;
      const [path, anchor] = url.split('#').map(decodeURIComponent);
      const target = path ? posix.join(posix.dirname(page),path) : page;
      const stat = statSync(join(root,target),{throwIfNoEntry:false});
      if (path.startsWith('/') || target.startsWith('../') || !stat ||
          (allowed && !allowed.has(target) && ![...allowed].some(f=>f.startsWith(target.replace(/\/$/,'')+'/')))) {
        throw Error('Missing guide target in ' + page + ' → ' + url);
      }
      if (target.endsWith('.md')) {
        pages.add(target);
        if (anchor) {
          const ids = Array.from(read(target).matchAll(/^#+ (.+)$/gm), ([,s]) =>
            s.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu,'').replaceAll(' ','-'));
          if (!ids.includes(anchor)) throw Error('Missing heading in ' + page + ' → ' + url);
        }
      }
      links++;
    }
  }
  console.log(root + ' · ' + pages.size + ' Markdown pages · ' + links + ' local links verified');
}

const files = new Set(readFileSync('scripts/public-files.txt','utf8').trim().split(/\r?\n/));
check('.',new Set([...files].filter(f=>f.endsWith('.md'))),files);
check(process.argv[2] ?? 'dist/ui',new Set(['Nethos-Manual.md','Nethos-Agent-Guide.md']));
