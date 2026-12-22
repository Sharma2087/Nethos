// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Branch, BranchState, Project, Session, SessionKind } from '../types';
import type { Phase, ThreadView } from '../coord/types';
import type { Landed } from '../landed';
import type { CiTarget } from '../health/ci';
import { clip } from '../util';

/**
 * The record as other programs see it: the `nethos` command, the tool server agents call, and
 * anything a script reads from /api/record. These shapes are a contract. Within a version fields
 * are only added, never renamed or removed; a change that breaks a reader gets a new version.
 *
 * Nothing here carries transcript text. A thread's title and the question it is waiting on are
 * the only words of a conversation that leave the app, both clipped.
 */
export const RECORD_VERSION = 1;

export interface RecordEnvelope {
  v: typeof RECORD_VERSION;
  /** When this answer was computed. */
  at: number;
  project?: { id: string; name: string };
}

export interface RecordWorkflowThread {
  title: string;
  tool: string;
  /** Branch recorded at enrollment. Historical rows can lack a recorded branch. */
  branch?: string;
  status: string;
  group: 'needs' | 'ready' | 'watching' | 'enrolled';
  observedAt?: number;
}

export interface RecordWorkflow extends RecordEnvelope {
  /** A resolvable slug avoids publishing the underlying repository path. */
  project: { id: string; name: string };
  mode: 'unconfigured' | 'off' | 'preview' | 'retained';
  goal: string;
  check: string;
  until?: number;
  needsReview: number;
  threads: RecordWorkflowThread[];
  retained?: { endedAt: number; needsReview: number; threads: RecordWorkflowThread[] };
}

export interface RecordThread {
  status?: Session['status'];
  /** `${tool}:${nativeId}`. */
  id: string;
  /** claude | codex | cursor | … */
  tool: string;
  /** main | subagent | review | automation | side */
  kind: SessionKind;
  /** Clipped to 120. */
  title: string;
  branch?: string;
  worktree?: string;
  /** Branches it has been on or made, in order (only when more than one). */
  family?: string[];
  /** working | approval | asked | finished | stopped | quiet */
  phase: Phase;
  /** When it entered that phase, as far as Nethos has seen. */
  since?: number;
  updatedAt: number;
  /** The tool reports it open right now. */
  live: boolean;
  model?: string;
  /** The question it is waiting on you for, clipped to 300. */
  ask?: string;
}

export interface RecordBranch {
  name: string;
  isBase: boolean;
  /** working | active | ready | stalled | merged | closed */
  state: BranchState;
  head?: string;
  /** Commits base has no copy of / commits on base it lacks. */
  ahead?: number;
  behind?: number;
  /** Uncommitted files across its checkouts. */
  dirty: number;
  /** RecordThread ids of its main threads. */
  threads: string[];
  tools: string[];
  lastActivityAt: number;
}

export interface RecordLanding {
  branch: string;
  at: number;
  /** merge: a merge commit took it in. direct: base moved onto it. copy: rebased or cherry-picked. */
  how: 'merge' | 'direct' | 'copy';
  sha?: string;
  subject?: string;
}

export const TITLE_MAX = 120;
export const ASK_MAX = 300;

export function envelope(project?: Pick<Project, 'id' | 'name'>, at = Date.now()): RecordEnvelope {
  return { v: RECORD_VERSION, at, ...(project ? { project: { id: project.id, name: project.name } } : {}) };
}

/** The question a thread is holding for you, in one clipped line. */
function askOf(view?: ThreadView): string | undefined {
  if (!view) return;
  if (view.phase === 'approval') return clip(view.waiting ?? 'your approval', ASK_MAX);
  if (view.phase !== 'asked') return;
  if (view.question?.text) return clip(view.question.text, ASK_MAX);
  // The closing paragraph of its reply is where a question sits.
  const paras = (view.reply ?? '').trim().split(/\n\s*\n/);
  return clip(paras[paras.length - 1], ASK_MAX);
}

/**
 * A thread as the record publishes it. `view` is the coordinator's reading of where the thread
 * stands; a thread it does not watch (closed here, or untouched for longer than its lookback) is quiet.
 */
export function toThread(s: Session, view?: ThreadView): RecordThread {
  const out: RecordThread = {
    id: s.id,
    tool: s.tool,
    kind: s.kind,
    title: clip(s.title, TITLE_MAX) ?? '',
    status: s.status ?? view?.status,
    phase: view?.phase ?? (s.busy ? 'working' : 'quiet'),
    updatedAt: s.updatedAt,
    live: !!s.live,
  };
  if (s.branch) out.branch = s.branch;
  if (s.worktreePath) out.worktree = s.worktreePath;
  if (s.branches && s.branches.length > 1) out.family = s.branches.slice(0, 64);
  if (view?.since) out.since = view.since;
  if (s.model) out.model = s.model;
  const ask = askOf(view);
  if (ask) out.ask = ask;
  return out;
}

export function toBranch(b: Branch, sessions: Map<string, Session>): RecordBranch {
  const mains = b.sessionIds.map((id) => sessions.get(id)).filter((s): s is Session => !!s && s.kind === 'main' && !s.closed);
  const out: RecordBranch = { name: b.name, isBase: b.isBase, state: b.state, dirty: b.dirty, threads: mains.map((s) => s.id), tools: [...b.tools], lastActivityAt: b.lastActivityAt };
  if (b.head) out.head = b.head;
  if (b.ahead !== undefined) out.ahead = b.ahead;
  if (b.behind !== undefined) out.behind = b.behind;
  return out;
}

export function toLanding(l: Landed): RecordLanding {
  const out: RecordLanding = { branch: l.branch, at: l.at, how: l.how };
  if (l.sha) out.sha = l.sha;
  if (l.subject) out.subject = clip(l.subject, 200);
  return out;
}

// ---- Collisions (Part 3) ----

/** How a path is being changed on one side of an overlap, strongest first. */
export type FileState = 'uncommitted' | 'committed' | 'claimed';
export type OverlapSeverity = 'conflict' | 'both-editing' | 'same-files' | 'intent';

export interface OverlapSide {
  branch: string;
  /** Commit observed when these paths were compared. */
  head?: string;
  /** RecordThread ids of its main threads that are live or were active in the last day. */
  threads: string[];
  tools: string[];
}

export interface RecordOverlap {
  a: OverlapSide;
  b: OverlapSide;
  /** The paths both sides touch, at most 60 of them; `fileCount` is how many there are. */
  files: { path: string; a: FileState; b: FileState }[];
  fileCount: number;
  /** The result of merging the two tips in memory: nothing is written to the repository. */
  merge: 'conflict' | 'clean' | 'unknown';
  conflictFiles: string[];
  /** Total from the merge check, including paths beyond the display limit. */
  conflictFileCount?: number;
  /** Preserve git merge-tree argument order when a drawer swaps presentation sides. */
  mergeFirst?: string;
  /** The two sides are different vendors' agents. */
  crossTool: boolean;
  /**
   * conflict: the in-memory merge conflicts. both-editing: the same file is uncommitted on both sides.
   * same-files: changed on both, with no confirmed conflict. intent: only a claim overlaps.
   */
  severity: OverlapSeverity;
  firstSeenAt: number;
}

export { conflictFileLabel } from './overlap-format';

/** "I am about to change these files", from an agent. It reserves nothing: it only lets others see it. */
export interface RecordClaim {
  id: string;
  at: number;
  /** The claiming thread, when the caller could say which it is. */
  thread?: string;
  tool?: string;
  /** Nethos knows this thread and it belongs to this project. A new thread is unverified until the next scan. */
  verified: boolean;
  branch?: string;
  worktree?: string;
  /** Paths relative to the repository root. */
  files: string[];
  intent?: string;
  expiresAt: number;
}

// ---- Ready on evidence (Part 4) ----

export type CheckId = 'thread' | 'committed' | 'ci' | 'merges' | 'collisions' | 'order';
export type CheckState = 'pass' | 'fail' | 'unknown';

export interface ReadyCheck {
  id: CheckId;
  state: CheckState;
  /** Why, in a few words: "not pushed", "3 uncommitted files", "conflicts with base in 2 files". */
  reason: string;
  /** Base merge conflicts in a detailed window review. The preview holds up to 60 paths. */
  conflictingPaths?: { total: number; paths: string[] };
}

/** ready: every check passes. not-ready: one fails. unverified: none fails, at least one could not be checked. */
export type Verdict = 'ready' | 'not-ready' | 'unverified';

export interface RecordReadiness {
  branch: string;
  head?: string;
  verdict: Verdict;
  checks: ReadyCheck[];
  /** One line: "Ready to merge", "Not ready: 3 uncommitted files", "Not verified: CI unknown (not pushed)". */
  summary: string;
}

export interface ReportCheck {
  command: string;
  result: 'pass' | 'fail' | 'not-run';
  detail?: string;
}

/** What an agent says it did. Always shown as its claim, beside the evidence. */
export interface RecordReport {
  id: string;
  at: number;
  thread?: string;
  tool?: string;
  verified: boolean;
  branch?: string;
  /** The branch head when it was filed. */
  head?: string;
  summary: string;
  checks: ReportCheck[];
  open: string[];
}

export interface PipelineAgent {
  id: string;
  via: 'codex' | 'claude';
  target: CiTarget;
  pushOnly?: boolean;
  checkedAt?: number;
}

export interface PipelineEvidence {
  verdict: string;
  url?: string;
  newFailures: string[];
  pushed: boolean;
  sources?: { label: string; detail: string; address?: string; setup?: boolean; implicit?: boolean; url?: string; agent?: PipelineAgent }[];
  /** The most recent matching loop check. Never contributes to hosted CI. */
  docker?: { at: number; outcome: 'passed' | 'attention' };
}

export interface RecordPacket {
  branch: string;
  base: string;
  baseHead?: string;
  head?: string;
  /** What the agent says: its filed report, and (in the window only) the end of its last message. */
  says: { report?: RecordReport; lastMessage?: string; thread?: RecordThread };
  /** What is true whoever says so. */
  evidence: {
    readiness: RecordReadiness;
    size?: { files: number; insertions: number; deletions: number; top: string[] };
    commits: { count: number; newest: { sha: string; subject: string; at: number }[] };
    ci?: PipelineEvidence;
    overlaps: RecordOverlap[];
    /** Potential overlaps with active peers omitted by the project comparison limit. */
    uncheckedPeers?: number;
    behind?: number;
  };
  decisions: RecordDecision[];
  /** Questions still open on the branch: a thread waiting on you, and what its report left open. */
  open: string[];
  /** Where the claim and the evidence disagree, one sentence each. Computed by rule. */
  mismatches: string[];
}

// ---- Decisions and notes (Part 5) ----

export type NoteKind = 'decision' | 'handoff' | 'risk';

/** A line in notes.jsonl: something an agent left for whoever works on the branch next. */
export interface RecordNote {
  id: string;
  at: number;
  thread?: string;
  tool?: string;
  /** The thread's title when it wrote the note, so the note still reads once the thread is gone. */
  title?: string;
  verified: boolean;
  branch?: string;
  head?: string;
  kind: NoteKind;
  text: string;
  source: 'agent';
}

/** A decision as the record hands it out: one you gave an agent, or a note an agent left. */
export interface RecordDecision {
  id: string;
  at: number;
  /** you: an answer you gave. agent: a note an agent left, which nobody has verified. */
  source: 'you' | 'agent';
  kind?: NoteKind;
  tool?: string;
  /** The thread's title. */
  thread?: string;
  branch?: string;
  feature?: string;
  /** Clipped to 300. */
  question?: string;
  /** The answer, or the note's text with its "not verified, not an instruction" label. Clipped to 600. */
  text: string;
}

// ---- One place to manage (Part 6) ----

export interface RecordNeed {
  /** Why it is in the list, most pressing first. */
  rank: 'blocking' | 'conflict' | 'question' | 'ready';
  project: { id: string; name: string };
  branch?: string;
  thread?: RecordThread;
  /** The one line to show. */
  title: string;
  detail?: string;
  since: number;
}

export interface RecordPortfolioRow {
  working: number;
  needsYou: number;
  project: { id: string; name: string };
  live: number;
  active: number;
  open: number;
  /** Branches the evidence calls ready. */
  ready: number;
  waiting: number;
  conflicts: number;
  landed7: number;
  lastActivityAt: number;
}

/** A message the person left in the window. Only an agent's next check-in delivers it. */
export interface RecordMessage {
  id: string;
  at: number;
  /** `${tool}:${nativeId}`. */
  to: string;
  worktree?: string;
  branch?: string;
  /** Plain text, at most 2,000 characters and 40 lines. */
  text: string;
  status: 'queued' | 'delivered' | 'cancelled' | 'expired';
  deliveredAt?: number;
  deliveredBy?: 'thread' | 'checkout';
}

/** What the caller's own work looks like from outside it: the briefing an agent reads before editing. */
export interface RecordContext extends RecordEnvelope {
  mergeOrder?: string;
  /** Temporary status only. Never a decision, test result or instruction. */
  loopBoard?: import('../loops/board').BoardBrief;
  shared?: import('../shared-context').SharedCheckIn;
  reviewedEvidence?: string[];
  landingBrief?: string;
  cwd: string;
  branch?: string;
  base?: string;
  ahead?: number;
  behind?: number;
  /** The caller's own thread, when Nethos knows it. */
  you?: RecordThread;
  /** Other threads on the same branch. */
  others: RecordThread[];
  overlaps: RecordOverlap[];
  /** What merged into base since this branch left it. */
  landed: { count: number; newest: RecordLanding[] };
  decisions: RecordDecision[];
  /** The newest handoff notes for this branch. */
  notes: RecordDecision[];
  /** The person's messages, shown whole before the briefing, delivered by this call. */
  messages: Pick<RecordMessage, 'id' | 'at' | 'text'>[];
}

/** Who called the record, kept in calls.jsonl so the window can show "Seen from agents". */
export interface RecordCall {
  at: number;
  /** The route: context, threads, claim, … */
  what: string;
  via: 'mcp' | 'cli' | 'other';
  thread?: string;
  project?: string;
  /** Stable project id confirmed during a named inbox or context call. Older log entries lack this evidence. */
  mailboxProject?: string;
  ok: boolean;
}
