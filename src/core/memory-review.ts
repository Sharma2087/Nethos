// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Project } from './types';
import type { WorkView } from './work';
import type { Decision } from './coord/types';
import type { LoopReference } from './loops/preview';
import { sentDecisions } from './coord/store';
import { DATA_DIR } from './settings';
import { noteRevision, readProjectNotes, writeProjectNotes } from './memory';
import { receipt, receiptSet } from './memory-receipts';

export interface MemorySuggestion {
  id: string;
  line: number;
  previous: string;
  evidence: string;
  reference: string;
  sourceId: string;
  observedAt: number;
  origin: string;
  url?: string;
  source: 'Git' | 'Jira' | 'Linear';
}
export interface MemoryReview {
  revision: string;
  suggestions: MemorySuggestion[];
  total: number;
  reviewed: { reference: string; source: MemorySuggestion['source']; evidence: string; inCheckIn: boolean }[];
  coverage?: string;
}
export interface ReviewAction {
  id: string;
  revision: string;
  action: 'accept' | 'dismiss';
  replacement?: string;
}

const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const day = 86_400_000;
const validTime = (time: number | undefined, now: number): time is number => !!time && Number.isFinite(time) && time > 0 && time <= now;
const stamp = (time: number) => new Date(time).toISOString().replace('T',' ').slice(0,16) + ' UTC';
type Fact = Pick<MemorySuggestion,'reference' | 'sourceId' | 'source' | 'evidence' | 'url'> & { key: string; at: number; completed: boolean };

// Look only at identified objects. A similar branch title or a matching ticket number
// in two different tracker accounts isn't enough evidence to change a project note.
function observedFacts(project: Project, work: WorkView | undefined, now: number) {
  const facts = new Map<string, Fact | null>();
  function add(fact: Fact) {
    const previous = facts.get(fact.reference);
    if (previous === undefined || previous?.key === fact.key) facts.set(fact.reference, fact);
    else facts.set(fact.reference, null);
  }
  for (const landing of project.landed ?? []) {
    if (landing.how !== 'merge' || !landing.branch || !landing.sha || !project.baseBranch || !validTime(landing.at, now)) continue;
    const branch = project.branches.find(b => b.name === landing.branch);
    if (branch?.exists && (branch.ahead !== 0 || branch.dirty || branch.noCommits)) continue;
    add({reference:landing.branch, source:'Git', sourceId:hash([project.id,project.baseBranch,landing.branch]), completed:true, at:landing.at, key:hash([landing.branch, project.baseBranch, landing.sha]),
      evidence:`Git recorded ${landing.branch} merging into ${project.baseBranch} at ${landing.sha.slice(0,12)} on ${stamp(landing.at)}.`});
  }
  if (!work) return facts;
  for (const feature of work.features) {
    if (feature.tracker !== 'jira' && feature.tracker !== 'linear') continue;
    const source = feature.tracker === 'jira' ? 'Jira' : 'Linear';
    const tracker = work.trackers.find(t => t.id === feature.tracker);
    const current = tracker?.enabled && validTime(tracker.fetchedAt, now) && now - tracker.fetchedAt < day && !tracker.error && tracker.complete === true && feature.scopeComplete !== false && feature.hasStatus;
    for (const ticket of feature.tickets) {
      const at = ticket.updatedAt ?? (ticket.status === 'done' ? ticket.doneAt : undefined);
      if (!current || ticket.container || !ticket.canonicalId || ticket.canonicalId === feature.tracker + ':' + ticket.id
        || !validTime(at, now) || !ticket.rawStatus || ticket.rawStatus.length > 100 || /[\u0000-\u001f\u007f\u2028\u2029]/.test(ticket.rawStatus)) {
        facts.set(ticket.id, null);
        continue;
      }
      let url: string | undefined;
      if (ticket.url) {
        try {
          const link = new URL(ticket.url);
          if (link.protocol === 'https:' && !link.username && !link.password) url = link.href;
        } catch { /* The key and date are enough to locate an item without a link. */ }
      }
      add({reference:ticket.id,source,sourceId:hash([source,ticket.canonicalId]),url,at,completed:ticket.status === 'done',
        key:hash([ticket.canonicalId,ticket.status,ticket.rawStatus,at]),
        evidence:`${source} recorded ${ticket.id} as “${ticket.rawStatus}” (item ${ticket.updatedAt ? 'updated' : 'completed'} ${stamp(at)}).`});
    }
  }
  return facts;
}

export function memorySuggestions(project: Project, notes: string, work?: WorkView, now = Date.now(), decisions: Decision[] = []): MemorySuggestion[] {
  const facts = observedFacts(project,work,now);
  const lines = notes.split(/\r?\n/);
  const mentioned = new Set<string>();
  const occurrences = new Map<string,number>();
  const recordedReceipts = receiptSet(lines);
  const suggestions: MemorySuggestion[] = [];
  let fence = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const delimiter = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = '';
      continue;
    }
    if (fence || !line.trim() || /^\s*(?:#|>|<!--)/.test(line) || line.length > 1200) continue;
    const recorded: string[] = [];
    for (let j = i + 1; lines[j]?.startsWith(receipt); j++) recorded.push(lines[j].slice(receipt.length));
    collect(line, i, 'Project note', recorded);
  }
  const enrolled = new Set(project.sessionIds);
  for (const decision of [...decisions].reverse()) {
    if (!enrolled.has(decision.threadId) || !validTime(decision.at, now) || !decision.question || !decision.answer) continue;
    const line = (decision.question + ' ' + decision.answer).replace(/\s+/g, ' ').trim();
    if (line.length > 1200) continue;
    collect(line, -1, decision.tool + ' · ' + decision.thread + ' · ' + stamp(decision.at), [], decision);
  }
  function collect(line: string, position: number, origin: string, recorded: string[], decision?: Decision) {
    const occurrence = occurrences.get(line) ?? 0;
    occurrences.set(line,occurrence + 1);
    const references = new Set((line.match(/[\w][\w.\/-]*/g) ?? []).map(s => s.replace(/\.+$/, '')));
    for (const entry of recorded) {
      const ref = /^(?:Git|Linear|Jira) recorded ([\w./-]+) /.exec(entry)?.[1];
      if (ref) references.add(ref);
    }
    for (const ref of references) {
      const fact = facts.get(ref);
      if (!fact) continue;
      if (decision && (mentioned.has(ref) || fact.at <= decision.at || recordedReceipts.has(fact.evidence))) continue;
      const latest = recorded.findLast(item => item.startsWith(fact.source + ' recorded ' + ref + ' '));
      const sameStatus = fact.source !== 'Git' && latest?.split('” (item ')[0] === fact.evidence.split('” (item ')[0];
      if (sameStatus || latest === fact.evidence || (!fact.completed && !latest)) continue;
      suggestions.push({id:hash([project.id, decision?.id ?? [line,occurrence], fact.key]),line:position,previous:line,origin,url:fact.url,reference:ref,source:fact.source,sourceId:fact.sourceId,observedAt:fact.at,evidence:fact.evidence});
      mentioned.add(ref);
    }
  }
  return suggestions;
}

type ReviewedFact = Pick<MemorySuggestion,'reference' | 'source' | 'sourceId' | 'observedAt' | 'evidence'>;
interface Choices { dismissed: string[]; accepted: ReviewedFact[] }
const choicesFile = (project: Project) => path.join(DATA_DIR,'memory','reviews',hash([project.id])+'.json');
function choices(project: Project): Choices {
  const file = choicesFile(project);
  if (!existsSync(file)) return {dismissed:[],accepted:[]};
  const saved = JSON.parse(readFileSync(file,'utf8')) as Choices;
  if (!Array.isArray(saved?.dismissed) || !Array.isArray(saved?.accepted)) throw Error('Saved memory review choices could not be read.');
  return saved;
}
function saveChoices(project: Project, value: Choices) {
  const file = choicesFile(project);
  mkdirSync(path.dirname(file),{recursive:true});
  const tmp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp,JSON.stringify(value),{mode:0o600});
  renameSync(tmp,file);
}

// Share only dated facts accepted for this exact project and still present in the note.
// Ordinary prose, drafts and dismissed suggestions stay in the notes editor.
function currentReceipts(accepted: ReviewedFact[], notes: string) {
  const recorded = receiptSet(notes.split(/\r?\n/));
  const current = new Map<string,ReviewedFact>();
  for (const fact of accepted) {
    if (recorded.has(fact.evidence)) current.set(fact.reference, fact);
  }
  return current;
}

const checkInLimit = 3;

function visibleFacts(accepted: ReviewedFact[], current: Map<string,ReviewedFact>) {
  return accepted.filter(f => current.get(f.reference) === f).reverse();
}

function allReviewed(project: Project): ReviewedFact[] {
  const {accepted} = choices(project);
  if (!accepted.length) return [];
  const current = currentReceipts(accepted,readProjectNotes(project.slug));
  return visibleFacts(accepted,current);
}

export function reviewedCheckIn(project: Project, branch?: string, decisions: string[] = []): string[] {
  // Exact branch, then ticket identifiers in this branch or its decisions. Never use
  // substring similarity for identifiers (PAY-42 and PAY-420 can both exist).
  const keys = (s: string) => s.toUpperCase().match(/\b[A-Z][A-Z0-9_]*-\d+\b/g) ?? [];
  const tickets = new Set(keys(branch ?? ''));
  const mentioned = new Set(decisions.flatMap(keys));
  function rank(f: ReviewedFact) {
    if (f.source === 'Git') return branch === f.reference ? 3 : 0;
    const key = f.reference.toUpperCase();
    return tickets.has(key) ? 2 : mentioned.has(key) ? 1 : 0;
  }
  return allReviewed(project).sort((a,b)=>rank(b)-rank(a)).slice(0,checkInLimit).map(f => f.evidence);
}

/** The workflow pins the dated observation the user chose, even if a ticket later reopens. */
export function reviewedReferences(project: Project): LoopReference[] {
  return allReviewed(project).map(f => ({
    id: 'memory:' + hash([project.id,f.sourceId,f.observedAt,f.evidence]),
    label: f.reference,
    source: 'Reviewed ' + f.source + ' evidence',
    revision: stamp(f.observedAt),
    detail: f.evidence,
  }));
}

export function reviewMemory(project: Project, work?: WorkView, edit?: ReviewAction): MemoryReview {
  const notes = readProjectNotes(project.slug);
  const revision = noteRevision(notes);
  const saved = choices(project);
  const current = currentReceipts(saved.accepted,notes);
  const suggestions = memorySuggestions(project,notes,work,Date.now(),sentDecisions(project)).filter(s => {
    if (saved.dismissed.includes(s.id)) return false;
    const prior = current.get(s.reference);
    return !prior || (s.sourceId === prior.sourceId && (s.observedAt > prior.observedAt || s.evidence === prior.evidence));
  });
  if (!edit) {
    const stale = work?.trackers.filter(t => t.enabled && ['jira','linear'].includes(t.id)
      && (t.error || t.complete !== true || !validTime(t.fetchedAt,Date.now()) || Date.now()-t.fetchedAt >= day));
    const coverage = !work ? 'Tracker evidence has not been loaded. Refresh evidence to check your connected trackers.'
      : stale?.length ? 'Current evidence unavailable from ' + stale.map(t => t.label).join(', ') + '. Refresh to check again.' : undefined;
    const reviewed = visibleFacts(saved.accepted,current).map(({reference,source,evidence}, index) =>
      ({reference,source,evidence,inCheckIn:index < checkInLimit}));
    return {revision,suggestions:suggestions.slice(0,12),total:suggestions.length,reviewed,coverage};
  }
  const suggestion = suggestions.find(s => s.id === edit.id);
  if (edit.revision !== revision || !suggestion) throw Error('The notes or evidence changed. Review the current version before applying this update.');
  if (edit.action === 'dismiss') {
    saveChoices(project,{...saved,dismissed:[...saved.dismissed.slice(-255),suggestion.id]});
  } else if (edit.action === 'accept') {
    const replacement = edit.replacement ?? suggestion.previous;
    if (typeof replacement !== 'string' || !replacement.trim() || replacement.length > 1200 || /[\r\n\x00-\x08]/.test(replacement)) throw Error('Use one line of up to 1,200 characters for the revised note.');
    const eol = notes.includes('\r\n') ? '\r\n' : '\n';
    const lines = notes.split(/\r?\n/);
    if (suggestion.line < 0) {
      lines.unshift(replacement,receipt+suggestion.evidence,'');
    } else {
      let insert = suggestion.line + 1;
      while (lines[insert]?.startsWith(receipt)) insert++;
      lines[suggestion.line] = replacement;
      lines.splice(insert,0,receipt+suggestion.evidence);
    }
    const {reference,source,sourceId,observedAt,evidence} = suggestion;
    const accepted = saved.accepted.filter(f => f.sourceId !== sourceId || f.evidence !== evidence);
    // The index is usable only once its matching receipt is present in the committed note.
    saveChoices(project,{...saved,accepted:[...accepted.slice(-63),{reference,source,sourceId,observedAt,evidence}]});
    writeProjectNotes(project.slug,lines.join(eol),'you',revision);
  } else throw Error('Choose an update to accept or dismiss.');
  return reviewMemory(project,work);
}
