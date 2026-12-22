// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Branch, Project } from '../../types';
import type { Settings } from '../../settings';
import type { FollowUp, LedgerDoc, Ticket } from '../ledger';
import type { TrackerCreateOptions, TrackerCreateSelection, TrackerEstimateField, TrackerSetupOptions, TrackerTicketCreateInput, TrackerTicketReceipt, TrackerTicketTransport } from './action-types';

/**
 * A tracker is where features and their tickets come from: the ticket ledgers
 * in the repo, Jira, and anything added later (Linear, GitHub Issues, …).
 * Every tracker returns the same shape, so planning, velocity, forecasts and
 * merge order work the same whatever the work is tracked in.
 *
 *   area (docs folder, Jira project or initiative)
 *     └ feature (ledger, epic)
 *         └ ticket (ledger row, story / task / bug)
 *
 * Add one by implementing Tracker and listing it in TRACKERS (./index.ts).
 */

export interface JiraSprint {
  id: string;
  name: string;
  state: 'active' | 'future' | 'closed' | 'unknown';
  goal?: string;
  startAt?: number;
  endAt?: number;
}

export interface TrackerTicket extends Ticket {
  /** Direct Jira updates must follow this immutable numeric ID as well as the display key. */
  jiraIssueId?: string;
  /** Display metadata for sprint memberships selected by Jira JQL. */
  jiraSprints?: JiraSprint[];
  jiraFlagged?: boolean;
  /** Immutable source identity. Matching display keys alone do not join different services. */
  canonicalId?: string;
  /** Parent identity (canonical when available), for a leaf-work counting policy. */
  parentId?: string;
  /** A planning container, retained for context but excluded from ticket throughput and scope. */
  container?: boolean;
  /** Estimates are comparable only inside the same unit, normally a team's configured scale. */
  estimateUnit?: string;
  /** The tracker field selected for this work item, even when its estimate is missing. */
  estimateField?: TrackerEstimateField;
  /** Work can share a forecast only when its observed capacity belongs to this same group. */
  capacityGroup?: string;
  url?: string;
  /** The remote tracker providing a mirrored ledger row's status and dates. */
  statusSource?: string;
  /** Jira's workflow category is independent of Nethos's delivery classification. */
  jiraStatusCategory?: 'new' | 'indeterminate' | 'done';
  doneAt?: number;
  startedAt?: number;
  updatedAt?: number;
  /** A branch whose copy of the ledger is further along than base's. */
  aheadOn?: string;
  assignee?: string;
  /** Story, Task, Bug… when the tracker says. */
  type?: string;
}

export interface TrackerFeature {
  /** Stable across runs: your plan (lane, order, notes) is keyed by it. */
  id: string;
  key: string;
  title: string;
  /** Grouping above features: a docs folder, a Jira project or initiative. */
  area?: string;
  /** Stable grouping identity, kept separate from a display name. */
  areaId?: string;
  /** Multiple memberships are metadata, never duplicated copies of the feature's tickets. */
  groups?: { id: string; label: string }[];
  capacityGroup?: string;
  /** False when a collector hit a limit or could not read all scope/history. */
  dependencyLinksIncomplete?: boolean;
  scopeComplete?: boolean;
  historyComplete?: boolean;
  /** Earliest instant the collector can vouch for its completion history. */
  historyFrom?: number;
  warnings?: string[];
  /** Repo path of the document the feature lives in. */
  doc?: string;
  /** Link to the feature in the tracker. */
  url?: string;
  /** Design docs and other reading that belong with the feature. */
  related?: { title: string; path?: string; url?: string }[];
  tickets: TrackerTicket[];
  /** Review findings and deferrals kept beside the tickets; not part of the plan or its forecast. */
  followUps?: FollowUp[];
  /** False when the tracker records no ticket status, so "todo" only means "not marked". */
  hasStatus: boolean;
  /** Branch the tracker names as where the work happens. */
  branchHint?: string;
  recommended?: string[];
  resume?: LedgerDoc['resume'];
  /** Features (by id) this one depends on, as the tracker records it. */
  dependsOn?: string[];
  /** The tracker still has the feature open, even if no ticket is left. */
  open?: boolean;
  /**
   * Ticket statuses are kept current by people (a tracker), so "In Progress"
   * means someone is on it. Ledger statuses can sit stale, so for those, recent
   * commits decide what is in flight instead.
   */
  liveStatus?: boolean;
  updatedAt?: number;
}

export type TrackerConfig = { enabled: boolean } & Record<string, string | boolean>;

export interface TrackerField {
  key: string;
  label: string;
  placeholder?: string;
  help?: string;
  options?: { value: string; label: string }[];
  advanced?: boolean;
}

export interface TrackerContext {
  /** Only user-initiated scope previews and single-tracker refreshes can use a model. */
  explicit?: boolean;
  gitlab?: import('./gitlab').GitLabSource;
  github?: import('./github').GitHubSource;
  project: Project;
  /** Base branch head, '' when the repo has none. */
  baseSha: string;
  open: Branch[];
  settings: Settings;
  config: TrackerConfig;
  secret?: string;
  /** Per-call warnings avoid sharing mutable report state between concurrent projects. */
  warn?(message: string): void;
  /** Source-level incompleteness, including a partial read that returned no features. */
  scopeIncomplete?(message: string): void;
  /** Return board choices on explicit preview only. */
  previewBoards?(boards: NonNullable<TrackerSetupOptions['boards']>): void;
  ticketTransport?: TrackerTicketTransport;
}

export interface Tracker {
  id: string;
  label: string;
  description: string;
  /** On for a project that has no saved setting. */
  defaultEnabled: boolean;
  fields: TrackerField[];
  /** Set when the tracker needs a token. It is kept in the Keychain under `account(config)`. */
  secret?: { label: string; help: string; env: string[]; account(config: TrackerConfig): string | undefined };
  /** How long a result may be reused. Git-backed trackers cache by blob and return 0. */
  ttlMs: number;
  /** Checks and tidies settings before they are saved; throws a message for the user. */
  validate?(config: TrackerConfig): TrackerConfig;
  collect(ctx: TrackerContext): Promise<TrackerFeature[]>;
  /** A cheap call that proves the settings and token work; resolves to a line for the user. */
  test?(ctx: TrackerContext): Promise<string>;
  /** Read-only setup metadata, independent of Create issues permission. */
  setupOptions?(ctx: TrackerContext, browse?: boolean): Promise<TrackerSetupOptions>;
  /** Explicit window actions only: never called by a collector or background refresh. */
  createOptions?(ctx: TrackerContext, selection: TrackerCreateSelection): Promise<TrackerCreateOptions>;
  createTicket?(ctx: TrackerContext, input: TrackerTicketCreateInput): Promise<TrackerTicketReceipt>;
  readTicket?(ctx: TrackerContext, reference: string): Promise<TrackerTicketReceipt>;
}

/** What the UI shows about each tracker. No secrets. */
export interface TrackerStatus {
  /** Used only to reject actions from an outdated repository picker. */
  connectionVersion?: number;
  gitlab?: Pick<import('./gitlab').GitLabSource, 'via' | 'repo' | 'implicit' | 'choices'>;
  github?: Pick<import('./github').GitHubSource, 'via' | 'repo' | 'choices' | 'shared'>;
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  config: TrackerConfig;
  fields: TrackerField[];
  secret?: { label: string; help: string; saved: boolean; from?: 'env' | 'keychain' };
  features: number;
  tickets: number;
  /** When the data shown was read. A failed attempt preserves the previous read. */
  fetchedAt?: number;
  /** Start of the latest source read, including failed and partial reads. */
  attemptedAt?: number;
  /** Most recent complete scope read for this source configuration and credential. */
  lastCompleteAt?: number;
  error?: string;
  complete?: boolean;
  warnings?: string[];
}
