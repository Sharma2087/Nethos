// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DesignQuestion } from './types';
import { designInput, type DesignInput } from './design-input';
import type { WidgetResult, WidgetSpec } from './types';

export interface DesignerChoice { provider:string; model?:string }
export interface DraftAnswer { result:WidgetResult; how:'model'|'words'; provider?:string; model?:string }
export interface DesignJob {
  id:string; revision:number; ask:string; place?:string; at:number;
  state:'designing'|'checking'|'ready'|'attention';
  /** Lets a restart explain what to reattach without saving any input. */
  usedReferences?: true;
  sourceReceipt?:string; previous?:WidgetSpec; expected?:WidgetSpec; choice?:DesignerChoice;
  answer?:DraftAnswer; prior?:WidgetResult; error?:string; choices?:string[];
  suggestion?:DesignQuestion['suggestion'];
  background:boolean; seen:boolean;
}
export type DesignRequest = Pick<DesignJob,'id'|'ask'|'place'|'previous'|'expected'|'choice'|'sourceReceipt'> & {
  replaces?:string; references?:string[]; designNotes?:string;
};
type Runner = (job:DesignJob, signal:AbortSignal, checking:()=>void, input?:DesignInput)=>Promise<DraftAnswer>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const running = (j:DesignJob) => j.state === 'designing' || j.state === 'checking';

/** One entry per current revision. A window holds a short observation lease, never the provider process. */
export class DesignDrafts {
  private storageError?:string;
  get available() {return !this.storageError;}
  private jobs = new Map<string,DesignJob>();
  private controllers = new Map<string,AbortController>();
  private watching = new Map<string,number>();
  constructor(private file:string, private run:Runner, private changed:()=>void) {
    try {
      const saved = JSON.parse(readFileSync(file,'utf8'));
      if (saved.version !== 1 || !Array.isArray(saved.jobs)) throw Error('Unknown draft file format.');
      for (const j of saved.jobs as DesignJob[]) {
        if (running(j)) {
          j.state='attention';
          j.error='Nethos closed before the preview finished. ' + (j.usedReferences
            ? 'Reattach your design references before retrying.' : 'Retry to continue.');
        }
        j.background = true;
        this.jobs.set(j.id,j);
      }
      this.persist();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.storageError='Nethos could not open its widget drafts. Check widget-drafts.json before creating a new preview.';
    }
  }
  private persist() {
    mkdirSync(path.dirname(this.file),{recursive:true});
    const tmp = this.file + '.' + process.pid + '.tmp';
    writeFileSync(tmp,JSON.stringify({version:1,jobs:[...this.jobs.values()]}),{mode:0o600});
    renameSync(tmp,this.file);
  }
  private commit() {
    try {this.persist();} catch {
      this.storageError='Nethos could not save the widget draft. Check available disk space and reopen the app.';
      throw Error(this.storageError);
    }
    this.changed();
  }
  get(id:string) {
    if (this.storageError) throw Error(this.storageError);
    const j = this.jobs.get(id);
    if (!j) throw Error('This preview was already saved, cancelled, or replaced.');
    return j;
  }
  start({references, designNotes, ...r}:DesignRequest) {
    if (this.storageError) throw Error(this.storageError);
    if (!uuid.test(r.id) || typeof r.ask !== 'string' || !r.ask.trim() || r.ask.length > 400 || typeof r.place !== 'undefined' && typeof r.place !== 'string')
      throw Error('Describe the chart in up to 400 characters.');
    if (r.place && r.place.length > 1000 || [r.previous,r.expected].some(s => s !== undefined &&
      (!s || typeof s !== 'object' || typeof s.id !== 'string' || !Array.isArray(s.projects) || s.place !== r.place))) throw Error('Open the widget in its original scope.');
    if ([r.previous, r.expected].some(s => s?.activity || s?.kind === 'activity')) throw Error('Edit message filters in the widget.');
    if ([r.previous, r.expected].some(s => s?.kind === 'snapshot' || s?.localTable !== undefined))
      throw Error('File snapshots stay local. Edit the view or import new data.');
    if (r.choice && (!['claude-cli','codex-cli'].includes(r.choice.provider) || r.choice.model !== undefined && typeof r.choice.model !== 'string')) throw Error('Choose a supported designer.');
    if (Buffer.byteLength(JSON.stringify(r)) > 48000) throw Error('The draft request is too large.');
    const input = designInput(references, designNotes);
    const existing = this.jobs.get(r.id);
    if (existing) {
      if (existing.ask !== r.ask.trim() || existing.place !== r.place) throw Error('This request identity already belongs to another preview.');
      return existing;
    }
    const prior = r.replaces ? this.get(r.replaces) : undefined;
    if (prior && prior.place !== r.place) throw Error('Reopen this draft in its original project.');
    if (this.controllers.size >= 4 && !(prior && running(prior))) throw Error('Four previews are in progress. Wait for one to finish.');
    if (!prior && this.jobs.size >= 100) throw Error('Review or discard an earlier widget preview before creating another.');
    const j:DesignJob = {id:r.id,revision:(prior?.revision ?? 0)+1,at:Date.now(),ask:r.ask.trim(),place:r.place,
      choice:r.choice,sourceReceipt:r.sourceReceipt,previous:r.previous,expected:prior ? prior.expected : r.expected,prior:prior?.answer?.result ?? prior?.prior,
      ...(input ? {usedReferences:true} : {}),state:'designing',background:false,seen:false};
    if (prior) this.drop(prior.id);
    this.jobs.set(j.id,j);
    this.watching.set(j.id,Date.now());
    this.commit();
    const controller = new AbortController();
    this.controllers.set(j.id,controller);
    void this.execute(j,controller,input).catch(() => { /* The next poll reports the storage error. */ });
    return j;
  }
  private async execute(j:DesignJob, controller:AbortController, input?:DesignInput) {
    try {
      const answer = await this.run(j,controller.signal,() => {
        if (this.jobs.get(j.id) === j) {j.state='checking';this.commit();}
      },input);
      if (controller.signal.aborted || this.jobs.get(j.id) !== j) return;
      if (answer.result.error || !answer.result.data) throw Error(answer.result.error || 'No preview was returned.');
      j.answer = answer;
      j.prior = undefined;
      j.state='ready';
    } catch (e) {
      if (controller.signal.aborted || this.jobs.get(j.id) !== j) return;
      if (e instanceof DesignQuestion) {
        if (e.suggestion) j.suggestion=e.suggestion;
        else j.choices=e.choices;
      }
      j.error = String((e as Error).message).slice(0,600);
      j.state='attention';
    } finally {this.controllers.delete(j.id);}
    j.at=Date.now();
    this.commit();
  }
  action(id:string,action:'watch'|'background'|'seen'|'discard') {
    const j = this.get(id);
    if (action === 'watch') {this.watching.set(id,Date.now());return j;}
    if (action === 'seen' && running(j)) throw Error('The preview is still being designed.');
    if (action === 'discard') this.drop(id);
    else if (action === 'seen') {if (j.seen) return j;j.seen=true;}
    else {j.background=true;this.watching.delete(id);}
    this.commit();
    return j;
  }
  private drop(id:string) {this.jobs.delete(id);this.watching.delete(id);this.controllers.get(id)?.abort();this.controllers.delete(id);}

  forgetWidget(widgetId: string) {
    const related = [...this.jobs.values()].filter(j =>
      [j.previous, j.expected, j.prior?.spec, j.answer?.result.spec].some(spec => spec?.id === widgetId));
    if (related.length) {
      for (const j of related) this.drop(j.id);
      this.commit();
    }
  }
  notices(now=Date.now()) {
    return [...this.jobs.values()].filter(j => !running(j) && (j.background || !j.seen && now-(this.watching.get(j.id) ?? 0)>6000));
  }
  saved(id:string,widgetId:string) {
    const job = this.jobs.get(id);
    if (job?.suggestion || job?.answer?.result.spec.id === widgetId) {this.drop(id);this.commit();}
  }
  stop() {for (const controller of this.controllers.values()) controller.abort();}
}
