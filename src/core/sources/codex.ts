// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../product-env';
import { countUnknown } from './unknown-records';
import type { ThreadMessage } from '../coord/types';
import { existsSync, promises as fsp } from 'node:fs';
import path from 'node:path';
import { codexThreadContext } from './threadContext';
import type { Session, SessionKind, Turn } from '../types';
import type { ProjectHint, ScanReport, SessionSource, SourceContext } from './types';
import { retainedClause } from './types';
import { HOME, clip, clipEnds, clipText, parseJsonLines, readHeadTail, sqliteJson } from '../util';
import { cleanPrompt, takeLast } from './claude';

/** Tests point this at a folder of hand-written fixtures. */
const ROOT = productEnv('CODEX_HOME') || path.join(HOME, '.codex');
const LOCKS = path.join(ROOT, 'thread-writer-locks');
let lastReport: ScanReport | undefined;

/** Codex keeps a numbered state DB (state_5.sqlite today); pick the newest. */
async function stateDb(): Promise<string | undefined> {
  try {
    const names = (await fsp.readdir(ROOT)).filter((n) => /^state_\d+\.sqlite$/.test(n));
    names.sort((a, b) => Number(b.match(/\d+/)![0]) - Number(a.match(/\d+/)![0]));
    return names[0] ? path.join(ROOT, names[0]) : undefined;
  } catch {
    return undefined;
  }
}

interface ThreadRow {
  id: string;
  rollout_path: string;
  cwd: string;
  title: string;
  name: string | null;
  git_branch: string | null;
  created_ms: number;
  updated_ms: number;
  source: string;
  thread_source: string | null;
  originator: string | null;
  first_msg: string;
  model: string | null;
  reasoning_effort?: string | null;
  tokens_used: number;
  nickname: string | null;
  attached_parent: string | null;
  cli_version?: string | null;
}

function kindOf(r: ThreadRow): { kind: SessionKind; parentId?: string } {
  let parent: string | undefined;
  try {
    const src = JSON.parse(r.source);
    parent = src?.subagent?.thread_spawn?.parent_thread_id;
  } catch {
    /* plain string like "vscode" or "exec" */
  }
  parent = parent || r.attached_parent || undefined;
  const ts = r.thread_source ?? '';
  if (ts === 'guardian_review') return { kind: 'review', parentId: parent };
  if (ts === 'subagent' || ts === 'agent_created_thread' || parent) return { kind: 'subagent', parentId: parent };
  if (r.originator === 'codex_exec' || r.source === 'exec') return { kind: 'automation' };
  return { kind: 'main' };
}

/** Context Codex injects as user messages; not something you typed. */
const INJECTED = /^\s*(# AGENTS\.md|<environment_context>|<user_instructions>|<permissions|<turn_aborted>|<collaboration_mode>|<subagent_notification>|Continue working toward the active thread goal\. Use the current goal_objective context\b)/;

function questionReplies(raw: string): { question: string; answer: string }[] | undefined {
  const m = raw.match(/<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>/);
  if (!m) return;
  try {
    const list = JSON.parse(m[1]) as { question?: string; answer?: string }[];
    const out = list.filter((x) => x.question && x.answer).map((x) => ({ question: x.question!, answer: x.answer! }));
    return out.length ? out : undefined;
  } catch {
    return;
  }
}

type Payload = { type?: string; role?: string; name?: string; call_id?: string; last_agent_message?: string; content?: { type?: string; text?: string }[] };

/**
 * Where a Codex thread stands. Codex marks each turn with task_started and
 * task_complete (or turn_aborted); task_complete carries the final message.
 */
export function codexTurn(recs: Record<string, unknown>[]): Turn {
  const turn: Turn = { open: false };
  const unknown = countUnknown('codex', recs);
  if (unknown) turn.unknown = unknown;
  if (!recs.length || unknown?.total === recs.length) turn.unreadable = true;
  const pending = new Map<string, { tool: string; since?: number }>();
  let reply: string | undefined;
  let replyAt: number | undefined;
  let open = false;
  for (const r of recs) {
    const at = typeof r.timestamp === 'string' ? Date.parse(r.timestamp) || undefined : undefined;
    const p = (r.payload ?? {}) as Payload;
    if (r.type === 'event_msg') {
      if (p.type === 'task_started') { open = true; turn.startedAt = at; delete turn.interrupted; }
      else if (p.type === 'task_complete' || p.type === 'turn_aborted') {
        open = false;
        replyAt = at;
        if (p.type === 'turn_aborted') turn.interrupted = true;
        if (p.last_agent_message?.trim()) reply = p.last_agent_message.trim();
        pending.clear();
      }
    } else if (r.type === 'response_item') {
      if (p.type === 'message' && Array.isArray(p.content)) {
        const raw = p.content
          .filter((b) => b.type === 'input_text' || b.type === 'output_text')
          .map((b) => b.text ?? '')
          .join('\n');
        if (p.role === 'user') {
          if (INJECTED.test(raw)) continue;
          // Answers to Codex's own question form come back as JSON: [{question, answer}].
          const answers = questionReplies(raw);
          const text = answers ? answers.map((a) => a.answer).join('\n') : cleanPrompt(raw);
          if (!text) continue;
          if (answers) turn.prior = { reply: answers.map((a) => a.question).join('\n'), question: { text: answers.map((a) => a.question).join('\n'), options: [] }, at: replyAt };
          else if (reply) turn.prior = { reply, at: replyAt };
          turn.lastAsk = clipText(text, 3000);
          if (!open) { turn.startedAt = at; delete turn.interrupted; }
          turn.lastAskAt = at;
          reply = replyAt = undefined;
          pending.clear();
          open = true;
        } else if (p.role === 'assistant' && raw.trim()) {
          reply = raw.trim();
          replyAt = at;
        }
      } else if (p.call_id && /_call$/.test(p.type ?? '')) {
        pending.set(p.call_id, { tool: p.name ?? p.type!, since: at });
      } else if (p.call_id && /_output$/.test(p.type ?? '')) {
        pending.delete(p.call_id);
      }
    }
  }
  turn.open = open;
  turn.reply = clipEnds(reply, 8000);
  if (!open) turn.endedAt = replyAt;
  const last = [...pending.values()].pop();
  if (open && last) turn.pending = last;
  return turn;
}

async function readMessages(session: Session): Promise<ThreadMessage[]> {
  const file = session.transcriptPath;
  if (!file || !existsSync(file)) return [];
  const { tail } = await readHeadTail(file, 0, 1536 * 1024);
  const messages: ThreadMessage[] = [];
  for (const r of parseJsonLines(tail)) {
    const p = r.payload as Payload | undefined;
    if (r.type === 'event_msg' && p?.type === 'task_complete' && typeof p.last_agent_message === 'string') {
      const final = p.last_agent_message.trim();
      const last = messages.at(-1);
      if (final && (last?.who !== 'thread' || last.text !== final)) messages.push({ who: 'thread', text: final });
      continue;
    }
    if (r.type !== 'response_item' || p?.type !== 'message' || (p.role !== 'user' && p.role !== 'assistant') || !Array.isArray(p.content)) continue;
    const text = p.content
      .filter((b) => b.type === 'input_text' || b.type === 'output_text')
      .map((b) => b.text ?? '')
      .join('\n');
    if (p.role === 'user' && INJECTED.test(text)) continue;
    const answers = p.role === 'user' ? questionReplies(text) : undefined;
    const t = answers ? answers.map(answer => answer.answer).join('\n') : p.role === 'user' ? cleanPrompt(text) : text.trim();
    if (!t) continue;
    const at = p.role === 'user' && typeof r.timestamp === 'string' && Date.parse(r.timestamp);
    messages.push({ who: p.role === 'user' ? 'you' : 'thread', text: t, ...(at && { at }) });
  }
  return messages;
}

export const codexSource: SessionSource = {
  id: 'codex',
  label: 'Codex',
  color: '#10a37f',

  async detect() {
    const db = await stateDb();
    return db ? { ok: true, detail: `~/.codex/${path.basename(db)}` } : { ok: false, detail: 'No Codex state database found' };
  },

  async collect(ctx: SourceContext) {
    const db = await stateDb();
    lastReport = undefined;
    if (!db) return [];
    const sinceSec = Math.floor(ctx.since / 1000);
    // Older Codex databases have no effort column; asking for it there would fail the whole read.
    const cols = await sqliteJson<{ name: string }>(db, 'pragma table_info(threads)').catch(() => []);
    const hasEffort = cols.some((c) => c.name === 'reasoning_effort');
    const hasVersion = cols.some((c) => c.name === 'cli_version');
    // Some versions keep the link only in the spawn table. Require exactly one
    // parent, and prefer explicit per-thread metadata when both are present.
    const edges = await sqliteJson<{ name: string }>(db, 'pragma table_info(thread_spawn_edges)').catch(() => []);
    const spawn = ['parent_thread_id','child_thread_id'].every(key => edges.some(c => c.name === key));
    const attached = cols.some(c => c.name === 'attached_thread_parent_id') ? 'attached_thread_parent_id' : 'null';
    // Group once. Older stores have no index on child_thread_id, making a
    // correlated lookup scan every spawn edge once per visible thread.
    const links = spawn ? `left join (
      select child_thread_id as spawn_child, min(parent_thread_id) as spawn_parent
      from thread_spawn_edges group by child_thread_id
      having count(distinct parent_thread_id) = 1
    ) as links on links.spawn_child = threads.id` : '';
    const parent = spawn ? `coalesce(nullif(${attached}, ''), links.spawn_parent)` : attached;
    const rows = await sqliteJson<ThreadRow>(
      db,
      `select id, rollout_path, cwd, substr(title,1,400) as title, name, git_branch,
              coalesce(created_at_ms, created_at*1000) as created_ms,
              coalesce(updated_at_ms, updated_at*1000) as updated_ms,
              source, thread_source, originator, substr(first_user_message,1,500) as first_msg,
              model, tokens_used, agent_nickname as nickname, ${parent} as attached_parent${hasEffort ? ', reasoning_effort' : ''}${hasVersion ? ', cli_version' : ''}
       from threads ${links} where archived = 0 and (updated_at >= ${sinceSec}${retainedClause('id', ctx.retained)})`,
    );
    let locks = new Set<string>();
    let locksReadable = true;
    try {
      locks = new Set((await fsp.readdir(LOCKS)).filter((n) => n.endsWith('.lock')).map((n) => n.slice(0, -5)));
    } catch {
      locksReadable = false;
    }
    // A row is a thread only with an id and a folder; anything else means the table changed shape.
    const good = rows.filter((r) => typeof r.id === 'string' && r.id && typeof r.cwd === 'string' && r.cwd && Number.isFinite(Number(r.updated_ms)));
    const degraded: string[] = [];
    if (!locksReadable) degraded.push('live state');
    if (good.length >= 5 && !good.some((r) => r.git_branch)) degraded.push('branch');
    const newest = good.reduce<ThreadRow | undefined>((a, r) => (r.cli_version && (!a || r.updated_ms > a.updated_ms) ? r : a), undefined);
    lastReport = { found: rows.length, parsed: good.length, degraded, seenVersion: newest?.cli_version && /^[\w.+-]{1,40}$/.test(newest.cli_version) ? newest.cli_version : undefined };
    return good.map((r): Session => {
      const { kind, parentId } = kindOf(r);
      const first = r.first_msg && !INJECTED.test(r.first_msg) ? cleanPrompt(r.first_msg) : '';
      const title = r.name || (r.title && r.title !== r.first_msg ? r.title : '') || first || r.title || (r.nickname ? `Subagent ${r.nickname}` : 'Untitled thread');
      return {
        id: `codex:${r.id}`,
        tool: 'codex',
        nativeId: r.id,
        kind,
        parentId: parentId ? `codex:${parentId}` : undefined,
        title: clip(title, 140)!,
        cwd: r.cwd,
        reportedBranch: r.git_branch || undefined,
        createdAt: r.created_ms,
        updatedAt: r.updated_ms,
        live: locks.has(r.id),
        firstPrompt: clip(first, 400),
        model: r.model ?? undefined,
        effort: r.reasoning_effort && /^[a-z]{2,12}$/.test(r.reasoning_effort) ? r.reasoning_effort : undefined,
        stats: { tokens: r.tokens_used },
        transcriptPath: r.rollout_path,
        meta: { originator: r.originator ?? undefined, nickname: r.nickname ?? undefined },
      };
    });
  },

  report: () => lastReport,

  context: (session) => codexThreadContext(session),

  async turn(session) {
    const file = session.transcriptPath;
    if (!file || !existsSync(file)) return;
    const { head, tail } = await readHeadTail(file, 0, 1024 * 1024);
    return codexTurn(parseJsonLines(tail || head));
  },

  messages: readMessages,
  async excerpt(session, maxChars) {
    const messages = await readMessages(session);
    return takeLast(messages.map(message => `${message.who === 'you' ? 'USER' : 'CODEX'}: ${clip(cleanPrompt(message.text), 600)}`), maxChars);
  },

  async projectHints(): Promise<ProjectHint[]> {
    const db = await stateDb();
    if (!db) return [];
    try {
      const rows = await sqliteJson<{ name: string; path: string }>(
        db,
        'select p.name as name, r.path as path from projects p join project_roots r on r.project_id = p.id',
      );
      return rows.map((r) => ({ root: r.path, name: r.name, tool: 'codex' }));
    } catch {
      return [];
    }
  },
};
