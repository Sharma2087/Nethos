// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { PROFILE } from './profile';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { CoordSettings } from './coord/types';

export const DATA_DIR = PROFILE.data;

export interface ProjectOverride {
  /** Display name. */
  name?: string;
  /** Branch that other branches are compared against for ahead/behind. */
  baseBranch?: string;
  hidden?: boolean;
}

/**
 * A project you define: a name and the folders it covers, whatever tool works in them. It takes
 * every thread in those folders, and the repositories there with their worktrees and clones.
 */
export interface ProjectDef {
  id: string;
  name: string;
  folders: string[];
}

/** Tidy what the editor sends: named, absolute folders, and no folder in two projects (the earlier one keeps it). */
export function cleanProjectDefs(raw: unknown): ProjectDef[] {
  const seen = new Set<string>();
  const out: ProjectDef[] = [];
  for (const d of Array.isArray(raw) ? raw : []) {
    const name = String(d?.name ?? '').trim();
    if (!name) continue;
    const id = String(d?.id ?? '').trim() || Math.random().toString(36).slice(2, 10);
    const folders = (Array.isArray(d?.folders) ? d.folders : [])
      .map((f: unknown) => String(f).trim().replace(/\/+$/, ''))
      .filter((f: string) => path.isAbsolute(f) && !seen.has(f));
    folders.forEach((f: string) => seen.add(f));
    out.push({ id, name, folders: [...new Set<string>(folders)] });
  }
  return out;
}

export interface Settings {
  /** Sessions older than this are ignored. */
  windowDays: number;
  /** Seconds between background refreshes (0 = manual only). */
  refreshSeconds: number;
  /** Extra repositories to always show, even with no sessions. */
  pinnedRepos: string[];
  /** Keyed by project id (the repo's common git dir). */
  projects: Record<string, ProjectOverride>;
  /** Your projects, in the order the sidebar shows them. */
  myProjects: ProjectDef[];
  sources: {
    claude: boolean;
    codex: boolean;
    cursor: boolean;
    /**
     * Also ask Claude Code itself which sessions are running (`claude agents --json`, the list Anthropic
     * documents for scripts) and prefer its word where it differs from the session files. Off by default:
     * it runs the Claude CLI every half minute.
     */
    claudeAgents?: boolean;
  };
  agent: {
    provider: string;
    /** Model hint passed to the provider; blank uses the provider default. */
    model: string;
    /** Reasoning effort for Deep answers and drafts; blank uses the provider default. */
    effort: string;
    claudePath: string;
    codexPath: string;
    anthropicModel: string;
    anthropicEffort: 'low' | 'medium' | 'high';
    /** The model for Nethos's own quick work: quick answers and finding tools. An alias (haiku, sonnet) or a full name. */
    quickModel: string;
    /** The model for Inbox checks through Claude Code; blank uses Claude Code's default. */
    checkModel: string;
  };
  drift: {
    behindBaseWarn: number;
    staleDirtyDays: number;
  };
  coord: CoordSettings;
  memory: {
    /** Apply the memory rules once a day (see hygiene.ts). */
    autoTidy: boolean;
  };
  work: {
    /** Regex for ticket-ledger files in the repo (Markdown tables of tickets). */
    ledgerPattern: string;
    /** A branch with unmerged work and nothing happening for this long is stalled. */
    stalledDays: number;
    /** A clean branch with commits and no session for this long is ready to merge. */
    readyIdleHours: number;
  };
}

export const DEFAULT_SETTINGS: Settings = {
  windowDays: 30,
  refreshSeconds: 90,
  pinnedRepos: [],
  projects: {},
  myProjects: [],
  sources: { claude: true, codex: true, cursor: true },
  agent: {
    provider: 'claude-cli',
    model: '',
    effort: '',
    claudePath: '',
    codexPath: '',
    anthropicModel: 'claude-opus-5-5',
    anthropicEffort: 'low',
    quickModel: 'haiku',
    checkModel: '',
  },
  drift: { behindBaseWarn: 40, staleDirtyDays: 3 },
  work: { ledgerPattern: '(JIRA_BREAKDOWN|BACKLOG|TICKETS)[^/]*\\.md$', stalledDays: 5, readyIdleHours: 2 },
  coord: { lookbackDays: 3, autoDraft: false, draftsPerHour: 10, send: false },
  memory: { autoTidy: true },
};

const SETTINGS_FILE = () => path.join(DATA_DIR, 'settings.json');

export function ensureDataDir(): void {
  for (const sub of ['', 'memory', 'memory/projects', 'ledger', 'plans', 'coord']) mkdirSync(path.join(DATA_DIR, sub), { recursive: true });
}

export function loadSettings(): Settings {
  ensureDataDir();
  if (!existsSync(SETTINGS_FILE())) return structuredClone(DEFAULT_SETTINGS);
  try {
    const raw = JSON.parse(readFileSync(SETTINGS_FILE(), 'utf8'));
    return {
      ...DEFAULT_SETTINGS,
      ...raw,
      sources: { ...DEFAULT_SETTINGS.sources, ...raw.sources },
      agent: { ...DEFAULT_SETTINGS.agent, ...raw.agent },
      drift: { ...DEFAULT_SETTINGS.drift, ...raw.drift },
      work: { ...DEFAULT_SETTINGS.work, ...raw.work },
      coord: { ...DEFAULT_SETTINGS.coord, ...raw.coord },
      memory: { ...DEFAULT_SETTINGS.memory, ...raw.memory },
      projects: raw.projects ?? {},
      myProjects: raw.myProjects ?? [],
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(s: Settings): void {
  ensureDataDir();
  writeFileSync(SETTINGS_FILE(), JSON.stringify(s, null, 2) + '\n');
}
