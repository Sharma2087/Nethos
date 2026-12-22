// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/**
 * Conversations a project follows outside the coding threads: Slack channels, email, a bug tracker.
 * Each source is read on its own schedule; what needs you shows in the project's Inbox and on Home.
 * Reads never write. A Jira issue change requires a separate, confirmed action.
 */

export type SourceKind = 'slack' | 'claude' | 'codex';
export type MailRules = Partial<Record<'from' | 'recipient' | 'subject' | 'body' | 'opening', string>>;
export type JiraChoice = { id: string; name: string; state?: string };
export type JiraScope = {
  service: 'jira'; site: string; key: string; currentSprint?: boolean;
  sprints?: JiraChoice[]; epics?: JiraChoice[]; allDates?: boolean;
};
export type JiraOptions = { sprints: JiraChoice[]; epics: JiraChoice[]; notes: string[] };
export type JiraIssue = {
  sprint?: JiraChoice | null;
  epic?: JiraChoice;
  /** Absent means unavailable. Only null is an explicitly empty estimate. */
  points?: number | null;
  pointsId?: string;
  unassigned?: boolean;
  assignee?: string;
};
export type JiraChange = { action: 'points'; points: number } | { action: 'assign' };
export type JiraAccess = { points: boolean; assign: boolean };
export type ConnectedScope =
  | { service: 'slack'; channel: string; name?: string; workspace?:string }
  | { service: 'gmail'; rules: MailRules }
  | JiraScope;
export type ReadBinding = { scope: ConnectedScope; fingerprints: Record<string, string>; account?: string };
export interface ReadCatalog {
  /** False while some host connections are still starting; retry before treating absence as final. */
  complete?: boolean;
  services: string[];
  /** Generic Codex reads can be saved in Tools hub, separately from typed Inbox views. */
  hubServices?: import('../tools-discovery').DetectedService[];
  channelSearch: boolean;
  workspaceSearch?:boolean;
  message?: string;
}
export interface ReadPreview { sprints?:JiraChoice[]; key: string; examples: FollowItem[]; count: number; summary: string; coverage?: string; sourceId: string }


export interface FollowSource {
  id: string;
  kind: SourceKind;
  binding?: ReadBinding;
  manual?: boolean;
  /** An explicitly configured shared email read, including custom mail tool names. */
  purpose?: 'email';
  /** Shown on items and in the list, e.g. "#harbor-dev" or "Billing email". */
  label: string;
  enabled: boolean;
  /** Minutes between checks. */
  everyMin: number;
  /** How far back a check looks, in days. */
  lookbackDays: number;
  /** Slack: channel names (#name) or IDs. */
  channels?: string[];
  /** Slack: `mentions` reads threads that mention you anywhere in the workspace instead of channels. */
  slackMode?: 'channels' | 'mentions';
  /** Through Claude Code: what to look for, in plain words ("emails from acme.com about billing"). */
  watch?: string;
  /** Through Claude Code: the exact MCP tools it may call, all read-only. */
  tools?: string[];
}

export type ReaderPart = { from?:string; at?:number; text:string };
export type ReaderDetail = { parts:ReaderPart[]; note?:string; evidence?:string };
export type InboxSuggestions = { provider:string; key:string; auto:boolean; briefAvailable:boolean };
export type ItemRef = { id:string; at:number };
export type InboxRequest = { action:'summary'|'draft'; items:ItemRef[]; providerKey:string; automatic?:boolean; includeBrief?:boolean; evidence?:string };
export type InboxAnswer = { text:string; provider:string };

export interface FollowItem {
  jira?: JiraIssue;
  /** Exact Gmail message selected by the saved rules, distinct from its conversation ID. */
  messageId?:string;
  /** `${sourceId}:${id from the source}`. */
  id: string;
  sourceId: string;
  /** Where it lives: "#harbor-dev", "Gmail", "Jira HARBOR". */
  where: string;
  title: string;
  from?: string;
  snippet?: string;
  url?: string;
  /** The Slack provider gave a reply time but only the original post text. */
  newerReply?: boolean;
  /** Latest activity. */
  at: number;
  /** ask: someone is waiting on you (mentioned you, replied after you, asked you). new: recent activity without a confirmed request. */
  kind: 'ask' | 'new';
  why?: string;
}

export interface SourceStatus {
  checkedAt?: number;
  /** Last successful read, retained when a later attempt fails. */
  lastSuccessAt?: number;
  /** Saved settings changed; cached results remain until a successful refresh. */
  refreshNeeded?: boolean;
  error?: string;
  found?: number;
  coverage?: string;
  running?: boolean;
}

export interface FollowFile {
  version: 1;
  sources: FollowSource[];
  items: FollowItem[];
  /** Item id → last activity when dismissed; new activity after that brings it back. */
  done: Record<string, number>;
  muted?: string[];
  pins?: string[];
  tracked?: string[];
  defaultSlack?: string;
  status: Record<string, SourceStatus>;
  autoDraftKey?: string;
  /** Tools the last "find tools" turned up; the ones that write are denied on every check. */
  found?: FoundTool[];
  /** MCP servers connected from Nethos (added to Claude Code in local scope). No secrets. */
  servers?: (McpServer & { status?: McpStatus })[];
  /** Words that mean this project (a customer, a channel, a codename): messages read for everything that use one show here too. */
  keywords?: string[];
}

/** An MCP server added to Claude Code for one project. Its secret, if any, is in the Keychain. */
export interface McpServer {
  name: string;
  /** http: a web address; stdio: a command on this Mac. */
  transport: 'http' | 'stdio';
  url?: string;
  command?: string;
  args?: string[];
  /** oauth: Claude Code signs in through the browser. token: a header (http) or env variable (stdio) from the Keychain. */
  auth: 'oauth' | 'token' | 'none';
  header?: string;
  scheme?: string;
  envVar?: string;
  /** Browser sign-in for servers that need a registered app (Slack): its client id and callback port. */
  clientId?: string;
  callbackPort?: number;
  addedAt: number;
}

export interface McpStatus {
  state: 'connected' | 'needs-sign-in' | 'pending' | 'failed' | 'signing-in';
  detail?: string;
  checkedAt: number;
}

export interface FollowView {
  /** Prefill for a new view only. Existing views retain their verified binding. */
  sourceDefaults?: Record<string, SourceDefault>;
  suggestions?: InboxSuggestions;
  sources: (FollowSource & { status: SourceStatus })[];
  /** Open items, newest first. */
  items: FollowItem[];
  /**
   * Open items read for everything (Slack mentions, mail) that are about this project, with the
   * words that matched. Empty for the everywhere view itself.
   */
  related: (FollowItem & { match: string })[];
  /** Words you added for this project, and the ones taken from its name and plan. */
  keywords: string[];
  terms: string[];
  /** Whether anything is followed for everything, so a project with nothing related can say why. */
  everywhere: number;
  /** Shared sources are configured once; only their matching items appear in this project. */
  sharedSources?: (FollowSource & { status: SourceStatus })[];
  /** Exact deterministic rules used for the project's shared-message routing. */
  matchRules?: { kind: 'name' | 'ticket' | 'phrase' | 'keyword'; value: string }[];
  done: number;
  hidden?: (FollowItem & { muted: boolean })[];
  muted?: string[];
  pins?: string[];
  tracked?: string[];
  defaultSlack?: string;
  slack: { saved: boolean; from?: 'env' | 'keychain' };
  claude: { available: boolean; detail?: string };
  servers: (McpServer & { status?: McpStatus })[];
  /** Claude Code trusts this folder, so it will run the Keychain helper for token servers. */
  trusted: boolean;
}

export interface SourceDefault {
  kind?: SourceKind;
  tools?: string[];
  scope?: ConnectedScope;
  tracker?: 'codex' | 'direct';
  ambiguous?: boolean;
}

/** A read-only MCP tool Claude Code can call, found by asking it. */
export interface FoundTool {
  name: string;
  server: string;
  readOnly: boolean;
}
