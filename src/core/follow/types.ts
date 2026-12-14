// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/**
 * Conversations a project follows outside the coding threads: Slack channels, email, a bug tracker.
 * Each source is read on its own schedule; what needs you shows in the project's Inbox and on Home.
 * Read-only throughout: nothing here sends, posts, reacts or changes anything.
 */

export type SourceKind = 'slack' | 'claude';

export interface FollowSource {
  id: string;
  kind: SourceKind;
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

export interface FollowItem {
  /** `${sourceId}:${id from the source}`. */
  id: string;
  sourceId: string;
  /** Where it lives: "#harbor-dev", "Gmail", "Jira HARBOR". */
  where: string;
  title: string;
  from?: string;
  snippet?: string;
  url?: string;
  /** Latest activity. */
  at: number;
  /** ask: someone is waiting on you (mentioned you, replied after you, asked you). new: nobody has answered. */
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
  running?: boolean;
}

export interface FollowFile {
  version: 1;
  sources: FollowSource[];
  items: FollowItem[];
  /** Item id → when you marked it done; new activity after that brings it back. */
  done: Record<string, number>;
  status: Record<string, SourceStatus>;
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
  slack: { saved: boolean; from?: 'env' | 'keychain' };
  claude: { available: boolean; detail?: string };
  servers: (McpServer & { status?: McpStatus })[];
  /** Claude Code trusts this folder, so it will run the Keychain helper for token servers. */
  trusted: boolean;
}

/** A read-only MCP tool Claude Code can call, found by asking it. */
export interface FoundTool {
  name: string;
  server: string;
  readOnly: boolean;
}
