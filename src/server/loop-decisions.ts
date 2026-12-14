// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { decideLoop, REVIEW_LIMIT, type LoopView } from '../core/loops/preview';
import { decisionCases, decisionEvidence, decisionPrompt, readDecision, type DecisionRecord } from '../core/loops/decision-review';
import { BranchRevisionChanged, verifyTips } from '../core/record/conflict-review';
import { gatherReview, type ReviewProvider } from '../core/record/merge-review';
import type { ProjectLoops } from '../core/loops/store';
import type { Project, SourceHealth } from '../core/types';
import type { ThreadView } from '../core/coord/types';

type Snapshot = {project:Project; threads:ThreadView[]; health:SourceHealth[]};
type Ask = (provider:ReviewProvider, system:string, packet:string, signal:AbortSignal)=>Promise<{output:string;model?:string}>;

/** A review is reserved on disk before invoking a provider. A restart cannot replay an unknown invocation. */
export class LoopDecisions {
  private active=new Map<string,{key:string;controller:AbortController}>();
  private pending=new Set<string>();
  private stopped=false;
  constructor(private store:ProjectLoops, private current:(project:string)=>Snapshot|undefined, private ask:Ask, private notify:(id:string)=>void) {}
  private candidates(v:LoopView, snapshot:Snapshot) {
    const rows=decideLoop(v.policy,snapshot.project,snapshot.threads,snapshot.health);
    return decisionCases({...v,rows},snapshot.project,snapshot.threads);
  }
  upcoming(v:LoopView) {
    const snapshot=v.policy.preview && v.policy.reviewer && this.current(v.policy.project);
    return snapshot ? this.candidates(v,snapshot).filter(c=>!v.decisionReviews?.some(r=>r.key===c.key))
      .map(({title,priority,thread,key})=>({title,priority,thread,key})) : [];
  }
  currentKeys(v:LoopView) {
    const state=v.policy.preview && v.policy.reviewer && this.current(v.policy.project);
    return state ? this.candidates(v,state).map(c=>c.key) : [];
  }
  tick(id:string, retryKey?:string) {
    if (this.stopped) return false;
    const view=this.store.read(id);
    const snapshot=view.policy.preview && view.policy.reviewer ? this.current(id) : undefined;
    const candidates=snapshot ? this.candidates(view,snapshot) : [];
    const running=this.active.get(id);
    if (running) {
      if (!candidates.some(c=>c.key===running.key)) running.controller.abort();
      return false;
    }
    for (const entry of view.decisionReviews ?? []) if (entry.state==='reviewing') {
      this.store.finishReview(id,{...entry,state:'interrupted',finishedAt:Date.now(),error:'The app restarted before a result was recorded.'});
      this.notify(id);
    }
    if (!snapshot || !view.policy.reviewer || (view.decisionReviews?.length??0)>=REVIEW_LIMIT) return false;
    const item=retryKey ? candidates.find(c=>c.key===retryKey) : candidates.find(c=>!view.decisionReviews?.some(r=>r.key===c.key));
    if (!item) return false;
    if (this.active.size>=2) {if (!retryKey) this.pending.add(id);return false;}
    const entry:DecisionRecord={key:item.key,priority:item.priority,title:item.title,thread:item.thread,branches:item.tips,pair:item.pair,revision:view.policy.revision,provider:view.policy.reviewer,startedAt:Date.now(),state:'reviewing'};
    if (!this.store.reserveReview(id,entry,!!retryKey)) return false;
    const ctl=new AbortController();
    const remaining=view.policy.until===undefined ? Infinity : view.policy.until-Date.now();
    const expiry=remaining<=2_147_483_647 ? setTimeout(()=>ctl.abort(),Math.max(0,remaining)) : undefined;
    this.active.set(id,{key:item.key,controller:ctl});
    const ensureCurrent=()=>{
      if (ctl.signal.aborted || this.stopped || !this.currentKeys(this.store.read(id)).includes(item.key)) {
        ctl.abort();throw Error('The workflow or its observed evidence changed.');
      }
    };
    const run=async()=>{
      this.notify(id);
      try {
        ensureCurrent();
        if (item.tips.length) await verifyTips(snapshot.project,item.tips);
        const facts=item.pair ? await gatherReview(snapshot.project,item.pair,undefined) : undefined;
        const packet=decisionEvidence(item,facts);
        ensureCurrent();
        if (item.tips.length) await verifyTips(snapshot.project,item.tips);
        ensureCurrent();
        const answer=await this.ask(entry.provider,decisionPrompt,JSON.stringify(packet),ctl.signal);
        ensureCurrent();
        if (item.tips.length) await verifyTips(snapshot.project,item.tips);
        ensureCurrent();
        this.store.finishReview(id,{...entry,state:'ready',finishedAt:Date.now(),model:answer.model,advice:readDecision(answer.output,packet)});
      } catch (e) {
        const superseded=e instanceof BranchRevisionChanged || ctl.signal.aborted || !this.currentKeys(this.store.read(id)).includes(item.key);
        this.store.finishReview(id,{...entry,state:this.stopped?'interrupted':superseded?'superseded':'failed',finishedAt:Date.now(),
          error:this.stopped?'The app closed before review completed.':superseded?'The workflow or evidence changed during review.':String((e as Error).message).slice(0,500)});
      } finally {
        clearTimeout(expiry);
        this.active.delete(id);
        if (!this.stopped) {
          this.notify(id);
          this.pending.add(id);
          setImmediate(()=>{
            const queued=[...this.pending];this.pending.clear();
            for (const next of queued) try {this.tick(next);} catch(e){console.error('[nethos] workflow review scheduling failed',e);}
          });
        }
      }
    };
    void run().catch(e=>console.error('[nethos] decision review could not be saved',e));
    return true;
  }
  close() {this.stopped=true;for(const run of this.active.values()) run.controller.abort();}
}
