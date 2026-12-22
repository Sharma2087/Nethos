// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Coordinator } from './coord';
import { confirmedRequest, requestState, waitingStatus } from './coord/request-state';
import { threadReferenceIdentity, uniqueThreads } from './project-links';
import { STATUS_LIMITS } from './status';
import { scanObservation } from './status-scan';
import type { Session, Snapshot, TurnQuestion } from './types';

export interface ThreadNotice {
  id: string;
  kind: 'thread';
  tool: string;
  thread: string;
  title: string;
  detail: string;
  /** Display-only disambiguation, never written to the journal. */
  branch?: string;
  at: number;
  read: boolean;
  active: boolean;
  /** Identifies a specific question or approval across scans and restarts. */
  episode: string;
  /** Opaque recipient and prompt version. Older journals have only the episode. */
  version?: string;
  /** A legacy episode now known to have come from reply text alone. */
  inferred?: boolean;
}
export interface PreviewNotice extends Omit<ThreadNotice,'kind'|'thread'|'tool'|'version'|'inferred'> {
  kind:'widget-preview'; thread?:undefined; tool?:undefined; draft:string; retry:boolean; choose?:boolean;
}
export type AppNotice = ThreadNotice | PreviewNotice;
export type PossibleQuestion = Pick<ThreadNotice,'thread'|'title'|'detail'|'at'|'branch'>;
export interface NoticeList {
  items: AppNotice[];
  possible: PossibleQuestion[];
  popups: boolean;
  desktop: boolean;
  nativeAvailable: boolean;
  revision: number;
}
export type NoticeAction = { action: 'read'; ids: string[] } | { action: 'preferences'; popups?: boolean; desktop?: boolean };

type Requests = ReturnType<Coordinator['observedRequests']>;
interface Candidate {
  session: Session;
  notice: ThreadNotice;
  context: string;
  possible: boolean;
  anchor: number;
  linked?: string;
  visible: boolean;
}
const toolName = (tool: string) => ({ claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' })[tool] ?? tool;
const recipientOpen = (s: Session) => !!s.id && !!s.nativeId && s.kind === 'main' && !s.closed && s.tracking !== 'stopped';
const episode = (s: Session) => JSON.stringify([s.id,s.status?.reason,s.status?.since]);

// A provider can replace a form without changing its timestamp. Never persist
// the question, options, waiting text or project path in notification history.
function version(s: Session, anchor: number, question?: TurnQuestion, waiting?: string) {
  return createHash('sha256').update(JSON.stringify([threadReferenceIdentity(s),s.projectId,anchor,question,waiting])).digest('hex');
}

function scanRequest(s: Session, now: number) {
  const v = s.status;
  if (!recipientOpen(s) || !v || !waitingStatus(v,now)) return;
  const turn = scanObservation(s)?.turn;
  const asked = v.reason === 'question';
  const question = asked ? turn?.pending?.question ?? turn?.question : undefined;
  const waiting = !asked ? (s.live ? s.waiting : undefined) ?? (turn?.pending?.plan ? 'a plan to accept' : undefined) : undefined;
  if (asked && !question && !turn?.reply?.trim()) return;
  const state = requestState({phase:asked ? 'asked' : 'approval', question, waiting},now);
  if (!state) return;
  const anchor = asked ? turn?.pending?.since ?? turn?.endedAt ?? s.updatedAt : v.since;
  return {anchor, possible:state === 'possible', version:version(s,anchor,question,waiting)};
}

function candidate(s: Session, project: string | undefined, now: number): Candidate | undefined {
  const evidence = scanRequest(s,now);
  if (!evidence) return;
  const {anchor,possible} = evidence;
  const reason = s.status?.reason;
  const context = [toolName(s.tool),project].filter(Boolean).join(' · ');
  const detail = possible ? context
    : reason === 'plan' ? 'Review plan in ' + context
    : reason === 'approval' ? 'Review permission in ' + context
    : reason === 'sign-in' ? 'Sign in to ' + context
    : 'Answer requested · ' + context;
  const notice: ThreadNotice = {
    kind:'thread', tool:s.tool, thread:s.id, episode:episode(s), version:evidence.version,
    title:s.title.slice(0,180) || toolName(s.tool) + ' thread', detail,
    id:randomUUID(), at:possible ? anchor : now, active:false, read:false,
  };
  return { session:s, notice, context, anchor, possible, visible:false };
}

/** The local journal only records actionable observations. A launch populates the bell silently. */
export class NotificationJournal {
  private items: AppNotice[] = [];
  private popups = true;
  private desktop = false;
  private revision = 0;
  private first = true;
  private needsMigration = false;
  private pending = new Map<AppNotice,number>();
  private generation = -Infinity;
  private tracked?: Map<string,Session | undefined>;
  private current = new Map<string,Candidate>();

  constructor(private file: string, private nativeAvailable = false, private coord?: Pick<Coordinator,'observedRequests'>) {
    try {
      const saved = JSON.parse(readFileSync(file,'utf8'));
      if (saved.version !== 1 || !Array.isArray(saved.items)) return;
      this.items = saved.items.filter((n: AppNotice) => typeof n?.id === 'string' && typeof n.episode === 'string' && (n.kind === 'thread' && typeof n.thread === 'string' && n.thread.length > 0 || n.kind === 'widget-preview' && n.draft === n.id));
      this.needsMigration = this.items.length !== saved.items.length;
      this.popups = saved.popups !== false;
      this.desktop = saved.desktop === true;
    } catch { /* The first scan can start with an empty journal. */ }
  }
  view(): NoticeList {
    const items = this.items.filter(n => n.kind === 'widget-preview' || (!n.inferred && (!this.tracked || this.tracked.get(n.thread)?.tool === n.tool)));
    const possible: ThreadNotice[] = [];
    const label = (n: ThreadNotice) => JSON.stringify([n.title,n.detail]);
    const labels = new Map<string,string>(), repeated = new Set<string>();
    const register = (n: ThreadNotice) => {
      const key = label(n);
      if (labels.has(key) && labels.get(key) !== n.thread) repeated.add(key);
      labels.set(key,n.thread);
    };
    // A cleared row still competes with its active twin in the bell.
    for (const n of items) if (n.kind === 'thread') register(n);
    for (const c of this.current.values()) if (c.possible && c.visible) {
      register(c.notice);
      possible.push(c.notice);
    }
    const describe = (n: ThreadNotice) => {
      const c = this.current.get(n.thread);
      // Never borrow a branch or an instruction from a replacement request.
      if (c?.notice !== n) return n;
      const branch = repeated.has(label(n)) ? c.session.reportedBranch || c.session.branch : undefined;
      const detail = n.active ? n.detail : c.context;
      if (branch) return {...n,branch,detail:detail + ' · ' + branch};
      return detail === n.detail ? n : {...n,detail};
    };
    return {items:items.map(n => n.kind === 'thread' ? describe(n) : n),
      possible:possible.map(n => {
        const {thread,title,detail,at,branch} = describe(n);
        return {thread,title,detail,at,branch};
      }),
      popups:this.popups,desktop:this.desktop,nativeAvailable:this.nativeAvailable,revision:this.revision};
  }
  private save() {
    this.revision++;
    mkdirSync(path.dirname(this.file), {recursive:true});
    const tmp = this.file + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify({version:1,items:this.items,popups:this.popups,desktop:this.desktop}), {mode:0o600});
    renameSync(tmp,this.file);
  }
  observe(s: Snapshot, now = Date.now()) {
    if (s.generatedAt < this.generation) return false;
    if (s.generatedAt === this.generation) return this.reconcile(undefined,now);
    this.generation = s.generatedAt;
    const tracked = uniqueThreads(s.sessions);
    const projects = new Map(s.projects.map(p => [p.id,{name:p.name,members:new Set(p.sessionIds)}]));
    const uncertain = new Set(s.sources.filter(r => r.disabled || !r.ok || r.degraded?.includes('turn') || r.degraded?.includes('live state')).map(r => r.tool));
    const history = new Map<string,ThreadNotice>();
    let changed = this.needsMigration, refresh = false;
    for (const n of this.items) if (n.kind === 'thread') {
      if ((tracked.get(n.thread)?.tool === n.tool) !== (!this.tracked || this.tracked.get(n.thread)?.tool === n.tool)) refresh = true;
      if (!history.has(n.episode)) history.set(n.episode,n);
    }
    this.tracked = tracked;
    const next = new Map<string,Candidate>();
    for (const t of tracked.values()) {
      if (!t || uncertain.has(t.tool)) continue;
      const project = t.projectId ? projects.get(t.projectId) : undefined;
      const c = candidate(t,project?.name,now);
      if (!c || (t.projectId && !project?.members.has(t.id))) continue;
      const previous = this.current.get(t.id);
      const n = c.notice;
      const same = previous?.notice.episode === n.episode && previous.notice.version === n.version && previous.possible === c.possible;
      const old = same ? previous.notice : history.get(n.episode);
      if (same) {
        c.visible = previous.visible;
        c.linked = previous.linked;
        if (previous.session.branch !== t.branch || previous.session.reportedBranch !== t.reportedBranch) refresh = true;
      }
      if (old && old.tool === n.tool && !old.version && old.active && c.possible) {
        old.inferred = true;
        changed = true;
      } else if (old && old.tool === n.tool && (old.version === n.version || !old.version && old.active)) {
        if (old.title !== n.title || old.detail !== n.detail || !old.version) {
          Object.assign(old,{title:n.title,detail:n.detail,version:n.version});
          if (c.possible) refresh = true;
          else changed = true;
        }
        c.notice = old;
        if (same && this.pending.get(old) === Infinity) this.pending.set(old,now + 20_000);
      } else if (!c.possible && !this.first && (this.popups || this.desktop)) {
        this.pending.set(n,t.status?.strength === 'confirmed' ? now + 20_000 : Infinity);
      }
      next.set(t.id,c);
    }
    for (const {notice,possible,visible} of this.current.values()) {
      if (next.get(notice.thread)?.notice === notice) continue;
      this.pending.delete(notice);
      if (possible && visible) refresh = true;
    }
    for (const n of this.items) {
      if (n.kind !== 'thread' || !n.active || next.get(n.thread)?.notice === n) continue;
      const status = tracked.get(n.thread)?.status;
      if (uncertain.has(n.tool) || status?.strength === 'stale' || status?.status === 'unknown') continue;
      n.active = false;
      changed = true;
    }
    this.current = next;
    this.first = false;
    this.needsMigration = false;
    return this.reconcile(undefined,now,changed,refresh);
  }

  /** undefined means this project is still catching up to the scan. */
  private eligible(c: Candidate, now: number, requests: Requests) {
    const {session:s, notice:n} = c;
    if (now - this.generation >= STATUS_LIMITS.unseenMs || episode(s) !== n.episode || scanRequest(s,now)?.version !== n.version) return false;
    if (!s.projectId || !this.coord) return true;
    if (!requests) return undefined;
    const current = requests.get(s.id);
    if (!current) return false;
    const {session,turn,item} = current;
    const asked = turn.phase === 'asked';
    if (turn.id !== s.id || turn.tool !== s.tool || !recipientOpen(session) || !waitingStatus(session.status,now)) return false;
    if (episode(session) !== n.episode || version(session,c.anchor,asked ? turn.question : undefined,asked ? undefined : turn.waiting) !== n.version) return false;
    if (c.linked && turn.item !== c.linked) return false;
    if (item && (item.threadId !== s.id || item.tool !== s.tool || asked && item.at !== c.anchor)) return false;
    const open = c.possible ? turn.item === item?.id && requestState(turn,now,item) === 'possible' : confirmedRequest(turn,now,item);
    if (open && turn.item) c.linked = turn.item;
    return open;
  }

  /** Project observations can finish independently. They never count as a second scan. */
  reconcile(project?: string, now = Date.now(), changed = false, refresh = false) {
    const lookup = this.lookup();
    const additions: ThreadNotice[] = [];
    for (const c of this.current.values()) {
      if (project && c.session.projectId !== project) continue;
      const eligible = this.eligible(c,now,lookup(c.session.projectId));
      if (eligible === undefined) continue;
      const n = c.notice;
      if (!eligible) this.pending.delete(n);
      if (c.visible !== eligible) refresh = true;
      c.visible = eligible;
      if (c.possible || n.active === eligible) continue;
      n.active = eligible;
      if (eligible && !this.items.includes(n)) additions.push(n);
      changed = true;
    }
    if (changed) {
      let past = 0;
      this.items = [...additions,...this.items].filter(n => n.active || !n.read || ++past <= 100);
      this.save();
    } else if (refresh) this.revision++;
    return changed || refresh;
  }

  private lookup() {
    const projects = new Map<string,Requests>();
    return (id?: string) => {
      if (!id || !this.coord) return;
      if (!projects.has(id)) projects.set(id,this.coord.observedRequests(id,this.generation));
      return projects.get(id);
    };
  }
  syncPreviews(jobs: import('./widgets/drafts').DesignJob[], projectName:(id:string)=>string) {
    const current = new Map(jobs.map(j => [j.id,j]));
    const removed = this.items.filter(n => n.kind === 'widget-preview' && !current.has(n.id));
    for (const n of removed) this.pending.delete(n);
    this.items = this.items.filter(n => n.kind !== 'widget-preview' || current.has(n.id));
    let changed = removed.length > 0;
    const existing = new Map(this.items.map(n => [n.id,n]));
    for (const j of jobs) {
      const old = existing.get(j.id);
      if (old) {
        if (j.seen && !old.read) {old.read=true;this.pending.delete(old);changed=true;}
        continue;
      }
      if (j.seen && !j.background) continue;
      const retry = j.state === 'attention';
      const preview: PreviewNotice = {kind:'widget-preview',id:j.id,draft:j.id,episode:j.id,at:j.at,active:true,read:j.seen,retry,choose:!!j.choices?.length,
        title:j.answer?.result.spec.title || j.previous?.title || j.ask,detail:(retry ? 'Preview needs attention' : 'Preview ready') + ' · ' + (j.place ? projectName(j.place) : 'Home')};
      this.items.unshift(preview);
      if (!j.seen && (this.popups || this.desktop)) this.pending.set(preview,0);
      changed=true;
    }
    if (changed) this.save();
    return changed;
  }
  /** Group overlapping arrivals. Checking or muting an item cancels its pending interruption. */
  due(now = Date.now()): string[] {
    const ids: string[] = [];
    const lookup = this.lookup();
    for (const [notice,at] of this.pending) {
      if (at > now) continue;
      if (notice.kind === 'thread') {
        const c = this.current.get(notice.thread);
        const eligible = c?.notice === notice ? this.eligible(c,now,lookup(c.session.projectId)) : false;
        if (eligible === undefined) continue;
        if (!eligible) { this.pending.delete(notice); continue; }
      }
      this.pending.delete(notice);
      if (notice.active && !notice.read) ids.push(notice.id);
    }
    return ids;
  }
  change(action: NoticeAction) {
    let changed = false;
    if (action.action === 'read') {
      const ids = new Set(action.ids);
      for (const n of this.items) if (!n.read && ids.has(n.id)) { n.read = true; this.pending.delete(n); changed = true; }
    } else {
      const popups = action.popups ?? this.popups, desktop = action.desktop ?? this.desktop;
      changed = popups !== this.popups || desktop !== this.desktop;
      this.popups = popups; this.desktop = desktop;
      if (!popups && !desktop) this.pending.clear();
    }
    if (changed) this.save();
    return changed;
  }
}
