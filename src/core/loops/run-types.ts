// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** One run freezes the membership the user reviewed. No implicit future recipients. */
export type RunMode = 'observe' | 'assist' | 'auto';
/** The rule slider measures confidence in a written answer. A new decision
 * based on the goal has its own floor, applied independently to each pass. */
export const GOAL_CONFIDENCE = 90;
export interface RunRule { question: string; answer: string; test?: boolean; sourceProject?: string }
export interface SavedRunRule extends RunRule { id: string; project: string; updatedAt: number }
export interface RunDraft {
  scope: 'all' | 'project' | 'selected';
  project?: string;
  ids: string[];
  goal: string;
  mode: RunMode;
  minutes: number;
  reviewer: 'claude' | 'codex';
  /** Older runs and clients must retain their original, literal authority. */
  match?: 'exact' | 'meaning';
  confidence?: 85 | 90 | 95;
  allowGoal?: boolean;
  /** Topics that require a person, even if the goal or an answer rule fits. */
  alwaysAsk?: string[];
  rules: RunRule[];
  test?: { image: string; argv: string[] };
  share: boolean;
  keepAwake?: boolean;
}
export interface RunMember {
  id: string; project: string; projectName: string; title: string; branch: string; tool: string;
  phase: string; identity: string; question?: string;
  /** Current setup snapshot only. Delivery always rechecks the actual thread. */
  hold?: string;
}
export interface RunEvent {
  id: string; at: number; thread?: string; title: string; detail: string;
  kind: 'watch' | 'review' | 'owner' | 'wait' | 'test' | 'send' | 'confirmed' | 'error' | 'end';
  question?: string; answer?: string; evidence?: string; head?: string;
  docker?: 'passed' | 'attention';
  turn?: string; basis?: 'rule' | 'goal' | 'none'; confidence?: number; ruleIndex?: number;
  context?: string; suggestion?: {question:string; answer:string};
  /** A snapshot of this turn, independent of later edits to choices or rules. */
  decision?: {
    assessment?: string;
    reviewer: RunDraft['reviewer']; options: string[]; descriptions?: string[];
    selected?: number; recommended?: number; goalQuote?: string; verification?: string;
    firstConfidence?: number; secondConfidence?: number; previousTurn?: string;
    outcome?: 'pending' | 'verified' | 'held';
  };
  /** Set on read only while the source thread can be verified. */
  resolved?: boolean;
}
export interface RunLog {
  id: string; started: number; until: number; state: 'running' | 'paused' | 'expired';
  awake?: boolean;
  draft: RunDraft; members: RunMember[]; events: RunEvent[]; reviews: number; sends: number;
}
export interface RunStatus { id: string; title: string; at: number; text: string; finished: boolean }
export interface RunView {
  savedRules?: SavedRunRule[];
  candidates: RunMember[]; runs: RunLog[]; sending: boolean; statuses: RunStatus[];
}
export type RunAction =
  | { action: 'start'; draft: RunDraft; identities: string[] }
  | { action: 'save-rule'; id: string; event: string; question:string; answer:string;
      replace?:string; updatedAt?:number; test?:boolean }
  | { action: 'forget-rule'; id: string; updatedAt: number }
  | { action: 'dismiss-suggestion'; id: string; event: string }
  | { action: 'pause'; id: string }
  | { action: 'clean'; id: string };
