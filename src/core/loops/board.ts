// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { randomBytes } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { resolveProject, worktreeOf } from '../record/resolve';
import type { Project, Snapshot } from '../types';
import type { Enrollment } from './preview';

export interface BoardEntry {
  thread: string;
  title: string;
  branch: string;
  text: string;
  at: number;
  done: boolean;
}

export interface BoardBrief {
  boardId: string;
  peers: Pick<BoardEntry, 'branch' | 'title' | 'text' | 'at' | 'done'>[];
  omitted: number;
}

type Scope = Pick<Enrollment, 'id' | 'cwd' | 'title' | 'branch'>;
type Member = Scope & { boardId: string; entry?: BoardEntry };
type Board = { project: string; until: number; members: Map<string, Member> };
const key = (project: string, run: string) => JSON.stringify([project, run]);
const newId = () => randomBytes(12).toString('base64url');
const stale = 'No current loop board for this thread. Check my_context again.';
const maxAge = 4 * 60 * 60 * 1000;

// Never fall back to a checkout owner. MCP metadata is a routing hint, not
// proof of authorship, and these updates can never count as approvals or tests.
function mapped(snap: Snapshot, project: Project, member: Member, cwd: string) {
  const sessions = snap.sessions.filter(s => s.id === member.id);
  const s = sessions[0];
  if (sessions.length !== 1 || s.id !== s.tool + ':' + s.nativeId || s.projectId !== project.id ||
      s.kind !== 'main' || s.closed || s.tracking === 'stopped' || !project.sessionIds.includes(member.id) ||
      snap.projects.some(p => p.id !== project.id && p.sessionIds.includes(member.id)) ||
      (s.worktreePath ?? s.cwd) !== member.cwd || (s.branch ?? '') !== member.branch ||
      (s.reportedBranch && s.reportedBranch !== member.branch)) return false;
  const source = snap.sources.find(source => source.tool === s.tool);
  if (!source?.ok || source.disabled || source.degraded?.length) return false;
  if (!member.branch) return !project.commonDir && s.cwd === cwd;
  const worktree = worktreeOf(project, cwd);
  return worktree?.path === member.cwd && !worktree.detached && worktree.branch === member.branch;
}

/** One latest observation per participant, held only by the running app.
 * Expiry, leaving the run and changing scope discard the text and its write ID. */
export class LoopBoard {
  private boards = new Map<string, Board>();
  constructor(private now = Date.now) {}

  private expire() {
    const now = this.now();
    for (const [id, board] of this.boards) {
      if (board.until <= now) this.boards.delete(id);
      else for (const m of board.members.values()) {
        if (m.entry && now - m.entry.at >= maxAge) {
          delete m.entry;
          m.boardId = newId();
        }
      }
    }
  }

  sync(project: string, run: string, until: number, members: readonly Scope[]) {
    this.expire();
    if (!run || !project || !members.length || !Number.isSafeInteger(until) || until <= this.now())
      return this.stop(project, run);
    const old = this.boards.get(key(project, run));
    const next = new Map<string, Member>();
    for (const { id, cwd, branch, title } of members) {
      if (next.has(id)) return this.stop(project, run);
      const previous = old?.members.get(id);
      next.set(id, previous && previous.cwd === cwd && previous.branch === branch
        ? { ...previous, title } : { id, cwd, branch, title, boardId: newId() });
    }
    this.boards.set(key(project, run), { project, until, members: next });
  }

  stop(project: string, run: string) {
    this.boards.delete(key(project, run));
  }

  rows(project: string, run: string): BoardEntry[] {
    this.expire();
    const board = this.boards.get(key(project, run));
    return board ? [...board.members.values()].flatMap(m => m.entry ? [{ ...m.entry }] : []).sort((a,b) => b.at - a.at) : [];
  }

  clearFinished(project: string, run: string) {
    this.expire();
    let count = 0;
    for (const m of this.boards.get(key(project, run))?.members.values() ?? []) {
      if (!m.entry?.done) continue;
      delete m.entry;
      m.boardId = newId();
      count++;
    }
    return count;
  }

  private caller(snap: Snapshot, cwd: string, thread?: string) {
    this.expire();
    if (!thread || !isAbsolute(cwd) || !/^(claude|codex|cursor):[\w.-]{6,100}$/.test(thread)) return;
    const active = [...this.boards.values()].filter(b => b.members.has(thread));
    if (active.length !== 1) return;
    const board = active[0];
    const project = resolveProject(snap.projects, cwd);
    const member = board.members.get(thread)!;
    if (project && board.project === project.id && mapped(snap, project, member, cwd))
      return { board, member, project };
  }

  brief(snap: Snapshot, cwd: string, thread?: string): BoardBrief | undefined {
    const caller = this.caller(snap, cwd, thread);
    if (!caller) return;
    const {board, member, project} = caller;
    const peers = [...board.members.values()]
      .filter(m => m !== member && m.entry && mapped(snap, project, m, m.cwd))
      .map(m => {
        const {branch, title, at, text, done} = m.entry!;
        return {branch, title, at, text, done};
      }).sort((a,b) => b.at - a.at);
    return {boardId: member.boardId, peers: peers.slice(0, 5), omitted: Math.max(0, peers.length - 5)};
  }

  private write(member: Member, value: unknown, done: unknown) {
    if (typeof value !== 'string' || value.length > 240 || !value.trim() ||
        /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/.test(value) ||
        value.split('\n').length > 3 || typeof done !== 'boolean')
      throw new Error('Use one to three short lines, up to 240 characters in total. Set done to true or false.');
    const text = value.trim();
    if (member.entry?.text === text && member.entry.done === done) return;
    member.entry = {thread: member.id, title: member.title, branch: member.branch, text, done, at: this.now()};
  }

  post(project: string, run: string, thread: string, text: string, done = false) {
    this.expire();
    const member = this.boards.get(key(project, run))?.members.get(thread);
    if (!member) throw new Error(stale);
    this.write(member, text, done);
  }

  update(snap: Snapshot, cwd: string, thread: string | undefined, boardId: unknown, text: unknown, done: unknown = false) {
    const caller = this.caller(snap, cwd, thread);
    if (!caller || caller.member.boardId !== boardId) throw new Error(stale);
    this.write(caller.member, text, done);
    return caller.project;
  }
}
