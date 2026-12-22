// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readOpenRequests } from '../landing/source';
import { productEnv } from '../product-env';
import { preferredRepository } from '../repository-choice';
import { hiddenTools } from '../tools';
import type { Project } from '../types';
import { judgeCommit, type CiTarget } from './ci';
import { ciTargets, healthRoutes, verificationLifetime, type HealthRoutes, type Option } from './routes';

type Hosts = { claude: boolean; codex: boolean };
export type RepositoryCheck = {
  target: CiTarget;
  state: 'available' | 'verified' | 'sign-in' | 'choose' | 'unavailable' | 'failed';
  ambiguous?: boolean;
  via?: 'codex' | 'claude';
  id?: string;
  onOpen?: boolean;
  requests?: number;
  limited?: boolean;
  pipeline?: ReturnType<typeof judgeCommit>['verdict'];
  pipelineError?: boolean;
  requestsError?: boolean;
  expiresAt?: number;
  sha?: string;
};
export type Activation = {address: string; id: string; onOpen: boolean};
const address = (t:CiTarget) => t.host + '/' + t.project;
const scope = (p:Project) => JSON.stringify([p.id,p.root,p.baseBranch,ciTargets(p),
  p.branches.find(b=>b.name===p.baseBranch)?.upstream, hiddenTools()[p.id]]);
const hosts = ['codex','claude'] as const;

// An upstream, a selected repository or a single remote is evidence of intent.
// Never infer a project from a folder name or try the user's other accounts.
export function projectRepository(p:Project, routes = healthRoutes) {
  const rows = ciTargets(p);
  if (rows.length < 2) return rows[0];
  const preferred = preferredRepository(rows, t=>routes.route(p,t));
  if (preferred) return preferred;
  if (rows.some(t=>!routes.route(p,t).implicit)) return;
  const upstream = p.branches.find(b=>b.name===p.baseBranch)?.upstream;
  return rows.find(t=>upstream === t.remote + '/' + p.baseBranch);
}

export class RepositoryDiscovery {
  private pending = new Map<string, Promise<RepositoryCheck | undefined>>();
  private attempted = new Map<string,number>();
  constructor(private routes:HealthRoutes = healthRoutes, private read = readOpenRequests) {}

  inspect(p: Project, enabled:Hosts, current:()=>Promise<Project|undefined>, activate?: Activation, fresh = false, onEntry = true) {
    const k = JSON.stringify([scope(p),p.branches.find(b=>b.name===p.baseBranch)?.head,enabled,activate,fresh,onEntry,this.routes.version(p)]);
    const hit = this.pending.get(k);
    if (hit) return hit;
    const work = this.match(p,enabled,current,activate,fresh,onEntry).finally(()=>this.pending.delete(k));
    this.pending.set(k,work);
    return work;
  }

  private async match(p:Project, enabled:Hosts, current:()=>Promise<Project|undefined>, activate?:Activation,
    fresh=false, onEntry=true): Promise<RepositoryCheck | undefined> {
    if (productEnv('NO_SECRETS') === '1' || !p.commonDir || !p.baseBranch) return;
    const t = projectRepository(p,this.routes);
    if (!t || activate && activate.address !== address(t)) return;
    const previous = this.routes.route(p,t);
    if (previous.via === 'local' || previous.via === 'direct' && !previous.implicit) return;
    const original = scope(p);
    const sha = p.branches.find(b=>b.name===p.baseBranch)?.head ?? '';
    const valid = async () => {
      const latest = await current();
      const target = latest && projectRepository(latest,this.routes);
      return !!latest && !!target && original === scope(latest) && address(target) === address(t)
        && (latest.branches.find(b=>b.name===latest.baseBranch)?.head ?? '') === sha;
    };
    const directory = await Promise.all(hosts.map(async host=>{
      if (!enabled[host] || !previous.implicit && previous.via !== host) return [];
      try {
        const rows = await this.routes.catalog(p,host,fresh);
        return rows.find(row=>row.target.provider===t.provider && address(row.target)===address(t))?.options
          .filter(o=>o.via===host && (previous.implicit || previous.id===o.id)) ?? [];
      } catch { return undefined; }
    }));
    const options = directory.flatMap(row=>row ?? []);
    if (!await valid()) return;
    const candidates = options.filter(o=>o.state==='available' && (!o.noPipelines || o.mergeRequests));
    // Prefer the non-model reader when it covers the requested operations.
    // Never pick between two accounts on the same host with equal capabilities.
    const score = (o:Option) => (o.noPipelines ? 0 : 4) + (t.provider==='gitlab' && o.mergeRequests !== false ? 2 : 0)
      + (o.via==='codex' ? 1 : 0);
    const keyFor = (o:Option) => JSON.stringify([original,o.id]);
    const cooling = (o:Option) => Date.now()-(this.attempted.get(keyFor(o)) ?? 0)<verificationLifetime;
    const ranked = candidates.sort((a,b)=>score(b)-score(a));
    const best = ranked[0];
    if (!best) {
      if ((previous.via==='claude' || previous.via==='codex') && !enabled[previous.via])
        this.routes.revoke(p,t,previous.id);
      return {target:t,state:options.some(o=>o.state==='sign-in') ? 'sign-in' :
        !previous.implicit || directory.some(row=>!row) ? 'unavailable' : 'choose'};
    }
    if (candidates.filter(o=>score(o)===score(best)).length > 1) return {target:t,state:'choose',ambiguous:true};
    // A failed no-turn read may offer a single, explicit Claude alternative.
    // Never cross a saved account choice or spend a turn on fallback.
    const alternatives = ranked.filter(o=>o.via==='claude');
    const fallback = previous.implicit && best.via==='codex' && alternatives.length===1 ? alternatives[0] : undefined;
    const selected = fallback && cooling(best) ? fallback : best;
    const saved = this.routes.route(p,t);
    if (saved.id!==previous.id || previous.implicit!==saved.implicit || previous.onOpen!==saved.onOpen) return;
    const via = selected.via as 'claude'|'codex';
    if (activate && activate.id!==selected.id) throw Error('The connection changed. Check again.');
    const result:RepositoryCheck = {target:t,state:'available',via,id:selected.id,onOpen:saved.onOpen};
    const lab = t.provider==='gitlab' && selected.mergeRequests!==false;
    const evidence = () => {
      const list = this.routes.requestSnapshot(p,t,selected);
      const snapshot = this.routes.snapshot(p,t,selected,sha);
      if (list) {
        result.requests=list.rows.length;
        result.limited=list.limited;
        result.expiresAt=this.routes.requestsExpire(p,t);
      }
      if (snapshot?.runs) {
        result.pipeline=judgeCommit(t.provider,snapshot.runs.filter(run=>run.sha===sha)).verdict;
        result.sha=sha;
        result.requestsError=!list && snapshot.requestsError;
        result.expiresAt=Math.min(result.expiresAt ?? Infinity,snapshot.at+verificationLifetime);
      } else if (snapshot?.error) result.pipelineError=true;
      if (list || snapshot?.runs) result.state='verified';
    };
    const key = keyFor(selected);
    if (!activate) {
      evidence();
      if (result.state==='verified') return result;
      if (!onEntry && !fresh) return result;
      if (via==='claude' && (!saved.onOpen || !onEntry)) return result;
      // Opening a different tab or receiving an SSE event must not retry a failed read.
      if (cooling(selected)) return {...result,state:'failed'};
    }
    try {
      await this.routes.choose(p,t,selected.id,via,false,{
        purpose:'overview',current:valid,sha,onOpen:activate?.onOpen ?? !!saved.onOpen,
        requests:lab ? (candidate,check)=>this.read(p,t,candidate,check) : undefined,
      });
      this.attempted.delete(key);
      result.onOpen=this.routes.route(p,t).onOpen;
      evidence();
    } catch {
      if (!await valid() || this.routes.route(p,t).id !== previous.id) return;
      if (this.attempted.size >= 128) this.attempted.delete(this.attempted.keys().next().value!);
      this.attempted.set(key,Date.now());
      if (fallback && selected===best) return {target:t,state:'available',via:'claude',id:fallback.id};
      result.state='failed';
    }
    return result;
  }
}
