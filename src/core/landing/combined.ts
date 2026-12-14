// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Observation } from './plan';

export const outcomes = {
  reproduced:'Reproduced',
  refuted:'Disproved by evidence',
  unresolved:'Unresolved',
  passed:'Passed on this combination',
  failed:'Failed on this combination',
};
export interface CheckDraft {
  through:number;
  name:string;
  example:string;
  baseline:string;
  observed:string;
  result:keyof typeof outcomes;
}
export type CombinedCheck=CheckDraft & {at:number;inputs:string;tree:string};

// A prefix is independent of work scheduled after it. Bind the exact tree,
// target, order and goal even if a rebase produces identical file contents.
export function combination(o:Observation,through:number) {
  if (!Number.isInteger(through) || through<1 || through>o.rows.length) return;
  const steps=o.rows.slice(0,through);
  const tree=steps.at(-1)?.rehearsal.tree;
  if (!tree || steps.some(s=>(!s.head&&!s.landedRevision) || !['included','clean'].includes(s.rehearsal.state))) return;
  return {tree,inputs:JSON.stringify([o.base,o.baseHead,o.facts.Goal,o.facts.Environment,o.facts['GitLab project'],
    steps.map(s=>s.landedRevision?[s.branch,s.head,s.landedRevision]:[s.branch,s.head]),tree])};
}
export function recordCheck(o:Observation,d:CheckDraft,now:number):CombinedCheck {
  const ref=d && combination(o,d.through);
  if (!ref || !Object.hasOwn(outcomes,d.result) || typeof d.result!=='string') throw Error('Choose a clean combined revision and an outcome.');
  function text(s:string,max=500) {
    if (typeof s!=='string'||!s.trim()||s.length>max) throw Error('Name the check, input, baseline and observed result.');
    return s.trim();
  }
  return {...ref,at:now,through:d.through,result:d.result,name:text(d.name,100),example:text(d.example),baseline:text(d.baseline),observed:text(d.observed)};
}
export function matchesCheck(o:Observation,c:CombinedCheck) {
  return combination(o,c.through)?.inputs===c.inputs;
}

// Records arrive newest first. A passing rerun can only address the same
// named example with the same baseline on the same ordered inputs.
export function pendingCheck(o:Observation,checks:CombinedCheck[]) {
  const seen=new Set<string>();
  for(const c of checks) {
    if(!matchesCheck(o,c)) continue;
    const key=JSON.stringify([c.inputs,c.name,c.example,c.baseline]);
    if(seen.has(key)) continue;
    seen.add(key);
    if(c.result!=='passed' && c.result!=='refuted') return c;
  }
}
