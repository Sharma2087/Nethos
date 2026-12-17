// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../product-env';
import { countUnknown } from './unknown-records';
import type { ThreadMessage } from '../coord/types';
import { promises as fsp, existsSync } from 'node:fs';
import path from 'node:path';
import { claudeThreadContext } from './threadContext';
import type { Session, SessionKind, Turn, TurnQuestion } from '../types';
import type { ScanReport, SessionSource, SourceContext } from './types';
import { HOME, clip, finishExchange, parseJsonLines, pidAlive, readHeadTail, run, turnQuestion } from '../util';
import { claudeBinary } from '../agent/cli';
import { allTrails, updateTrails } from './claudeTrail';

/** Tests point this at a folder of hand-written fixtures; everything below hangs off it. */
const OVERRIDE = productEnv('CLAUDE_HOME');
const ROOT = OVERRIDE || path.join(HOME, '.claude');
const PROJECTS = path.join(ROOT, 'projects');
const LIVE = path.join(ROOT, 'sessions');

/**
 * The Claude desktop app keeps a small record per thread it started: the model and effort the
 * thread is set to, and how many turns it has finished. Keyed by the CLI session id.
 */
const DESKTOP = OVERRIDE ? path.join(OVERRIDE, 'desktop-sessions') : path.join(HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions');
interface DesktopRecord {
  model?: string;
  effort?: string;
  turns?: number;
}
interface DesktopFile {
  mtimeMs: number;
  id?: string;
  local?: string;
  from?: string;
  prior: string[];
  rec: DesktopRecord;
}
const desktopFiles = new Map<string, DesktopFile>();

async function desktopRecords() {
  const out = new Map<string, DesktopRecord>();
  const current = new Map<string, DesktopFile | null>();
  const previous = new Map<string, string | null>();
  const local = new Map<string, string>();
  const parents = new Map<string, string>();
  const files: string[] = [];
  try {
    for (const acct of await fsp.readdir(DESKTOP)) {
      for (const org of await fsp.readdir(path.join(DESKTOP, acct)).catch(() => [] as string[])) {
        for (const n of await fsp.readdir(path.join(DESKTOP, acct, org)).catch(() => [] as string[])) {
          if (n.startsWith('local_') && n.endsWith('.json')) files.push(path.join(DESKTOP, acct, org, n));
        }
      }
    }
  } catch {
    return { out, parents, previous };
  }
  await Promise.all(
    files.map(async (f) => {
      try {
        const st = await fsp.stat(f);
        let hit = desktopFiles.get(f);
        if (!hit || hit.mtimeMs !== st.mtimeMs) {
          // Desktop links use a different ID namespace from the CLI transcripts.
          // Resolve them only within this account and organization.
          const d = JSON.parse(await fsp.readFile(f, 'utf8')) as {
            cliSessionId?: unknown; model?: unknown; effort?: unknown; completedTurns?: unknown;
            sessionId?: unknown; spawnedFrom?: { sessionId?: unknown }; priorCliSessionIds?: unknown;
          };
          const scoped = (id: unknown) => typeof id === 'string' && /^local_[\w-]{1,100}$/.test(id)
            ? JSON.stringify([path.dirname(f), id]) : undefined;
          const own = d.sessionId === path.basename(f, '.json') ? scoped(d.sessionId) : undefined;
          hit = {
            mtimeMs: st.mtimeMs,
            id: typeof d.cliSessionId === 'string' && UUID.test(d.cliSessionId) ? d.cliSessionId : undefined,
            local: own,
            from: own && scoped(d.spawnedFrom?.sessionId),
            prior: own && Array.isArray(d.priorCliSessionIds)
              ? d.priorCliSessionIds.filter((id): id is string => typeof id === 'string' && UUID.test(id)) : [],
            rec: {
              model: typeof d.model === 'string' && /^[\w.:[\]-]{1,80}$/.test(d.model) ? d.model : undefined,
              effort: typeof d.effort === 'string' && /^[a-z]{2,12}$/.test(d.effort) ? d.effort : undefined,
              turns: typeof d.completedTurns === 'number' && d.completedTurns >= 0 ? d.completedTurns : undefined,
            },
          };
          desktopFiles.set(f, hit);
        }
        if (hit.id) {
          current.set(hit.id, current.has(hit.id) ? null : hit);
          if (hit.local) local.set(hit.local, hit.id);
          for (const id of hit.prior) previous.set(id, previous.has(id) ? null : hit.id);
        }
      } catch {
        /* unreadable or mid-write: next scan */
      }
    }),
  );
  for (const [id, hit] of current) {
    previous.delete(id);
    if (!hit) continue;
    out.set(id, hit.rec);
    const parent = hit.from && local.get(hit.from);
    if (parent && parent !== id && current.get(parent)) parents.set(id, parent);
  }
  for (const [prior, id] of previous) if (!id || !current.get(id)) previous.delete(prior);
  // A corrupt cycle must not make a whole family disappear.
  for (const id of parents.keys()) {
    const seen = new Set<string>();
    let next: string | undefined = id;
    while (next) {
      if (seen.has(next)) {
        for (const member of seen) parents.delete(member);
        break;
      }
      seen.add(next);
      next = parents.get(next);
    }
  }
  return { out, parents, previous };
}

/** Parsed transcripts keyed by path; reused while size and mtime are unchanged. */
const cache = new Map<string, { size: number; mtimeMs: number; session: Session }>();

interface LiveEntry {
  pid: number;
  sessionId: string;
  cwd?: string;
  name?: string;
  /** busy, idle, or waiting (on you: see waitingFor). */
  status?: string;
  waitingFor?: string;
  entrypoint?: string;
  messagingSocketPath?: string;
  peerProtocol?: number;
  startedAt?: number;
  /** Set only by this reader, never trusted from the file. */
  registryFile?: string;
  ambiguous?: boolean;
}

/** Whether the folder of live-session files could be listed on the last scan. */
let liveReadable = true;
let lastReport: ScanReport | undefined;

async function readLive(probe = false): Promise<Map<string, LiveEntry & { alive: boolean }>> {
  const out = new Map<string, LiveEntry & { alive: boolean }>();
  let names: string[] = [];
  try {
    names = await fsp.readdir(LIVE);
    if (!probe) liveReadable = true;
  } catch {
    if (probe) throw new Error('Claude session status unavailable.');
    liveReadable = false;
    return out;
  }
  for (const n of names) {
    if (!n.endsWith('.json')) continue;
    try {
      const e = JSON.parse(await fsp.readFile(path.join(LIVE, n), 'utf8')) as LiveEntry;
      if (!e.sessionId) continue;
      const alive = pidAlive(e.pid);
      const prev = out.get(e.sessionId);
      if (alive && prev?.alive) prev.ambiguous = true;
      else if (!prev || (alive && !prev.alive)) out.set(e.sessionId, {
        ...e, alive, ambiguous:false, registryFile:n === String(e.pid) + '.json' ? path.join(LIVE,n) : undefined,
      });
    } catch {
      if (probe) throw new Error('Claude session status unavailable.');
      liveReadable = false; // A partially written file cannot establish that its thread went idle.
    }
  }
  return out;
}

/** No transcript scan, CLI invocation or connection to the agent. A partial
 * listing must never look like a conversation was released. */
export async function claudeLiveState(id: string) {
  const row = (await readLive(true)).get(id);
  return row?.alive ? row : undefined;
}

type Live = Map<string, LiveEntry & { alive: boolean }>;

/** One row of `claude agents --json`, as seen on 2026-11-15 (Claude Code 2.1.325): pid, cwd, kind, startedAt, sessionId, name, status. */
interface ListedAgent {
  sessionId: string;
  status: string;
  pid?: number;
  name?: string;
  cwd?: string;
}

/**
 * Take in Claude Code's own list of running sessions. Where it and the session files disagree about
 * a session it lists, its word wins: it is the surface Anthropic documents, the files are internal.
 * A session the files call alive that the list leaves out is counted as a difference and left as
 * the files have it, because it is not known that the list covers every kind of session.
 */
export function applyListed(live: Live, rows: unknown): { checked: number; differed: number } {
  const list = (Array.isArray(rows) ? rows : []).filter((r): r is ListedAgent => !!r && typeof r.sessionId === 'string' && ['idle', 'busy', 'waiting'].includes(r.status));
  let differed = 0;
  const seen = new Set<string>();
  for (const r of list) {
    seen.add(r.sessionId);
    const e = live.get(r.sessionId);
    if (e?.alive && e.status === r.status) continue;
    differed++;
    live.set(r.sessionId, { ...e, pid: e?.pid ?? r.pid ?? 0, sessionId: r.sessionId, cwd: e?.cwd ?? r.cwd, name: e?.name ?? r.name, status: r.status, waitingFor: r.status === 'waiting' ? e?.waitingFor : undefined, alive: true });
  }
  for (const [id, e] of live) if (e.alive && !seen.has(id)) differed++;
  return { checked: list.length, differed };
}

let listedAt = 0;
let listedRows: unknown;

/** `claude agents --json`, at most every 30 seconds, in a bare environment. Nothing it prints but the JSON is kept. */
async function listedAgents(): Promise<unknown> {
  if (Date.now() - listedAt < 30_000) return listedRows;
  listedAt = Date.now();
  listedRows = undefined;
  const bin = claudeBinary();
  if (!bin) return undefined;
  const res = await run(bin, ['agents', '--json'], { cwd: HOME, timeoutMs: 10_000, env: { HOME, USER: process.env.USER ?? '', PATH: `${path.dirname(bin)}:/usr/bin:/bin:/usr/sbin:/sbin` } });
  try {
    listedRows = res.code === 0 ? JSON.parse(res.stdout) : undefined;
  } catch {
    listedRows = undefined;
  }
  return listedRows;
}

/** Claude's own words for what it is holding for, as a phrase: "a permission prompt". */
function waitingPhrase(w?: string): string {
  const known: Record<string, string> = {
    'input needed': 'your input',
    'dialog open': 'a dialog',
    'sandbox request': 'a sandbox request',
    'worker request': 'a worker request',
    'goal proposal': 'you to accept a goal',
  };
  if (!w) return 'your input';
  return known[w] ?? (/^(a|an|the|your)\b/.test(w) ? w : `a ${w}`);
}

/** Strip harness wrappers so the prompt reads like what the person typed. */
export function cleanPrompt(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<(command-[a-z-]+|local-command-[a-z-]+|ide_[a-z_]+|pasted_content[^>]*)>[\s\S]*?<\/\1[^>]*>/g, '')
    // A message another session sent in is not something you typed.
    .replace(/(?:Another (?:Claude )?session sent a message:\s*)?<cross-session-message\b[^>]*>[\s\S]*?(?:<\/cross-session-message>|$)/g, '')
    .replace(/<\/?[a-z][a-z0-9_-]*(?:\s[^<>]*)?>/g, '')
    .trim();
}

function userText(rec: Record<string, unknown>): string | undefined {
  if (rec.isMeta === true || rec.isCompactSummary === true) return;
  const msg = rec.message as { content?: unknown } | undefined;
  if (!msg) return;
  const c = msg.content;
  let text = '';
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    // Tool results also arrive as user records; only keep typed text.
    if (c.some((b) => (b as { type?: string }).type === 'tool_result')) return;
    text = c
      .filter((b) => (b as { type?: string }).type === 'text')
      .map((b) => (b as { text?: string }).text ?? '')
      .join('\n');
  }
  if (NOTICE.test(text)) return;
  const cleaned = cleanPrompt(text);
  if (/^(?:This came from another Claude session\s*[—-]\s*not typed by your user\b|None of the sessions you started is working now; their notes are above\.)/i.test(cleaned)) return;
  return cleaned || undefined;
}

function assistantText(rec: Record<string, unknown>): string | undefined {
  const c = (rec.message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(c)) return;
  const t = c
    .filter((b) => (b as { type?: string }).type === 'text')
    .map((b) => (b as { text?: string }).text ?? '')
    .join('\n')
    .trim();
  return t || undefined;
}

const CHILD_LOG = /^agent-([0-9a-f]{6,64})\.jsonl$/i;

function childAgentId(session: Session) {
  return session.kind === 'subagent' && session.transcriptPath
    ? CHILD_LOG.exec(path.basename(session.transcriptPath))?.[1] : undefined;
}

// In the parent transcript a sidechain belongs to another conversation.
// In a dedicated child log it is the conversation. Reject other agents' records.
function ownRecord(record: Record<string, unknown>, agentId?: string) {
  if (!agentId) return record.isSidechain !== true;
  return record.agentId === undefined || record.agentId === agentId;
}

async function parseTranscript(file: string, size: number, mtimeMs: number, agentId?: string): Promise<Session | undefined> {
  const { head, tail } = await readHeadTail(file, 96 * 1024, 768 * 1024);
  const headRecs = parseJsonLines(head);
  const tailRecs = tail ? parseJsonLines(tail) : [];
  const records = [...headRecs, ...tailRecs];
  // Ignore a sibling's timestamp and metadata as well as its messages.
  const all = agentId ? records.filter(r => ownRecord(r, agentId)) : records;

  // A side chat (Claude desktop) is its own file that starts with a copy of its parent's records,
  // parent's session id included: the file name is its id, and its own records carry that id.
  const fileId = path.basename(file, '.jsonl');
  let ownFirst: number | undefined;
  let sideMark = false;
  let sessionId = '';
  let cwd = '';
  let branch: string | undefined;
  let entrypoint: string | undefined;
  let createdAt: number | undefined;
  let title: string | undefined;
  let agentName: string | undefined;
  let summary: string | undefined;
  let lastPromptRec: string | undefined;
  let firstPrompt: string | undefined;
  let lastUser: string | undefined;
  let model: string | undefined;
  let version: string | undefined;
  let lastTs = 0;

  for (const r of all) {
    if (typeof r.sessionId === 'string' && !sessionId) sessionId = r.sessionId;
    // The Claude Code version that wrote the record: the newest one is what the format belongs to.
    if (typeof r.version === 'string' && /^[\w.+-]{1,40}$/.test(r.version)) version = r.version;
    if (r.sessionId === fileId && r.type === 'custom-title' && r.customTitle === 'Side chat') sideMark = true;
    if (typeof r.timestamp === 'string') {
      const t = Date.parse(r.timestamp);
      if (!Number.isNaN(t)) {
        if (createdAt === undefined || t < createdAt) createdAt = t;
        if (t > lastTs) lastTs = t;
        if (r.sessionId === fileId && (ownFirst === undefined || t < ownFirst)) ownFirst = t;
      }
    }
    if (!agentId && r.isSidechain === true) continue;
    if (typeof r.cwd === 'string') cwd = r.cwd;
    if (typeof r.gitBranch === 'string' && r.gitBranch && r.gitBranch !== 'HEAD') branch = r.gitBranch;
    // How the thread started decides its kind: a reply sent with `claude -p --resume` must not make it scripted.
    if (typeof r.entrypoint === 'string' && !entrypoint) entrypoint = r.entrypoint;
    switch (r.type) {
      case 'custom-title':
        if (typeof r.customTitle === 'string') title = r.customTitle;
        break;
      case 'agent-name':
        if (typeof r.agentName === 'string') agentName = r.agentName;
        break;
      case 'summary':
        if (typeof r.summary === 'string') summary = r.summary;
        break;
      case 'last-prompt':
        if (typeof r.lastPrompt === 'string' && !r.lastPrompt.includes('<cross-session-message')) lastPromptRec = cleanPrompt(r.lastPrompt);
        break;
      case 'user': {
        const t = userText(r);
        if (t) {
          if (!firstPrompt) firstPrompt = t;
          lastUser = t;
        }
        break;
      }
      case 'assistant': {
        const m = (r.message as { model?: string } | undefined)?.model;
        if (m && m !== '<synthetic>') model = m;
        break;
      }
    }
  }
  if (!cwd) return;
  const forkOf = sessionId && sessionId !== fileId && UUID.test(fileId) ? sessionId : undefined;
  if (!sessionId || forkOf) sessionId = fileId;
  const sideChat = !!forkOf && (sideMark || title === 'Side chat' || /^btw:/i.test(title ?? ''));

  const kind: SessionKind = sideChat ? 'side' : entrypoint && /sdk|print/.test(entrypoint) ? 'automation' : 'main';
  return {
    id: `claude:${sessionId}`,
    readerUnknown: countUnknown('claude', all),
    tool: 'claude',
    nativeId: sessionId,
    kind,
    ...(forkOf ? { parentId: `claude:${forkOf}` } : {}),
    title: clip(title || agentName || summary || firstPrompt || 'Untitled session', 140)!,
    cwd,
    reportedBranch: branch,
    // A fork's copied records are its parent's; it began with its own first record.
    createdAt: forkOf ? (ownFirst ?? lastTs) || createdAt : createdAt,
    updatedAt: Math.max(lastTs, 0) || mtimeMs,
    firstPrompt: clip(firstPrompt, 400),
    lastPrompt: clip(lastPromptRec || lastUser, 400),
    model,
    transcriptPath: file,
    meta: { entrypoint, bytes: size, ...(version ? { version } : {}), ...(forkOf ? { forkOf } : {}) },
  };
}

/**
 * One conversation can have a transcript in two project folders: Claude Code starts writing it
 * under the new folder when the thread moves to another checkout. Keep the newest, with the
 * branches from both.
 */
function dedupe(sessions: Session[]): Session[] {
  const by = new Map<string, Session>();
  for (const s of sessions) {
    const o = by.get(s.id);
    if (!o) {
      by.set(s.id, s);
      continue;
    }
    const [older, newer] = o.updatedAt <= s.updatedAt ? [o, s] : [s, o];
    const seq = [...new Set([...(older.branches ?? []), ...(newer.branches ?? [])])];
    by.set(s.id, {
      ...newer,
      live: newer.live || older.live,
      busy: newer.busy || older.busy,
      waiting: newer.waiting ?? older.waiting,
      createdAt: older.createdAt !== undefined && newer.createdAt !== undefined ? Math.min(older.createdAt, newer.createdAt) : (newer.createdAt ?? older.createdAt),
      ...(seq.length > 1 ? { branches: seq, branchFrom: { ...older.branchFrom, ...newer.branchFrom } } : {}),
    });
  }
  return [...by.values()];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Claude writes child logs underneath the parent. They often repeat its
 * sessionId, so never treat that field as a resumable identity for the child. */
async function childTranscripts(parents: Session[], since: number) {
  const children: Session[] = [];
  let found = 0;
  for (const parent of parents) {
    if (!parent.transcriptPath || !UUID.test(parent.nativeId)) continue;
    const root = parent.transcriptPath.slice(0, -6);
    if (path.basename(root) !== parent.nativeId) continue;
    const folder = path.join(root, 'subagents');
    try {
      if (!(await fsp.lstat(root)).isDirectory() || !(await fsp.lstat(folder)).isDirectory()) continue;
      for (const entry of await fsp.readdir(folder, {withFileTypes: true})) {
        const agentId = CHILD_LOG.exec(entry.name)?.[1];
        if (!entry.isFile() || !agentId) continue;
        const file = path.join(folder, entry.name);
        try {
          const {size,mtimeMs} = await fsp.lstat(file);
          if (mtimeMs < since) continue;
          found++;
          const hit = cache.get(file);
          if (hit && hit.size === size && hit.mtimeMs === mtimeMs) { children.push(hit.session); continue; }
          const parsed = await parseTranscript(file, size, mtimeMs, agentId);
          if (!parsed) continue;
          const nativeId = parent.nativeId + '-' + path.basename(file, '.jsonl');
          const session: Session = {
            ...parsed, nativeId, id: 'claude:' + nativeId, kind:'subagent', parentId:parent.id,
            live:false, busy:false,
          };
          cache.set(file, {size,mtimeMs,session});
          children.push(session);
        } catch { /* A rotating child log cannot hide other agents. */ }
      }
    } catch { /* No subagent folder for this conversation. */ }
  }
  return {children,found};
}

async function readMessages(session: Session): Promise<ThreadMessage[]> {
  if (!session.transcriptPath) return [];
  const { tail } = await readHeadTail(session.transcriptPath, 0, 1024 * 1024);
  const messages: ThreadMessage[] = [];
  const agentId = childAgentId(session);
  for (const r of parseJsonLines(tail)) {
    if (!ownRecord(r, agentId)) continue;
    if (r.type === 'user') {
      const t = userText(r);
      const at = typeof r.timestamp === 'string' && Date.parse(r.timestamp);
      if (t) messages.push({ who: 'you', text: t, ...(at && { at }) });
    } else if (r.type === 'assistant') {
      const t = assistantText(r);
      if (t) messages.push({ who: 'thread', text: t });
    }
  }
  return messages;
}

export const claudeSource: SessionSource = {
  id: 'claude',
  label: 'Claude',
  color: '#d97757',

  async detect() {
    return existsSync(PROJECTS)
      ? { ok: true, detail: '~/.claude/projects' }
      : { ok: false, detail: 'No ~/.claude/projects folder' };
  },

  async collect(ctx: SourceContext) {
    const live = await readLive();
    // The optional second signal: Claude Code's own list of what is running.
    const listed = ctx.settings.sources.claudeAgents ? await listedAgents().catch(() => undefined) : undefined;
    const second = listed !== undefined ? applyListed(live, listed) : undefined;
    let dirs: string[] = [];
    try {
      dirs = await fsp.readdir(PROJECTS);
    } catch {
      lastReport = undefined;
      return [];
    }
    const childRoots = new Set<string>();
    const files: { file: string; size: number; mtimeMs: number }[] = [];
    for (const d of dirs) {
      const dir = path.join(PROJECTS, d);
      let names: string[];
      try {
        names = await fsp.readdir(dir);
      } catch {
        continue;
      }
      for (const n of names) {
        if (UUID.test(n)) childRoots.add(path.join(dir,n));
        if (!n.endsWith('.jsonl')) continue;
        const file = path.join(dir, n);
        try {
          const st = await fsp.stat(file);
          const isLive = live.get(n.slice(0, -6))?.alive;
          if (st.mtimeMs < ctx.since && !isLive && !ctx.retained?.has(n.slice(0,-6))) continue;
          files.push({ file, size: st.size, mtimeMs: st.mtimeMs });
        } catch {
          /* vanished */
        }
      }
    }

    // The branches each thread has made: read incrementally, kept between launches.
    await updateTrails(files).catch(() => undefined);
    const trails = allTrails();
    const desktop = await desktopRecords();

    const sessions: Session[] = [];
    await Promise.all(
      files.map(async ({ file, size, mtimeMs }) => {
        const hit = cache.get(file);
        let s = hit && hit.size === size && hit.mtimeMs === mtimeMs ? hit.session : undefined;
        if (!s) {
          try {
            s = await parseTranscript(file, size, mtimeMs);
          } catch {
            s = undefined;
          }
          if (s) cache.set(file, { size, mtimeMs, session: s });
        }
        if (!s) return;
        const l = live.get(s.nativeId);
        const t = trails.get(file);
        const dr = desktop.out.get(s.nativeId);
        const spawnedBy = desktop.parents.get(s.nativeId);
        const priorTo = !l?.alive && desktop.previous.get(s.nativeId);
        // The side-chat mark can sit past what parseTranscript reads; the full read finds it.
        const side = s.meta?.forkOf && t?.sideChat && s.kind === 'main' ? { kind: 'side' as const } : {};
        sessions.push({
          ...s,
          ...side,
          ...(t && t.seq.length > 1 ? { branches: t.seq, branchFrom: t.from } : {}),
          // The desktop app's own record is what the thread is set to now; the transcript says what it last ran on.
          ...(dr?.model ? { model: dr.model } : {}),
          // Keep each lane independently addressable. Never route a reply via its parent.
          ...(spawnedBy ? { parentId: 'claude:' + spawnedBy } : {}),
          ...(dr || priorTo ? { meta: {
            ...s.meta, desktopRecord: true,
            ...(spawnedBy ? { desktopSpawn: true } : {}),
            ...(priorTo ? { previousFor: 'claude:' + priorTo } : {}),
            ...(dr?.model && dr.model !== s.model ? { observedModel: s.model ?? '' } : {}),
          } } : {}),
          ...(dr?.effort ? { effort: dr.effort } : {}),
          ...((dr?.turns ?? t?.turns) ? { stats: { ...s.stats, turns: dr?.turns ?? t?.turns } } : {}),
          live: !!l?.alive,
          busy: !!l?.alive && l.status === 'busy',
          waiting: l?.alive && l.status === 'waiting' ? waitingPhrase(l.waitingFor) : undefined,
          title: l?.alive && l.name ? clip(l.name, 140)! : s.title,
        });
      }),
    );
    // Check the already-listed directory names before doing per-parent I/O.
    const parents = sessions.filter(s => s.transcriptPath && childRoots.has(s.transcriptPath.slice(0,-6)));
    const {children,found} = await childTranscripts(parents, ctx.since);
    sessions.push(...children);
    const degraded: string[] = [];
    if (!liveReadable) degraded.push('live state');
    if (sessions.length >= 5 && !sessions.some((s) => s.reportedBranch)) degraded.push('branch');
    const newest = sessions.reduce<Session | undefined>((a, s) => (s.meta?.version && (!a || s.updatedAt > a.updatedAt) ? s : a), undefined);
    if (ctx.settings.sources.claudeAgents && !second) degraded.push('Claude Code’s own session list');
    lastReport = { found: files.length + found, parsed: sessions.length, degraded, seenVersion: newest?.meta?.version as string | undefined, ...(second ? { second } : {}) };
    return dedupe(sessions);
  },

  report: () => lastReport,

  context: (session) => claudeThreadContext(session),

  async turn(session) {
    if (!session.transcriptPath) return;
    const limit=512 * 1024;
    const { tail, size } = await readHeadTail(session.transcriptPath, 0, limit);
    const turn=claudeTurn(parseJsonLines(tail), childAgentId(session));
    if (size>limit && !turn.lastAsk) turn.exchangeTruncated=true;
    return turn;
  },

  messages: readMessages,
  async excerpt(session, maxChars) {
    const messages = await readMessages(session);
    return takeLast(messages.map(message => `${message.who === 'you' ? 'USER' : 'CLAUDE'}: ${clip(message.text, 600)}`), maxChars);
  },
};

/** The Claude desktop app's end-of-turn tool: its `ask` is the one decision the agent left you. */
const WRAP_UP = 'mcp__ccd_turn__wrap_up';

/** User-role records the harness writes (finished background commands, messages from other sessions). */
const NOTICE = /^\s*<(task-notification|bash-notification|cross-session|local-command-stdout|command-stdout)/;

type Block = { type?: string; id?: string; name?: string; text?: string; tool_use_id?: string; input?: Record<string, unknown> };

/**
 * Where a Claude conversation stands. A turn ends on an assistant message with
 * no tool call (or a stop record); a typed message starts the next one.
 */
export function claudeTurn(recs: Record<string, unknown>[], agentId?: string): Turn {
  const turn: Turn = { open: false };
  const unknown = countUnknown('claude', recs);
  if (unknown) turn.unknown = unknown;
  if (!recs.length || unknown?.total === recs.length) turn.unreadable = true;
  const background = new Set<string>();
  const pending = new Map<string, { tool: string; since?: number; input?: Record<string, unknown> }>();
  let reply: string | undefined;
  let question: TurnQuestion | undefined;
  let replyAt: number | undefined;
  let open = false;
  for (const r of recs) {
    if (!ownRecord(r, agentId)) continue;
    const at = typeof r.timestamp === 'string' ? Date.parse(r.timestamp) || undefined : undefined;
    const content = (r.message as { content?: unknown } | undefined)?.content;
    const blocks = (Array.isArray(content) ? content : []) as Block[];
    if (r.type === 'user') {
      for (const b of blocks) if (b.type === 'tool_result' && b.tool_use_id) pending.delete(b.tool_use_id);
      const raw = typeof content === 'string' ? content : blocks.map((b) => b.text ?? '').join('\n');
      const task = (r.toolUseResult as {backgroundTaskId?:unknown}|undefined)?.backgroundTaskId;
      if (typeof task==='string' && task.trim() && blocks.some(b=>b.type==='tool_result')) background.add(task);
      if (/^\s*<(task|bash)-notification>/.test(raw) && /<status>(completed|failed|killed|cancelled)<\/status>/.test(raw)) {
        const id=raw.match(/<task-id>([^<]+)<\/task-id>/)?.[1];
        if (id) background.delete(id);
      }
      const text = NOTICE.test(raw) ? undefined : userText(r);
      if (!text) continue;
      if (reply) turn.prior = { reply, question, at: replyAt };
      turn.lastAsk = text;
      turn.lastAskAt = at;
      reply = question = replyAt = undefined;
      pending.clear();
      open = true;
    } else if (r.type === 'assistant') {
      let text = '';
      let calls = false;
      for (const b of blocks) {
        if (b.type === 'text' && b.text) text += (text ? '\n' : '') + b.text;
        if (b.type === 'tool_use' && b.id) {
          calls = true;
          pending.set(b.id, { tool: b.name ?? 'tool', since: at, input: b.input });
          if (b.name === WRAP_UP) question = turnQuestion(b.input, true);
        }
      }
      if (text.trim()) {
        reply = text.trim();
        replyAt = at;
      }
      // Text alone hands the turn back; a tool call or bare thinking means more is coming.
      open = calls || !text.trim();
    } else if (r.type === 'system' && (r.subtype === 'stop_hook_summary' || r.subtype === 'turn_duration')) {
      open = false;
    }
  }
  if (background.size) turn.backgroundPending=background.size;
  // A stop hook records timing, not the result of a native question or plan.
  // Never turn accompanying prose into a completed question while that form
  // is outstanding, even if another tool was started alongside it.
  const outstanding = [...pending.values()];
  const native = outstanding.findLast(call => call.tool === 'ExitPlanMode') ??
    outstanding.findLast(call => call.tool === 'AskUserQuestion');
  if (native) open = true;
  turn.open = open;
  finishExchange(turn, reply);
  turn.question = question;
  if (!open) turn.endedAt = replyAt;
  const last = native ?? outstanding.at(-1);
  if (open && last) {
    turn.pending = { tool: last.tool, since: last.since };
    if (last.tool === 'AskUserQuestion') turn.pending.question = turnQuestion(last.input);
    if (last.tool === 'ExitPlanMode') turn.pending.plan = true;
  }
  return turn;
}

/** Keep the newest lines that fit in `maxChars`, in original order. */
export function takeLast(lines: string[], maxChars: number): string {
  const out: string[] = [];
  let n = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (n + lines[i].length > maxChars && out.length) break;
    out.unshift(lines[i]);
    n += lines[i].length + 1;
  }
  return out.join('\n');
}
