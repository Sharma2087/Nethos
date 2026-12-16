// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** One run freezes the membership the user reviewed. No implicit future recipients. */
export type RunMode = 'observe' | 'assist' | 'auto';
export interface RunRule { question: string; answer: string; test?: boolean }
export interface RunDraft {
  scope: 'all' | 'project' | 'selected';
  project?: string;
  ids: string[];
  goal: string;
  mode: RunMode;
  minutes: number;
  reviewer: 'claude' | 'codex';
  rules: RunRule[];
  test?: { image: string; argv: string[] };
  share: boolean;
  keepAwake?: boolean;
}
export interface RunMember {
  id: string; project: string; projectName: string; title: string; branch: string; tool: string;
  phase: string; identity: string; question?: string;
}
export interface RunEvent {
  id: string; at: number; thread?: string; title: string; detail: string;
  kind: 'watch' | 'review' | 'owner' | 'wait' | 'test' | 'send' | 'confirmed' | 'error' | 'end';
  question?: string; answer?: string; evidence?: string; head?: string;
}
export interface RunLog {
  id: string; started: number; until: number; state: 'running' | 'paused' | 'expired';
  awake?: boolean;
  draft: RunDraft; members: RunMember[]; events: RunEvent[]; reviews: number; sends: number;
}
export interface RunStatus { id: string; title: string; at: number; text: string; finished: boolean }
export interface RunView {
  candidates: RunMember[]; runs: RunLog[]; sending: boolean; statuses: RunStatus[];
}
export type RunAction =
  | { action: 'start'; draft: RunDraft; identities: string[] }
  | { action: 'pause'; id: string }
  | { action: 'clean'; id: string };
