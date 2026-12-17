// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { EstimateScale } from '../estimate-coverage';

/** Browser-safe contracts for explicit tracker operations. Never include credentials. */
export class TrackerCreateUnconfirmedError extends Error {
  readonly code = 'TRACKER_CREATE_UNCONFIRMED';
  readonly status = 409;
  readonly attempted = true;
  constructor(message: string) { super(message); this.name = 'TrackerCreateUnconfirmedError'; }
}
/** A transport may throw this only when it can prove it did not invoke a mutation. */
export class TrackerCreateNotSentError extends Error {
  readonly code = 'TRACKER_CREATE_NOT_SENT';
  readonly status = 400;
  readonly attempted = false;
  constructor(message: string) { super(message); this.name = 'TrackerCreateNotSentError'; }
}
export interface TrackerDiagnostic { code: string; message: string }
export interface TrackerEstimateField { id: string; label: string; unit?: 'points' | 'other' }
export interface ScopeCheck {
  done?: number;
  remaining?: number;
  dropped: number;
  estimated: number;
  estimable: number;
  scales: EstimateScale[];
}
export interface TrackerScopePreview {
  boards?: ScopeOption[];
  sprintNames?: string[];
  provider: string;
  complete: boolean;
  historyComplete: boolean;
  features: number;
  tickets: number;
  checked?: ScopeCheck;
  sample: {
    id: string; key: string; title: string; area?: string; doc?: string; related?: string[]; tickets: number;
    checked: ScopeCheck;
    examples: { key: string; title: string; state: string; estimate?: number }[];
  }[];
  diagnostics: TrackerDiagnostic[];
}
export interface ScopeOption { id: string; label: string; parent?: string }
export interface TrackerFocus {
  features?: ScopeOption[];
  periods?: ScopeOption[];
  issues?: ScopeOption[];
  files?: ScopeOption[];
}
export interface TrackerSetupOptions {
  boards?: ScopeOption[];
  jiraDirectory?: { sites: string[]; site?: string; connector: string; inboxProject?: string | null };
  /** Requested separately, after choosing the project or team. */
  focus?: TrackerFocus;
  projects: { id: string; key?: string; label: string }[];
  teams: { id: string; key: string; label: string }[];
  initiatives?: { id: string; label: string }[];
  /** Visible Jira story-point and numeric custom fields. Applicability is verified from counted work. */
  estimateFields?: TrackerEstimateField[];
  versionsByProject: Record<string, { id: string; label: string }[]>;
  complete: boolean;
  diagnostics: TrackerDiagnostic[];
  /** Verified from the canonical Jira Cloud site, never supplied as a destination. */
  cloudId?: string;
}
export interface TrackerTicketCreateInput {
  externalProject: string;
  externalTeam?: string;
  title: string;
  description?: string;
  issueType?: string;
  parent?: string;
  /** Jira fixVersion ID, or Linear project milestone UUID (not a Linear Release). */
  releaseVersion?: string;
}
export interface TrackerCreateSelection { externalProject?: string; externalTeam?: string }
export interface TrackerCreateOptions {
  provider: string;
  complete: boolean;
  mcpSaved?: boolean;
  projects: { id: string; key?: string; label: string }[];
  teams: { id: string; key: string; label: string }[];
  issueTypes: { id: string; label: string; subtask?: boolean }[];
  releases: { id: string; label: string; kind: 'version' | 'milestone' }[];
  diagnostics: TrackerDiagnostic[];
}
export interface TrackerTicketReceipt {
  provider: 'jira' | 'linear';
  id: string;
  key: string;
  title: string;
  url: string;
  verified: boolean;
  verificationError?: string;
  status?: string;
  updatedAt?: number;
  externalProject?: string;
  externalTeam?: string;
  parent?: string;
  releaseVersion?: string;
}
/** Only validated operation payloads cross this boundary; a transport cannot select an endpoint. */
export interface TrackerTicketTransport {
  createJira?(input: { fields: Record<string, unknown>; typeName: string }): Promise<{ id: string; key: string }>;
  createLinear?(input: { teamId: string; projectId: string; title: string; description?: string; parentId?: string; projectMilestoneId?: string }): Promise<{ id: string; identifier: string; url?: string }>;
  readJira?(reference: string): Promise<{ id?: string; key: string; fields: Record<string, any> }>;
  readLinear?(reference: string): Promise<{ id: string; identifier: string; title: string; url: string; updatedAt?: string; state?: { name: string }; team: { id: string; key: string }; project?: { id: string; name: string } | null; parent?: { id?: string; identifier?: string } | null; projectMilestone?: { id: string } | null }>;
}

export function cleanTicketCreateInput(raw: TrackerTicketCreateInput): TrackerTicketCreateInput {
  if (!raw || typeof raw !== 'object') throw new Error('Provide the ticket details.');
  const string = (key: keyof TrackerTicketCreateInput, max: number, required = false) => {
    const value = raw[key];
    if (value !== undefined && typeof value !== 'string') throw new Error(`${key} must be text.`);
    const text = String(value ?? '').trim();
    if ((required && !text) || text.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new Error(`Check ${key}; it is missing, too long or contains unsupported characters.`);
    return text;
  };
  const title = string('title', 255, true);
  if (/[\r\n]/.test(title)) throw new Error('Keep the title on one line.');
  return { externalProject: string('externalProject', 200, true), externalTeam: string('externalTeam', 200) || undefined, title, description: string('description', 20_000) || undefined, issueType: string('issueType', 100) || undefined, parent: string('parent', 200) || undefined, releaseVersion: string('releaseVersion', 200) || undefined };
}
