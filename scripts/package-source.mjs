// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Package the reviewed desktop tree without reading unlisted directories or Git history.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
  chmodSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync,
  renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import {dirname, join, posix} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const read = name => readFileSync(name,'utf8');
const files = read('scripts/public-files.txt').trim().split(/\r?\n/);
const listed = new Set(files);
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const base = 'nethos-' + pkg.version;
if (!/^nethos-\d+\.\d+\.\d+$/.test(base) || pkg.license !== 'MIT' || lock.packages[''].license !== 'MIT'
    || pkg.version !== lock.packages[''].version || !pkg.private) throw Error('Check release metadata');
for (const [key,dep] of Object.entries(lock.packages)) {
  if (!key) continue;
  const url = new URL(dep.resolved);
  if (url.origin !== 'https://registry.npmjs.org' || url.username || url.password || url.search || url.hash ||
      !/^sha512-[A-Za-z0-9+/]+=*$/.test(dep.integrity ?? '')) throw Error('Check locked dependency: '+key);
}
if (listed.size !== files.length || !['LICENSE','package.json','package-lock.json','scripts/public-files.txt',
    'CONTRIBUTING.md','SECURITY.md','THIRD_PARTY_NOTICES.md','.github/workflows/desktop.yml',
    '.github/ISSUE_TEMPLATE/bug.yml','.github/ISSUE_TEMPLATE/feature.yml',
    'README.md','ui/public/Nethos-Agent-Guide.md','ui/public/Nethos-Field-Guide.pdf','ui/public/Nethos-Manual.md'].every(f=>listed.has(f))) {
  throw Error('Incomplete or duplicate source list');
}
// The working directory can contain private files absent from the published tree.
// Check static and type-only imports against the manifest without adding files to it.
function checkImports(name, bytes) {
  if (!/\.tsx?$/.test(name)) return;
  for (const {fileName} of ts.preProcessFile(bytes.toString('utf8'), true, true).importedFiles) {
    if (!fileName.startsWith('.')) continue;
    const target = posix.join(posix.dirname(name), fileName.split('?')[0]);
    if (!['', '.ts', '.tsx', '/index.ts', '/index.tsx'].some(ext => listed.has(target + ext))) {
      throw Error('Missing public import in ' + name + ' → ' + fileName);
    }
  }
}
const out = process.env.NETHOS_SOURCE_OUT || 'release/source';
mkdirSync(out,{recursive:true});
const stage = mkdtempSync(join(out,'.source-'));
const built = new Set();
const relativeLink = new Map();
const epoch = new Date('2000-01-01T00:00:00Z');
try {
  for (const name of files) {
    const parts = name.split('/');
    if (!/^[a-zA-Z0-9_./-]+$/.test(name) || parts.some(p=>!p || p==='.' || p==='..')
        || /(^|\/)(data|dist|remote|out|node_modules|reports|research_notes|release|output|\.git|\.env)(\/|$)/.test(name)
        || /^docs\/(?:(?:handoff|plan|progress|spec)-|(?:open-source|product-plan|ux-audit)\.md$)/.test(name)
        || /\.(key|pem|sqlite|db|log|zip|dmg|p12)$/i.test(name)) throw Error('Excluded path: '+name);
    let parent = '';
    for (const part of parts.slice(0,-1)) {
      parent = join(parent,part);
      if (!lstatSync(parent).isDirectory()) throw Error('Expected source directory: '+parent);
    }
    const dest = join(stage,base,name);
    mkdirSync(dirname(dest),{recursive:true});
    const info = lstatSync(name);
    if (info.isSymbolicLink()) {
      const link = readlinkSync(name);
      const target = posix.join(dirname(name),link);
      if (posix.isAbsolute(link) || !listed.has(target)) throw Error('Unlisted link target: '+name);
      relativeLink.set(name,target);
      symlinkSync(link,dest);
    } else {
      if (!info.isFile()) throw Error('Expected source file: '+name);
      const bytes = readFileSync(name);
      checkImports(name,bytes);
      if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(bytes.toString('latin1'))) {
        throw Error('Review private material in '+name);
      }
      writeFileSync(dest,bytes);
      chmodSync(dest,name.startsWith('bin/') ? 0o755 : 0o644);
      built.add(name);
    }
    lutimesSync(dest,epoch,epoch);
  }
  for (const [name,target] of relativeLink) if (!built.has(target)) throw Error('Expected direct internal link: '+name);
  const filename = base+'.zip';
  execFileSync('/usr/bin/zip',['-Xqy',filename,'-@'],{
    cwd:stage,env:{TZ:'UTC'},input:files.map(f=>base+'/'+f+'\n').join(''),
  });
  const archive = join(out,filename);
  renameSync(join(stage,filename),archive);
  const sha = createHash('sha256').update(readFileSync(archive)).digest('hex');
  writeFileSync(archive+'.sha256',sha+'  '+filename+'\n');
  console.log(archive,files.length+' entries',sha);
} finally {
  rmSync(stage,{recursive:true,force:true});
}
