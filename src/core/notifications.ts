// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { freshStatus } from './status';
import type { Snapshot } from './types';

export interface ThreadNotice {
  id: string;
  kind: 'thread';
  tool: string;
  thread: string;
  title: string;
  detail: string;
  at: number;
  read: boolean;
  active: boolean;
  /** Identifies a specific question or approval across scans and restarts. */
  episode: string;
}
export interface PreviewNotice extends Omit<ThreadNotice,'kind'|'thread'|'tool'> {
  kind:'widget-preview'; thread?:undefined; tool?:undefined; draft:string; retry:boolean; choose?:boolean;
}
export type AppNotice = ThreadNotice | PreviewNotice;
export interface NoticeList {
  items: AppNotice[];
  popups: boolean;
  desktop: boolean;
  nativeAvailable: boolean;
  revision: number;
}
export type NoticeAction = { action: 'read'; ids: string[] } | { action: 'preferences'; popups?: boolean; desktop?: boolean };

type Candidate = Omit<ThreadNotice, 'id' | 'read' | 'active' | 'at'> & { confirmed: boolean };
const toolName = (tool: string) => ({ claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' })[tool] ?? tool;
function candidates(s: Snapshot): Candidate[] {
  const rows: Candidate[] = [];
  const names = new Map(s.projects.map(p => [p.id,p.name]));
  for (const t of s.sessions) {
    const v = t.status;
    if (t.closed || t.kind !== 'main' || !v || v.status !== 'needs-you' || !freshStatus(v,s.generatedAt)) continue;
    const action = v.reason === 'approval' ? 'Approval requested' : v.reason === 'sign-in' ? 'Sign-in needed' : v.reason === 'plan' ? 'Plan ready for review' : 'Answer requested';
    rows.push({ kind:'thread', tool:t.tool, thread:t.id, episode:JSON.stringify([t.id,v.reason,v.since]), confirmed:v.strength === 'confirmed',
      title:t.title.slice(0,180) || toolName(t.tool) + ' thread', detail:[action,toolName(t.tool),names.get(t.projectId ?? '')].filter(Boolean).join(' · ') });
  }
  return rows;
}

/** The local journal only records actionable observations. A launch populates the bell silently. */
export class NotificationJournal {
  private items: AppNotice[] = [];
  private popups = true;
  private desktop = false;
  private revision = 0;
  private first = true;
  private needsMigration = false;
  private pending = new Map<string,number>();
  private singles = new Set<string>();
  private generation = 0;
  private tracked?: Set<string>;

  constructor(private file: string, private nativeAvailable = false) {
    try {
      const saved = JSON.parse(readFileSync(file,'utf8'));
      if (saved.version !== 1 || !Array.isArray(saved.items)) return;
      this.items = saved.items.filter((n: AppNotice) => typeof n?.id === 'string' && typeof n.episode === 'string' && (n.kind === 'thread' && typeof n.thread === 'string' && n.thread.length > 0 || n.kind === 'widget-preview' && n.draft === n.id));
      this.needsMigration = this.items.length !== saved.items.length;
      this.popups = saved.popups !== false;
      this.desktop = saved.desktop === true;
    } catch { /* The first scan can start with an empty journal. */ }
  }
  view(): NoticeList { return {items:this.items.filter(n => n.kind === 'widget-preview' || !this.tracked || this.tracked.has(n.thread)),popups:this.popups,desktop:this.desktop,nativeAvailable:this.nativeAvailable,revision:this.revision}; }
  private save() {
    this.revision++;
    mkdirSync(path.dirname(this.file), {recursive:true});
    const tmp = this.file + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify({version:1,items:this.items,popups:this.popups,desktop:this.desktop}), {mode:0o600});
    renameSync(tmp,this.file);
  }
  observe(s: Snapshot, now = Date.now()) {
    if (s.generatedAt <= this.generation) return false;
    this.generation = s.generatedAt;
    const tracked = new Set(s.sessions.map(t => t.id));
    const availabilityChanged = this.items.some(n => n.kind === 'thread' && tracked.has(n.thread) !== (this.tracked?.has(n.thread) ?? true));
    this.tracked = tracked;
    const active = new Map(this.items.filter((n): n is ThreadNotice => n.kind === 'thread' && n.active).map(n => [n.episode,n]));
    const uncertain = new Set(s.sources.filter(r => !r.disabled && (!r.ok || r.degraded?.includes('turn') || r.degraded?.includes('live state'))).map(r => r.tool));
    const staleThreads = new Set(s.sessions.filter(t => t.status?.strength === 'stale' || t.status?.status === 'unknown').map(t => t.id));
    const singles = new Set<string>();
    const additions: AppNotice[] = [];
    let changed = false;
    for (const {confirmed,...candidate} of candidates(s)) {
      if (!confirmed) singles.add(candidate.episode);
      const existing = active.get(candidate.episode);
      if (existing) {
        active.delete(candidate.episode);
        if (existing.title !== candidate.title || existing.detail !== candidate.detail) {
          Object.assign(existing,candidate);
          changed = true;
        }
        if (this.singles.has(candidate.episode) && !existing.read && !this.first && this.pending.get(existing.id) === Infinity)
          this.pending.set(existing.id,now + 20_000);
        continue;
      }
      const next = { ...candidate, id:randomUUID(), at:now, active:true, read:false };
      additions.push(next);
      if (!this.first && (this.popups || this.desktop)) this.pending.set(next.id,confirmed ? now + 20_000 : Infinity);
    }
    for (const item of active.values()) {
      this.pending.delete(item.id);
      if (uncertain.has(item.tool) || (item.thread && staleThreads.has(item.thread))) continue;
      item.active = false;
      changed = true;
    }
    this.first = false;
    this.singles = singles;
    if (!changed && !additions.length && !this.needsMigration) {
      if (availabilityChanged) this.revision++;
      return availabilityChanged;
    }
    let past = 0;
    this.items = [...additions,...this.items].filter(n => n.active || !n.read || ++past <= 100);
    this.save();
    this.needsMigration = false;
    return true;
  }
  syncPreviews(jobs: import('./widgets/drafts').DesignJob[], projectName:(id:string)=>string) {
    const current = new Map(jobs.map(j => [j.id,j]));
    const removed = this.items.filter(n => n.kind === 'widget-preview' && !current.has(n.id));
    for (const n of removed) this.pending.delete(n.id);
    this.items = this.items.filter(n => n.kind !== 'widget-preview' || current.has(n.id));
    let changed = removed.length > 0;
    const existing = new Map(this.items.map(n => [n.id,n]));
    for (const j of jobs) {
      const old = existing.get(j.id);
      if (old) {
        if (j.seen && !old.read) {old.read=true;this.pending.delete(old.id);changed=true;}
        continue;
      }
      if (j.seen && !j.background) continue;
      const retry = j.state === 'attention';
      this.items.unshift({kind:'widget-preview',id:j.id,draft:j.id,episode:j.id,at:j.at,active:true,read:j.seen,retry,choose:!!j.choices?.length,
        title:j.answer?.result.spec.title || j.previous?.title || j.ask,detail:(retry ? 'Preview needs attention' : 'Preview ready') + ' · ' + (j.place ? projectName(j.place) : 'Home')});
      if (!j.seen && (this.popups || this.desktop)) this.pending.set(j.id,0);
      changed=true;
    }
    if (changed) this.save();
    return changed;
  }
  /** Group overlapping arrivals. Checking or muting an item cancels its pending interruption. */
  due(now = Date.now()): string[] {
    const ids: string[] = [];
    for (const [id,at] of this.pending) {
      if (at > now) continue;
      this.pending.delete(id);
      if (this.items.some(n => n.id === id && n.active && !n.read)) ids.push(id);
    }
    return ids;
  }
  change(action: NoticeAction) {
    let changed = false;
    if (action.action === 'read') {
      const ids = new Set(action.ids);
      for (const n of this.items) if (!n.read && ids.has(n.id)) { n.read = true; this.pending.delete(n.id); changed = true; }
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
