// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { gitlab, type CiTarget } from '../health/ci';
import { pool } from '../util';
import type { Project } from '../types';
import { commitId } from './git';

import {GitLabReadError, readRequest, type Get, type RequestGate, type RequestStep} from './requests';

export interface ForgeGate extends RequestGate {
  train?: { state: string; sha: string; id: number };
}
export interface ForgeObservation {
  projectId?:number;
  gates: ForgeGate[];
  targetHead?: string;
  productionHead?: string;
  productionIssue?: string;
  queue?: number[];
  queueIssue?: string;
  issue?: string;
  deployment?: { state:string; sha:string; id:number };
  deploymentIssue?: string;
}
export function forgeTargets(project: Project) {
  return project.remotes.flatMap(r=>{
    const target=gitlab.target(r.name,r.url);
    if (!target || !/^[a-z0-9.-]+(?::\d+)?$/i.test(target.host) ||
      !target.project.split('/').every(s=>/^[\w.-]+$/.test(s) && s!=='.' && s!=='..')) return [];
    return [{key:'https://'+target.host+'/'+target.project,target}];
  });
}

interface Train { id:number; status:string; target_branch:string; merge_request:{iid:number;project_id:number}; pipeline?:{id:number;sha:string;status:string;project_id:number} }
interface Deployment {id:number; sha:string; status:string; environment?:{name:string} }

export async function observeGitLab(target:CiTarget, base:string, steps:RequestStep[], environment:string, production:string, get?:Get):Promise<ForgeObservation> {
  if (!get) return {gates:[], issue:'Choose the GitLab source in Connected tools.'};
  const view: ForgeObservation = {gates:[]};
  try {
    const project=await get<{id:number}>('');
    view.projectId=project.id;
    if (!Number.isSafeInteger(project.id)||project.id<=0) throw new GitLabReadError('GitLab project identity unavailable.');
    const readHead=async (branch:string)=>{
      const ref=await get<{commit:{id:string}}>('/repository/branches/'+encodeURIComponent(branch));
      if (!commitId.test(ref.commit.id)) throw new GitLabReadError('GitLab branch revision unavailable.');
      return ref.commit.id;
    };
    view.targetHead=await readHead(base);
    if (production) {
      try {view.productionHead=production===base ? view.targetHead : await readHead(production);}
      catch {view.productionIssue='The production branch could not be verified on GitLab.';}
    }
    const readCars=async()=>{
      const cars=await get<Train[]>('/merge_trains/'+encodeURIComponent(base)+'?scope=active&sort=asc&per_page=100');
      if (!Array.isArray(cars) || cars.length>=100 || cars.some(c=>c.target_branch!==base || c.merge_request?.project_id!==project.id ||
        !Number.isSafeInteger(c.id) || !Number.isSafeInteger(c.merge_request.iid))) throw Error('Incomplete train');
      return cars.sort((a,b)=>a.id-b.id);
    };
    const identity=(cars:Train[])=>JSON.stringify(cars.map(c=>[c.id,c.merge_request.iid,c.status,c.pipeline?.id,c.pipeline?.sha,c.pipeline?.status]));
    let cars:Train[]|undefined;
    try {
      cars=await readCars();
      view.queue=cars.map(c=>c.merge_request.iid);
    } catch { view.queueIssue='GitLab train order is unavailable.'; }
    view.gates=await pool(steps,3,async (step):Promise<ForgeGate>=>{
      const {branch,head}=step;
      try {
        const row:ForgeGate=await readRequest(get,target,project.id,base,step);
        if(!head||row.state!=='opened'||row.issue||!row.request||!cars?.some(c=>c.merge_request.iid===row.request))return row;
        const mr={iid:row.request};
        try {
          const train=await get<Train>('/merge_trains/merge_requests/'+mr.iid);
          const p=train.pipeline;
          const car=cars?.find(c=>c.merge_request.iid===mr.iid);
          if (car && car.id===train.id && car.status==='fresh' && train.status==='fresh' && train.target_branch===base && train.merge_request?.project_id===project.id && train.merge_request.iid===mr.iid && p?.project_id===project.id && Number.isSafeInteger(p.id) && commitId.test(p.sha) && car.pipeline?.id===p.id && car.pipeline.sha===p.sha && car.pipeline.status===p.status) {
            const again=await readRequest(get,target,project.id,base,step);
            if (again.request===mr.iid && again.state==='opened' && again.head===head && again.source===row.source && again.mergeStatus===row.mergeStatus && again.draft===row.draft)
              row.train={id:p.id,sha:p.sha,state:p.status};
            else return {branch,issue:'Merge request changed during this check.'};
          }
        } catch { /* Unavailable, off the train or unsupported on this instance. */ }
        return row;
      } catch (error) { return {branch,issue:error instanceof GitLabReadError ? error.message : 'Could not verify this MR. Check GitLab access and retry.'}; }
    });
    if (environment) {
      try {
        const rows=await get<Deployment[]>('/deployments?'+new URLSearchParams({environment,order_by:'id',sort:'desc',per_page:'1'}));
        const d=rows[0];
        if (d && d.environment?.name===environment && Number.isSafeInteger(d.id) && commitId.test(d.sha)) view.deployment={id:d.id,state:d.status,sha:d.sha};
        else view.deploymentIssue='No matching deployment recorded.';
      } catch { view.deploymentIssue='The deployment could not be verified in GitLab.'; }
    }
    if (cars) {
      try {
        if (identity(await readCars())!==identity(cars)) throw Error('Changed');
      } catch {
        delete view.queue;
        view.queueIssue='Refresh the merge train. Its order or pipeline changed, or GitLab stopped responding.';
        for (const row of view.gates) delete row.train;
      }
    }
    if (view.productionHead && production!==base) {
      try {
        if (await readHead(production)!==view.productionHead) throw Error('Moved');
      } catch {delete view.productionHead;view.productionIssue='Recheck the production branch. Its revision changed or became unavailable.';}
    }
    if (await readHead(base)!==view.targetHead) throw new GitLabReadError('GitLab target moved during the check. Choose Check now to retry.');
  } catch (error) { view.issue=error instanceof GitLabReadError ? error.message : 'Check GitLab access in Connected tools and try again.'; view.gates=[]; delete view.targetHead; delete view.productionHead; delete view.queue; }
  return view;
}
