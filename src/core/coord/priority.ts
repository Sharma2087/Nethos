// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ThreadView } from './types';

export interface Priority {
  tier: number;
  count: number;
  since: number;
  id: string;
  reason: string;
}

export function comparePriority(a:Priority, b:Priority) {
  return b.tier-a.tier || b.count-a.count || a.since-b.since || a.id.localeCompare(b.id);
}

// Compute within ONE project. A feature edge is weaker than an exact pending
// event. Never infer a direct dependency from the wording of a question.
export function reviewPriorities(threads:ThreadView[]) {
  const features=new Map<string,Set<string>>(), events=new Map<string,Set<string>>();
  function add(map:Map<string,Set<string>>, key:string, id:string) {
    const set=map.get(key)??new Set<string>();
    set.add(id);
    map.set(key,set);
  }
  for (const t of threads) {
    if (t.status?.strength==='stale' || t.status?.status==='unknown') continue;
    for (const link of t.waitsOn??[]) if (!link.done) {
      add(features,link.id,t.id);
      if (link.pendingItem) add(events,JSON.stringify([link.id,link.pendingItem]),t.id);
    }
  }
  const out=new Map<string,Priority>();
  for (const t of threads) {
    const f=t.feature;
    const others=(ids?:Set<string>)=>(ids?.size??0)-Number(!!ids?.has(t.id));
    const exact=f && t.item ? others(events.get(JSON.stringify([f.id,t.item]))) : 0;
    const count=exact || (f ? others(features.get(f.id)) : 0);
    const subject=count+' other thread'+(count===1?'':'s');
    const reason=t.pinnedForReview?'Pinned for review':exact ? subject+(count===1?' needs':' need')+' this decision'
      : count ? subject+(count===1?' depends':' depend')+' on '+f!.title+' · feature link'
      : t.phase==='approval'?'Waiting for your approval':'Open question';
    out.set(t.id,{tier:t.pinnedForReview?4:exact?2:count?1:0,count,reason,since:t.since,id:t.id});
  }
  return out;
}
