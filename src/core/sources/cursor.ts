// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../product-env';
import { countUnknown } from './unknown-records';
import type { ThreadMessage } from '../coord/types';
import { existsSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import { cursorThreadContext } from './threadContext';
import type { Session, Turn } from '../types';
import type { ScanReport, SessionSource, SourceContext } from './types';
import { retainedClause } from './types';
import { HOME, MINUTE, clip, clipEnds, clipText, parseJsonLines, readHeadTail, sqliteJson } from '../util';
import { cleanPrompt, takeLast } from './claude';

/** Tests point these at hand-written fixtures. */
const GLOBAL_DB = productEnv('CURSOR_DB') || path.join(HOME, 'Library', 'Application Support', 'Cursor', 'User', 'globalStorage', 'state.vscdb');
const AGENT_PROJECTS = productEnv('CURSOR_PROJECTS') || path.join(HOME, '.cursor', 'projects');
let lastReport: ScanReport | undefined;

interface HeaderRow {
  id: string;
  createdAt: number;
  updatedAt: number;
  isSubagent: number;
  name: string | null;
  subtitle: string | null;
  fsPath: string | null;
  repos: string | null;
  added: number | null;
  removed: number | null;
  files: number | null;
  unfinishedRunAt: number | null;
  parent: string | null;
  subType: string | null;
  mode: string | null;
  blocking: number | null;
  plan: number | null;
  contextPercent: number | null;
}

/**
 * Cursor's global state.vscdb can be 100+ GB, so only touch the small, indexed
 * `composerHeaders` table and pull fields out with json_extract.
 */
const HEADERS_SQL = (since: number, retained?: ReadonlySet<string>) => `
  select composerId as id, createdAt, lastUpdatedAt as updatedAt, isSubagent,
    json_extract(value,'$.name') as name,
    substr(json_extract(value,'$.subtitle'),1,300) as subtitle,
    json_extract(value,'$.workspaceIdentifier.uri.fsPath') as fsPath,
    json_extract(value,'$.trackedGitRepos') as repos,
    json_extract(value,'$.totalLinesAdded') as added,
    json_extract(value,'$.totalLinesRemoved') as removed,
    json_extract(value,'$.filesChangedCount') as files,
    json_extract(value,'$.unfinishedRunAt') as unfinishedRunAt,
    json_extract(value,'$.subagentInfo.parentComposerId') as parent,
    subagentTypeName as subType,
    json_extract(value,'$.unifiedMode') as mode,
    json_extract(value,'$.hasBlockingPendingActions') as blocking,
    json_extract(value,'$.hasPendingPlan') as plan,
    json_extract(value,'$.contextUsagePercent') as contextPercent
  from composerHeaders
  where isArchived = 0 and (lastUpdatedAt >= ${since}${retainedClause('composerId', retained)})
    and coalesce(json_extract(value,'$.isDraft'), 0) = 0`;

function pickBranch(reposJson: string | null): { repo?: string; branch?: string } {
  if (!reposJson) return {};
  try {
    const repos = JSON.parse(reposJson) as { repoPath: string; branches?: { branchName: string; lastInteractionAt?: number }[] }[];
    let best: { repo?: string; branch?: string; at: number } = { at: -1, repo: repos[0]?.repoPath };
    for (const r of repos) {
      for (const b of r.branches ?? []) {
        const at = b.lastInteractionAt ?? 0;
        if (at > best.at) best = { repo: r.repoPath, branch: b.branchName, at };
      }
    }
    return { repo: best.repo, branch: best.branch };
  } catch {
    return {};
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Cursor stamps each prompt like "Monday, Nov 2, 2026, 7:52 PM (UTC-8)". */
export function cursorStamp(text: string): number | undefined {
  const m = text.match(/(\w{3})\w*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}) ?(AM|PM) \(UTC([+-]\d{1,2})(?::(\d{2}))?\)/);
  const mon = m ? MONTHS.indexOf(m[1]) : -1;
  if (!m || mon < 0) return;
  const h = (Number(m[4]) % 12) + (m[6] === 'PM' ? 12 : 0);
  const off = Number(m[7]) * 60 + Math.sign(Number(m[7]) || 1) * Number(m[8] ?? 0);
  return Date.UTC(Number(m[3]), mon, Number(m[2]), h, Number(m[5])) - off * MINUTE;
}

function cursorText(r: Record<string, unknown>): string {
  const content = (r.message as { content?: { type?: string; text?: string }[] } | undefined)?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('\n');
}

/** Where a Cursor chat stands: its transcript marks the end of every turn with `turn_ended`. */
export function cursorTurn(recs: Record<string, unknown>[], updatedAt: number): Turn {
  const turn: Turn = { open: false };
  const unknown = countUnknown('cursor', recs);
  if (unknown) turn.unknown = unknown;
  if (!recs.length || unknown?.total === recs.length) turn.unreadable = true;
  let reply: string | undefined;
  let open = false;
  for (const r of recs) {
    if (r.type === 'turn_ended') {
      open = false;
      continue;
    }
    const raw = cursorText(r);
    if (r.role === 'user') {
      // What you typed is wrapped in <user_query>; other user-role text is Cursor's own (subagent briefs).
      const query = raw.match(/<user_query>([\s\S]*?)<\/user_query>/)?.[1];
      const text = query && cleanPrompt(query);
      if (!text) continue;
      if (reply) turn.prior = { reply };
      turn.lastAsk = clipText(text, 3000);
      turn.lastAskAt = cursorStamp(raw);
      reply = undefined;
      open = true;
    } else if (r.role === 'assistant') {
      if (raw.trim()) reply = raw.trim();
      open = true;
    }
  }
  turn.open = open;
  turn.reply = clipEnds(reply, 8000);
  if (!open) turn.endedAt = updatedAt;
  return turn;
}

/** Agent transcripts live under ~/.cursor/projects/<slug>/agent-transcripts/<id>/<id>.jsonl. */
const transcripts = new Map<string, string>();

async function findTranscript(id: string): Promise<string | undefined> {
  const known = transcripts.get(id);
  if (known && existsSync(known)) return known;
  let slugs: string[];
  try {
    slugs = await fsp.readdir(AGENT_PROJECTS);
  } catch {
    return;
  }
  for (const s of slugs) {
    const f = path.join(AGENT_PROJECTS, s, 'agent-transcripts', id, `${id}.jsonl`);
    if (existsSync(f)) {
      transcripts.set(id, f);
      return f;
    }
  }
}

async function readMessages(session: Session): Promise<ThreadMessage[]> {
  const file = session.transcriptPath || (await findTranscript(session.nativeId));
  if (!file) return [];
  const { head, tail } = await readHeadTail(file, 0, 1024 * 1024);
  const messages: ThreadMessage[] = [];
  for (const r of parseJsonLines(tail || head)) {
    const content = (r.message as { content?: { type?: string; text?: string }[] } | undefined)?.content;
    if ((r.role !== 'user' && r.role !== 'assistant') || !Array.isArray(content)) continue;
    const text = content
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('\n');
    const t = r.role === 'assistant' ? text.trim() : cleanPrompt(text.replace(/<timestamp>[\s\S]*?<\/timestamp>/g, ''));
    if (t) messages.push({ who: r.role === 'user' ? 'you' : 'thread', text: t });
  }
  return messages;
}

export const cursorSource: SessionSource = {
  id: 'cursor',
  label: 'Cursor',
  color: '#6b8afd',

  async detect() {
    return existsSync(GLOBAL_DB)
      ? { ok: true, detail: 'Cursor globalStorage/state.vscdb' }
      : { ok: false, detail: 'Cursor state database not found' };
  },

  async collect(ctx: SourceContext) {
    lastReport = undefined;
    const rows = await sqliteJson<HeaderRow>(GLOBAL_DB, HEADERS_SQL(ctx.since, ctx.retained), 30_000);
    const now = Date.now();
    const out: Session[] = [];
    for (const r of rows) {
      const { repo, branch } = pickBranch(r.repos);
      const cwd = r.fsPath || repo;
      if (!cwd || typeof r.id !== 'string' || !Number.isFinite(Number(r.updatedAt))) continue;
      const running = !!r.unfinishedRunAt && now - r.updatedAt < 2 * 60 * MINUTE;
      out.push({
        id: `cursor:${r.id}`,
        tool: 'cursor',
        nativeId: r.id,
        kind: r.isSubagent ? 'subagent' : 'main',
        parentId: r.parent ? `cursor:${r.parent}` : undefined,
        title: clip(r.name || (r.subType ? `${r.subType} subagent` : '') || r.subtitle || 'Untitled chat', 140)!,
        cwd,
        reportedBranch: branch,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        live: running || now - r.updatedAt < 15 * MINUTE,
        busy: running,
        waiting: r.blocking ? 'an approval in Cursor' : r.plan ? 'a plan to accept' : undefined,
        note: clip(r.subtitle ?? undefined, 300),
        stats: { linesAdded: r.added ?? undefined, linesRemoved: r.removed ?? undefined, filesChanged: r.files ?? undefined },
        meta: { unfinishedRun: !!r.unfinishedRunAt, mode: r.mode ?? undefined, contextPercent: typeof r.contextPercent === 'number' ? r.contextPercent : undefined },
      });
    }
    const degraded: string[] = [];
    if (out.length >= 5 && !out.some((s) => s.reportedBranch)) degraded.push('branch');
    // Without the transcripts folder a chat's turn (asked, finished) cannot be read.
    if (!existsSync(AGENT_PROJECTS)) degraded.push('turn');
    lastReport = { found: rows.length, parsed: out.length, degraded };
    return out;
  },

  report: () => lastReport,

  context: async (session) => cursorThreadContext(session),

  async turn(session) {
    const file = session.transcriptPath || (await findTranscript(session.nativeId));
    if (!file) return;
    session.transcriptPath = file;
    const { head, tail } = await readHeadTail(file, 0, 768 * 1024);
    return cursorTurn(parseJsonLines(tail || head), session.updatedAt);
  },

  messages: readMessages,
  async excerpt(session, maxChars) {
    const messages = await readMessages(session);
    return takeLast(messages.map(message => `${message.who === 'you' ? 'USER' : 'CURSOR'}: ${clip(cleanPrompt(message.text), 600)}`), maxChars);
  },
};
