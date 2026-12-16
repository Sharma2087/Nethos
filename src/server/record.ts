// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { projectCounts } from '../core/status';
import type http from 'node:http';
import { existsSync } from 'node:fs';
import { RecordError, type WorkRecord } from '../core/record';
import { RECORD_VERSION, envelope, type RecordCall, type RecordWorkflow } from '../core/record/schema';
import { logCall } from '../core/record/store';
import { resolveProject } from '../core/record/resolve';
import { isOpen, isReady } from '../core/lifecycle';
import type { Engine } from '../core/engine';
import type { LoopBoard } from '../core/loops/board';
import type { Project, Snapshot } from '../core/types';
import { RECORD_PREFIX } from './auth';

/**
 * The record's routes: everything the `nethos` command and the tool server can ask or tell.
 * They answer in the shapes of core/record/schema.ts. Nothing here sends, drafts, reads a
 * transcript, or touches settings or credentials: those routes live outside this prefix, where
 * the record token is not accepted.
 */
export interface RecordRoutes {
  engine: Engine;
  record: WorkRecord;
  board?: LoopBoard;
  workflow: (project: Project, snapshot: Snapshot) => RecordWorkflow;
  /** Where the `nethos` script is, for the commands the Connect page shows. */
  bin: string;
  version: string;
  startedAt: number;
}

type Json = (res: http.ServerResponse, status: number, body: unknown) => void;

/** The three ways to connect an agent, for the user to run. Nethos never runs them itself. */
export function connectCommands(bin: string): { bin: string; exists: boolean; claude: string; codex: string; manager: string } {
  const q = `"${bin.replace(/(["\\$`])/g, '\\$1')}"`;
  return {
    bin,
    exists: existsSync(bin),
    claude: `claude mcp add --scope user nethos -- ${q} mcp`,
    codex: `codex mcp add nethos -- ${q} mcp`,
    manager: `claude mcp add --scope user nethos-manager -- ${q} mcp --scope manager`,
  };
}

export async function recordRoute(ctx: RecordRoutes, req: http.IncomingMessage, res: http.ServerResponse, url: URL, readBody: (req: http.IncomingMessage) => Promise<any>, json: Json): Promise<void> {
  const what = url.pathname.slice(RECORD_PREFIX.length);
  const q = (k: string) => url.searchParams.get(k) ?? '';
  const num = (k: string) => (q(k) && Number.isFinite(Number(q(k))) ? Number(q(k)) : undefined);
  const get = req.method === 'GET';
  // Inspecting a workflow never checks a thread in, writes the record or initiates a scan.
  if (what === 'workflow') {
    if (!get) return json(res, 405, { error: 'Workflow status is read-only.', code: 'bad-request' });
    const snap = ctx.engine.snapshot;
    if (!snap) return json(res, 503, { error: 'Waiting for the first project scan. Try again after the scan completes.', code: 'scan-pending' });
    const ref = q('project').trim();
    const project = resolveProject(snap.projects, ref);
    if (!project) return json(res, 404, { error: 'Nethos could not find the selected project.', code: 'no-project' });
    if (project.id !== ref && project.slug !== ref && snap.projects.filter(p => p.name.toLowerCase() === ref.toLowerCase()).length > 1)
      return json(res, 400, { error: 'Several projects share that name. Use a folder path or project slug.', code: 'bad-request' });
    return json(res, 200, ctx.workflow(project, snap));
  }
  const body = get ? {} : await readBody(req);
  const via = String(req.headers['x-nethos-via'] ?? req.headers['x-crossover-via'] ?? '');
  const call: RecordCall = { at: Date.now(), what, via: via === 'mcp' || via === 'cli' ? via : 'other', ok: true };
  const thread = String(get ? q('thread') : (body.thread ?? '')) || undefined;
  if (thread && /^[a-z]+:[\w.-]{6,100}$/.test(thread)) call.thread = thread;
  const { record } = ctx;
  // The manager's tools see every project; a worker-scope caller never sends this.
  const manager = (get ? q('scope') : String(body.scope ?? '')) === 'manager';

  try {
    const out = await (async (): Promise<unknown> => {
      if (get) {
        switch (what) {
          case 'status': {
            const snap = await ctx.engine.current();
            const project = q('cwd') ? resolveProject(snap.projects, q('cwd')) : undefined;
            const sessions = new Map(snap.sessions.map((s) => [s.id, s]));
            const mains = project?.sessionIds.map((id) => sessions.get(id)).filter((s) => s && s.kind === 'main' && !s.closed) ?? [];
            return {
              ...envelope(project),
              recordVersion: RECORD_VERSION,
              version: ctx.version,
              startedAt: ctx.startedAt,
              scannedAt: snap.generatedAt,
              projects: snap.projects.length,
              counts: projectCounts(snap.sessions.filter(s => s.kind === 'main' && !s.closed).map(s => s.status), Date.now()),
              sources: snap.sources.map((s) => ({ tool: s.tool, ok: s.ok, threads: s.sessions, detail: s.detail, ...(s.degraded ? { degraded: s.degraded } : {}), ...(s.seenVersion ? { seenVersion: s.seenVersion } : {}) })),
              ...(project
                ? {
                    here: {
                      base: project.baseBranch,
                      threads: mains.length,
                      ...projectCounts(mains.map(s => s?.status), Date.now()),
                      live: mains.filter((s) => s!.live).length,
                      open: project.branches.filter(isOpen).length,
                      ready: project.branches.filter(isReady).length,
                      signals: project.signals.filter((s) => s.severity !== 'info').length,
                    },
                  }
                : {}),
            };
          }
          case 'inbox': {
            const result = await record.inbox({ cwd: q('cwd'), thread });
            if (result.thread && result.thread === call.thread) call.mailboxProject = result.project?.id;
            return result;
          }
          case 'context': {
            const result = await record.context({ cwd: q('cwd'), thread });
            if (result.you && result.you.id === call.thread) {
              call.mailboxProject = result.project?.id;
              const snap = ctx.engine.snapshot;
              if (via === 'mcp' && snap && ctx.board && snap.sessions.some(s => s.id === thread && s.projectId === call.mailboxProject)) {
                const loopBoard = ctx.board.brief(snap, q('cwd'), thread);
                if (loopBoard) return { ...result, loopBoard };
              }
            }
            return result;
          }
          case 'threads':
            return record.threads(q('project'), { branch: q('branch') || undefined, phase: q('phase') || undefined, live: q('live') === '1', kind: q('kind') || undefined });
          case 'branches':
            return record.branches(q('project'), { state: q('state') || undefined });
          case 'landed':
            return record.landed(q('project'), num('days'));
          case 'decisions':
            return record.decisions(q('project'), { q: q('q') || undefined, branch: q('branch') || undefined, limit: num('limit') });
          case 'notes':
            return record.agentNotes(q('project'));
          case 'overlaps':
            return record.overlaps(q('project'), q('branch') || undefined);
          case 'who':
            return record.whoIsOn({ cwd: q('cwd'), branch: q('branch') || undefined, files: url.searchParams.getAll('file') });
          case 'ready':
            return q('all') === '1' ? record.readyAll(q('project')) : record.ready(q('project'), q('branch') || undefined);
          case 'packet':
            return record.packet(q('project'), q('branch') || undefined, false);
          case 'needs':
            if (!manager) throw new RecordError('bad-request', 'The waiting list across projects is for the manager scope.');
            return record.needs();
          case 'portfolio':
            if (!manager) throw new RecordError('bad-request', 'The portfolio is for the manager scope.');
            return record.portfolio();
          case 'connect':
            return { ...envelope(), ...connectCommands(ctx.bin), seen: record.seenFromAgents() };
        }
      } else if (req.method === 'POST') {
        switch (what) {
          case 'loop-status': {
            if (!ctx.board || via !== 'mcp' || !call.thread || typeof body.cwd !== 'string' || typeof body.thread !== 'string')
              throw new RecordError('bad-request', 'Call my_context from an enrolled thread first.');
            const snap = await ctx.engine.current();
            try {
              const project = ctx.board.update(snap, body.cwd, call.thread, body.boardId, body.text, body.done);
              return { ...envelope(project), message: 'Updated your temporary status for this loop.' };
            } catch (error) {
              throw new RecordError('bad-request', (error as Error).message);
            }
          }
          case 'claim':
            return record.claim({ cwd: String(body.cwd ?? ''), thread, files: body.files, intent: body.intent });
          case 'note':
            return record.note({ cwd: String(body.cwd ?? ''), thread, kind: body.kind, text: body.text, requestId: body.requestId });
          case 'report':
            return record.report({ cwd: String(body.cwd ?? ''), thread, summary: body.summary, checks: body.checks, open: body.open });
          case 'agentsmd':
            return record.agentsMd(String(body.project ?? ''), Array.isArray(body.ids) ? body.ids.map(String) : []);
          case 'track':
            if (!manager) throw new RecordError('bad-request', 'Closing and reopening is for the manager scope.');
            return record.trackWork({ project: String(body.project ?? ''), threads: body.threads, branches: body.branches, closed: body.closed });
        }
      }
      throw new RecordError('not-found', `The record has no ${req.method} ${what}.`);
    })();
    const project = (out as { project?: { id: string } }).project;
    if (project) call.project = (await ctx.engine.current()).projects.find((p) => p.id === project.id)?.slug;
    if (what !== 'connect') logCall(call);
    json(res, 200, out);
  } catch (e) {
    if (what !== 'connect') logCall({ ...call, ok: false });
    if (e instanceof RecordError) return json(res, e.code === 'bad-request' ? 400 : 404, { error: e.message, code: e.code });
    throw e;
  }
}
