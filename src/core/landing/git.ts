// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { git, run, type RunResult } from '../util';
import type { Project } from '../types';
import type { Reader } from './migrations';

export const commitId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
// Only an intact -z result can establish a verdict. In particular, exit 1
// without conflict paths is inconclusive, even when Git wrote a tree ID.
export function mergeResult(result: Pick<RunResult, 'code' | 'stdout'>) {
  const { code, stdout } = result;
  if ((code !== 0 && code !== 1) || !stdout.endsWith('\0') || stdout.includes('\ufffd')) return;
  const [tree, ...paths] = stdout.slice(0, -1).split('\0');
  if (!commitId.test(tree) || paths.some(p => !p) || (code === 1) !== (paths.length > 0)) return;
  return { tree, paths: [...new Set(paths)] };
}

export async function localHeads(project: Project) {
  const result = await git(project.root,['for-each-ref','--format=%(refname:strip=2)%00%(objectname)','refs/heads/']);
  if (result.code !== 0) throw Error('Local branch references could not be read.');
  const heads = new Map<string,string>();
  for (const line of result.stdout.trimEnd().split('\n')) {
    const [name,sha] = line.split('\0');
    if (name && commitId.test(sha)) heads.set(name,sha);
  }
  return heads;
}

async function isolatedRepo(project: Pick<Project, "commonDir">, parent: string, base: string, checkout: boolean) {
  await mkdir(parent,{recursive:true,mode:0o700});
  const dir = await mkdtemp(path.join(parent, checkout ? 'landing-' : 'nethos-preview-'));
  // Only the source object database is shared during construction. Git uses the
  // new repository's config, templates and hooks, including for merge drivers.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_TERMINAL_PROMPT:'0',
    GIT_AUTHOR_NAME:'Nethos',GIT_AUTHOR_EMAIL:'nethos@localhost',GIT_COMMITTER_NAME:'Nethos',GIT_COMMITTER_EMAIL:'nethos@localhost',
    GIT_ALTERNATE_OBJECT_DIRECTORIES:JSON.stringify(path.join(project.commonDir,'objects'))});
  const read: Reader = args => run('git',['-C',dir,'-c','core.hooksPath=/dev/null','-c','gc.auto=0','-c','maintenance.auto=false',...args],{env,timeoutMs:45000,maxBuffer:4*1024*1024});
  const checked = async (args: string[]) => {
    const result = await read(args);
    if (result.code !== 0) throw Error('Integration workspace could not complete git '+args[0]+'.');
    return result.stdout.trim();
  };
  try {
    await checked(['init','--quiet','--template=','--initial-branch=integration/review','--object-format='+(base.length===64?'sha256':'sha1'),...(checkout ? [] : ['--bare'])]);
    return {dir,read,checked,env};
  } catch (error) { await rm(dir,{recursive:true,force:true}); throw error; }
}

export function openPreview(commonDir: string, base: string) {
  return isolatedRepo({commonDir}, os.tmpdir(), base, false);
}

export async function withPreview<T>(project: Project, base: string, inspect: (read: Reader)=>Promise<T>): Promise<T> {
  const repo = await openPreview(project.commonDir, base);
  try { return await inspect(repo.read); }
  finally { await rm(repo.dir,{recursive:true,force:true}); }
}

export interface Rehearsal { tree?:string; conflictCount?:number; state: 'included' | 'clean' | 'conflict' | 'unknown' | 'waiting'; paths: string[] }
export async function rehearse(read: Reader, base: string, steps: {branch:string;head?:string}[]): Promise<Rehearsal[]> {
  let tip = base;
  let stopped = false;
  const rows: Rehearsal[] = [];
  for (const step of steps) {
    let state: Rehearsal['state'] = stopped ? 'waiting' : 'unknown';
    let paths: string[] = [];
    let conflictCount: number | undefined;
    if (step.head && !stopped) {
      const contained = await read(['merge-base','--is-ancestor',step.head,tip]);
      if (contained.code === 0) state='included';
      else if (contained.code === 1) {
        const result = await read(['merge-tree','--write-tree','--name-only','--no-messages','-z',tip,step.head]);
        const merge = mergeResult(result);
        if (merge) {
          const {tree, paths: names} = merge;
          if (result.code === 1 && names.length) { state='conflict'; conflictCount=names.length; paths=names.slice(0,24); }
          if (result.code === 0) {
            const commit = await read(['commit-tree',tree,'-p',tip,'-p',step.head,'-m','Landing rehearsal']);
            if (commit.code === 0 && commitId.test(commit.stdout.trim())) { tip=commit.stdout.trim(); state='clean'; }
          }
        }
      }
    }
    let combined:string|undefined;
    if (state==='clean' || state==='included') {
      const result=await read(['rev-parse',tip+'^{tree}']);
      if (result.code===0 && commitId.test(result.stdout.trim())) combined=result.stdout.trim();
    }
    rows.push({state,paths,...(conflictCount?{conflictCount}:{}),...(combined?{tree:combined}:{})});
    if (state==='unknown' || state==='conflict') stopped=true;
  }
  return rows;
}

export async function createCheckout(project: Project, parent: string, base: string, steps: {branch:string;head:string}[], diff3=false) {
  const relative = path.relative(project.root,parent);
  if (!relative || (!relative.startsWith('..'+path.sep) && relative !== '..')) throw Error('Choose app storage outside the source repository.');
  const {dir,read,checked,env} = await isolatedRepo(project,parent,base,true);
  try {
    await checked(['config','core.hooksPath','/dev/null']);
    await checked(['update-ref','refs/heads/integration/review',base]);
    for (let i=0;i<steps.length;i++) await checked(['update-ref','refs/heads/input/'+(i+1),steps[i].head]);
    // Make the checkout self-contained before potentially leaving a conflict open.
    await checked(['repack','-a','-d']);
    delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
    await checked(['reset','--hard',base]);
    for (const [index,step] of steps.entries()) {
      const result = await read([...(diff3?['-c','merge.conflictStyle=diff3']:[]),'merge','--no-ff','--no-edit','--no-gpg-sign','input/'+(index+1)]);
      if (result.code === 0) continue;
      const unmerged = await checked(['ls-files','-u']);
      if (unmerged) return {path:dir,conflict:step.branch};
      throw Error('Git could not rehearse '+step.branch+' in the integration checkout.');
    }
    return {path:dir};
  } catch (error) { await rm(dir,{recursive:true,force:true}); throw error; }
}
