// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Project, SourceHealth } from '../types';
import type { ThreadView } from '../coord/types';
import {
  decideLoop,
  canUpdateScope,
  emptyLoop,
  enroll,
  MEETING_NOTE_LIMITS,
  REVIEW_LIMIT,
  scopeChoices,
  sameEnrollmentScope,
  type Enrollment,
  type LoopDraft,
  type LoopHistory,
  type LoopPolicy,
  type LoopReference,
  type LoopView,
} from './preview';
import { pinMeetingNotes } from './meeting-notes';
import type { DecisionRecord } from './decision-review';

function string(value: unknown, max: number, required = true): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new Error('Enter a value within the field limit.');
  return value.trim();
}
function list<T>(value: T[], max: number): T[] {
  if (!Array.isArray(value) || value.length > max) throw new Error('Too many entries or invalid selection.');
  return value;
}
type Stored = LoopView;

/** One writer on the app server. Compare the UI revision immediately before each synchronous edit. */
export class ProjectLoops {
  constructor(
    private dir: string,
    private now = Date.now,
  ) {}
  private file(project: string) {
    return path.join(this.dir, createHash('sha256').update(project).digest('hex') + '.json');
  }
  read(project: string, { persistExpiry = true } = {}): Stored {
    const file = this.file(project);
    if (!existsSync(file)) return { policy: emptyLoop(project), rows: [], history: [] };
    const state = JSON.parse(readFileSync(file, 'utf8')) as Stored;
    if (state.policy?.project !== project || !Array.isArray(state.history) || !Array.isArray(state.rows))
      throw new Error('The saved loop could not be read.');
    if (state.policy.preview && !state.window) {
      const since = state.history.find(e => e.revision === state.policy.revision)?.at ?? this.now();
      state.window = { since, changedThreads: [] };
    }
    if (state.policy.preview && state.policy.until !== undefined && state.policy.until <= this.now()) {
      const revision = state.policy.revision + 1;
      const expired: Stored = {
        ...state,
        policy: { ...state.policy, preview: false, keepAwake: undefined, until: undefined, revision },
        window: { ...state.window!, finalRows: state.rows, endedAt: state.policy.until },
        rows: [],
        history: [...state.history, { at: state.policy.until, revision, title: 'Preview ended', detail: 'The selected observation window ended.' }].slice(
          -150,
        ),
      };
      return persistExpiry ? this.write(expired) : expired;
    }
    return state;
  }
  private write(state: Stored) {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const file = this.file(state.policy.project);
    const tmp = file + '.' + randomUUID();
    const encoded = JSON.stringify(state);
    writeFileSync(tmp, encoded, { mode: 0o600 });
    renameSync(tmp, file);
    return JSON.parse(encoded) as Stored;
  }
  save(p: Project, threads: ThreadView[], health: SourceHealth[], draft: LoopDraft, references: LoopReference[]) {
    const old = this.read(p.id);
    if (draft.revision !== old.policy.revision) throw new Error('This workflow changed in another window. Reload before saving.');
    if (typeof draft.preview !== 'boolean') throw new Error('Select Off or Preview.');
    if (draft.reviewer!=null && draft.reviewer!=='claude-cli' && draft.reviewer!=='codex-cli') throw new Error('Choose a supported decision reviewer.');
    if (draft.keepAwake !== undefined && typeof draft.keepAwake !== 'boolean') throw new Error('Choose whether to keep the computer awake.');
    const candidates = new Map(threads.filter((t) => p.sessionIds.includes(t.id)).map((t) => [t.id, enroll(p, t)]));
    const ids = [...new Set(list(draft.ids, 64))];
    if (draft.newSelections !== undefined) {
      const reviewed = new Map(list(draft.newSelections, 64).map(t => [t?.id, t]));
      const added = ids.filter(id => !old.policy.threads.some(t => t.id === id));
      if (reviewed.size !== added.length || added.some(id => {
        const expected = reviewed.get(id), current = candidates.get(id);
        return !expected || !current || !sameEnrollmentScope(expected, current);
      })) throw new Error('A selected thread moved or left the project. Review its scope and select it again.');
    }
    const updates = new Map<string, Enrollment>();
    for (const update of list(draft.scopeUpdates ?? [], 64)) {
      const prior = old.policy.threads.find(t => t.id === update?.id);
      const current = candidates.get(update?.id);
      if (!prior || !current || !ids.includes(prior.id) || updates.has(prior.id) ||
          !canUpdateScope(p, prior, current, health) || !sameEnrollmentScope(update, current))
        throw new Error('The thread scope changed or could not be verified. Review its current checkout again.');
      updates.set(prior.id, current);
    }
    const selected = ids.map((id) => {
      const prior = old.policy.threads.find((t) => t.id === id);
      const observed = candidates.get(id);
      if (!prior && !observed) throw new Error('Select threads observed in this project.');
      return updates.get(id) ?? prior ?? observed!;
    });
    const choices = scopeChoices(selected);
    const scopes = list(draft.scopes, 64).map((s) => {
      const scope = choices.find((c) => c.key === s.key);
      if (!scope) throw new Error('Select an enrolled feature or checkout for this goal.');
      return { ...scope, goal: string(s.goal, 2000) };
    });
    const rules = list(draft.rules, 32).map((r) => {
      if (r.scope !== undefined && !choices.some((c) => c.key === r.scope)) throw new Error('Select a currently enrolled scope for the answer rule.');
      return { scope: r.scope, question: string(r.question, 1000), answer: string(r.answer, 2000) };
    });
    if (new Set(rules.map((r) => JSON.stringify([r.scope, r.question]))).size !== rules.length || new Set(scopes.map((s) => s.key)).size !== scopes.length)
      throw new Error('Use one rule per question and one goal per scope.');
    const oldNotes = old.policy.references.filter(ref => ref.note);
    const now = this.now();
    const notes = pinMeetingNotes(draft.meetingNotes, oldNotes, now, () => 'meeting:' + randomUUID());
    // Older editors include all stored IDs here. Note edits/removals use the separate draft list.
    const idsOfNotes = new Set(oldNotes.map(ref => ref.id));
    const snapshotIds = [...new Set(list(draft.referenceIds, 32 + MEETING_NOTE_LIMITS.count))].filter(id => !idsOfNotes.has(id));
    if (snapshotIds.filter(id => typeof id === 'string' && id.startsWith('memory:shared:')).length > 1)
      throw new Error('Select only one version of the shared project brief.');
    const refs = list(snapshotIds, 32).map((id) => {
      const ref = old.policy.references.find((r) => r.id === id) ?? references.find((r) => r.id === id);
      if (!ref) throw new Error('The selected reference is unavailable.');
      return ref;
    });
    const until = draft.preview ? draft.until : undefined;
    if (until !== undefined && (!Number.isSafeInteger(until) || until <= now || !Number.isFinite(new Date(until).getTime())))
      throw new Error('Choose a future preview end time.');
    const policy: LoopPolicy = {
      reviewer:draft.reviewer===undefined ? old.policy.reviewer : draft.reviewer ?? undefined,
      project: p.id,
      revision: old.policy.revision + 1,
      preview: draft.preview,
      keepAwake: draft.preview && (draft.keepAwake ?? (old.policy.preview && old.policy.keepAwake)) || undefined,
      until,
      goal: string(draft.goal, 4000, draft.preview),
      check: string(draft.check, 2000, draft.preview),
      threads: selected,
      references: [...refs, ...notes],
      scopes,
      rules,
    };
    if (policy.preview && !selected.length) throw new Error('Select at least one thread to preview.');
    const history = [
      ...old.history,
      { at: now, revision: policy.revision, title: policy.preview ? 'Preview saved' : 'Workflow saved · off', detail: policy.goal },
    ];
    for (const [id, current] of updates) {
      const before = old.policy.threads.find(t => t.id === id)!;
      const describe = (t: Enrollment) => [t.cwd, t.branch, t.feature].filter(Boolean).join(' · ');
      history.push({ at: now, revision: policy.revision, threadId: id, title: 'Thread scope updated', detail: describe(before) + ' → ' + describe(current) });
    }
    for (const ref of notes) {
      const prior = oldNotes.find(note => note.id === ref.id);
      if (prior?.revision !== ref.revision)
        history.push({ at: now, revision: policy.revision, title: prior ? 'Meeting note updated' : 'Meeting note added', detail: ref.label + ' · ' + ref.revision });
    }
    for (const ref of oldNotes) {
      if (!notes.some(note => note.id === ref.id))
        history.push({ at: now, revision: policy.revision, title: 'Meeting note removed', detail: ref.label + ' · ' + ref.revision });
    }
    const window = policy.preview ? (old.policy.preview ? old.window : { since: this.now(), changedThreads: [] })
      : old.policy.preview ? { ...old.window!, endedAt: this.now(), finalRows: old.rows } : old.window;
    const priorRows = old.policy.preview && policy.preview ? old.rows : [];
    const decisionReviews=policy.preview && !old.policy.preview ? undefined : old.decisionReviews;
    return this.updateRows({ policy, history, rows: priorRows, window, decisionReviews }, p, threads, health, true);
  }
  reserveReview(project:string, entry:DecisionRecord, retry:boolean) {
    const v=this.read(project), entries=v.decisionReviews ?? [];
    if (!v.policy.preview || v.policy.revision!==entry.revision || v.policy.reviewer!==entry.provider || entries.length>=REVIEW_LIMIT) return false;
    const last=entries.filter(r=>r.key===entry.key).at(-1);
    if (retry ? !last || !['failed','interrupted'].includes(last.state) : !!last) return false;
    this.write({...v,decisionReviews:[...entries,entry]});
    return true;
  }
  finishReview(project:string, entry:DecisionRecord) {
    const v=this.read(project), entries=v.decisionReviews ?? [];
    const index=entries.findIndex(r=>r.key===entry.key && r.startedAt===entry.startedAt && r.state==='reviewing');
    if (index<0) return;
    entries[index]=entry;
    this.write({...v,decisionReviews:entries});
  }
  observe(p: Project, threads: ThreadView[], health: SourceHealth[]) {
    const saved = this.read(p.id);
    if (!saved.policy.preview) return saved;
    return this.updateRows(saved, p, threads, health, false);
  }
  private updateRows(state: Stored, p: Project, threads: ThreadView[], health: SourceHealth[], force: boolean): Stored {
    const rows = decideLoop(state.policy, p, threads, health);
    if (!force && JSON.stringify(rows) === JSON.stringify(state.rows)) return state;
    const changes: LoopHistory[] = [];
    for (const row of rows) {
      const before = state.rows.find((r) => r.id === row.id);
      if (before?.label === row.label && before.question === row.question && before.candidate === row.candidate && before.reason === row.reason) continue;
      changes.push({
        at: this.now(),
        revision: state.policy.revision,
        title: row.title,
        threadId: row.id,
        detail: [row.label, row.reason, row.question, row.candidate].filter(Boolean).join(' · '),
      });
    }
    const changed = changes.flatMap(event => state.rows.some(previous => previous.id === event.threadId) ? [event.threadId!] : []);
    const window = state.window && changed.length ? { ...state.window, changedThreads: [...new Set([...state.window.changedThreads, ...changed])] } : state.window;
    return this.write({ ...state, window, rows, history: [...state.history, ...changes].slice(-150) });
  }
}
