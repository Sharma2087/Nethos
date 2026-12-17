// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RunAction, RunLog, SavedRunRule } from './run-types';

const field=(s:unknown):s is string=>typeof s==='string' && !!s.trim() && s.length<=600 && !s.includes('\0');
const normalized=(s:string)=>s.trim().toLowerCase().replace(/\s+/g,' ');

/** Suggestions are inert. Only an explicit user edit writes this library.
 * A run receives a copy during setup, never a mutable link. */
export class AnswerRules {
  private entries:SavedRunRule[]=[];
  private invalid=false;
  constructor(private file:string) {
    if (!existsSync(file)) return;
    try {
      const list=JSON.parse(readFileSync(file,'utf8'));
      if (!Array.isArray(list) || list.some(r=>!r || !field(r.id) || !field(r.project) ||
          !field(r.question) || !field(r.answer) || typeof r.test!=='boolean' || !Number.isSafeInteger(r.updatedAt)))
        throw Error();
      this.entries=list;
    } catch { this.invalid=true; }
  }
  get list() {
    return this.entries;
  }
  change(action:Extract<RunAction,{action:'save-rule'|'forget-rule'}>, runs:RunLog[], now:number) {
    if (this.invalid) throw Error('Saved rules could not be read. Check the local file before editing.');
    const replace=action.action==='save-rule' ? action.replace : action.id;
    const prior=this.entries.find(r=>r.id===replace);
    if ((replace!==undefined || action.action==='forget-rule') && (!prior || action.updatedAt!==prior.updatedAt))
      throw Error('This rule changed. Refresh before editing.');
    const next=this.entries.filter(r=>r!==prior);
    if (action.action==='save-rule') {
      const run=runs.find(r=>r.id===action.id);
      const event=run?.events.find(e=>e.id===action.event);
      const member=run?.members.find(m=>m.id===event?.thread);
      if (!event?.question || !member || !run || (prior && prior.project!==member.project))
        throw Error('Choose a question from this project.');
      if (!field(action.question) || !field(action.answer) || (action.test!==undefined && typeof action.test!=='boolean'))
        throw Error('Provide a question and answer of up to 600 characters each.');
      if (next.some(r=>r.project===member.project && normalized(r.question)===normalized(action.question)))
        throw Error('This question is already saved. Select the rule to update it.');
      const applied=event.ruleIndex===undefined ? run.draft.rules.find(r=>r.question===event.question) :
        run.draft.rules[event.ruleIndex];
      next.unshift({id:prior?.id ?? randomUUID(), project:member.project,
        question:action.question.trim(), answer:action.answer.trim(),
        test:!!(prior?.test || applied?.test || action.test),
        updatedAt:Math.max(now, (prior?.updatedAt ?? 0)+1)});
    }
    mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
    const tmp=this.file+'.'+randomUUID();
    writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flush:true});
    renameSync(tmp,this.file);
    this.entries=next;
  }
}
