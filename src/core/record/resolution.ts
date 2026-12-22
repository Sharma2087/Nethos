// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {createHash} from 'node:crypto';
import {lstat, mkdir, realpath, rename, rm} from 'node:fs/promises';
import path from 'node:path';
import {commitId, createCheckout} from '../landing/git';
import {CI_PROVIDERS, explainCiError, readCiToken, type CiRun, type CiTarget} from '../health/ci';
import {healthRoutes, type Access} from '../health/routes';
import {git} from '../util';
import type {Project} from '../types';
import type {ConflictPair} from './conflict-review';

export interface ResolutionStatus {
  path:string;
  sha:string;
  branch?:string;
  state:'unresolved'|'uncommitted'|'missing-input'|'combined';
  remaining:number;
}

// Publication has its own explicit confirmation. A publication destination alone
// never grants permission to read CI through a different account.
function sourceFor(project:Project, target:CiTarget, access:Access) {
  const setup = access.implicit ? 'choose' : access.noPipelines ? 'pipelines' : undefined;
  const key=createHash('sha256').update(JSON.stringify([project.id,project.root,target.provider,
    target.host,target.project,target.remote,access.via,access.id,!!access.pushOnly,...(setup ? [setup] : [])])).digest('hex');
  return {remote:target.remote, key, via:access.via, implicit:!!access.implicit, primary:!!access.primary, pushOnly:!!access.pushOnly,
    ...(setup ? {setup} : {}), repository:target.host+'/'+target.project};
}

export function resolutionSources(project:Project) {
  return resolutionRemotes(project).map(({target})=>sourceFor(project,target,healthRoutes.route(project,target)));
}

export function resolutionRemotes(project:Project) {
  return project.remotes.flatMap(r=>CI_PROVIDERS.flatMap(provider=>{
    const target=provider.target(r.name,r.url);
    if (!target || !/^[\w.-]+(?::\d+)?$/.test(target.host) ||
        !target.project.split('/').every(p=>/^[\w.-]+$/.test(p) && p!=='.' && p!=='..')) return [];
    return [{provider,target}];
  }));
}

// The SHA is immutable. A page limit or mixed results is insufficient for a green badge.
export function combinedCI(sha:string, runs:CiRun[], provider:string, limit=provider==='gitlab'?10:30):'unverified'|'failed'|'running'|'passed' {
  const exact=runs.filter(r=>r.sha===sha);
  if (!exact.length) return 'unverified';
  if (exact.some(r=>r.status==='failed')) return 'failed';
  if (exact.some(r=>r.status==='running' || r.status==='pending')) return 'running';
  return runs.length<limit && exact.every(r=>r.status==='success') ? 'passed' : 'unverified';
}

export async function readCombinedCI(project:Project,remote:string,sha:string,source:string,branch?:string) {
  const selection=resolutionRemotes(project).find(r=>r.target.remote===remote);
  if(!selection || !commitId.test(sha)) throw Error('Choose the CI remote for the exact combined commit.');
  const {provider,target}=selection;
  const version=healthRoutes.version(project);
  const current=()=>{
    const access=healthRoutes.route(project,target);
    if (access.via==='local') throw Error('This repository is local only. Choose a CI source in Connected tools.');
    const selected = sourceFor(project,target,access);
    if (healthRoutes.version(project)!==version || selected.key!==source)
      throw Error('The CI source changed. Refresh and check again.');
    if (selected.setup) throw Error('Choose a source with pipeline access in Connected tools.');
    return access;
  };
  const access=current();
  let runs:CiRun[];
  if (access.via==='direct') {
    const {token}=await readCiToken(target);
    current();
    runs=await provider.runsForSha(target,sha,token).catch((error) => {
      throw new Error('Direct access · ' + explainCiError(error, !!token, target.provider));
    });
  } else {
    if (!branch) throw Error('This CI source needs a named branch for the combined commit.');
    runs=await healthRoutes.checkBranch(project,target,branch,sha,access.id,true);
  }
  current();
  // Branch readers request 20 runs. Carry the full page through the SHA filter
  // so a result at the page limit cannot establish a pass.
  const state=combinedCI(sha,runs,provider.id,access.via==='direct'?undefined:20);
  return {sha,state,remote,source,at:Date.now()} as const;
}

/** One editable checkout per ordered pair of revisions. Never reset an existing resolution. */
export class ResolutionWorkspaces {
  private preparing=new Map<string,Promise<void>>();
  constructor(private root:string) {}
  private dir(pair:ConflictPair) {
    const [base,other]=pair.mergeFirst===pair.left.branch?[pair.left,pair.right]:[pair.right,pair.left];
    const key=createHash('sha256').update(JSON.stringify([pair.project,base.branch,base.head,other.branch,other.head])).digest('hex');
    return path.join(this.root,key);
  }
  async status(pair:ConflictPair):Promise<ResolutionStatus | undefined> {
    const dir=this.dir(pair);
    try { await lstat(dir); } catch(e) { if ((e as NodeJS.ErrnoException).code==='ENOENT') return; throw e; }
    if (await realpath(dir)!==path.join(await realpath(this.root),path.basename(dir)) || !(await lstat(path.join(dir,'.git'))).isDirectory())
      throw Error('The resolution checkout moved. Inspect it before continuing.');
    const read=(args:string[])=>git(dir,['--no-replace-objects','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',...args]);
    const [head,entries,status,ref]=await Promise.all([read(['rev-parse','--verify','HEAD']),read(['diff','--name-only','--diff-filter=U','-z']),read(['status','--porcelain','--untracked-files=normal']),read(['symbolic-ref','--quiet','HEAD'])]);
    const sha=head.stdout.trim();
    const branch=ref.code===0 ? /^refs\/heads\/(.+)$/.exec(ref.stdout.trim())?.[1] : undefined;
    if (head.code || entries.code || status.code || !commitId.test(sha)) throw Error('Could not verify the resolution checkout.');
    const remaining=entries.stdout.split('\0').filter(Boolean).length;
    const parents=await Promise.all([pair.left,pair.right].map(t=>read(['merge-base','--is-ancestor',t.head,sha])));
    const state=remaining?'unresolved':status.stdout.trim()?'uncommitted':parents.every(r=>r.code===0)?'combined':'missing-input';
    return {path:dir,sha,branch,state,remaining};
  }
  async prepare(project:Project,pair:ConflictPair) {
    const dir=this.dir(pair);
    const create=async()=>{
      if (await this.status(pair)) return;
      await mkdir(this.root,{recursive:true,mode:0o700});
      const [base,other]=pair.mergeFirst===pair.left.branch?[pair.left,pair.right]:[pair.right,pair.left];
      const tmp=await createCheckout(project,this.root,base.head,[other]);
      try { await rename(tmp.path,dir); }
      catch(e) {
        await rm(tmp.path,{recursive:true,force:true});
        if (!['EEXIST','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code??'') || !await this.status(pair)) throw e;
      }
    };
    if (!this.preparing.has(dir)) this.preparing.set(dir,create().finally(()=>this.preparing.delete(dir)));
    await this.preparing.get(dir);
    return await this.status(pair);
  }
  async check(project:Project,pair:ConflictPair,remote:string,source:string,expected:Pick<ResolutionStatus,'sha'|'branch'>) {
    const selection=resolutionRemotes(project).find(r=>r.target.remote===remote);
    const before=await this.status(pair);
    if (!selection || before?.state!=='combined') throw Error('Commit the resolution with both inputs and select its CI remote.');
    if (expected?.sha!==before.sha || expected.branch!==before.branch)
      throw Error('The resolution changed. Refresh the checkout before checking CI.');
    const ci=await readCombinedCI(project,remote,before.sha,source,before.branch);
    const after=await this.status(pair);
    if (after?.state!=='combined' || after.sha!==before.sha || after.branch!==before.branch) throw Error('The resolution changed during the CI check.');
    return ci;
  }
}
