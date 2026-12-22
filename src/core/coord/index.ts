// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { scanObservation } from '../status-scan';
import { sessionBranches } from '../session-branches';
import { ClaudeInbox, eligibleClaude } from './claude-inbox';
import { claudeReceipt } from './claude-receipt';
import { claudeLiveState, readClaudeConversation } from '../sources/claude';
import { readCodexConversation } from '../sources/codex';
import { stat } from 'node:fs/promises';
import { freshStatus, STATUS_LIMITS } from '../status';
import { threadDestinations, requestDestination } from './destinations';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import path from 'node:path';
import type { RecordMessage } from '../record/schema';
import { readCalls } from '../record/store';
import type { WorkRecord } from '../record';
import type { Engine } from '../engine';
import type { Branch, Project, Session, Snapshot, Turn } from '../types';
import type { FeatureView, WorkView } from '../work';
import { sourceById } from '../sources';
import { isOpen } from '../lifecycle';
import { uniqueThreads } from '../project-links';
import { commitStatus, localTargetHead } from '../commit-status';
import { DAY, HOUR, HOME, clip, clipEnds } from '../util';
import type { CoordEvent, CoordSettings, CoordView, Decision, InboxItem, Phase, ThreadDetail, ThreadMessage, ThreadView, ThreadReviewView } from './types';
import { asksYou, parseExcerpt, phaseOf, questionText } from './phase';
import { canRestoreRequest, requestState } from './request-state';
import { appendDecision, coordFiles, readDecisions, sentDecisions, readGuidance, readState, writeGuidance, writeState, type CoordState } from './store';
import { draftReply } from './draft';
import { deliveryChoices, mailboxActivity, canSend, sendReply, codexQueueTarget, codexQueueBinary, enqueueCodex, checkReplyCheckout, replyIdentity, type ReplyChoice } from './deliver';
import { checkChoice, effortFor, modelCatalog } from '../models';
import { threadReview, type ReviewEvidence } from './review';

export type * from './types';

/** Items stay listed this long after they close, so you can see what just happened. */
const KEEP_CLOSED = 2 * DAY;
const MAX_EVENTS = 500;
const RECEIPT_WINDOW = 10 * 60_000;
type PendingClaude = {
  attempt: string; digest: string; at: number; recipient: string;
  item?: string; previousAskAt?: number; receiptAt?: number; superseded?: boolean;
  uncertain?: boolean; scannedAt?: number;
  delivery: NonNullable<ThreadView['claudeDelivery']>;
};

// The pre-write identity includes the last write time. A receipt necessarily
// changes that time, but must still belong to the same session and checkout.
function receiptRecipient(s: Session) {
  return replyIdentity({ ...s, updatedAt: 0, model: undefined, effort: undefined });
}
export function timelineText(line: string): string {
  const text = line.replaceAll(HOME + '/', '~/').replace(/`([^`\n]{81,})`/g, (_, code: string) => '`' + code.slice(0,79) + '…`');
  // Only command spans are shortened. A question or decision keeps its normal excerpt.
  return text.replace(/(?:^|(?<=[\s:`“]))(?:\.\/[\w./-]+|cd|git|npm|pnpm|yarn|npx|bash|sh|python3?|node|cargo|go|make|ls|rg|curl|sudo|docker|kubectl|echo|export|source|env)\s+[^\n`”]*/g,
    command => command.length > 80 ? command.slice(0, 79) + '…' : command);
}
const finishedText = (name: string, excerpt?: string) => excerpt ? `${name} · Agent reported “${excerpt}”` : name;
const timelineEvent = (e: CoordEvent): CoordEvent => {
  // Saved timelines predate the distinction. A later prompt on this thread
  // cannot establish what the provider supplied for an earlier observation.
  if (e.kind === 'asked' && !e.explicitQuestion) {
    return { ...e, kind: 'possible', text: timelineText(e.text.replace(/^(“.+?”) asked: /, '$1 · ')) };
  }
  const text = e.kind === 'answered' ? e.text.replace(/^You answered /, 'Reply seen in ')
    : e.kind === 'finished' ? e.text.replace(/^(“.+?”) finished: (.+)$/s, (_, name, excerpt) => finishedText(name, excerpt))
    : e.kind === 'approval-handled' ? e.text.replace(/^You handled an approval in /, 'Approval prompt closed in ') : e.text;
  return { ...e, text: timelineText(text) };
};

function currentThread(s: Session | undefined, t: ThreadView, project: string) {
  return !!s && !s.closed && s.projectId === project && s.tool === t.tool && s.updatedAt === t.updatedAt &&
    s.branch === t.branch && (s.worktreePath ?? s.cwd) === t.cwd;
}

const OPEN_ITEM = (i: InboxItem) => i.status === 'open' || i.status === 'handed';
const same = (a?: string, b?: string) => !!a && !!b && a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/** Defined projects can include secondary repositories with the same branch names. */
function branchesByThread(project: Project): Map<string, Branch | undefined> {
  const observed = new Map<string, Branch | undefined>();
  for (const branch of project.branches) {
    for (const id of branch.sessionIds) {
      const previous = observed.get(id);
      observed.set(id, !observed.has(id) || previous === branch ? branch : undefined);
    }
  }
  return observed;
}

function branchForThread(project: Project, id: string): Branch | undefined {
  const matches = project.branches.filter((branch) => branch.sessionIds.includes(id));
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * Watches every thread the dashboard tracks and keeps, per project:
 *  - each thread's phase (working, waiting on you, finished…), from what the
 *    tool reports and the end of its transcript;
 *  - an inbox of threads waiting on you, with drafted replies;
 *  - a timeline of what changed: questions, answers, features unblocked, merges;
 *  - the decision log: every question an agent asked and the answer it got.
 *
 * A reply can be queued for a check-in or dispatched through the tool's CLI when sending is enabled.
 */
export class Coordinator extends EventEmitter {
  /** Set after both objects exist: a type-only import avoids a record/coordinator load cycle. */
  record?: WorkRecord;
  private states = new Map<string, CoordState>();
  private threads = new Map<string, ThreadView[]>();
  private observedAt = new Map<string, number>();
  private turns = new Map<string, { updatedAt: number; turn?: Turn }>();
  private running?: Promise<void>;
  private again = false;
  private observing = new Map<string, Promise<void>>();
  /** Drafts run one at a time. */
  private drafts: Promise<unknown> = Promise.resolve();

  private pendingClaude = new Map<string, PendingClaude>();
  private lastProbeScan = new Map<string, number>();
  constructor(private engine: Engine, private readonly inbox = new ClaudeInbox()) {
    super();
  }

  get settings(): CoordSettings {
    return this.engine.settings.coord;
  }

  start(): void {
    this.engine.on('updated', (snap: Snapshot) => this.observeAll(snap));
    if (this.engine.snapshot) this.observeAll(this.engine.snapshot);
  }

  /** Look again now, e.g. after settings change. */
  refresh(): void {
    if (this.engine.snapshot) this.observeAll(this.engine.snapshot);
  }

  private observeAll(snap: Snapshot): void {
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = (async () => {
      for (const p of snap.projects) {
        try {
          await this.observe(snap, p);
        } catch (e) {
          console.error(`[nethos] coordinator: ${p.name}`, e);
        }
      }
      const tracked = new Set(snap.sessions.map((s) => s.id));
      for (const id of this.turns.keys()) if (!tracked.has(id)) this.turns.delete(id);
    })().finally(() => {
      this.running = undefined;
      if (this.again && this.engine.snapshot) {
        this.again = false;
        this.observeAll(this.engine.snapshot);
      }
    });
  }

  private stateOf(p: Project): CoordState {
    let s = this.states.get(p.id);
    if (!s) {
      s = readState(p) ?? { version: 1, since: 0, threads: {}, features: {}, branches: {}, items: [], events: [], drafts: [] };
      // A draft that was running when the app last quit is not running now.
      for (const it of s.items) if (it.drafting) Object.assign(it, { drafting: false, draftError: it.draft ? undefined : 'Stopped when Nethos quit. Draft it again.' });
      this.states.set(p.id, s);
    }
    return s;
  }

  private async turnOf(s: Session): Promise<Turn | undefined> {
    const observation = scanObservation(s);
    if (observation) return observation.turn;
    const hit = this.turns.get(s.id);
    if (hit && hit.updatedAt === s.updatedAt) return hit.turn;
    let turn: Turn | undefined;
    try {
      turn = await sourceById(s.tool)?.turn?.(s);
    } catch {
      turn = undefined;
    }
    this.turns.set(s.id, { updatedAt: s.updatedAt, turn });
    return turn;
  }

  /** Threads worth watching: not closed, on open work, and touched recently or holding for you. */
  private watched(snap: Snapshot, p: Project, now: number, branches: Map<string, Branch | undefined>): Session[] {
    const lookback = this.settings.lookbackDays * DAY;
    const ids = new Set(p.sessionIds);
    return snap.sessions.filter((s) => {
      if (!ids.has(s.id) || s.kind !== 'main' || s.closed) return false;
      // Cursor leaves its "pending action" flag on chats abandoned weeks ago; only a live thread's counts.
      const holding = s.status?.status === 'working' || s.status?.status === 'needs-you' ||
        s.status?.status === 'self-waiting' || !!s.busy || (!!s.waiting && !!s.live);
      const b = branches.get(s.id);
      if (b && !b.isBase && !isOpen(b) && !holding) return false;
      return holding || now - s.updatedAt < lookback;
    });
  }

  private event(state: CoordState, e: CoordEvent): void {
    state.events.push(timelineEvent(e));
    if (state.events.length > MAX_EVENTS) state.events.splice(0, state.events.length - MAX_EVENTS);
  }

  /** Cancellation changes counts without adding a timeline event. */
  mailboxChanged(projectId: string): void {
    this.emit('changed', projectId);
  }

  /** Add a mailbox event without exposing the coordinator's private state. */
  note(projectId: string, event: CoordEvent): void {
    const project = this.engine.snapshot?.projects.find((p) => p.id === projectId);
    if (!project) return;
    const state = this.stateOf(project);
    this.event(state, event);
    writeState(project, state);
    this.emit('changed', projectId);
  }

  private async delivery(s: Session, tracked: boolean, activity = mailboxActivity(readCalls(), s.projectId), history?: RecordMessage[]): Promise<ThreadDetail['deliver']> {
    const queued = history ? history.filter((m) => m.to === s.id).slice(0, 10) : tracked && this.record ? await this.record.messagesFor(s.id) : [];
    return deliveryChoices(s, canSend(s, this.settings.send, !history), activity, queued, tracked);
  }

  private async deliveryViews(snap: Snapshot, project: Project): Promise<ThreadView[]> {
    const sessions = new Map(snap.sessions.map((s) => [s.id, s]));
    const activity = mailboxActivity(readCalls(), project.id);
    const history = this.record ? await this.record.projectMessages(project.id) : [];
    return Promise.all(this.currentViews(project.id,sessions).map(async (t) => {
      const s = sessions.get(t.id);
      if (!s) return t;
      const deliver = await this.delivery(s, true, activity, history);
      return { ...t, status: s.status ?? t.status, deliver, queued: history.filter((m) => m.to === s.id && m.status === 'queued').length };
    }));
  }

  private logDecision(p: Project, s: Session, d: Omit<Decision, 'id' | 'threadId' | 'tool' | 'thread' | 'branch' | 'head' | 'feature'>, feature?: ThreadView['feature']): void {
    const branch = branchForThread(p, s.id);
    appendDecision(p, {
      v: 1,
      source: d.via === 'nethos' ? 'you' : undefined,
      id: `${s.id}@${d.at}`,
      threadId: s.id,
      tool: s.tool,
      thread: s.title,
      branch: branch?.name,
      head: branch?.head,
      feature: branch && feature && { id: feature.id, title: feature.title },
      ...d,
    });
  }

  /** One look at a time per project: two at once would both think they were first. */
  observe(snap: Snapshot, p: Project): Promise<void> {
    // A slow sweep can reach this project after a newer on-demand observation.
    // Do not let the old turn close the newer inbox item.
    if ((this.observedAt.get(p.id) ?? -Infinity) > snap.generatedAt) return Promise.resolve();
    const busy = this.observing.get(p.id);
    if (busy) return busy.then(() => {
      if (this.engine.snapshot === snap && this.observedAt.get(p.id)! < snap.generatedAt)
        return this.observe(snap,p);
    });
    const run = this.look(snap, p).finally(() => this.observing.delete(p.id));
    this.observing.set(p.id, run);
    return run;
  }

  /** Look at one project's threads, update its inbox and timeline, and log answers. */
  private async look(snap: Snapshot, p: Project): Promise<void> {
    const now = Date.now();
    const branches = branchesByThread(p);
    const sessions = this.watched(snap, p, now, branches);
    const state = this.stateOf(p);
    if (!sessions.length && !state.since) {
      this.publishThreads(snap, p, []);
      return;
    }
    const first = !state.since;
    if (first) state.since = now;
    const lookback = this.settings.lookbackDays * DAY;
    const work = await this.engine.work(p.id).catch(() => undefined);
    const features = new Map((work?.features ?? []).map((f) => [f.id, f]));
    const featureOf = new Map<string, FeatureView>();
    for (const f of work?.features ?? []) for (const b of f.branches) featureOf.set(b, f);

    const views: ThreadView[] = [];
    for (const s of sessions) {
      if (s.status?.strength === 'stale' || s.status?.status === 'unknown') {
        const last = this.threads.get(p.id)?.find(t => t.id === s.id);
        views.push(last ? { ...last, status: s.status } : {
          id: s.id, title: s.title, tool: s.tool, cwd: s.cwd, branch: s.branch, live: !!s.live, status: s.status,
          phase: state.threads[s.id]?.phase ?? 'quiet', since: s.status.since, updatedAt: s.updatedAt, waitsOn: [], send: canSend(s, this.settings.send, false),
        });
        continue;
      }
      const t = await this.turnOf(s);
      // Keep the project list in sync even if the reader was closed after Send.
      const pending = this.claudeAttempt(s);
      if (pending && !pending.superseded && s.updatedAt >= pending.at && pending.scannedAt !== s.updatedAt) {
        const live = await readClaudeConversation(s,pending).catch(() => undefined);
        if (live) pending.scannedAt = s.updatedAt;
        this.observeClaude(s,pending,live);
      }
      const phase = phaseOf(s, t, now, lookback);
      const prev = state.threads[s.id];
      // First sight: date it from the transcript where it can tell; otherwise from now.
      const seenAt = phase === 'asked' || phase === 'finished' ? (t?.endedAt ?? s.updatedAt) : phase === 'stopped' || phase === 'quiet' ? s.updatedAt : now;
      const since = prev?.phase === phase ? prev.since : first || !prev ? seenAt : now;
      const branch = branches.get(s.id);
      const f = branch ? featureOf.get(branch.name) : undefined;
      const feature = f && { id: f.id, title: f.title, remaining: f.counts.remaining, matchReason: f.branchMatches?.find(m => m.branch === branch?.name)?.reason, observedAt: work?.generatedAt };
      const question = t?.pending?.question ?? t?.question;
      const explicitQuestion = phase === 'asked' ? requestState({phase, question}, now) === 'confirmed' : undefined;
      const entry = { phase, since, logged: prev?.logged, explicitQuestion };
      const evidence = sessionBranches(p, s);
      const base = { at: now, threadId: s.id, tool: s.tool, ...evidence };

      // Close items the thread has moved past; log what you answered.
      const anchor = phase === 'asked' ? (t?.pending?.since ?? t?.endedAt ?? s.updatedAt) : since;
      const itemId = `${s.id}|${phase}|${anchor}`;
      for (const it of state.items) {
        if (it.threadId !== s.id || !OPEN_ITEM(it) || it.id === itemId) continue;
        // Cursor stamps messages to the minute, so a reply to a question can read as up to a minute early.
        // Approvals are clicked, not typed: only a message after one opened answers it.
        const answered = t?.lastAsk && t.lastAskAt && (it.requestedAt ? t.lastAskAt >= it.requestedAt :
          t.lastAskAt > it.at - (it.kind === 'asked' ? 60_000 : 0));
        // Attribute a reply to a Nethos draft only when the transcript contains the matching answer.
        const fromDraft = (it.status === 'handed' && same(it.answer, t?.lastAsk)) || (!!it.draft && same(it.draft.answer, t?.lastAsk));
        it.closedAt = now;
        if (it.kind === 'approval') {
          it.status = 'moved-on';
          const tool = s.tool === 'claude' ? 'Claude Code' : s.tool === 'codex' ? 'Codex' : 'Cursor';
          this.event(state, { ...base, kind: 'approval-handled', text: `Approval prompt closed in ${tool}: “${clip(s.title,70)}”` });
          if (answered) entry.logged = t!.lastAskAt;
        } else if (answered) {
          const dispatched = it.requestedAt && same(it.answer, t?.lastAsk);
          it.status = dispatched ? 'sent' : 'answered';
          it.answer = t!.lastAsk;
          this.logDecision(p, s, { at: t!.lastAskAt!, question: it.question, answer: t!.lastAsk!, via: dispatched ? 'nethos' : fromDraft ? 'draft' : 'tool', basis: fromDraft ? it.draft?.basis : undefined }, feature);
          entry.logged = t!.lastAskAt;
          this.event(state, { ...base, kind: 'answered', text: `Reply seen in “${clip(s.title, 70)}”: ${clip(t!.lastAsk, 140)}` });
        } else {
          it.status = 'moved-on';
        }
      }

      // An observed reply can be retained in history without inferring its author.
      if (t?.prior && t.lastAsk && t.lastAskAt && entry.logged !== t.lastAskAt && now - t.lastAskAt < lookback && (t.prior.question || asksYou(t.prior.reply))) {
        const sent = state.items.some((it) => it.threadId === s.id && it.status === 'sent' && same(it.answer, t.lastAsk));
        if (!sent) {
          const question = t.prior.question?.text ?? questionText({ open: false, reply: t.prior.reply });
          this.logDecision(p, s, { at: t.lastAskAt, question, answer: t.lastAsk, via: 'tool' }, feature);
        }
        entry.logged = t.lastAskAt;
      }

      // A live approval can come from the tool before a transcript exists.
      // phaseOf ignores abandoned approval flags on inactive sessions.
      let item: InboxItem | undefined;
      if (phase === 'approval' || (phase === 'asked' && t)) {
        item = state.items.find((it) => it.id === itemId);
        if (!item) {
          item = {
            id: itemId,
            threadId: s.id,
            tool: s.tool,
            title: s.title,
            branch: s.branch,
            kind: phase,
            // For an approval, what it waits on: "a permission prompt", "a plan to accept".
            question: phase === 'approval'
              ? (s.live ? s.waiting : undefined) ?? (t?.pending?.plan ? 'a plan to accept' : 'your approval')
              : questionText(t!),
            options: question?.options ?? [],
            at: anchor,
            status: 'open',
          };
          state.items.push(item);
          this.maybeDraft(p, item);
        }
      }

      // Timeline: what changed since the last look.
      // A thread seen for the first time only makes news when it is waiting on you.
      const changedEvidence = phase === 'asked' && prev?.explicitQuestion !== undefined && prev.explicitQuestion !== explicitQuestion;
      if (!first && (prev?.phase !== phase || changedEvidence) && (prev || phase === 'asked' || phase === 'approval')) {
        const name = `“${clip(s.title, 70)}”`;
        if (phase === 'asked' && t) {
          const excerpt = clip(questionText(t), 160);
          this.event(state, explicitQuestion
            ? { ...base, kind: 'asked', explicitQuestion, text: `${name} asked: ${excerpt}` }
            : { ...base, kind: 'possible', text: `${name} · ${excerpt}` });
        } else if (phase === 'approval') this.event(state, { ...base, kind: 'approval', text: `${name} is waiting on ${item?.question ?? 'your approval'}` });
        else if (phase === 'working' && prev) this.event(state, { ...base, kind: 'resumed', text: `${name} is working again` });
        else if (phase === 'finished') {
          const excerpt = t && clip(questionText(t), 160);
          this.event(state, { ...base, kind: 'finished', text: finishedText(name, excerpt) });
        } else if (phase === 'stopped' && prev) this.event(state, { ...base, kind: 'stopped', text: `${name} stopped mid-turn` });
      }
      state.threads[s.id] = entry;

      const waitsOn = (f?.dependsOn ?? [])
        .map((d) => features.get(d.id))
        .filter((g): g is FeatureView => !!g)
        .map((g) => ({ id: g.id, title: g.title, done: g.status === 'done', remaining: g.counts.remaining }));
      views.push({
        id: s.id,
        tool: s.tool,
        title: s.title,
        ...evidence,
        cwd: s.worktreePath ?? s.cwd,
        live: !!s.live,
        status: s.status,
        phase,
        since,
        updatedAt: s.updatedAt,
        firstRequest: s.firstPrompt?.slice(0,500),
        lastAsk: t?.lastAsk,
        lastAskAt: t?.lastAskAt,
        reply: t?.reply,
        exchangeTruncated: t?.exchangeTruncated,
        replyAt: t?.reply && !t.open && t.endedAt ? t.endedAt : undefined,
        question,
        waiting: (s.live ? s.waiting : undefined) ?? (t?.pending?.plan ? 'a plan to accept' : undefined),
        running: phase === 'working' && t?.pending ? { tool: t.pending.tool, since: t.pending.since } : undefined,
        feature,
        waitsOn,
        item: item?.id,
        send: canSend(s, this.settings.send, false),
      });
    }

    this.applyPriorities(p,state,views);
    // A tracking change or a missing source is not evidence that the agent moved on.
    // Keep the original exchange for a future observation, outside the active inbox.
    const seen = new Set(sessions.map((s) => s.id));
    // A prompt can stay open longer than the history window. Do not recreate
    // that same dismissed question as a new request on the following scan.
    const currentItems = new Set(views.map(t => t.item));
    state.items = state.items.filter((it) => OPEN_ITEM(it) || currentItems.has(it.id) || now - (it.closedAt ?? it.at) < KEEP_CLOSED);
    for (const id of Object.keys(state.threads)) if (!seen.has(id)) delete state.threads[id];

    this.trackFeatures(state, work, views, first, now);
    this.trackBranches(state, p, first, now);
    this.publishThreads(snap, p, views);
    writeState(p, state);
    this.emit('changed', p.id);
  }

  private publishThreads(snap: Snapshot, project: Project, views: ThreadView[]) {
    this.threads.set(project.id, views);
    this.observedAt.set(project.id, snap.generatedAt);
    this.emit('observed', snap, project, views);
  }

  /** A feature's blockers finishing is the moment its waiting work can start. */
  private trackFeatures(state: CoordState, work: WorkView | undefined, views: ThreadView[], first: boolean, now: number): void {
    if (!work) return;
    const byId = new Map(work.features.map((f) => [f.id, f]));
    const watched = new Set(views.map((v) => v.feature?.id).filter(Boolean));
    const next: CoordState['features'] = {};
    for (const f of work.features) {
      const blockers = f.dependsOn.filter((d) => byId.get(d.id)?.status !== 'done').map((d) => d.id);
      const done = f.status === 'done';
      const prev = state.features[f.id];
      const relevant = watched.has(f.id) || f.lane === 'now' || f.lane === 'next';
      if (prev && !first && relevant) {
        const cleared = prev.blockers.filter((b) => !blockers.includes(b) && byId.get(b)?.status === 'done');
        for (const b of cleared) {
          const left = blockers.length ? ` It still waits on ${blockers.map((x) => byId.get(x)?.title ?? x).join(', ')}.` : ' Nothing else blocks it.';
          this.event(state, { at: now, kind: 'unblocked', feature: f.id, text: `${byId.get(b)!.title} is done, so ${f.title} can go ahead.${left}` });
        }
        if (!prev.done && done) this.event(state, { at: now, kind: 'feature-done', feature: f.id, text: `${f.title}: every ticket is done` });
      }
      next[f.id] = { done, blockers };
    }
    state.features = next;
  }

  private trackBranches(state: CoordState, p: Project, first: boolean, now: number): void {
    // Lifecycle "merged" includes idle branches with no work of their own.
    // Remember only tips previously outside this target. Older state files
    // contain lifecycle labels, which cannot match a tip and establish a merge.
    const next: CoordState['branches'] = Object.create(null);
    const target = localTargetHead(p);
    for (const b of p.branches) {
      if (!target || b.isBase || b.detached || !b.exists || !b.head || b.state === 'closed') continue;
      const tip = JSON.stringify([p.baseBranch, b.head]);
      if ((b.ahead ?? 0) > 0) next[b.name] = tip;
      else if (!first && state.branches[b.name] === tip && b.inclusion?.merge && commitStatus(p, b).kind === 'merged') {
        this.event(state, { at: now, kind: 'merged', branch: b.name, text: `${b.name} merged into ${p.baseBranch} via ${b.inclusion.merge.slice(0, 8)}` });
      }
    }
    state.branches = next;
  }

  private maybeDraft(p: Project, item: InboxItem): void {
    if (!this.settings.autoDraft || item.kind !== 'asked' || item.draft || item.drafting || item.draftError) return;
    const state = this.stateOf(p);
    const hourAgo = Date.now() - HOUR;
    state.drafts = state.drafts.filter((t) => t > hourAgo);
    if (state.drafts.length >= this.settings.draftsPerHour) return;
    state.drafts.push(Date.now());
    this.draft(p.id, item.id).catch(() => {});
  }

  // ---- Actions from the UI ----

  private async find(projectId: string, itemId?: string) {
    const snap = await this.engine.current();
    const p = snap.projects.find((x) => x.id === projectId);
    if (!p) throw new Error('Unknown project');
    const state = this.stateOf(p);
    const item = itemId ? state.items.find((i) => i.id === itemId) : undefined;
    if (itemId && !item) throw new Error('That item is gone; the thread moved on.');
    const session = item ? snap.sessions.find((s) => s.id === item.threadId && s.projectId === p.id && !s.closed) : undefined;
    if (item && !session) throw new Error('That thread is no longer tracked.');
    return { snap, p, state, item, session };
  }

  /** Queue a draft for an item; drafts run one at a time and the item updates when it lands. */
  async draft(projectId: string, itemId: string): Promise<void> {
    const { p, state, item } = await this.find(projectId, itemId);
    if (!item || item.drafting) return;
    item.drafting = true;
    item.draftError = undefined;
    writeState(p, state);
    this.emit('changed', p.id);
    this.drafts = this.drafts.then(() => this.runDraft(p, item)).catch(() => {});
  }

  private async runDraft(p: Project, item: InboxItem): Promise<void> {
    const state = this.stateOf(p);
    try {
      const snap = await this.engine.current();
      const session = snap.sessions.find((s) => s.id === item.threadId);
      if (!session) throw new Error('That thread is no longer tracked.');
      const turn = (await this.turnOf(session)) ?? { open: false };
      const work = await this.engine.work(p.id).catch(() => undefined);
      const threads = this.threads.get(p.id) ?? [];
      item.draft = await draftReply(
        { engine: this.engine, project: p, session, turn, thread: threads.find((t) => t.id === session.id), others: threads, work, decisions: sentDecisions(p) },
        AbortSignal.timeout(6 * 60_000),
      );
    } catch (e) {
      item.draftError = String((e as Error).message ?? e);
    } finally {
      item.drafting = false;
      writeState(p, state);
      this.emit('changed', p.id);
    }
  }

  /** Stable question identity shared by every reply route for a server window. */
  editingQuestion(snapshot: Snapshot, thread: string): string | undefined {
    const session = snapshot.sessions.find(s => s.id === thread && !s.closed);
    const project = session && snapshot.projects.find(p => p.id === session.projectId && p.sessionIds.includes(thread));
    if (!project || !session) return;
    const view = this.threads.get(project.id)?.find(t => t.id === thread);
    if (!view || view.phase !== 'asked' || view.updatedAt !== session.updatedAt || view.cwd !== (session.worktreePath ?? session.cwd) ||
      view.tool !== session.tool || view.branch !== session.branch) return;
    const item = this.stateOf(project).items.find(i => i.id === view.item && i.threadId === thread && i.kind === 'asked');
    if (!item || (item.status !== 'open' && item.status !== 'handed')) return;
    const content = JSON.stringify([project.id, session.nativeId, view.cwd, view.branch, view.updatedAt, item.id, item.status,
      view.question?.text ?? view.reply ?? item.question, view.question?.options ?? item.options, view.question?.descriptions,
      view.question?.recommended, view.question?.multiSelect, view.question?.incomplete]);
    return createHash('sha256').update(content).digest('hex');
  }

  private checkCurrentItem(project: Project, item: InboxItem) {
    if (!OPEN_ITEM(item) || this.threads.get(project.id)?.find(thread => thread.id === item.threadId)?.item !== item.id)
      throw new Error('This inbox question changed. Reopen its thread before replying.');
  }

  private dependencyStamp(p:Project,source:ThreadView,target:ThreadView) {
    const scope=(t:ThreadView)=>[t.id,t.tool,t.cwd,t.branch,t.feature?.id,t.updatedAt,branchForThread(p,t.id)?.head];
    return createHash('sha256').update(JSON.stringify([source.item,scope(source),scope(target)])).digest('hex');
  }

  private claudeAttempt(s?: Session) {
    if (!s) return;
    const row = this.pendingClaude.get(s.id);
    if (!row || Date.now() - row.delivery.at > RECEIPT_WINDOW || row.recipient !== receiptRecipient(s)) return;
    return row;
  }

  private observeClaude(s: Session, row: PendingClaude, live: Awaited<ReturnType<typeof readClaudeConversation>>) {
    if (!live || row !== this.claudeAttempt(s)) return false;
    const previous = row.delivery;
    const superseded = row.superseded;
    if (live.receiptAt) row.receiptAt = live.receiptAt;
    if (live.superseded || live.nativePrompt || (live.structuredAt && live.structuredAt > row.at)) row.superseded = true;
    if (!row.receiptAt) {
      // Other work can be visible before a receipt. It says nothing about
      // which message the agent picked up.
      row.delivery = live.threadActivity ? {state:'active',at:live.threadActivity.at}
        : {state:row.uncertain ? 'unconfirmed' : 'submitted',at:row.at};
    } else if (!row.superseded) {
      const progress = live.progress ?? {state:'received', at:row.receiptAt} as const;
      if (progress.at >= row.delivery.at && (live.progress || previous.state === 'submitted' || previous.state === 'unconfirmed')) {
        row.delivery = {state:progress.state, at:progress.at};
        const last = live.messages.at(-1);
        if (progress.state === 'completed' && live.currentReply && last?.who === 'thread' && asksYou(last.text)) row.superseded = true;
      }
    }
    // Avoid broadcasting every individual tool call to the whole project.
    return previous.state !== row.delivery.state || superseded !== row.superseded;
  }

  private claudeStatus(row?: PendingClaude, view?: ThreadView, s?: Session): ThreadView['claudeDelivery'] {
    if (!row || row.superseded || view?.waiting || view?.phase === 'approval') return;
    if (view?.item && view.item !== row.item) return;
    if (view?.phase === 'asked' && !view.item && (view.since > row.at || view.lastAskAt !== row.previousAskAt)) return;
    if (s?.live && s.busy && !s.waiting && s.status && !s.status.disagreement && freshStatus(s.status, Date.now()) &&
        s.status.seenAt >= row.delivery.at && ['submitted','unconfirmed','received'].includes(row.delivery.state)) {
      return {state:row.receiptAt ? 'working' : 'active', at:s.status.seenAt};
    }
    return row.delivery;
  }

  /** A project can be read long after its last scan. Revalidate the overlay
   * so an expired inbox write cannot keep an open question hidden. */
  private currentViews(project: string, sessions: ReadonlyMap<string,Session | undefined>) {
    return (this.threads.get(project) ?? []).filter(t => currentThread(sessions.get(t.id), t, project)).map(t => {
      if (!t.claudeDelivery && !this.pendingClaude.has(t.id)) return t;
      const s = sessions.get(t.id);
      const delivery = this.claudeStatus(this.claudeAttempt(s), t, s);
      const handed = t.item && this.states.get(project)?.items.some(i => i.id === t.item && i.status === 'handed');
      return {...t, claudeDelivery:delivery, awaitingReceipt:handed || (delivery && t.phase === 'asked') || undefined};
    });
  }

  private notifyClaude(p: Project) {
    // The socket may have already written the frame. A listener error must
    // never invite a second send.
    try {
      this.applyPriorities(p, this.stateOf(p), this.threads.get(p.id) ?? []);
      this.emit('changed', p.id);
    } catch { console.warn('[nethos] Could not update the Claude delivery indicator.'); }
  }

  private applyPriorities(p:Project,state:CoordState,threads:ThreadView[]) {
    const byId=new Map(threads.map(t=>[t.id,t]));
    for (const t of threads) {
      delete t.pinnedForReview;
      delete t.awaitingReceipt;
      delete t.claudeDelivery;
      if (this.pendingClaude.has(t.id)) {
        const s = this.engine.snapshot?.sessions.find(s => s.id === t.id && s.projectId === p.id);
        const delivery = this.claudeStatus(this.claudeAttempt(s), t, s);
        if (delivery) {
          t.claudeDelivery = delivery;
          if (t.phase === 'asked') t.awaitingReceipt = true;
        }
      }
      delete t.requestClosed;
      for(const w of t.waitsOn) delete w.pendingItem;
    }
    for (const item of state.items) {
      const t=byId.get(item.threadId);
      if (!t || item.id!==t.item) continue;
      if (item.status === 'handed') { t.awaitingReceipt = true; continue; }
      if (item.status !== 'open') { t.requestClosed = true; continue; }
      if (item.reviewPin) t.pinnedForReview=true;
      const link=item.prerequisite;
      const target=link && byId.get(link.thread);
      const edge=target?.waitsOn.find(w=>!w.done && w.id===t.feature?.id);
      if (link && target && edge && link.stamp===this.dependencyStamp(p,t,target)) edge.pendingItem=item.id;
      else delete item.prerequisite;
    }
  }

  async markReviewed(id:string,scope:unknown,marks:unknown,expected:unknown) {
    const {p,state}=await this.find(id);
    const valid=(s:unknown):s is string=>typeof s==='string' && /^[0-9a-f]{64}$/.test(s);
    if (!valid(scope) || !Array.isArray(marks) || marks.length!==4 || !marks.every(valid))
      throw Error('Review the full workstream first.');
    const prior=state.points??[];
    if ((prior.find(v=>v.scope===scope)?.at??0)!==expected) throw Error('The saved point changed. Reopen Workstreams.');
    state.points=[{scope,marks,at:Date.now()},...prior.filter(v=>v.scope!==scope)].slice(0,200);
    writeState(p,state);
    this.emit('changed',id);
  }

  async prioritize(projectId:string,id:string,operation:string,thread:string) {
    const {p,state,item}=await this.find(projectId,id);
    if (!item || item.status!=='open') throw Error('This request is no longer open.');
    this.checkCurrentItem(p,item);
    const threads=this.threads.get(p.id)!;
    const source=threads.find(t=>t.id===item.threadId)!;
    if (operation==='pin') {
      for (const i of state.items) delete i.reviewPin;
      item.reviewPin=true;
    } else if (operation==='unpin') delete item.reviewPin;
    else if (operation==='dependency') {
      if (!thread) delete item.prerequisite;
      else {
        const target=threads.find(t=>t.id===thread);
        const edge=target?.waitsOn.find(w=>!w.done && w.id===source.feature?.id);
        if (!target || target===source || !edge || item.kind!=='asked' || (edge.pendingItem && edge.pendingItem!==id))
          throw Error('Choose an available thread that depends on this feature.');
        item.prerequisite={thread,stamp:this.dependencyStamp(p,source,target)};
      }
    } else throw Error('Choose a review action.');
    this.applyPriorities(p,state,threads);
    writeState(p,state);
    this.emit('changed',p.id);
  }

  async recipientForItem(project: string, id: string) {
    const {item} = await this.find(project,id);
    return item?.threadId;
  }

  /** You copied the answer to paste in the tool, or set the item aside. */
  async resolve(projectId: string, itemId: string, action: 'handed' | 'dismissed' | 'reopen', answer?: string, beforeChange?: (snapshot:Snapshot) => void): Promise<void> {
    const { p, state, item, snap, session } = await this.find(projectId, itemId);
    if (!item) return;
    beforeChange?.(this.engine.snapshot ?? snap);
    if (action === 'reopen' || action === 'dismissed') {
      const turn = this.threads.get(p.id)?.find(t => t.id === item.threadId);
      if (!turn || !currentThread(session, turn, p.id) || turn.item !== item.id ||
          (action === 'reopen' ? !canRestoreRequest({ ...turn, status: session?.status ?? turn.status }, Date.now(), item)
            : item.status !== 'open')) {
        throw new Error('The request changed. Refresh Threads.');
      }
    } else if (action === 'handed') this.checkCurrentItem(p,item);
    else throw new Error('Unknown review action.');
    delete item.requestedAt;
    if (action === 'handed') Object.assign(item, { status: 'handed', answer });
    else if (action === 'dismissed') Object.assign(item, { status: 'dismissed', closedAt: Date.now() });
    else Object.assign(item, { status: 'open', closedAt: undefined });
    this.applyPriorities(p,state,this.threads.get(p.id)??[]);
    writeState(p, state);
    this.emit('changed', p.id);
  }

  /** A picked model or effort must be one the thread's tool really has; the thread's own always passes. */
  private async choiceFor(s: Session, choice: ReplyChoice): Promise<ReplyChoice> {
    const picked = { model: choice.model?.trim() || undefined, effort: choice.effort?.trim() || undefined };
    if (!picked.model && !picked.effort) return {};
    if (s.tool !== 'claude' && s.tool !== 'codex') return {};
    const catalog = await modelCatalog((await this.engine.current()).sessions);
    const tool = s.tool === 'claude' ? catalog.claude : catalog.codex;
    const bad = checkChoice(tool, picked.model, picked.effort, { model: s.model, effort: s.effort });
    if (bad) throw new Error(bad);
    // Another model, no effort picked: the thread's own effort only if that model takes it.
    if (picked.model && !picked.effort) picked.effort = effortFor(tool, picked.model, s.effort);
    return picked;
  }

  /** Wait out an older scan and take a fresh observation even with automatic scans disabled. */
  private async refreshRecipient(thread: string, identity: string, check?: (snapshot: Snapshot) => void) {
    const snapshot = await this.engine.rescan();
    const session = snapshot.sessions.find(s => s.id === thread);
    const project = session && snapshot.projects.find(p => p.id === session.projectId && p.sessionIds.includes(thread));
    if (!session || !project || replyIdentity(session) !== identity)
      throw new Error('The destination changed. Reopen this thread to review it.');
    // Older quiet threads may have been outside the status scanner's transcript window.
    const turn = scanObservation(session)?.turn ?? await sourceById(session.tool)?.turn?.(session);
    if ((session.transcriptPath && !turn) || turn?.unreadable)
      throw new Error('Could not verify the latest exchange. Review it in the original app.');
    const phase = phaseOf(session, turn, Date.now(), Infinity);
    if (session.tool === 'claude' && turn?.pending?.tool === 'AskUserQuestion')
      throw new Error('Answer the open question in Claude.');
    if (phase === 'approval' || turn?.pending?.plan || this.threads.get(project.id)?.some(t =>
      t.id === thread && currentThread(session,t,project.id) && t.phase === 'approval'))
      throw new Error('Review the pending approval in the original app.');
    await checkReplyCheckout(session);
    if (this.engine.snapshot !== snapshot || !freshStatus(session.status, Date.now()) || replyIdentity(session) !== identity)
      throw new Error('The thread changed. Refresh before replying.');
    check?.(snapshot);
    return { session, project, phase, snapshot };
  }

  /** The CLI has already accepted the request. A local history or listener failure must
   * never look like a failed send and invite the user to submit the message twice. */
  private recordRequest(project: Project, state: CoordState, session: Session, queued = false) {
    try {
      const action = queued ? 'Queued in Codex for' : 'Turn requested in';
      this.event(state, { at: Date.now(), kind: queued ? 'queued' : 'sent', text: `${action} “${clip(session.title, 70)}”`, threadId: session.id, tool: session.tool, ...sessionBranches(project, session) });
      this.applyPriorities(project, state, this.threads.get(project.id) ?? []);
      writeState(project, state);
    } catch { console.warn('[nethos] Could not save the reply request to local history.'); }
    try { this.emit('changed', project.id); }
    catch { console.warn('[nethos] Could not notify the window of the reply request.'); }
  }

  private async dispatch(project: Project, snap: Snapshot, session: Session, text: string, choice: ReplyChoice, beforeDispatch?: (snapshot: Snapshot) => void, purpose?: 'Loop continuation') {
    beforeDispatch?.(this.engine.snapshot ?? snap);
    const allowed = canSend(session, this.settings.send);
    if (!allowed.ok) throw new Error(allowed.why);
    const identity = replyIdentity(session);
    const picked = await this.choiceFor(session, choice);
    const { session: latest, phase } = await this.refreshRecipient(session.id, identity, beforeDispatch);
    if (latest.projectId !== project.id) throw new Error('The project changed. Reopen this thread.');
    const delivery = canSend(latest, this.settings.send);
    if (!delivery.ok) throw new Error(delivery.why);
    if (phase === 'working') throw new Error('Check the active conversation before starting another turn.');
    const log = path.join(path.dirname(coordFiles(project).state), `send-${latest.nativeId}.log`);
    mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
    const result = await sendReply(latest, text, log, picked, purpose);
    if (!result.ok) throw new Error(result.error);
  }

  async send(projectId: string, itemId: string, answer: string, choice: ReplyChoice = {}, beforeDispatch?: (snapshot: Snapshot) => void, purpose?: 'Loop continuation'): Promise<void> {
    const { snap, p, state, item, session } = await this.find(projectId, itemId);
    if (!item || !session) throw new Error('That thread is no longer tracked.');
    if (item.kind !== 'asked' || !answer.trim()) throw new Error('Only a written reply to a question can start a turn.');
    const requestedAt = Date.now();
    await this.dispatch(p, snap, session, answer, choice, current => {
      beforeDispatch?.(current);
      this.checkCurrentItem(p,item);
    },purpose);
    if (OPEN_ITEM(item)) Object.assign(item, { status: 'handed', answer, requestedAt });
    this.recordRequest(p, state, session);
  }

  /**
   * Write to any thread, not only one that asked: the same rules as an answer (sending on, no app
   * has it open, not Cursor). A thread that is waiting on you goes through `send`, which also logs
   * the decision.
   */
  async message(threadId: string, text: string, choice: ReplyChoice = {}, beforeDispatch?: (snapshot: Snapshot) => void): Promise<void> {
    const snap = await this.engine.current();
    const s = snap.sessions.find((x) => x.id === threadId);
    const p = s && snap.projects.find((x) => x.id === s.projectId);
    if (!s || !p) throw new Error('That thread is no longer tracked.');
    if (!text.trim()) throw new Error('Write a message first.');
    const state = this.stateOf(p);
    const open = state.items.find((it) => it.threadId === s.id && OPEN_ITEM(it) && it.kind === 'asked');
    if (open) return this.send(p.id, open.id, text, choice, beforeDispatch);
    await this.dispatch(p, snap, s, text, choice, beforeDispatch);
    this.recordRequest(p, state, s);
  }

  /** A native queue receipt does not mean a turn started or a question was answered. */
  async queueCodex(thread: string, target: string, text: string, beforeDispatch: (snapshot: Snapshot) => void) {
    const snapshot = await this.engine.current();
    beforeDispatch(snapshot);
    const session = snapshot.sessions.find(x => x.id === thread);
    if (!this.settings.send || !session || !target || target !== codexQueueTarget(session, 'quiet') ||
        !snapshot.projects.some(p => p.id === session.projectId && p.sessionIds.includes(thread)))
      throw new Error('The thread or delivery method changed. Refresh before queueing.');
    const cli = await codexQueueBinary(session);
    if (!cli) throw new Error('This Codex CLI does not support queueing. Refresh the thread.');
    const { session: current, project, phase } = await this.refreshRecipient(thread, target, beforeDispatch);
    if (!this.settings.send || target !== codexQueueTarget(current, phase))
      throw new Error('The thread or delivery method changed. Refresh before queueing.');
    const state = this.stateOf(project);
    await enqueueCodex(cli, current, text);
    this.recordRequest(project, state, current, true);
  }

  /** A cheap change detector for the visible reader. Never rescan the project to poll a rollout. */
  async checkAvailability(thread: string) {
    if (!thread.startsWith('codex:')) return this.checkClaude(thread);
    const snap = await this.engine.current();
    const s = snap.sessions.find(x => x.id === thread && x.tool === 'codex');
    if (!s?.transcriptPath || s.closed || s.tracking === 'stopped') return '';
    const file = await stat(s.transcriptPath).catch(() => undefined);
    return createHash('sha256').update(JSON.stringify([replyIdentity(s), file?.ino, file?.size,
      file?.mtimeMs, file?.ctimeMs, s.live, s.waiting, this.settings.send])).digest('hex');
  }

  /** Probe only the open conversation. A real transition or stale status
   * needs a new snapshot. Polling an unchanged reader never triggers a scan. */
  async checkClaude(thread:string) {
    const snap = await this.engine.current();
    const s = snap.sessions.find(x => x.id === thread);
    if (!s || s.tool !== 'claude' || s.kind !== 'main' || s.closed || s.tracking === 'stopped') return '';
    const live = await claudeLiveState(s.nativeId).catch(()=>null);
    const changed = live !== null && (!!s.live !== !!live || !!s.busy !== (live?.status === 'busy') ||
      !!s.waiting !== (live?.status === 'waiting'));
    const now = Date.now();
    if ((changed || !freshStatus(s.status,now)) && now-(this.lastProbeScan.get(thread) ?? 0)>15_000) {
      this.lastProbeScan.set(thread,now);
      for (const [id,at] of this.lastProbeScan) if (now-at > 15_000) this.lastProbeScan.delete(id);
      await this.engine.refresh();
    }
    // The caller can compare opaque versions without re-reading a megabyte of
    // chat history on every tick. Do not expose registry paths to the window.
    const latest = this.engine.snapshot?.sessions.find(x=>x.id===thread) ?? s;
    const inbox = live && await this.inbox.target(latest);
    const file = latest.transcriptPath ? await stat(latest.transcriptPath).catch(() => undefined) : undefined;
    const pending = this.claudeAttempt(latest);
    return createHash('sha256').update(JSON.stringify([replyIdentity(latest),latest.live,latest.busy,latest.waiting,
      latest.status?.status,latest.status?.disagreement?.at,freshStatus(latest.status,now),
      file?.ino,file?.size,file?.mtimeMs,file?.ctimeMs,pending?.attempt,pending?.delivery.state,
      this.settings.send,inbox,live?.status,live?.startedAt])).digest('hex');
  }

  /** A peer message may be held or refused by Claude. Never fall back to a
   * second CLI session, mark the question answered or retry a socket write. */
  async messageClaude(thread:string, target:string, inbox:string, text:string, attempt:string,
    beforeDispatch:(snapshot:Snapshot)=>void) {
    if (!this.settings.send || !target || !inbox || !attempt) throw Error('Review this conversation before sending.');
    const {session,phase,snapshot,project} = await this.refreshRecipient(thread,target,beforeDispatch);
    const digest = claudeReceipt(text);
    const check = () => {
      beforeDispatch(snapshot);
      if (this.engine.snapshot !== snapshot || !this.settings.send || phase === 'working' ||
          !eligibleClaude(session) || replyIdentity(session) !== target)
        throw Error('The conversation changed. Review the latest reply.');
      const previous = this.pendingClaude.get(thread);
      if (previous?.digest === digest && Date.now()-previous.at < 90_000)
        throw Error('Already submitted. Check the conversation before sending again.');
    };
    check();
    const view = this.threads.get(project.id)?.find(t => t.id === thread && currentThread(session,t,project.id));
    const receipt: PendingClaude = {digest,attempt,at:Date.now(),recipient:receiptRecipient(session),
      item:view?.item,previousAskAt:view?.lastAskAt,delivery:{state:'submitted',at:Date.now()}};
    try {
      await this.inbox.send(session,inbox,text,()=>{
        check();
        // Bound the receipt to the final check immediately before writing.
        receipt.delivery.at = receipt.at = Date.now();
      });
    } catch (error) {
      if (/confirm the reply/.test(String(error))) {
        receipt.uncertain = true;
        receipt.delivery.state = 'unconfirmed';
        this.pendingClaude.set(thread,receipt);
        this.notifyClaude(project);
      }
      throw error;
    }
    this.pendingClaude.set(thread,receipt);
    for (const [id,row] of this.pendingClaude) if (Date.now()-row.delivery.at > RECEIPT_WINDOW) this.pendingClaude.delete(id);
    this.notifyClaude(project);
  }

  /** One thread in full: where it stands, its last exchange, and whether a reply can be sent. */
  async thread(threadId: string): Promise<ThreadDetail> {
    const snap = await this.engine.current();
    const s = snap.sessions.find((x) => x.id === threadId);
    if (!s) throw new Error('That thread is no longer tracked.');
    const p = snap.projects.find((x) => x.id === s.projectId);
    const branch = p && branchForThread(p, s.id);
    const cachedView = p ? this.threads.get(p.id)?.find((t) => t.id === s.id) : undefined;
    // Read the visible conversation independently of the project's slower scan.
    const readCodex = s.tool === 'codex' && !!s.transcriptPath;
    const codex = readCodex ? await readCodexConversation(s,true).catch(() => undefined) : undefined;
    const readClaude = s.tool === 'claude' && s.kind === 'main' && !!s.transcriptPath;
    const pending = readClaude ? this.claudeAttempt(s) : undefined;
    const claude = readClaude ? await readClaudeConversation(s,pending).catch(() => undefined) : undefined;
    if (pending && this.observeClaude(s,pending,claude) && p) this.notifyClaude(p);
    const unavailable = readCodex && !codex;
    const view = !unavailable && p && cachedView && currentThread(s, cachedView, p.id) ? cachedView : undefined;
    const turn = readCodex || (view?.reply && view.lastAsk) ? undefined : await this.turnOf(s);
    const scannedPhase = view?.phase ?? phaseOf(s, turn, Date.now(), this.settings.lookbackDays * DAY);
    let messages: ThreadMessage[] = [];
    try {
      const source = sourceById(s.tool);
      const history = readCodex ? codex?.messages : readClaude ? claude?.messages : await source?.messages?.(s);
      messages = history ? history.slice(-40).map(message => ({ ...message, text: clipEnds(message.text, 8000)! }))
        : readCodex || readClaude ? [] : parseExcerpt((await source?.excerpt?.(s, 24000)) ?? '').slice(-40);
    } catch {
      /* unreadable transcript: the drawer still shows what is known */
    }
    const latest = messages.at(-1);
    const prompt = messages.findLast(m => m.who === 'you');
    const ask = prompt?.text;
    const recorded = view?.reply ?? turn?.reply;
    // An older answer belongs in the transcript when a new request has arrived.
    const previousReply = !!recorded && messages.slice(0,-1).some(m => m.who === 'thread' && m.text === recorded);
    // The rollout can advance while the project still reports yesterday's finished turn.
    // Keep the scan identity for dispatch checks, but never attach an old reply to a new prompt.
    const structured = claude?.structuredAt && (claude.nativePrompt || claude.structuredAt >= (view?.lastAskAt ?? 0)) ? claude : undefined;
    const delivery = !s.waiting && scannedPhase !== 'approval' ? this.claudeStatus(pending,view,s) : undefined;
    const event = claude?.progress?.state === 'received' && delivery?.state === 'working'
      ? {state:'working' as const,at:delivery.at} : claude?.progress;
    const inProgress = event?.state === 'received' || event?.state === 'working';
    const claudeProgress = !s.waiting && scannedPhase !== 'approval' && event &&
      (!inProgress || pending?.receiptAt || Date.now() - event.at <= STATUS_LIMITS.recentWriteMs) &&
      event.at >= Math.max(view?.lastAskAt ?? 0, view?.replyAt ?? 0) ? event : undefined;
    const progress = codex?.progress ?? claudeProgress;
    const reply = progress || structured ? ((codex ?? claude)?.currentReply && latest?.who === 'thread' ? latest.text : undefined)
      : !recorded || previousReply ? (latest?.who === 'thread' ? latest.text : undefined) : recorded;
    const phase: Phase = scannedPhase === 'approval' ? scannedPhase
      : structured ? (structured.structuredQuestion ? 'asked' : 'approval')
      : !progress ? scannedPhase
      : progress.state === 'completed' ? (asksYou(reply) ? 'asked' : 'finished')
      : progress.state === 'failed' || progress.state === 'interrupted' ? 'stopped'
      : progress.state === 'working' ? 'working' : 'quiet';
    const currentExchange = structured ? phase === scannedPhase && view?.question?.text === structured.structuredQuestion?.text &&
      (!pending || structured.structuredAt! <= pending.at || view?.item !== pending.item)
      : !progress || phase === 'approval' || (phase === scannedPhase &&
      !!view && view.lastAskAt === prompt?.at && same(view.reply,reply) && (view.replyAt ?? s.updatedAt) >= progress.at);
    const item = currentExchange && view?.item && p ? this.stateOf(p).items.find(it => it.id === view.item) : undefined;
    const related = snap.sessions.filter(x => x.id !== s.id && x.tool === s.tool && x.projectId === s.projectId);
    const branches = p && branchesByThread(p);
    const relative = (x: Session) => {
      const branch = branches?.get(x.id)?.name;
      return { id: x.id, title: x.title, ...(branch && { branch }) };
    };
    const parent = s.parentId && related.find(x => x.id === s.parentId && !x.closed);
    const tracked = !!p && p.sessionIds.includes(s.id);
    const deliver = await this.delivery(s, tracked);
    const checkout = p?.worktrees?.find(w => w.path === s.worktreePath);
    if (unavailable) {
      deliver.send = {ok:false, why:'Couldn’t read this Codex conversation. Waiting for it to reconnect.'};
      deliver.best = 'native';
    } else if (checkout && (!checkout.exists || checkout.detached || checkout.branch !== (s.reportedBranch ?? s.branch))) {
      deliver.send = { ok:false, why:'The checkout changed. Check its branch in the original app.' };
      if (deliver.best === 'send') deliver.best = 'native';
    } else if (tracked && phase !== 'approval') {
      const target = codexQueueTarget(s, phase);
      if (target) {
        const cli = await codexQueueBinary(s);
        if (!cli) deliver.send = { ok:false, why:'The configured Codex CLI has no supported queue. Check its path in Settings.' };
        else if (this.settings.send) deliver.codexQueue = target;
        else deliver.canEnableSending = true;
      } else if (phase !== 'working' && claudeProgress?.state !== 'received' && !structured?.nativePrompt && eligibleClaude(s)) {
        const inbox = await this.inbox.target(s);
        const resumable = canSend({...s,live:false},true,!inbox);
        if (!this.settings.send && (inbox || resumable.ok)) deliver.canEnableSending = true;
        else if (this.settings.send && (inbox || resumable.ok)) {
          deliver.sendTarget = replyIdentity(s);
          if (inbox) deliver.claudeInbox = inbox;
          else deliver.waitForClaude = true;
        } else deliver.send = resumable;
      } else if (!this.settings.send) {
        const direct = canSend(s, true);
        if (direct.ok) deliver.canEnableSending = true;
        else deliver.send = direct;
      }
    }
    if ((progress?.state === 'working' || progress?.state === 'received' || structured?.nativePrompt) && deliver.send.ok) {
      deliver.send = {ok:false, why:structured?.nativePrompt ? 'Answer the open prompt in Claude.' :
        (readClaude ? 'Claude' : 'Codex') + ' has an open turn. Waiting for the next update.'};
      if (deliver.best === 'send') deliver.best = 'native';
    }
    if (pending && pending === this.claudeAttempt(s)) {
      deliver.claudeReceipt = {attempt:pending.attempt,recorded:!!pending.receiptAt};
    }
    return {
      session: s,
      destinations: p ? threadDestinations(s) : [],
      scannedAt: snap.generatedAt,
      project: p && { id: p.id, name: p.name },
      verifiedBranch: branch?.name,
      checkoutBranch: checkout?.exists && !checkout.detached ? checkout.branch : undefined,
      phase,
      codexProgress: codex?.progress,
      claudeProgress,
      claudeThreadActivity: claude?.threadActivity,
      claudeReceiptAt: claude?.receiptAt,
      claudePromptAt: structured?.structuredAt,
      claudeNativePrompt: structured?.nativePrompt,
      claudeSuperseded: pending?.superseded,
      claudeUnavailable: readClaude && !claude || undefined,
      claudeDelivery: delivery,
      codexUnavailable: unavailable || undefined,
      since: currentExchange ? view?.since : undefined,
      lastAsk: unavailable ? undefined : ask || view?.lastAsk || turn?.lastAsk || s.lastPrompt || (!messages.length ? s.firstPrompt : undefined),
      lastAskAt: prompt?.at ?? (ask && ask !== (view?.lastAsk ?? turn?.lastAsk) ? undefined : view?.lastAskAt ?? turn?.lastAskAt),
      reply,
      replyAt: progress ? (reply && progress.state === 'completed' ? progress.at : undefined)
        : reply && reply === recorded ? view?.replyAt ?? (turn?.reply && !turn.open && turn.endedAt ? turn.endedAt : undefined) : undefined,
      question: structured?.structuredQuestion ?? (currentExchange ? view?.question ?? turn?.pending?.question ?? turn?.question : undefined),
      waiting: currentExchange ? view?.waiting ?? s.waiting : undefined,
      running: progress ? undefined : view?.running,
      feature: branch && view?.branch === branch.name ? view.feature : undefined,
      waitsOn: branch && view?.branch === branch.name ? view.waitsOn : [],
      item,
      send: deliver.send,
      deliver,
      messages,
      side: [...new Map(related.filter(x => !x.closed && x.parentId === s.id)
        .map(x => [x.id, { ...relative(x), updatedAt: x.updatedAt, kind: x.kind }])).values()]
        .sort((a,b) => b.updatedAt - a.updatedAt),
      parent: parent ? relative(parent) : undefined,
      branchHistory: s.branches?.length && s.branches.length > 1 ? [...new Set(s.branches)].map(name => ({
        name, from: s.branchFrom && Object.hasOwn(s.branchFrom, name) ? s.branchFrom[name] : undefined,
        available: p?.branches.filter(b => b.name === name).length === 1,
      })) : undefined,
    };
  }

  async open(projectId: string, threadId: string, key: unknown) {
    const snap = await this.engine.current();
    const s = snap.sessions.find((x) => x.id === threadId && x.projectId === projectId);
    if (!s) throw new Error('Unknown thread');
    return requestDestination(s, key);
  }

  async saveGuidance(projectId: string, text: string): Promise<void> {
    const { p } = await this.find(projectId);
    writeGuidance(p, text);
    this.emit('changed', p.id);
  }

  /** Where every watched thread stands, per project (for Home's widgets and the cross-project digest). */
  threadsEverywhere(): Map<string, ThreadView[]> {
    const snap = this.engine.snapshot;
    if (!snap) return new Map();
    const sessions = new Map(snap.sessions.map(s => [s.id,s]));
    return new Map([...this.threads.keys()].map(id => [id, this.currentViews(id,sessions)]));
  }

  /** Synchronous delivery check. A missing observation is different from an
   * observed project with no open requests. Never start a scan or load an inbox. */
  observedRequests(project: string, generation: number) {
    const snap = this.engine.snapshot;
    if (snap?.generatedAt !== generation || this.observedAt.get(project) !== generation) return;
    const sessions = uniqueThreads(snap.sessions);
    const members = new Set(snap.projects.find(p => p.id === project)?.sessionIds);
    const items = new Map(this.states.get(project)?.items.map(i => [i.id,i]));
    return new Map(this.currentViews(project,sessions).filter(turn => members.has(turn.id)).map(turn => [
      turn.id, { session:sessions.get(turn.id)!, turn, item:turn.item ? items.get(turn.item) : undefined },
    ]));
  }

  /** What happened in every project since a time (questions, answers, merges, features done), for Home's timeline. */
  eventsEverywhere(since: number): { projectId: string; events: CoordEvent[] }[] {
    const snap = this.engine.snapshot;
    if (!snap) return [];
    return snap.projects.map((p) => ({ projectId: p.id, events: this.stateOf(p).events.filter((e) => e.at >= since).map(timelineEvent) }));
  }

  /** Wait for each project's first observation before reporting its open questions and their dependencies. */
  async waitingEverywhere(snap: Snapshot): Promise<{ projectId: string; items: InboxItem[]; threads: ThreadView[] }[]> {
    const waiting = [];
    const sessions = new Map(snap.sessions.map(s => [s.id,s]));
    for (const p of snap.projects) {
      if (!this.threads.has(p.id)) await this.observe(snap, p);
      const threads = this.currentViews(p.id,sessions);
      const active = new Set(threads.map(t => t.item));
      waiting.push({ projectId: p.id, items: this.stateOf(p).items.filter(i => i.status === 'open' && active.has(i.id)), threads });
    }
    return waiting;
  }

  /** Where each watched thread of a project stands; looks first if it has not yet. */
  async threadViews(projectId: string): Promise<ThreadView[]> {
    const { snap, p } = await this.find(projectId);
    if (!this.threads.has(p.id)) await this.observe(snap, p);
    return this.deliveryViews(snap, p);
  }

  /**
   * Where one thread stands however long ago it stopped. The lookback that turns an old thread
   * "quiet" on the board is not applied: a branch's evidence needs to know how its thread ended.
   */
  async phaseNow(s: Session): Promise<{ phase: Phase; turn?: Turn }> {
    const turn = await this.turnOf(s);
    return { phase: phaseOf(s, turn, Date.now(), Infinity), turn };
  }

  /** Review only observed metadata and already-read turns; opening Review never scans transcripts. */
  async review(projectId: string, days = 14): Promise<ThreadReviewView> {
    const { snap, p, state } = await this.find(projectId);
    const views = new Map((this.threads.get(p.id) ?? []).map((view) => [view.id, view]));
    let messages: RecordMessage[] = [];
    let mailboxUnknown = false;
    try { messages = await this.record?.projectMessages(p.id) ?? []; } catch { mailboxUnknown = true; }
    const evidence = new Map<string, ReviewEvidence>();
    for (const session of snap.sessions) {
      if (!p.sessionIds.includes(session.id)) continue;
      const hit = this.turns.get(session.id);
      const source = snap.sources.find((entry) => entry.tool === session.tool);
      const view = views.get(session.id);
      evidence.set(session.id, { turn: hit?.updatedAt === session.updatedAt ? hit.turn : undefined, phase: view?.updatedAt === session.updatedAt ? view.phase : undefined,
        waiting: state.items.some((item) => item.threadId === session.id && OPEN_ITEM(item)), queued: messages.filter((message) => message.to === session.id && message.status === 'queued').length,
        sourceUnknown: !source || !source.ok || !!source.degraded?.length, mailboxUnknown });
    }
    return threadReview(p, snap.sessions, evidence, days, Date.now(), snap.windowDays);
  }

  async view(projectId: string): Promise<CoordView> {
    const { snap, p, state } = await this.find(projectId);
    if (!this.threads.has(p.id)) await this.observe(snap, p);
    const files = coordFiles(p);
    const threads = await this.deliveryViews(snap, p);
    const active = new Set(threads.map(t => t.item));
    return {
      points:state.points,
      generatedAt: Date.now(),
      threads,
      items: state.items.filter(i => !OPEN_ITEM(i) || active.has(i.id)).sort((a, b) => a.at - b.at),
      events: state.events.slice(-300).reverse().map(timelineEvent),
      decisions: readDecisions(p).slice(-300).reverse(),
      guidance: readGuidance(p),
      files: { guidance: files.guidance, decisions: files.decisions },
      settings: this.settings,
    };
  }
}

export { readDecisions } from './store';
