// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Domain model shared by the engine, server, and UI.
// Everything the dashboard shows is derived from one Snapshot.
import type { Landed } from './landed';

/** A coding tool whose sessions we read. Built-ins are listed; plugins may add more. */
export type ToolId = 'claude' | 'codex' | 'cursor' | (string & {});

/** How recently a session did something. `live` means the tool reports it open right now. */
export type Activity = 'live' | 'active' | 'recent' | 'idle';

/** Top-level conversations are `main`; the rest hang off one and are hidden by default. */
export type SessionKind = 'main' | 'subagent' | 'review' | 'automation' | 'side';

export interface Session {
  /** Unrecognized record kinds in the source's metadata sample, where available. */
  readerUnknown?: import('./sources/unknown-records').UnknownRecords;
  status?: import('./status').ThreadStatus;
  /** Globally unique: `${tool}:${nativeId}`. */
  id: string;
  tool: ToolId;
  nativeId: string;
  kind: SessionKind;
  parentId?: string;
  title: string;
  /** Working directory the tool recorded. */
  cwd: string;
  /** Branch as the tool recorded it (may be stale or missing). */
  reportedBranch?: string;
  /** Every branch the thread has been on or made, in order (only when more than one). */
  branches?: string[];
  /** Branch → the branch the thread was on when it first touched or made it. */
  branchFrom?: Record<string, string>;
  createdAt?: number;
  updatedAt: number;
  /** The tool reports this session open (process alive / lock held). */
  live?: boolean;
  /** The tool reports this session mid-turn. */
  busy?: boolean;
  /** What the tool reports this thread is waiting on you for: an approval, a dialog, a plan to accept. */
  waiting?: string;
  firstPrompt?: string;
  lastPrompt?: string;
  /** The tool's own one-line summary of recent activity (Cursor: "Read a.py, edited b.py"). */
  note?: string;
  model?: string;
  /** The reasoning effort the thread is set to, where the tool records it (Claude desktop, Codex). */
  effort?: string;
  stats?: { linesAdded?: number; linesRemoved?: number; filesChanged?: number; tokens?: number; /** Messages you sent in it. */ turns?: number };
  /** Where the transcript lives, for "open in Finder" and deep reads. */
  transcriptPath?: string;
  /** Free-form per-source extras (entrypoint, originator, …). */
  meta?: Record<string, string | number | boolean | undefined>;

  // Filled in by the correlator:
  projectId?: string;
  worktreePath?: string;
  /** Branch resolved from the worktree's current HEAD, falling back to reportedBranch. */
  branch?: string;
  activity?: Activity;
  /** Closed in Nethos: no longer tracked here (the tool itself is untouched). */
  closed?: boolean;
  /** Explicit local tracking, distinct from the legacy hide-until-activity flag. */
  tracking?: 'kept' | 'stopped';
  trackingIdentity?: string;
}

export interface ThreadTrackingChange {
  project: string;
  id: string;
  identity: string;
  expected: 'auto' | 'kept' | 'stopped';
  action: 'keep' | 'stop' | 'auto' | 'restore' | 'recover' | 'forget';
  updatedAt: number;
}

/** A question with the original labels in the order offered by the agent. */
export interface TurnQuestion {
  text: string;
  options: string[];
  /** Explanations in option order, never part of the answer text. */
  descriptions?: string[];
  /** Zero-based suggestion from the agent, not an instruction to select it. */
  recommended?: number;
  multiSelect?: boolean;
  /** The original form cannot be represented by a single complete list of choices. */
  incomplete?: boolean;
}

/**
 * Where a thread's conversation stands, read from the end of its transcript.
 * Sources fill it in; the coordinator decides from it whether the thread is
 * working, waiting on you, or done.
 */
export interface Turn {
  backgroundPending?: number;
  unknown?: import('./sources/unknown-records').UnknownRecords;
  unreadable?: boolean;
  /** Mid-turn by the transcript: the agent has not handed back yet. */
  open: boolean;
  startedAt?: number;
  interrupted?: boolean;
  /** When the last turn ended. */
  endedAt?: number;
  /** Your latest message, and when you sent it. */
  lastAsk?: string;
  lastAskAt?: number;
  /** The agent's last message to you. */
  reply?: string;
  /** Part of the latest request or reply was omitted from the transcript excerpt. */
  exchangeTruncated?: boolean;
  question?: TurnQuestion;
  /** A tool call still waiting for its result. A question or plan here is waiting on you. */
  pending?: { tool: string; since?: number; question?: TurnQuestion; plan?: boolean };
  /** The agent's message before your latest one, so an answer you typed in the tool can be logged. */
  prior?: { reply: string; question?: TurnQuestion; at?: number };
}

export interface WorktreeStatus {
  staged: number;
  unstaged: number;
  untracked: number;
  conflicted: number;
  upstream?: string;
  aheadUpstream?: number;
  behindUpstream?: number;
  checkedAt: number;
}

/** Who created a worktree, judged from its path. */
export type WorktreeOwner = ToolId | 'main' | 'manual' | 'scratch';

export interface Worktree {
  path: string;
  head: string;
  branch?: string;
  detached: boolean;
  isMain: boolean;
  owner: WorktreeOwner;
  exists: boolean;
  status?: WorktreeStatus;
}

/**
 * Where a branch is in its life. The open states are the work that still needs
 * attention. A missing local ref is unavailable, never evidence of a merge.
 */
export type BranchState = 'working' | 'active' | 'ready' | 'stalled' | 'merged' | 'closed' | 'unavailable';

export interface Branch {
  workingSeenAt?: number;
  needsYou?: { count: number; since: number };
  openTools?: ToolId[];
  handedBack?: boolean;

  name: string;
  head?: string;
  lastCommitAt?: number;
  upstream?: string;
  /** Exact commit differences from the selected local base, across all parents. */
  ahead?: number;
  behind?: number;
  /** Equivalent non-merge patches still have distinct commit IDs. */
  matchingPatches?: number;
  /** Same tracked content at both tips, despite distinct history (for example, a squash). */
  sameTree?: boolean;
  /** First local merge containing this tip. Carrier is a local ref at its second parent. */
  inclusion?: { merge: string; carrier?: string; via?: string };
  isBase: boolean;
  worktrees: string[];
  sessionIds: string[];
  tools: ToolId[];
  /** Latest activity across commits and sessions. */
  lastActivityAt: number;
  activity: Activity;
  /** Distinct session titles: a cheap proxy for "what is being built here". */
  features: string[];
  exists: boolean;
  /** A checkout with no branch (Codex works this way); `near` names the closest branch. */
  detached?: boolean;
  near?: string;
  state: BranchState;
  /** Uncommitted files across this branch's checkouts. */
  dirty: number;
  closedAt?: number;
  /** Nothing base lacks because nothing was ever committed to it: made from base (or synced to it) and left. */
  noCommits?: boolean;
  /**
   * For a branch the lifecycle calls ready: what the evidence says (its thread finished, CI, a clean
   * merge into base, no collisions). Absent until it has been gathered for this commit.
   */
  evidence?: { verdict: 'ready' | 'not-ready' | 'unverified'; summary: string };
}

export type Severity = 'info' | 'warn' | 'risk';

export interface Signal {
  id: string;
  rule: string;
  severity: Severity;
  title: string;
  detail: string;
  /** Evidence for opening either side of a branch comparison. */
  overlap?: import('./record/schema').RecordOverlap;
  branch?: string;
  worktree?: string;
  sessionIds?: string[];
}

export interface Project {
  /** Git state is unavailable; retained identity and threads are still valid. */
  access?: { state: 'blocked'; lastReadAt?: number };
  mergePriority?: import('./merge-priority').MergePriority;
  missingThreads?: { id: string; title: string; tool: ToolId; identity: string; mode: 'kept' | 'stopped' }[];
  /** The common Git dir, `def:<id>` for a custom project without Git, or `folder:<path>` for a detected folder. */
  id: string;
  name: string;
  /** Names its files under DATA_DIR (plan, coordinator, notes); follows the repository, not the display name. */
  slug: string;
  root: string;
  /** '' when the project has no git repository. */
  commonDir: string;
  baseBranch: string;
  /** Last manual choice, including a saved branch that has since disappeared. */
  baseBranchOverride?: string;
  /** Temporary comparison for this Nethos process. Never written to settings. */
  sessionBaseBranch?: string;
  /** Local branch names, including branches outside the activity window. */
  baseBranchChoices?: string[];
  defaultBaseBranch?: string;
  remotes: { name: string; url: string }[];
  worktrees: Worktree[];
  branches: Branch[];
  sessionIds: string[];
  signals: Signal[];
  lastActivityAt: number;
  /** Set when this repo is another clone of a project with the same remote. */
  group?: string;
  /** Set for a project you defined (its id in settings). */
  def?: string;
  /** Folders covered by a custom project or a detected workspace. */
  folders?: string[];
  /** Branches that landed on the base branch in the window, newest first. */
  landed?: Landed[];
}

/** A folder some tool works in, offered when you map a project. A repository counts once, worktrees and all. */
export interface FolderInfo {
  path: string;
  repo: boolean;
  /** Main threads in the window, by tool. */
  threads: Record<string, number>;
  lastActivityAt: number;
  /** The name a tool gives the folder (Codex projects). */
  named?: string;
  /** Your project that covers it. */
  project?: string;
}

export interface SourceHealth {
  /** Optional executable discovery, independent of thread storage and account sign-in. */
  cli?: import('./agent/cli-discovery').CliSource;
  unknownUpdate?: boolean;
  unknown?: import('./sources/unknown-records').UnknownRecords;
  tool: ToolId;
  label: string;
  ok: boolean;
  disabled?: boolean;
  sessions: number;
  detail: string;
  durationMs: number;
  /** Entries the tool's store listed in the window, before parsing. */
  found?: number;
  /** What could not be read this scan: "live state", "branch", "turn". The threads are shown, with that part missing. */
  degraded?: string[];
  /** The tool version its store records, where it records one. */
  seenVersion?: string;
  /** A documented second signal, where one is turned on: sessions it listed, and how many it disagreed with the store on. */
  second?: { checked: number; differed: number };
}

export interface FolderAccessIssue {
  path: string;
  code: 'EPERM' | 'EACCES';
  operation: 'read' | 'stat' | 'realpath';
}

export interface Snapshot {
  accessIssues?: FolderAccessIssue[];
  generatedAt: number;
  windowDays: number;
  projects: Project[];
  /** Every folder the tools work in, for mapping projects. */
  folders: FolderInfo[];
  sessions: Session[];
  /** Sessions without an explicit project, repository or eligible workspace folder. */
  unassigned: string[];
  sources: SourceHealth[];
  durationMs: number;
}

/** Light per-project summary for the sidebar. */
export interface ProjectSummary {
  access?: Project['access'];
  /** Observation times of currently working main threads, used to age a cached view. */
  workingSeenAt?: number[];
  id: string;
  name: string;
  root: string;
  baseBranch: string;
  lastActivityAt: number;
  group?: string;
  def?: string;
  counts: ReturnType<typeof import('./status').projectCounts> & { open: number; live: number; active: number; branches: number; ready: number; signals: number; byTool: Record<string, number> };
}
