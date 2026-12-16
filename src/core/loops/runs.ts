// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { LoopBoard } from './board';
import type { LoopResources } from './resources';
import { parseVerdict, prepare, reviewInstructions, ruleHold, type Reading } from './run-policy';
import type { RunAction, RunDraft, RunEvent, RunLog, RunView } from './run-types';

type Receipt = { turn: string; thread: string; at: number; answer: string; confirmed?: boolean };
type Stored = RunLog & { receipts: Receipt[] };
type Event = Omit<RunEvent,'at'|'id'>;
interface Services {
  now(): number;
  current(): Reading[];
  sending(): boolean;
  board: LoopBoard;
  tests: Pick<LoopResources,'run'|'stop'>;
  power?: (run: RunLog) => boolean;
  ask(provider:RunDraft['reviewer'], system:string, packet:string, signal:AbortSignal):Promise<{output:string;model?:string}>;
  deliver(reading:Reading, answer:string, guard:()=>void):Promise<'requested'|'queued'>;
}

const projects = (run: RunLog) => new Set(run.members.map(m => m.project));
const phases:Record<string,string> = {
  working:'Working', quiet:'No recent activity', finished:'Finished a turn', asked:'Question received',
  stopped:'Interrupted', approval:'Permission needed',
};

/** A single desktop writer. An interrupted run always starts paused. Sending requires
 * a durable reservation for this exact turn before entering the delivery adapter. */
export class LoopRuns {
  private runs: Stored[] = [];
  private controllers = new Map<string, AbortController>();
  private seen = new Map<string, string>();
  private reviewed = new Set<string>();
  private active = new Map<string, Promise<void>>();
  private closed = false;
  private broken = false;
  constructor(private file:string, private io: Services) {
    if (!existsSync(file)) return;
    try {
      const saved = JSON.parse(readFileSync(file,'utf8'));
      if (!Array.isArray(saved) || saved.some(r => !r?.id || !Array.isArray(r.members) ||
          !Array.isArray(r.receipts) || !Array.isArray(r.events))) throw Error();
      this.runs = saved;
      for (const run of this.runs) if (run.state === 'running')
        this.end(run,'paused','The app restarted. Review any pending deliveries before starting again.');
    } catch { this.broken = true; }
  }

  private record(run: Stored, event:Event) {
    run.events.unshift({...event,id:randomUUID(),at:this.io.now()});
    const tmp = this.file + '.' + randomUUID();
    try {
      mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});
      writeFileSync(tmp,JSON.stringify(this.runs),{mode:0o600,flush:true});
      renameSync(tmp,this.file);
    } catch {
      this.broken = true;
      for (const r of this.runs) if (r.state==='running') {
        r.state='paused';
        this.release(r);
      }
      throw Error('Loop history could not be saved. All loops paused.');
    }
  }

  private release(run:Stored) {
    this.controllers.get(run.id)?.abort();
    this.controllers.delete(run.id);
    for (const pid of projects(run)) this.io.board.stop(pid,run.id);
    this.io.power?.(run);
    for (const key of this.seen.keys()) if (key.startsWith(run.id)) this.seen.delete(key);
    for (const key of this.reviewed) if (key.startsWith(run.id)) this.reviewed.delete(key);
  }
  private end(run:Stored, state:'expired'|'paused', detail:string) {
    if (run.state !== 'running') return;
    run.state = state;
    this.release(run);
    const pending = run.receipts.some(r => !r.confirmed);
    this.record(run,{kind:'end',title:state==='expired'?'Time limit reached':'Loop paused',
      detail:detail + (pending?' An earlier delivery is unconfirmed. Check the original thread before sending again.':'')});
  }

  private checkTime() {
    for (const r of this.runs) if (r.state === 'running') {
      if (this.io.now() >= r.until) this.end(r,'expired','Review the timeline before starting another run.');
      else if (r.draft.mode === 'auto' && !this.io.sending()) this.end(r,'paused','Sending was turned off.');
    }
  }

  view():RunView {
    if (this.broken) throw Error('Loop history is unavailable. Check storage before starting a new run.');
    this.checkTime();
    const statuses = this.runs.flatMap(r => r.state === 'running' && r.draft.share ?
      [...projects(r)].flatMap(pid => this.io.board.rows(pid,r.id).map(s => ({
        id:s.thread, at:s.at, text:s.text, title:s.title, finished:s.done,
      }))) : []);
    return { sending:this.io.sending(), statuses, candidates:this.io.current().map(r => r.member),
      runs:this.runs.map(({receipts,...run}) => ({...run, awake:run.state === 'running' && !!this.io.power?.(run)})) };
  }

  act(action: RunAction) {
    if (this.closed || this.broken) throw Error('Loops are unavailable. Check the desktop app and storage.');
    this.checkTime();
    if (action?.action === 'start') {
      const { draft, members } = prepare(action,this.io.current(),this.io.sending());
      if (this.runs.some(r=>r.state==='running' && r.members.some(m=>draft.ids.includes(m.id))))
        throw Error('One of these threads is already in a loop. Pause it first.');
      const now = this.io.now();
      const run:Stored = { id:randomUUID(), started:now, until:now+draft.minutes*60_000, state:'running',
        draft, members, events:[], receipts:[], sends:0, reviews:0 };
      this.runs.unshift(run);
      this.controllers.set(run.id,new AbortController());
      this.record(run,{kind:'watch',title:'Loop started',detail:draft.goal});
      this.io.power?.(run);
      this.tick();
    } else if (action?.action === 'pause' || action?.action === 'clean') {
      const run = this.runs.find(r=>r.id===action.id);
      if (!run) throw Error('Reopen the loop to review its status.');
      if (action.action === 'pause') this.end(run,'paused','No new actions will start. Already requested turns can continue.');
      else {
        let n=0;
        for (const pid of projects(run)) n += this.io.board.clearFinished(pid,run.id);
        if (n) this.record(run,{kind:'watch',title:'Finished updates cleared',detail:n+' temporary updates removed.'});
      }
    } else throw Error('Choose a loop action.');
    return this.view();
  }

  get running() { return this.controllers.size > 0; }
  tick() {
    if (this.closed || this.broken || !this.running) return;
    this.checkTime();
    const now = this.io.now();
    const byId = new Map(this.io.current().map(o => [o.member.id,o]));
    for (const run of this.runs) {
      if (run.state !== 'running') continue;
      if (run.draft.share) for (const project of projects(run)) {
        const members = run.members.flatMap(m => {
          const o = byId.get(m.id);
          return o && o.member.identity===m.identity && m.project===project ? [{...m,cwd:o.cwd}] : [];
        });
        this.io.board.sync(project,run.id,run.until,members);
      }
      for (const m of run.members) {
        const o=byId.get(m.id);
        const key=run.id+':'+m.id;
        const event=(e:Event)=>this.record(run,{thread:m.id,...e});
        if (!o || o.member.identity !== m.identity) {
          if (this.seen.get(key)!=='missing') event({kind:'owner',title:'Check thread scope',detail:'The thread moved or is missing. Review its project and checkout.'});
          this.seen.set(key,'missing');
          continue;
        }
        const pending = run.receipts.find(r=>r.thread===m.id && !r.confirmed);
        if (pending && o.lastAskAt && o.lastAskAt >= pending.at && o.lastAskAt <= now + 5000 &&
            o.lastAsk?.trim() === pending.answer && o.turn !== pending.turn) {
          pending.confirmed=true;
          event({kind:'confirmed',title:'Reply visible in thread',detail:'The transcript contains the matching message.',answer:pending.answer});
        }
        // The coordinator marks a handed-off item while the transcript catches up.
        // That is the same delivery, not another question for the owner.
        if (pending && !pending.confirmed && o.awaitingReceipt && o.turn===pending.turn) continue;
        // A user setting a prompt aside also silences reminders for this turn.
        if (o.requestClosed) continue;
        const phase = o.member.phase;
        const state = o.issue || (phase==='asked' ? o.turn : phase);
        if (this.seen.get(key) !== state) {
          const changed=this.seen.has(key);
          this.seen.set(key,state);
          if (o.issue || (phase==='asked' ? run.draft.mode==='observe' : changed)) event({kind:o.issue || (phase==='asked' && run.draft.mode==='observe')?'owner':'watch',
            title:o.issue?'Check in the original tool':phases[phase] || 'Thread changed',
            detail:o.issue || o.member.question || 'Observed in '+m.tool+'.',question:o.member.question,head:o.head});
        }
        if (o.issue || phase!=='asked' || run.draft.mode==='observe' || this.active.has(m.id) ||
            this.reviewed.has(run.id+o.turn) || this.active.size>=2) continue;
        this.reviewed.add(run.id+o.turn);
        if (this.runs.some(r => r.receipts.some(a=>a.turn===o.turn || (a.thread===m.id && !a.confirmed &&
            (!o.lastAskAt || o.lastAskAt<=a.at))))) {
          event({kind:'wait',title:'Already requested',detail:'Check the previous delivery in the original thread. No automatic retry.'});
          continue;
        }
        if (run.reviews>=12) {
          event({kind:'owner',title:'Review limit reached',detail:'Review this question yourself or start another run.'});
          continue;
        }
        const task=this.review(run,o).catch(()=>{
          if (!this.broken && run.state==='running') event({kind:'error',title:'Review incomplete',detail:'Check the reviewer and latest thread state. No automatic retry.',question:o.member.question});
        }).finally(()=>{
          this.active.delete(m.id);
          this.tick();
        }).catch(()=>{ console.error('[nethos] Loop observation or history is unavailable.'); });
        this.active.set(m.id,task);
      }
    }
  }

  private async review(run:Stored, o:Reading) {
    const {draft} = run;
    const {id:thread,project,branch,question} = o.member;
    if (!question) return;
    const {head,input} = o;
    const controller=this.controllers.get(run.id)!;
    const signal=AbortSignal.any([controller.signal, AbortSignal.timeout(Math.max(1,run.until-this.io.now()))]);
    const event=(e:Event)=>this.record(run,{thread,head,question,...e});
    const guard=()=>{
      signal.throwIfAborted();
      this.checkTime();
      if (this.closed || this.broken || run.state!=='running' ||
          this.io.current().find(r=>r.member.id===thread)?.input!==input)
        throw Error('The reviewed thread changed.');
    };
    const rule = draft.rules.find(r=>r.question===question);
    const hold = rule && ruleHold(rule,o);
    if (hold && draft.mode==='auto') {
      event({kind:'owner',title:'Review before replying',detail:hold});
      return;
    }
    run.reviews++;
    event({kind:'review',title:'Checking the question',detail:'Reviewing the goal and latest exchange with '+draft.reviewer+'.'});
    const packet = { goal:draft.goal, question, approvedAnswer:rule?.answer, options:o.options, branch, head,
      previousRequest:o.lastAsk?.slice(-1200), lastReply:o.context };
    const response = await this.io.ask(draft.reviewer,reviewInstructions,JSON.stringify(packet),
      AbortSignal.any([signal,AbortSignal.timeout(90_000)]));
    guard();
    const result = parseVerdict(response.output,question);
    const evidence=[response.model || draft.reviewer, rule ? 'Exact rule match' : 'No matching rule',result.reason].join(' · ');
    if (draft.mode!=='auto' || !rule || !result.routine || !head || run.sends>=6 ||
        run.receipts.some(a=>a.thread===thread && a.answer===rule.answer)) {
      const reason = run.sends>=6 ? 'The six-reply limit was reached.' :
        rule && run.receipts.some(a=>a.thread===thread && a.answer===rule.answer) ?
          'This reply was already tried. Review the question before repeating it.' : result.reason;
      event({kind:'owner',title:draft.mode==='auto' && !rule?'No exact rule':'Your decision',detail:reason,
        answer:result.suggestion || (result.routine ? rule?.answer : undefined),evidence});
      return;
    }
    if (rule.test) {
      if (!draft.test) throw Error('An authorized check is required.');
      const check=await this.io.tests.run({
        thread,project,cwd:o.cwd,branch,head,test:draft.test,signal,guard,
        onState:s=>{
          if (!signal.aborted && !this.broken && ['waiting','running'].includes(s.phase)) {
            event({kind:'wait',title:s.phase==='waiting'?'Waiting for a test slot':'Isolated check started',detail:s.detail});
            if (draft.share) this.io.board.post(project,run.id,thread,s.detail);
          }
        },
      });
      if (signal.aborted) return;
      const passed=check.phase==='passed' && check.exitCode===0 && check.head===head && check.thread===thread && check.project===project;
      event({kind:passed?'test':'owner',title:passed?'Command exited successfully':'Check needs attention',detail:check.detail,
        evidence:draft.test.image+' · '+JSON.stringify(draft.test.argv)+' · '+check.run});
      if (draft.share) this.io.board.post(project,run.id,thread,'Isolated check · '+check.phase+'. '+check.detail.slice(0,180));
      if (!passed) return;
      guard();
    }
    if (run.sends>=6) {
      event({kind:'owner',title:'Reply limit reached',detail:'This run already requested six replies.'});
      return;
    }
    const answer=rule.answer;
    run.receipts.push({thread,turn:o.turn,answer,at:this.io.now()});
    run.sends++;
    event({kind:'review',title:'Reply reserved',detail:result.reason,answer,evidence});
    try {
      const route=await this.io.deliver(o,answer,guard);
      event({kind:'send',title:route==='queued'?'Queued in Codex':'Turn requested',
        detail:'Check the matching message in the conversation to confirm delivery.',answer,evidence});
    } catch {
      if (!this.broken) event({kind:'error',title:'Delivery unconfirmed',
        detail:'Check the original thread and the current branch before sending again. No automatic retry.',answer,evidence});
    }
  }

  async idle() { while (this.active.size) await Promise.all(this.active.values()); }
  close() {
    this.closed=true;
    this.io.tests.stop();
    for (const r of this.runs) if (r.state==='running') this.end(r,'paused','Nethos closed. Review the evidence before restarting.');
  }
}
