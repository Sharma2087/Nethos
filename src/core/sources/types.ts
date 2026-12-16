// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Session, ToolId, Turn } from '../types';
import type { Settings } from '../settings';
import type { ThreadContext } from './threadContext';

export interface SourceContext {
  /** Exact native thread IDs the user chose to keep past the normal date cutoff. */
  retained?: ReadonlySet<string>;
  /** Only sessions updated at or after this time (ms). */
  since: number;
  settings: Settings;
}

export function retainedClause(column: 'id' | 'composerId', ids?: ReadonlySet<string>) {
  if (!ids?.size) return '';
  const values = Array.from(ids).filter(id => /^[a-z0-9_-]{1,128}$/i.test(id));
  return values.length ? ' or ' + column + ' in (' + values.map(id => "'" + id + "'").join(',') + ')' : '';
}

/** A repository a tool knows by name (e.g. a Codex project), used to label projects. */
export interface ProjectHint {
  root: string;
  name: string;
  tool: ToolId;
}

/**
 * What the last collect() saw. The stores these readers open are internal to their tools and can
 * change shape in any release, so each reader counts what it found against what it could read:
 * a format change then shows up as a number, not as threads quietly going missing.
 */
export interface ScanReport {
  /** Entries the store listed in the window: transcript files, or rows. */
  found: number;
  /** Of those, the ones that read as a thread. */
  parsed: number;
  /** What could not be read this scan, in plain words: "live state", "branch", "turn". */
  degraded: string[];
  /** The tool version the store records, where it records one. */
  seenVersion?: string;
  /** A second, documented signal compared with the store: how many sessions it listed and how many it disagreed on. */
  second?: { checked: number; differed: number };
}

/**
 * A plugin that reads one tool's local session store.
 * To support a new tool, implement this and add it to `sources/index.ts`.
 */
export interface SessionSource {
  id: ToolId;
  label: string;
  /** Accent color used by the UI for this tool. */
  color: string;
  /** Cheap check that the tool's data exists on this machine. */
  detect(): Promise<{ ok: boolean; detail: string }>;
  collect(ctx: SourceContext): Promise<Session[]>;
  /** What the last collect() found and could read. */
  report?(): ScanReport | undefined;
  /** Recent conversation text for one session, newest last. Used by detail views and the agent. */
  excerpt?(session: Session, maxChars: number): Promise<string>;
  /** Recent human and assistant messages with their original formatting and role boundaries. */
  messages?(session: Session): Promise<import('../coord/types').ThreadMessage[]>;
  /** Where the conversation stands: mid-turn, or handed back with a reply or question. */
  turn?(session: Session): Promise<Turn | undefined>;
  projectHints?(): Promise<ProjectHint[]>;
  /** How full the thread's context is, what it runs in, and the MCP servers it has: read from the tool's own files. */
  context?(session: Session): Promise<ThreadContext | undefined>;
}
