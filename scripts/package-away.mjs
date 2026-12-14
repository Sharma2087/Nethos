// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Maintainer build. The optional module is a separate file, never inside the desktop bundle.
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdirSync, existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('..',import.meta.url)));
const root=resolve(process.env.NETHOS_PACKAGE_OUT || 'release/phone-preview');
if (!existsSync('remote/node_modules/@simplewebauthn/browser')) {
  throw new Error('This optional build requires Nethos Remote in remote/. See docs/away-access.md or use npm run package for desktop only.');
}
const files=['index.html','app.js','style.css','icon.png','manifest.webmanifest','sw.js',
  '../node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js'];
const assets=Object.fromEntries(files.map(f=>[f,readFileSync(join('remote/web',f),'base64')]));
const addon=await build({entryPoints:['remote/src/addon.mjs'],platform:'node',target:'node20',
  bundle:true,format:'cjs',write:false,minify:true,
  define:{NETHOS_PHONE_FILES:JSON.stringify(assets),'import.meta.url':'undefined'}});
const bytes=addon.outputFiles[0].contents;
const digest=createHash('sha256').update(bytes).digest('hex');
const env={...process.env,NETHOS_ADDON_DIGEST:digest,NETHOS_PACKAGE_OUT:root};
if (process.argv.includes('--module-only')) {
  mkdirSync(root,{recursive:true});
  writeFileSync(join(root,'Nethos Remote.cjs'),bytes);
} else {
  for(const args of [['scripts/build.mjs'],['node_modules/vite/bin/vite.js','build'],['scripts/package.mjs']])
    execFileSync(process.execPath,args,{stdio:'inherit',env});
  writeFileSync(join(root,'Nethos-darwin-'+process.arch,'Nethos Remote.cjs'),bytes);
}
console.log('Optional companion SHA-256',digest);
