// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { briefFacts, type BriefFact, type BriefFactsInput } from '../core/brief-facts';
import { briefHighlights, type Highlight } from '../core/brief-highlights';
import type { Project } from '../core/types';
import { formatNote } from './brief-format';
export { briefInstructions } from './brief-format';

export type BriefRange = 'day' | 'today' | 'yesterday' | 'visit';
export interface BriefRequest {
  projects: string[];
  range: BriefRange;
  home?: boolean;
  since?: number;
  configure?: { enable: boolean; choice: string; excerpts?: boolean; backup?: string };
  generate?: { choice: string; excerpts?: boolean; via?: string };
}
export type BriefChoice = { id: string; label: string; shortLabel?: string; repair?: boolean };
type Choice = BriefChoice;
type Evidence = Omit<BriefFactsInput, 'from'|'until'> & { partialThreads?: boolean };
type Note = { day: number; digest: string; text: string; source?: Choice };
type Failure = 'busy'|'timeout'|'signIn'|'quota'|'missing'|'policy'|'model'|'empty'|'tooLong'|'invalid'|'connection'|'unavailable';
type Attempt = {day:number; at:number; failed:boolean; digest?:string; reason?:Failure; format?:number; source?:Choice};
type Result = ({text:string; reason?:never} | {reason:Failure; text?:never}) & {source?:Choice};
const formatRevision = 3;
const rejectedReply = (reason?:Failure) => reason==='invalid' || reason==='empty' || reason==='tooLong';
type Subscription = {
  excerpts?: boolean;
  choice: string;
  backup?: string;
  start: number;
  notes: Note[];
  attempts: Attempt[];
};
interface Report {
  id: string;
  name: string;
  facts: BriefFact[];
  notes: { day: number; text: string; selected?: boolean; source?: Choice }[];
  highlights: Highlight[];
  covered: boolean;
  excerpts: boolean;
  backup?: string;
  reason?: Failure;
  failedSource?: Choice;
  pendingSource?: Choice;
  retryExcerpts?: boolean;
  generating?: boolean;
  mode: 'off'|'paused'|'enabled'|'pending'|'failed';
  warning?: string;
}
export type BriefView = { from: number; until: number; choice?: Choice; alternatives?: Choice[]; projects: Report[] };

interface Source {
  now(): number;
  projects(): Project[];
  choice(): Choice | undefined;
  alternatives?(): Choice[];
  collect(from: number): (project: Project) => Promise<Evidence>;
  generate(packet: string, signal: AbortSignal, choiceId:string, repair:boolean): Promise<string>;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const key = (project: Project) => hash(JSON.stringify([project.id, project.root, project.folders]));
const week = 7 * 86_400_000;
const interval = 120_000;

// Local calendar days can be 23 or 25 hours long.
export function briefWindow(now: number, range: BriefRange, since?: number) {
  const d = new Date(now);
  const today = d.setHours(0,0,0,0);
  const yesterday = d.setDate(d.getDate()-1);
  const from = range === 'visit' && since && since < now ? Math.max(now-week, since)
    : range === 'today' ? today : range === 'yesterday' ? yesterday : now-86_400_000;
  return { today, yesterday, from, until: range === 'yesterday' ? today : now+1 };
}

// Only explicitly opted-in requests add short, attributed excerpts. Keep the
// existing metadata-only permission intact across upgrades.
function packet(facts: BriefFact[], highlights: Highlight[] = []) {
  const quotes = new Map(highlights.filter(h=>h.excerpt).map(h=>[facts[h.index],{label:h.label,text:h.text}]));
  const groups = new Map<string, BriefFact[]>();
  for (const f of facts) {
    const list = groups.get(f.kind) ?? [];
    if (list.length < 12 || quotes.has(f)) list.push(f);
    groups.set(f.kind, list);
  }
  return JSON.stringify([...groups.values()].flat().sort((a,b) => a.at-b.at)
    .map(f => ({kind:f.kind,title:f.title.slice(0,150),detail:f.detail?.slice(0,200),tool:f.tool,excerpt:quotes.get(f)})));
}

function classify(err:unknown): Failure {
  const code = (err as {reason?:string})?.reason;
  const message = err instanceof Error ? err.message : '';
  if (/policy|restricted|permission denied|403/i.test(message)) return 'policy';
  if (code==='TIMED_OUT' || /timeout|timed out/i.test(message)) return 'timeout';
  if (code==='EMPTY_REPLY') return 'empty';
  if (code==='REPLY_TOO_LONG') return 'tooLong';
  if (/quota|rate.limit|usage limit|billing|429/i.test(message)) return 'quota';
  if (/sign.in|signed out|not signed in|not logged in|login|log.in|authentica|401|api key/i.test(message)) return 'signIn';
  if (/enoent|not installed|(?:cli|executable) not found/i.test(message)) return 'missing';
  if (/unknown model|model.*(unavailable|not found|not supported)|unsupported model/i.test(message)) return 'model';
  if (/network|connect|fetch failed|enotfound/i.test(message)) return 'connection';
  return 'unavailable';
}

// Date and session identity stay local. Equal titles on separate threads
// must not share a recap. Ignore new timestamps for unchanged heartbeats.
function cacheKey(project:Project,facts:BriefFact[],input:string) {
  return hash(JSON.stringify(['outcomes-v2',project.baseBranch,input,facts.map(f=>[
    f.thread, f.kind, f.detail?.endsWith('Work observed') || f.kind==='plan' ? null : f.at,
  ])]));
}

export class ActivityBriefs {
  private readonly state = new Map<string,Subscription>();
  private busy = false;
  private closed = false;
  private inflight?: { key: string; choice:string; route:string; source:Choice; digest: string; controller: AbortController; result: Promise<Result> };
  // One on-demand view per project, memory only. Reads never trigger a call.
  private manual = new Map<string,{choice:string;digest:string;excerpts:boolean;result:Result}>();

  constructor(private file: string, private io: Source) {
    if (!existsSync(file)) return;
    try {
      const saved = JSON.parse(readFileSync(file,'utf8'));
      for (const [id, sub] of Object.entries<Subscription>(saved)) {
        if (/^[a-f0-9]{64}$/.test(id) && typeof sub?.choice === 'string' && Number.isFinite(sub.start) && Array.isArray(sub.notes) && Array.isArray(sub.attempts)) {
          // A new parser can recover a formatting failure. Preserve valid notes,
          // provider cooldowns and the original permission to generate.
          sub.attempts=sub.attempts.filter(a=>a && (!rejectedReply(a.reason) || a.format===formatRevision));
          this.state.set(id, sub);
        }
      }
    } catch { /* Invalid local settings grant no permission. */ }
  }

  private save() {
    mkdirSync(path.dirname(this.file), { recursive:true });
    writeFileSync(this.file+'.tmp',JSON.stringify(Object.fromEntries(this.state)),{mode:0o600});
    renameSync(this.file+'.tmp',this.file);
  }

  private alternative(id:string) {
    const chosen=this.io.alternatives?.().find(c=>c.id===id);
    if (!chosen || chosen.id===this.io.choice()?.id) throw Error('Check the backup model');
    return chosen;
  }

  private configure(project: Project, config: NonNullable<BriefRequest['configure']>) {
    const id = key(project);
    const old = this.state.get(id);
    if (config.enable === true && this.io.choice()?.id === config.choice && config.choice) {
      const backup=config.backup ? this.alternative(config.backup).id : undefined;
      if (old?.choice === config.choice && !!old.excerpts === (config.excerpts === true)) {
        if (old.backup===backup) return;
        this.state.set(id,{...old,backup,attempts:old.attempts.filter(a=>!backup || !a.failed || a.reason==='policy')});
      } else this.state.set(id,{choice:config.choice,backup,excerpts:config.excerpts === true,start:this.io.now(),notes:[],attempts:[]});
    } else if (config.enable === false) this.state.delete(id);
    else throw Error('Provider changed');
    try { this.save(); }
    catch (error) {
      if (old) this.state.set(id,old);
      else this.state.delete(id);
      throw error;
    }
    this.manual.delete(id);
    if (this.inflight?.key === id) this.inflight.controller.abort();
  }

  private run(id:string,choice:Choice,digest:string,input:string,current:()=>boolean,first=choice,backup?:Choice) {
    const route=JSON.stringify([choice.id,first.id,backup?.id]);
    if (this.inflight) {
      if (this.inflight.key===id && this.inflight.route===route && this.inflight.digest===digest &&
          !this.inflight.controller.signal.aborted) return this.inflight.result;
      return Promise.resolve<Result>({reason:'busy'});
    }
    const controller = new AbortController();
    const deadline = AbortSignal.any([controller.signal,AbortSignal.timeout(45_000)]);
    const attempt = async (source:Choice,signal:AbortSignal,repair=false):Promise<Result>=>{
      try {
        const value = await this.io.generate(input,signal,source.id,repair);
        if (signal.aborted) return {reason:'timeout',source};
        return {...formatNote(value,input),source};
      } catch (err) { return {reason:signal.aborted ? 'timeout' : classify(err),source}; }
    };
    // At most two attempts under a single deadline, always using the same
    // approved packet. A rejected reply never becomes input to another model.
    const result = (async (): Promise<Result>=>{
      const firstSignal=backup ? AbortSignal.any([deadline,AbortSignal.timeout(25_000)]) : deadline;
      const answer=await attempt(first,firstSignal);
      if (!answer.reason || answer.reason==='policy' || deadline.aborted || !current()) return answer;
      const retry=backup ?? (first.repair && rejectedReply(answer.reason) ? first : undefined);
      if (!retry || (backup && !this.io.alternatives?.().some(c=>c.id===backup.id))) return answer;
      if (this.inflight?.controller===controller) this.inflight.source=retry;
      return attempt(retry,deadline,rejectedReply(answer.reason));
    })().finally(()=>{this.inflight=undefined;});
    this.inflight = {key:id,choice:choice.id,route,source:first,digest,controller,result};
    return result;
  }

  async read(request: BriefRequest): Promise<BriefView> {
    if (!Array.isArray(request.projects) || !['day','today','yesterday','visit'].includes(request.range)) throw Error('Invalid range');
    const ids = new Set(request.projects);
    const snapshot = this.io.projects();
    const projects = snapshot.filter(p => ids.has(p.id));
    // Home groups a clone's conversations under its lead. Never extend the
    // lead's model consent to a second checkout or count its merges twice.
    const leads = new Map(projects.filter(p=>!p.group).map(p=>[p.name,p.id]));
    const clones = request.home ? snapshot.filter(p=>p.group && leads.has(p.group) && !ids.has(p.id)) : [];
    if (request.generate && (request.home || request.configure || projects.length!==1 || ids.size!==1 ||
        !request.generate.choice || request.generate.choice!==this.io.choice()?.id)) throw Error('Check project and model');
    const via=request.generate?.via ? this.alternative(request.generate.via) : undefined;
    if (request.configure) {
      if (ids.size !== 1 || projects.length !== 1) throw Error('Select one project');
      this.configure(projects[0],request.configure);
      if (request.configure.enable) void this.tick().catch(()=>{});
    }
    const now = this.io.now();
    const {from,until,today,yesterday} = briefWindow(now,request.range,Number(request.since));
    const collect = this.io.collect(from);
    const choice = this.io.choice();
    const bounds = [from, ...[yesterday,today].filter(t=>t>from && t<until), until];
    const reports: Report[] = [];
    for (const project of projects) {
      const evidence = await collect(project);
      // Fold per day, just as the background writer does. An answer after
      // midnight must not erase the earlier question or invalidate its recap.
      const facts: BriefFact[] = [];
      for (let i=bounds.length-1; i>0; --i) {
        facts.push(...briefFacts({...evidence,from:bounds[i-1],until:bounds[i]}));
      }
      const id = key(project);
      const sub = this.state.get(id);
      const enabled = sub && sub.choice === choice?.id;
      const excerpts = !!enabled && sub?.excerpts === true;
      const notes: Report['notes'] = [];
      const summarized = new Set<BriefFact>();
      const relevant = new Set<string>();
      let reason: Failure | undefined;
      let failedSource:Choice|undefined;
      const highlights = briefHighlights(facts,evidence,from,until,now);
      // A recap covers events. It cannot resolve an issue or supply the
      // branch and thread to open. Keep that identity local, even after
      // clone activity is folded in and the fact indices change.
      const issues = new Set(request.home ? highlights.rows.filter(h=>h.reportedIssue).map(h=>facts[h.index]) : []);
      const addNote = (note:Report['notes'][number], subset:BriefFact[], shared:Highlight[]) => {
        for (const f of subset) summarized.add(f);
        const failures = subset.filter(f=>issues.has(f));
        if (!failures.length) return notes.push(note);
        // Don't paraphrase a failure twice. A separate suggested check
        // needs exactly one failure and its complete, opted-in excerpt.
        if (failures.length!==1 || !shared.some(h=>subset[h.index]===failures[0] && !h.text.includes('…'))) return;
        const check = note.text.split('\n').find(point=>/^Check whether \S/.test(point));
        if (check) notes.push({...note,text:check});
      };
      const match = (day:number) => facts.filter(f=>f.at>=day && (day===today || f.at<today));
      for (const day of [today,yesterday]) {
        const subset = match(day);
        if (!enabled || !subset.length) continue;
        const shared = excerpts ? briefHighlights(subset,evidence,Math.max(from,day),day===today ? until : today,now).excerpts : [];
        const digest = cacheKey(project,subset,packet(subset,shared));
        relevant.add(digest);
        const note = sub.notes.find(n=>n.day===day && n.digest===digest);
        if (note && typeof note.text==='string') {
          addNote({day,text:note.text,source:note.source ?? choice},subset,shared);
        }
        else {
          const failed = sub.attempts.find(a=>a.day===day && a.digest===digest && a.failed);
          if (failed && !reason) {
            reason = failed.reason ?? 'unavailable';
            failedSource=failed.source ?? choice;
          }
        }
      }
      const previous = this.manual.get(id);
      let retryExcerpts = excerpts;
      const selected = request.generate ? request.generate.excerpts===true : previous?.excerpts ?? excerpts;
      const input = packet(facts,selected ? highlights.excerpts : []);
      const digest = cacheKey(project,facts,input);
      const same = previous && previous.choice===choice?.id && previous.digest===digest && previous.excerpts===selected &&
        (!request.generate || previous.result.source?.id===(via ?? choice)?.id);
      let result = same ? previous.result : undefined;
      if (request.generate && choice && facts.length && !result?.text) {
        const current = () => !this.closed && this.io.choice()?.id===choice.id && sub===this.state.get(id)
          && this.io.projects().some(p=>key(p)===id && p.baseBranch===project.baseBranch);
        if (!current() || (via && !this.io.alternatives?.().some(c=>c.id===via.id))) throw Error('Summary scope changed');
        result = await this.run(id,choice,digest,input,current,via ?? choice);
        if (!current()) throw Error('Summary scope changed');
        if (result.reason!=='busy') this.manual.set(id,{choice:choice.id,digest,excerpts:selected,result});
        // A retry for the exact automatic packet also repairs its daily cache.
        if (enabled && !via && result.reason!=='busy' && selected===excerpts) {
          const day = facts.every(f=>f.at>=today) ? today : facts.every(f=>f.at>=yesterday && f.at<today) ? yesterday : undefined;
          if (day!==undefined && from<=day) this.record(sub,day,yesterday,digest,result);
        }
      }
      if (result?.text) {
        notes.length=0;
        addNote({day:from,text:result.text,selected:true,source:result.source ?? choice},facts,selected ? highlights.excerpts : []);
        reason=undefined;
        failedSource=undefined;
      } else if (result?.reason && (request.generate || summarized.size<facts.length || (selected && !excerpts))) {
        // Keep the selected period's failure visible across polls even when
        // another calendar day has a good note. Retry with the original scope.
        reason = result.reason;
        failedSource=result.source ?? choice;
        retryExcerpts = selected;
      }
      const covered = !!result?.text || (excerpts && facts.length>0 && summarized.size===facts.length);
      relevant.add(digest);
      const generating = this.inflight?.key===id && this.inflight.choice===choice?.id && !this.inflight.controller.signal.aborted &&
        (relevant.has(this.inflight.digest) || this.inflight.digest===cacheKey(project,facts,packet(facts,selected ? [] : highlights.excerpts)));
      const warnings = [];
      if (evidence.partialThreads) warnings.push('Thread history may be incomplete.');
      const sources = {threads:[...evidence.threads],events:[...evidence.events]};
      const ownCount = facts.length;
      for (const clone of clones) {
        if (leads.get(clone.group!) !== project.id) continue;
        const other = await collect(clone);
        sources.threads.push(...other.threads);
        sources.events.push(...other.events);
        if (other.partialThreads && !evidence.partialThreads) warnings.push('Some clone activity may be missing.');
        facts.push(...briefFacts({...other,from,until,history:undefined,landing:undefined,work:undefined})
          .filter(f=>f.kind==='thread' || f.kind==='loop'));
        facts.sort((a,b)=>b.at-a.at);
      }
      if (project.commonDir && (!evidence.history || evidence.history.issue)) warnings.push('Merge history unavailable.');
      if (evidence.events.length >= 500) warnings.push('Older events may be missing.');
      if (project.commonDir && (!evidence.landing || evidence.landing.error)) warnings.push('Merge order unavailable.');
      if (evidence.work?.progress.incomplete) warnings.push('Ticket data incomplete.');
      // Fold only uncovered changes. Filtering after aggregation would count
      // yesterday's merges twice or attribute a clone's work to its parent.
      const remaining = facts.filter(f=>!summarized.has(f) || issues.has(f));
      let rows = highlights.rows;
      // A one-off view keeps its original source references for navigation.
      if (facts.length!==ownCount || (!result?.text && summarized.size)) {
        const indices = new Map(facts.map((f,index)=>[f,index]));
        rows = briefHighlights(remaining,sources,from,until,now).rows.map(h=>h.index<0 ? h :
          {...h,index:indices.get(remaining[h.index])!});
      }
      reports.push({id:project.id, name:project.name, facts, notes,reason,generating,excerpts,covered:covered && facts.length===ownCount,
        failedSource,pendingSource:generating ? this.inflight?.source : undefined,backup:enabled ? sub.backup : undefined,
        retryExcerpts:reason ? retryExcerpts : undefined,
        highlights:rows,
        warning:warnings.join(' ') || undefined,
        mode:!sub ? 'off' : !enabled ? 'paused' : generating ? 'pending' : reason ? 'failed' : 'enabled'});
    }
    return {from,until,choice,alternatives:request.home ? undefined : this.io.alternatives?.(),
      projects:reports.sort((a,b)=>(b.facts[0]?.at ?? 0)-(a.facts[0]?.at ?? 0))};
  }

  private record(sub:Subscription,day:number,yesterday:number,digest:string,result:Result) {
    const attempt:Attempt = {day,at:this.io.now(),failed:!!result.reason,reason:result.reason,digest,source:result.source,format:formatRevision};
    sub.attempts = [attempt,...sub.attempts.filter(a=>a.day!==day && a.day>=yesterday)];
    if (result.text) sub.notes = [{day,digest,text:result.text,source:result.source},...sub.notes.filter(n=>n.day!==day && n.day>=yesterday)];
    this.save();
  }

  // One provider call at a time. Coalesce bursts, catch the last changes
  // around midnight, and never start a call just because somebody opened the view.
  async tick() {
    const choice = this.io.choice();
    if (this.closed || this.inflight || this.busy || !choice || !this.state.size) return;
    this.busy = true;
    try {
      const now = this.io.now();
      const {today,yesterday} = briefWindow(now,'today');
      const collect = this.io.collect(yesterday);
      for (const project of this.io.projects()) {
        const id = key(project);
        const sub = this.state.get(id);
        const current = () => !this.closed && sub === this.state.get(id) && choice.id === this.io.choice()?.id &&
          this.io.projects().some(p => key(p) === id && p.baseBranch === project.baseBranch);
        if (!sub || sub.choice !== choice.id || !current()) continue;
        const isDue = (day:number)=>{
          if (day === yesterday && sub.start >= today) return false;
          const last = sub.attempts.find(a=>a.day===day);
          const at = this.io.now();
          return !last || at < last.at || at-last.at >= (last.failed ? 15*60_000 : interval);
        };
        const due = [today,yesterday].filter(isDue);
        if (!due.length) continue;
        const evidence = await collect(project);
        for (const day of due) {
          if (!isDue(day)) continue; // A manual attempt may have finished while collecting.
          const facts = briefFacts({...evidence,from:day,until:day===today ? now+1 : today});
          if (!facts.length) continue;
          const input = packet(facts,sub.excerpts===true ? briefHighlights(facts,evidence,day,day===today ? now+1 : today,now).excerpts : []);
          const digest = cacheKey(project,facts,input);
          if (sub.notes.some(n=>n.day===day && n.digest===digest) || !current()) continue;
          if (this.inflight) return;
          const backup = sub.backup ? this.io.alternatives?.().find(c=>c.id===sub.backup && c.id!==choice.id) : undefined;
          const result = await this.run(id,choice,digest,input,current,choice,backup);
          if (!current()) break;
          this.record(sub,day,yesterday,digest,result);
        }
      }
    } finally { this.busy = false; }
  }

  close() {
    this.closed = true;
    this.manual.clear();
    this.inflight?.controller.abort();
  }
}
