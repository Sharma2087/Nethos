// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {lstat,readFile} from 'node:fs/promises';
import path from 'node:path';

// Only fixed marker names under the selected root. Never run discovered commands
// or include the contents of project guidance in the onboarding response.
export async function setupFacts(root:string) {
  const marker=async(name:string)=>{
    if (!root || !path.isAbsolute(root)) return false;
    try {const s=await lstat(path.join(root,name));return s.isFile() && s.size<=512*1024;} catch{return false;}
  };
  const guidance=[];
  for(const name of ['AGENTS.md','CLAUDE.md','README.md','.gitlab-ci.yml']) if(await marker(name)) guidance.push(name);
  const candidates:string[]=[];
  if(await marker('package.json')) {
    try {
      const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
      if (typeof pkg.scripts?.test==='string' && !pkg.scripts.test.includes('no test specified')) candidates.push('npm test');
    } catch { /* No trustworthy script name. */ }
  }
  if(await marker('Cargo.toml')) candidates.push('cargo test');
  if(await marker('go.mod')) candidates.push('go test ./...');
  if(await marker('pytest.ini')) candidates.push('python -m pytest');
  return {guidance,candidates};
}
