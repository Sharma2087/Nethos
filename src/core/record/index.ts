// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { landingBrief } from '../landing/memory';
import { answerShared, checkInShared, SharedInputError } from '../shared-context';
import { reviewedCheckIn } from '../memory-review';
import { projectCounts } from '../status';
import crypto from 'node:crypto';
import type { Engine } from '../engine';
import type { Coordinator } from '../coord';
import type { Phase, ThreadView } from '../coord/types';
import { sentDecisions } from '../coord/store';
import type { Branch, Project, Session, Snapshot } from '../types';
import { commitsBetween, comparisonInputs, diffStat } from '../git';
import { readCiToken, type CiTarget } from '../health/ci';
import { branchCi, branchTargets, ciTargetKey, directBranchAccess, type BranchCi, type VerifiedTips } from '../health/branches';
import { ciTargets, healthRoutes } from '../health/routes';
import { knownHealth } from '../health';
import { isOpen, isReady } from '../lifecycle';
import { conflicts, mergeTreeWorks, sandbox } from '../work/integration';
import { DAY, MINUTE, clipEnds, git, pool } from '../util';
import { activeClaims, claimExpiry, computeOverlaps, gather, overlapsFor, pairKey, touching, type BranchWork } from './overlap';
import { ciCheck, collisionCheck, committedCheck, judgeReady, mergeCheck, threadCheck } from './ready';
import { heldFor, mergeNotice } from '../merge-priority';
import { pipelineReview, type PipelineReview } from './pipeline';
import { mismatches } from './packet';
import { agentsMdSection, cleanNote, cleanReport, fromDecision, fromNote, latestReport, mayAddNote, plain, searchDecisions } from './notes';
import { rankNeeds } from './needs';
import { cleanMessage, pending, reduceMessages, type MessageEvent } from './messages';
import { branchOfWorktree, relativeFiles, resolveProject, worktreeOf } from './resolve';
import { appendRecord, readCalls, readRecord } from './store';
import {
  envelope,
  toBranch,
  toLanding,
  toThread,
  type RecordBranch,
  type RecordCall,
  type RecordClaim,
  type RecordContext,
  type RecordDecision,
  type RecordEnvelope,
  type RecordLanding,
  type RecordMessage,
  type RecordNeed,
  type RecordNote,
  type RecordOverlap,
  type RecordPacket,
  type RecordPortfolioRow,
  type RecordReadiness,
  type RecordReport,
  type RecordThread,
} from './schema';

export * from './schema';

// Both the coordinator and the drawer cap history at ten. Keep all five possible
// waiting messages actionable even if newer receipts have filled that history.
function mailboxOrder(a: RecordMessage, b: RecordMessage): number {
  return Number(b.status === 'queued') - Number(a.status === 'queued') || b.at - a.at;
}

/** A request the record cannot serve, with a reason a person or an agent can act on. */
export class RecordError extends Error {
  constructor(
    public code: 'no-project' | 'bad-request' | 'not-found',
    message: string,
  ) {
    super(message);
  }
}

/** Who is asking, as far as it can be told. */
export interface Caller {
  /** `${tool}:${nativeId}`, when the caller named a thread that could be this project's. */
  thread?: string;
  tool?: string;
  /** Nethos knows the thread and it belongs to this project. */
  verified: boolean;
  session?: Session;
}

const THREAD_ID = /^(claude|codex|cursor):[\w.-]{6,100}$/;
const id = () => crypto.randomBytes(6).toString('base64url');

interface Computed {
  base: string;
  at: number;
  /** How long the comparison took, git and all. */
  tookMs: number;
  key: string;
  works: BranchWork[];
  /** Every pair found with somebody on at least one side; `published` is the collision map: somebody on both. */
  all: RecordOverlap[];
  published: RecordOverlap[];
  uncheckedPeers: Map<string, number>;
}

/**
 * The work record: what Nethos alone knows, in the shapes of schema.ts. It joins the engine's
 * snapshot (threads, branches, landings) and the coordinator's reading of each thread to its own
 * files (claims, notes, reports), and works out collisions and evidence. Every fact is computed
 * here, on this machine, with no model. The window, the `nethos` command and the tool server
 * agents call all read it through this class.
 */
export class WorkRecord {
  private computed = new Map<string, Computed>();
  private computing = new Map<string, { base: string; run: Promise<Computed> }>();
  /** Pairs now colliding, per project: when each was first seen, and how badly at last look. */
  private seen = new Map<string, Map<string, { at: number; severity: string }>>();
  private sweeping?: Promise<void>;
  private again = false;
  private tokens = new Map<string, { at: number; has: boolean }>();
  private forkAt = new Map<string, number>();

  constructor(
    private engine: Engine,
    private coord: Coordinator,
  ) {}

  /** After every scan, work out collisions and evidence in the background and hand them to the engine. */
  start(): void {
    this.engine.on('updated', (snap: Snapshot) => this.sweep(snap));
    if (this.engine.snapshot) this.sweep(this.engine.snapshot);
  }

  private sweep(snap: Snapshot): void {
    if (this.sweeping) {
      this.again = true;
      return;
    }
    this.sweeping = (async () => {
      const sessions = new Map(snap.sessions.map((s) => [s.id, s]));
      for (const p of snap.projects) {
        if (!p.commonDir) continue;
        try {
          const c = await this.compute(p, sessions);
          const ready = p.branches.filter((b) => b.state === 'ready').map((b) => b.name);
          // Cache Git evidence independently of the mutable merge order. Engine.judge overlays the current hold.
          const evidence = ready.length ? await this.evidence(p, sessions, ready, c, false, false) : new Map<string, RecordReadiness>();
          if (!this.inputsAreCurrent(p) || c.base !== comparisonInputs(p)) continue;
          this.engine.applyRecord(p.id, { overlaps: c.published, evidence: new Map([...evidence].map(([name, r]) => [name, { head: r.head, verdict: r.verdict, summary: r.summary }])) });
        } catch (e) {
          console.error(`[nethos] record: ${p.name}`, e);
        }
      }
    })().finally(() => {
      this.sweeping = undefined;
      if (this.again && this.engine.snapshot) {
        this.again = false;
        this.sweep(this.engine.snapshot);
      }
    });
  }

  // ---- Who and where ----

  private async scope(ref: string): Promise<{ snap: Snapshot; project: Project; sessions: Map<string, Session> }> {
    const snap = await this.engine.current();
    const project = resolveProject(snap.projects, ref);
    if (!project) throw new RecordError('no-project', ref ? `Nethos tracks no project for ${ref}.` : 'Say which project: a path inside it, or its name.');
    return { snap, project, sessions: new Map(snap.sessions.map((s) => [s.id, s])) };
  }

  /** The thread a caller says it is. One Nethos knows must belong to this project; a brand-new one is taken at its word, unverified. */
  private caller(project: Project, sessions: Map<string, Session>, thread?: string): Caller {
    if (!thread || !THREAD_ID.test(thread)) return { verified: false };
    const tool = thread.slice(0, thread.indexOf(':'));
    const session = sessions.get(thread);
    if (!session) return { thread, tool, verified: false };
    if (!project.sessionIds.includes(thread)) return { verified: false };
    return { thread, tool, verified: true, session };
  }

  private branchAt(project: Project, cwd: string): string | undefined {
    const w = worktreeOf(project, cwd);
    return w ? branchOfWorktree(w) : undefined;
  }

  private async views(project: Project): Promise<Map<string, ThreadView>> {
    return new Map((await this.coord.threadViews(project.id).catch(() => [] as ThreadView[])).map((v) => [v.id, v]));
  }

  // ---- What exists (Part 2) ----

  async threads(ref: string, f: { branch?: string; phase?: string; live?: boolean; kind?: string } = {}): Promise<RecordEnvelope & { threads: RecordThread[] }> {
    const { project, sessions } = await this.scope(ref);
    const views = await this.views(project);
    const threads = project.sessionIds
      .map((sid) => sessions.get(sid))
      .filter((s): s is Session => !!s && !s.closed && (f.kind === 'all' || s.kind === 'main'))
      .map((s) => toThread(s, views.get(s.id)))
      .filter((t) => (!f.branch || t.branch === f.branch) && (!f.phase || t.phase === f.phase) && (!f.live || t.live))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 200);
    return { ...envelope(project), threads };
  }

  async branches(ref: string, f: { state?: string } = {}): Promise<RecordEnvelope & { base: string; branches: RecordBranch[] }> {
    const { project, sessions } = await this.scope(ref);
    const branches = project.branches
      .filter((b) => (f.state === 'all' ? true : f.state ? b.state === f.state && !b.isBase : b.isBase || isOpen(b)))
      .map((b) => ({ ...toBranch(b, sessions), ...(b.evidence ? { evidence: b.evidence } : {}) }));
    return { ...envelope(project), base: project.baseBranch, branches };
  }

  async landed(ref: string, days = 7): Promise<RecordEnvelope & { base: string; landed: RecordLanding[] }> {
    const { project } = await this.scope(ref);
    const since = Date.now() - Math.min(Math.max(days, 1), 90) * DAY;
    return { ...envelope(project), base: project.baseBranch, landed: (project.landed ?? []).filter((l) => l.at >= since).map(toLanding) };
  }

  // ---- Decisions and notes (Part 5) ----

  private notes(project: Project): RecordNote[] {
    return readRecord<RecordNote>(project.slug, 'notes');
  }

  async decisions(ref: string, q: { q?: string; branch?: string; limit?: number } = {}): Promise<RecordEnvelope & { decisions: RecordDecision[] }> {
    const { project } = await this.scope(ref);
    return { ...envelope(project), decisions: searchDecisions(sentDecisions(project), this.notes(project), { ...q, kinds: ['decision', 'risk'] }) };
  }

  async note(input: { cwd: string; thread?: string; kind?: unknown; text?: unknown; requestId?: unknown }): Promise<RecordEnvelope & { ok: boolean; message: string }> {
    const { project, sessions, snap } = await this.scope(input.cwd);
    if (input.requestId !== undefined) {
      try {
        const ok = answerShared(snap, project, input.thread, input.requestId, input.text);
        return {
          ...envelope(project),
          ok,
          message: ok
            ? 'Reply saved for human review. It has not been shared.'
            : 'This request is unavailable or already answered. Check my_context again.',
        };
      } catch (e) {
        if (e instanceof SharedInputError) throw new RecordError('bad-request', e.message);
        throw e;
      }
    }
    const cleaned = cleanNote(input);
    if ('error' in cleaned) throw new RecordError('bad-request', cleaned.error);
    const who = this.caller(project, sessions, input.thread);
    const branch = who.session?.branch ?? this.branchAt(project, input.cwd);
    const all = this.notes(project);
    const may = mayAddNote(all, who.thread ?? branch ?? '', cleaned.text, Date.now());
    if (!may.ok) return { ...envelope(project), ok: false, message: may.why };
    const note: RecordNote = {
      id: id(),
      at: Date.now(),
      ...(who.thread ? { thread: who.thread, tool: who.tool } : {}),
      ...(who.session ? { title: plain(who.session.title, 120) } : {}),
      verified: who.verified,
      ...(branch ? { branch, head: project.branches.find((b) => b.name === branch)?.head } : {}),
      ...cleaned,
      source: 'agent',
    };
    appendRecord(project.slug, 'notes', note);
    return { ...envelope(project), ok: true, message: `Recorded as a ${note.kind} note${branch ? ` on ${branch}` : ''}. Other agents see it marked as unverified.` };
  }

  /** What agents left in this project, newest first, as written: the window shows them with a marker. */
  async agentNotes(ref: string): Promise<RecordEnvelope & { notes: RecordNote[] }> {
    const { project } = await this.scope(ref);
    return { ...envelope(project), notes: this.notes(project).sort((a, b) => b.at - a.at).slice(0, 60) };
  }

  /** The chosen decisions and notes as a section for a repository's AGENTS.md. It is handed back as text; nothing is written. */
  async agentsMd(ref: string, ids: string[]): Promise<RecordEnvelope & { text: string; count: number }> {
    const { project } = await this.scope(ref);
    const want = new Set(ids.slice(0, 200));
    const all = [...sentDecisions(project).map(fromDecision), ...this.notes(project).map(fromNote)];
    const picked = want.size ? all.filter((d) => want.has(d.id)) : all.filter((d) => d.source === 'you').sort((a, b) => b.at - a.at).slice(0, 25);
    return { ...envelope(project), text: agentsMdSection(picked), count: picked.length };
  }

  // ---- Collisions (Part 3) ----

  private claims(project: Project): RecordClaim[] {
    return readRecord<RecordClaim>(project.slug, 'claims');
  }

  private inputsAreCurrent(project: Project): boolean {
    const current = this.engine.snapshot?.projects.find((p) => p.id === project.id);
    return !!current && comparisonInputs(current) === comparisonInputs(project);
  }

  private cachedComparison(project: Project): Computed | undefined {
    const hit = this.computed.get(project.id);
    return hit?.base === comparisonInputs(project) ? hit : undefined;
  }

  /** Compare work against this base. Coalesce scans for a minute only while the same tips remain current. */
  private compute(project: Project, sessions: Map<string, Session>, extra: string[] = [], force = false): Promise<Computed> {
    const now = Date.now();
    const base = comparisonInputs(project);
    const hit = this.cachedComparison(project);
    const want = [...new Set([...project.branches.filter((b) => b.state === 'ready').map((b) => b.name), ...extra])].sort();
    const claims = this.claims(project);
    const key = JSON.stringify([
      project.branches.map((b) => [b.name, b.head, b.state, b.dirty]),
      project.worktrees.map((w) => w.status?.checkedAt ?? 0),
      project.sessionIds.flatMap(id => {
        const s = sessions.get(id);
        return s?.kind === 'main' && !s.closed && (s.live || now - s.updatedAt < DAY)
          ? [[s.id,s.branch,s.reportedBranch,s.live,s.status?.status]] : [];
      }),
      claims.length,
      want,
    ]);
    const covered = hit && extra.every((n) => hit.works.some((w) => w.branch === n) || !project.branches.some((b) => b.name === n && b.exists));
    // An incomplete Git response is retryable. The commit-pair cache still
    // handles the successful comparisons when a scan needs another attempt.
    const incomplete = hit?.all.some(o => o.merge === 'unknown' && o.severity === 'same-files' && o.a.head && o.b.head);
    if (hit && covered && !force && !incomplete && (hit.key === key || (!extra.length && now - hit.at < MINUTE))) return Promise.resolve(hit);
    const running = this.computing.get(project.id);
    if (running?.base === base && !extra.length && !force) return running.run;
    const run = (async (): Promise<Computed> => {
      const views = await this.views(project);
      // A thread that has handed back since it claimed is no longer about to change anything.
      const handedBack = (thread: string) => {
        const v = views.get(thread);
        return v && v.phase !== 'working' && v.phase !== 'approval' ? v.since : undefined;
      };
      const live = activeClaims(claims, now, handedBack);
      const works = await gather(project, sessions, live, now, new Set(want));
      const seen = this.seenFor(project);
      const uncheckedPeers = new Map<string, number>();
      const all = await computeOverlaps(project, works, (k) => seen.get(k)?.at ?? now, undefined, uncheckedPeers);
      // The map shows collisions between two pieces of work in flight. A branch somebody is on against an
      // idle one is kept in `all`: a branch's own list and its readiness use it, the map and Signals do not.
      const published = all.filter((o) => o.a.threads.length > 0 && o.b.threads.length > 0);
      return { base, at: now, tookMs: Date.now() - now, key, works, all, published, uncheckedPeers };
    })().then((c) => {
      if (base === comparisonInputs(project) && this.inputsAreCurrent(project) && this.computing.get(project.id)?.run === run) {
        this.track(project, c.published, now);
        this.computed.set(project.id, c);
      }
      return c;
    }).finally(() => {
      if (this.computing.get(project.id)?.run === run) this.computing.delete(project.id);
    });
    this.computing.set(project.id, { base, run });
    return run;
  }

  private seenFor(project: Project): Map<string, { at: number; severity: string }> {
    let seen = this.seen.get(project.id);
    if (!seen) {
      // Pairs the log has seen start and not end are still open from before this launch.
      seen = new Map();
      for (const e of readRecord<{ at: number; event: string; key: string; severity: string }>(project.slug, 'overlaps')) {
        if (e.event === 'seen') seen.set(e.key, { at: e.at, severity: e.severity });
        else seen.delete(e.key);
      }
      this.seen.set(project.id, seen);
    }
    return seen;
  }

  /** The measurement: one line when a pair first collides, one when it stops, with its last severity. */
  private track(project: Project, list: RecordOverlap[], now: number): void {
    const seen = this.seenFor(project);
    const current = new Set<string>();
    for (const o of list) {
      const key = pairKey(o.a.branch, o.b.branch);
      current.add(key);
      const prev = seen.get(key);
      if (!prev) appendRecord(project.slug, 'overlaps', { at: now, event: 'seen', key, a: o.a.branch, b: o.b.branch, severity: o.severity, crossTool: o.crossTool, files: o.fileCount });
      seen.set(key, { at: prev?.at ?? now, severity: o.severity });
    }
    for (const [key, v] of [...seen]) {
      if (current.has(key)) continue;
      appendRecord(project.slug, 'overlaps', { at: now, event: 'ended', key, severity: v.severity, lastedMs: now - v.at });
      seen.delete(key);
    }
  }

  async overlaps(ref: string, branch?: string): Promise<RecordEnvelope & { branch?: string; overlaps: RecordOverlap[]; pairsChecked: number; branchesCompared: number; tookMs: number }> {
    const { project, sessions } = await this.scope(ref);
    const c = await this.compute(project, sessions, branch ? [branch] : []);
    // For one branch every pair counts, an idle other side included; the map itself needs somebody on both.
    const list = branch ? overlapsFor(c.all, branch) : c.published;
    return { ...envelope(project), ...(branch ? { branch } : {}), overlaps: list.slice(0, 50), pairsChecked: c.all.length, branchesCompared: c.works.length, tookMs: c.tookMs };
  }

  async claim(input: { cwd: string; thread?: string; files?: unknown; intent?: unknown }): Promise<
    RecordEnvelope & { claimed: string[]; refused: string[]; branch?: string; others: ReturnType<typeof touching>; expiresAt?: number }
  > {
    const { project, sessions } = await this.scope(input.cwd);
    const tree = worktreeOf(project, input.cwd);
    if (!tree) throw new RecordError('bad-request', 'This folder is not inside one of the project’s checkouts, so its files cannot be placed.');
    const { ok, refused } = relativeFiles(tree.path, input.cwd, Array.isArray(input.files) ? input.files.map(String) : []);
    const who = this.caller(project, sessions, input.thread);
    const branch = who.session?.branch ?? branchOfWorktree(tree);
    if (!ok.length) return { ...envelope(project), claimed: [], refused, branch, others: [] };
    const now = Date.now();
    const claim: RecordClaim = {
      id: id(),
      at: now,
      ...(who.thread ? { thread: who.thread, tool: who.tool } : {}),
      verified: who.verified,
      branch,
      worktree: tree.path,
      files: ok,
      ...(plain(input.intent, 200) ? { intent: plain(input.intent, 200) } : {}),
      expiresAt: claimExpiry(now),
    };
    appendRecord(project.slug, 'claims', claim);
    const c = await this.compute(project, sessions, [], true);
    return { ...envelope(project), claimed: ok, refused, branch, others: touching(c.works, ok, branch), expiresAt: claim.expiresAt };
  }

  /** Who is on a branch, or has the given files in flight. */
  async whoIsOn(input: { cwd: string; branch?: string; files?: unknown }): Promise<RecordEnvelope & { branch?: string; threads: RecordThread[]; files: ReturnType<typeof touching> }> {
    const { project, sessions } = await this.scope(input.cwd);
    const branch = input.branch || this.branchAt(project, input.cwd);
    const files = Array.isArray(input.files) ? input.files.map(String) : [];
    const tree = worktreeOf(project, input.cwd);
    const rel = files.length && tree ? relativeFiles(tree.path, input.cwd, files).ok : [];
    const views = await this.views(project);
    const threads = branch
      ? project.sessionIds
          .map((sid) => sessions.get(sid))
          .filter((s): s is Session => !!s && s.kind === 'main' && !s.closed && s.branch === branch)
          .map((s) => toThread(s, views.get(s.id)))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 20)
      : [];
    const c = rel.length ? await this.compute(project, sessions) : undefined;
    return { ...envelope(project), ...(branch ? { branch } : {}), threads, files: c ? touching(c.works, rel) : [] };
  }

  // ---- Ready on evidence (Part 4) ----

  /**
   * CI is only asked where you have connected it: a saved token for the forge, or a base health
   * check that already reads it. A private repository with no token gets no request at all.
   */
  private async ciAllowed(project: Project, t: CiTarget, refresh: boolean): Promise<boolean> {
    if (!directBranchAccess(t,healthRoutes.route(project,t))) return false;
    if (knownHealth(project)?.ci.some(c => ciTargetKey(c.target)===ciTargetKey(t) &&
        c.access?.via==='direct' && c.connected && !c.error)) return true;
    const key=JSON.stringify([project.id,ciTargetKey(t),healthRoutes.version(project)]);
    let hit = this.tokens.get(key);
    if (refresh || !hit || Date.now() - hit.at > (hit.has ? 10 * MINUTE : MINUTE)) {
      hit = { at: Date.now(), has: !!(await readCiToken(t).catch(() => ({ token: undefined }))).token };
      if (this.tokens.size>=256) this.tokens.clear();
      this.tokens.set(key, hit);
    }
    return hit.has;
  }

  private async ci(project: Project, names: string[], refresh = false): Promise<Map<string, PipelineReview>> {
    const out = new Map<string, PipelineReview>();
    const version = healthRoutes.version(project);
    const targets = branchTargets(project);
    if (!targets.length) {
      const configured = ciTargets(project);
      const target = configured.find(t => healthRoutes.route(project,t).primary) ??
        configured.find(t => !healthRoutes.route(project,t).implicit) ?? configured[0];
      const skip = !target ? 'unsupported' : 'local';
      for (const name of names) out.set(name, pipelineReview(undefined, [{target, skip}]));
      return out;
    }
    if (targets.every(({target,access}) => access.implicit && !directBranchAccess(target,access))) {
      for (const name of names) out.set(name, pipelineReview(undefined, targets.map(({target})=>({target,skip:'choose'}))));
      return out;
    }
    const heads = new Map(project.branches.map(b => [b.name, b.head]));
    const published: VerifiedTips = new Map();
    await pool(names, 4, async name => {
      const head = heads.get(name);
      if (!head) return;
      for (const {target:t} of targets) {
        const ref = 'refs/remotes/' + t.remote + '/' + name;
        if ((await git(project.root, ['rev-parse', '--verify', '-q', ref])).stdout.trim() !== head) continue;
        const key = ciTargetKey(t);
        if (!published.has(key)) published.set(key,new Map());
        published.get(key)!.set(name,head);
      }
    });
    const verified = new Map(published);
    for (const {target:t, access} of targets) {
      const key = ciTargetKey(t);
      if (access.via === 'direct' && verified.has(key) &&
          (!directBranchAccess(t,access) || !await this.ciAllowed(project,t,refresh))) verified.delete(key);
    }
    const requested = names.filter(name => [...verified.values()].some(tips => tips.has(name))).slice(0,30);
    const rows = requested.length && version === healthRoutes.version(project)
      ? await branchCi(project, requested, verified, refresh).catch(() => [] as BranchCi[]) : [];
    for (const name of names) {
      const head = heads.get(name);
      const matching = targets.filter(({target}) => published.get(ciTargetKey(target))?.has(name));
      if (version !== healthRoutes.version(project)) out.set(name, pipelineReview(head,[{skip:'changed'}]));
      else if (!matching.length) out.set(name, pipelineReview(head,[{target:targets.length === 1 ? targets[0].target : undefined,skip:'unpublished'}]));
      else out.set(name, pipelineReview(head, matching.map(({target, access}) => {
        if (access.implicit && !directBranchAccess(target,access)) return {target, skip:'choose'};
        if (!verified.has(ciTargetKey(target))) return {target, skip:'access'};
        if (!requested.includes(name)) return {target, skip:'limit'};
        const row = rows.find(r => r.branch === name && r.address === target.host + '/' + target.project);
        if (access.via === 'claude' || access.via === 'codex') {
          if (access.noPipelines) return {target, skip:'limited'};
          const agent = {target, id:access.id, via:access.via, pushOnly:access.pushOnly, checkedAt:row?.checkedAt};
          return row ? {target, row, agent} : {target, skip:'agent', agent};
        }
        return row ? {target,row} : {target,skip:'unavailable'};
      })));
    }
    return out;
  }

  /** Refresh one published revision without reloading messages or running any checks. */
  async refreshPipeline(project: Project, branch: string, head: string) {
    const b = project.branches.find(b => b.name === branch && !b.isBase && b.head === head);
    if (!b || !head) return;
    return (await this.ci(project, [branch], true)).get(branch);
  }

  /** The phase of a branch's latest main thread, read past the board's lookback. */
  private async latest(project: Project, sessions: Map<string, Session>, views: Map<string, ThreadView>, b: Branch): Promise<{ session?: Session; phase?: Phase; view?: ThreadView }> {
    const session = b.sessionIds
      .map((sid) => sessions.get(sid))
      .filter((s): s is Session => !!s && s.kind === 'main' && !s.closed)
      .sort((x, y) => y.updatedAt - x.updatedAt)[0];
    if (!session) return {};
    const view = views.get(session.id);
    if (view && view.phase !== 'quiet') return { session, phase: view.phase, view };
    return { session, phase: (await this.coord.phaseNow(session).catch(() => undefined))?.phase, view };
  }

  private async evidence(project: Project, sessions: Map<string, Session>, names: string[], c: Computed, includePaths = false, includeOrder = true, pipelines?: Map<string, PipelineReview>): Promise<Map<string, RecordReadiness>> {
    const out = new Map<string, RecordReadiness>();
    const branches = names.map((n) => project.branches.find((b) => b.name === n)).filter((b): b is Branch => !!b && !b.isBase);
    if (!branches.length) return out;
    const views = await this.views(project);
    const baseSha = project.branches.find((b) => b.isBase)?.head ?? '';
    const ci = pipelines ?? await this.ci(project, branches.map((b) => b.name));
    const canMerge = await mergeTreeWorks();
    const sb = canMerge && baseSha && project.commonDir ? await sandbox(project.commonDir, baseSha) : undefined;
    try {
      await pool(branches, 4, async (b) => {
        const { session, phase } = await this.latest(project, sessions, views, b);
        const merged = sb && b.head ? await conflicts(sb, baseSha, b.head) : undefined;
        const row = ci.get(b.name);
        const hold = includeOrder && heldFor(project, b.name);
        out.set(
          b.name,
          judgeReady(b.name, b.head, [
            ...(hold ? [{ id:'order' as const, state:'fail' as const, reason:hold }] : []),
            threadCheck(session?.status?.strength === 'stale' || session?.status?.status === 'unknown' ? undefined : phase, !!session, b.sessionIds.some(id => { const s = sessions.get(id); return s?.kind === 'main' && !!s.live; })),
            committedCheck(b.dirty),
            row?.check ?? ciCheck(undefined, 'not checked'),
            mergeCheck(merged, !canMerge ? 'git older than 2.38' : !b.head ? 'the branch has no commit' : undefined, includePaths),
            collisionCheck(c.all, b.name, c.uncheckedPeers.get(b.name)),
          ]),
        );
      });
    } finally {
      await sb?.done();
    }
    return out;
  }

  private branchOf(project: Project, cwd: string, branch?: string): Branch {
    const name = branch || this.branchAt(project, cwd);
    const b = name ? project.branches.find((x) => x.name === name) : undefined;
    if (!b) throw new RecordError('not-found', name ? `Nethos knows no branch ${name} in ${project.name}.` : 'This folder is not on a branch Nethos tracks; name one.');
    return b;
  }

  async ready(ref: string, branch?: string): Promise<RecordEnvelope & { readiness?: RecordReadiness; lifecycle: string; message?: string }> {
    const { project, sessions } = await this.scope(ref);
    const b = this.branchOf(project, ref, branch);
    if (b.isBase) return { ...envelope(project), lifecycle: b.state, message: `${b.name} is the base branch: there is nothing to merge it into.` };
    if (b.state === 'merged') return { ...envelope(project), lifecycle: b.state, message: `${b.name} has nothing ${project.baseBranch} lacks: it is merged, or was never started.` };
    const c = await this.compute(project, sessions, [b.name]);
    return { ...envelope(project), lifecycle: b.state, readiness: (await this.evidence(project, sessions, [b.name], c)).get(b.name) };
  }

  /** Every branch the lifecycle calls ready beside what the evidence says: the before and after of Part 4. */
  async readyAll(ref: string): Promise<RecordEnvelope & { rows: RecordReadiness[] }> {
    const { project, sessions } = await this.scope(ref);
    const names = project.branches.filter((b) => b.state === 'ready').map((b) => b.name);
    const c = await this.compute(project, sessions, names);
    return { ...envelope(project), rows: [...(await this.evidence(project, sessions, names, c)).values()] };
  }

  async report(input: { cwd: string; thread?: string; summary?: unknown; checks?: unknown; open?: unknown }): Promise<RecordEnvelope & { ok: boolean; message: string; branch?: string }> {
    const { project, sessions } = await this.scope(input.cwd);
    const cleaned = cleanReport(input);
    if ('error' in cleaned) throw new RecordError('bad-request', cleaned.error);
    const who = this.caller(project, sessions, input.thread);
    const branch = who.session?.branch ?? this.branchAt(project, input.cwd);
    const report: RecordReport = {
      id: id(),
      at: Date.now(),
      ...(who.thread ? { thread: who.thread, tool: who.tool } : {}),
      verified: who.verified,
      ...(branch ? { branch, head: project.branches.find((b) => b.name === branch)?.head } : {}),
      ...cleaned,
    };
    appendRecord(project.slug, 'reports', report);
    return { ...envelope(project), ok: true, branch, message: `Report recorded${branch ? ` for ${branch}` : ''}. It is shown as what you say, beside what CI, git and the collision map show.` };
  }

  /**
   * The review packet for a branch. `withMessage` adds the end of the thread's last message, which
   * is transcript text: only the window asks for it, never the door agents and scripts use.
   */
  async packet(ref: string, branch?: string, withMessage = false): Promise<RecordEnvelope & { packet: RecordPacket }> {
    const { project, sessions } = await this.scope(ref);
    const b = this.branchOf(project, ref, branch);
    const views = await this.views(project);
    const c = await this.compute(project, sessions, [b.name]);
    const pipelines = await this.ci(project, b.isBase ? [] : [b.name]);
    const ci = pipelines.get(b.name)?.ci;
    const readiness = (await this.evidence(project, sessions, [b.name], c, withMessage, true, pipelines)).get(b.name) ?? judgeReady(b.name, b.head, [threadCheck(undefined, false), committedCheck(b.dirty), ciCheck(undefined, 'not checked'), mergeCheck(undefined, 'the base branch'), collisionCheck(c.all, b.name)]);
    const { session, phase, view } = await this.latest(project, sessions, views, b);
    const report = latestReport(readRecord<RecordReport>(project.slug, 'reports'), b.name);
    const can = b.exists && !b.isBase && !!project.commonDir;
    const baseHead = project.branches.find(item => item.isBase)?.head;
    const base = baseHead || `refs/heads/${project.baseBranch}`;
    const head = b.head || `refs/heads/${b.name}`;
    const [size, commits] = can ? await Promise.all([diffStat(project.root, base, head), commitsBetween(project.root, base, head, 10)]) : [undefined, []];
    let movedBy: number | undefined;
    if (report?.head && b.head && report.head !== b.head) {
      const n = Number((await git(project.root, ['rev-list', '--count', `${report.head}..${b.head}`])).stdout.trim());
      movedBy = Number.isFinite(n) && n > 0 ? n : undefined;
    }
    const thread = session ? toThread(session, view) : undefined;
    const last = withMessage && session ? (await this.coord.phaseNow(session).catch(() => undefined))?.turn?.reply : undefined;
    const decisions = searchDecisions(sentDecisions(project), this.notes(project), { branch: b.name, limit: 10, kinds: ['decision', 'risk', 'handoff'] });
    const open = [...(thread?.ask ? [`The thread is waiting on you: ${thread.ask}`] : []), ...(report?.open ?? [])];
    const overlaps = overlapsFor(c.all, b.name);
    return {
      ...envelope(project),
      packet: {
        branch: b.name,
        base: project.baseBranch,
        baseHead,
        ...(b.head ? { head: b.head } : {}),
        says: { ...(report ? { report } : {}), ...(thread ? { thread } : {}), ...(last ? { lastMessage: clipEnds(last, 1500) } : {}) },
        evidence: {
          readiness,
          ...(size ? { size } : {}),
          commits: { count: b.ahead ?? commits.length, newest: commits.map((x) => ({ sha: x.sha, subject: x.subject, at: x.at })) },
          ...(ci ? { ci } : {}),
          overlaps: withMessage ? overlaps : overlaps.slice(0, 12),
          ...(c.uncheckedPeers.has(b.name) ? { uncheckedPeers: c.uncheckedPeers.get(b.name) } : {}),
          ...(b.behind !== undefined ? { behind: b.behind } : {}),
        },
        decisions,
        open,
        mismatches: mismatches({ report, phase, dirty: b.dirty, head: b.head, movedBy, ci }),
      },
    };
  }

  // ---- The caller's briefing ----

  /** The window may address only a thread the snapshot places in one of its projects. */
  private async messageThread(threadId: string): Promise<{ project: Project; session: Session; snap: Snapshot }> {
    const snap = await this.engine.current();
    const session = snap.sessions.find((s) => s.id === threadId);
    const candidates = snap.projects.filter(p => p.sessionIds.includes(threadId) && (!session?.projectId || p.id === session.projectId));
    const project = candidates.length === 1 ? candidates[0] : undefined;
    if (!session || !project) throw new RecordError('not-found', 'That thread is no longer tracked.');
    return { project, session, snap };
  }

  /** Queueing starts no turn. This is called only by the window's routes, never the record routes. */
  async queueMessage(threadId: string, raw: unknown, beforeQueue?: (snapshot: Snapshot) => void): Promise<RecordEnvelope & { message: RecordMessage }> {
    const { project, session, snap } = await this.messageThread(threadId);
    if (session.closed) throw new RecordError('bad-request', 'This thread is closed in Nethos. Reopen it before leaving a message.');
    const cleaned = cleanMessage(raw);
    if ('error' in cleaned) throw new RecordError('bad-request', cleaned.error);
    const now = Date.now();
    const messages = reduceMessages(readRecord(project.slug, 'messages'), now);
    if (messages.filter((m) => m.to === threadId && m.status === 'queued').length >= 5) throw new RecordError('bad-request', 'Five messages are already waiting for this thread.');
    const worktree = worktreeOf(project, session.worktreePath ?? session.cwd)?.path;
    const message: RecordMessage = { id: id(), at: now, to: threadId, ...cleaned, status: 'queued', ...(worktree ? { worktree } : {}), ...(session.branch ? { branch: session.branch } : {}) };
    const { status: _status, ...queued } = message;
    beforeQueue?.(this.engine.snapshot ?? snap);
    appendRecord(project.slug, 'messages', { event: 'queued', ...queued } satisfies MessageEvent);
    try {
      this.coord.note(project.id, { at: now, kind: 'queued', text: `You left a message for “${plain(session.title, 70)}”`, threadId, tool: session.tool, branch: session.branch });
    } catch {
      /* The message is saved: a timeline failure must not invite a duplicate queue. */
    }
    return { ...envelope(project), message };
  }

  async cancelMessage(threadId: string, messageId: string): Promise<RecordEnvelope & { ok: boolean; status: RecordMessage['status'] }> {
    const { project } = await this.messageThread(threadId);
    const receipt = () => {
      const message = reduceMessages(readRecord(project.slug, 'messages')).find((m) => m.id === messageId && m.to === threadId);
      if (!message) throw new RecordError('not-found', 'That message is no longer here.');
      return message.status;
    };
    let status = receipt();
    if (status === 'queued') {
      appendRecord(project.slug, 'messages', { event: 'cancelled', id: messageId, at: Date.now() } satisfies MessageEvent);
      // A check-in may have appended its delivery first. The first terminal event wins.
      status = receipt();
      try {
        this.coord.mailboxChanged(project.id);
      } catch {
        /* The cancellation is saved even if a window listener fails. */
      }
    }
    return { ...envelope(project), ok: status === 'cancelled', status };
  }

  /** Full project mailbox for the coordinator to count waiting messages in one read. */
  async projectMessages(ref: string): Promise<RecordMessage[]> {
    const { project } = await this.scope(ref);
    return reduceMessages(readRecord(project.slug, 'messages')).sort(mailboxOrder);
  }

  /** Waiting messages, followed by recent receipts for this recipient. */
  async messagesFor(threadId: string): Promise<RecordMessage[]> {
    const { project } = await this.messageThread(threadId);
    return reduceMessages(readRecord(project.slug, 'messages')).filter((m) => m.to === threadId).sort(mailboxOrder).slice(0, 10);
  }

  private waitingMessages(project: Project, who: Caller, input: { cwd: string; thread?: string }): RecordMessage[] {
    // A named caller rejected by `caller` is not anonymous: it cannot borrow Cursor's fallback.
    if (input.thread && !who.thread) return [];
    const worktree = worktreeOf(project, input.cwd)?.path;
    return pending(reduceMessages(readRecord(project.slug, 'messages')), { thread: who.thread, worktree });
  }

  private deliveredMessages(project: Project, messages: RecordMessage[], by: 'thread' | 'checkout'): void {
    for (const m of messages) {
      try {
        const at = Date.now();
        appendRecord(project.slug, 'messages', { event: 'delivered', id: m.id, at, by } satisfies MessageEvent);
        try {
          const session = this.engine.snapshot?.sessions.find((s) => s.id === m.to);
          this.coord.note(project.id, { at, kind: 'delivered', text: `“${plain(session?.title ?? m.to, 70)}” picked up your message`, threadId: m.to, tool: session?.tool ?? m.to.split(':')[0], branch: m.branch });
        } catch {
          /* Timeline failure cannot consume a message without returning it. */
        }
      } catch (e) {
        // The answer already contains the message. Return it even if marking it fails: a repeat is
        // acceptable, but an error here would hide any earlier messages already marked delivered.
        console.error('[nethos] record: a delivered message could not be marked; it may be shown again.', e);
      }
    }
  }

  /** The same delivery as context, without computing a briefing or touching collision caches. */
  async inbox(input: { cwd: string; thread?: string }): Promise<RecordEnvelope & { thread?: string; mergeOrder?: string; messages: RecordContext['messages'] }> {
    const { project, sessions } = await this.scope(input.cwd);
    const who = this.caller(project, sessions, input.thread);
    const waiting = this.waitingMessages(project, who, input);
    const mergeOrder = mergeNotice(project, who.session?.branch ?? this.branchAt(project, input.cwd));
    const answer = { ...envelope(project), ...(mergeOrder && {mergeOrder}), thread: who.session?.id, messages: waiting.map(({ id, at, text }) => ({ id, at, text })) };
    this.deliveredMessages(project, waiting, who.thread ? 'thread' : 'checkout');
    return answer;
  }

  /** When a branch last shared history with base: what landed after that is news to it. */
  private async forkedAt(project: Project, b: Branch): Promise<number | undefined> {
    const baseSha = project.branches.find((x) => x.isBase)?.head;
    if (!baseSha || !b.head || b.isBase) return;
    const key = `${baseSha}:${b.head}`;
    if (!this.forkAt.has(key)) {
      const mb = (await git(project.root, ['merge-base', baseSha, b.head])).stdout.trim();
      const at = mb ? Number((await git(project.root, ['show', '-s', '--format=%ct', mb])).stdout.trim()) * 1000 : NaN;
      if (this.forkAt.size > 2000) this.forkAt.clear();
      if (Number.isFinite(at)) this.forkAt.set(key, at);
    }
    return this.forkAt.get(key);
  }

  async context(input: { cwd: string; thread?: string }): Promise<RecordContext> {
    const { snap, project, sessions } = await this.scope(input.cwd);
    const views = await this.views(project);
    const who = this.caller(project, sessions, input.thread);
    const branch = who.session?.branch ?? this.branchAt(project, input.cwd);
    const b = branch ? project.branches.find((x) => x.name === branch) : undefined;
    const others = project.sessionIds
      .map((sid) => sessions.get(sid))
      .filter((s): s is Session => !!s && s.kind === 'main' && !s.closed && !!branch && s.branch === branch && s.id !== who.thread && (!!s.live || Date.now() - s.updatedAt < 7 * DAY))
      .sort((x, y) => y.updatedAt - x.updatedAt)
      .slice(0, 8)
      .map((s) => toThread(s, views.get(s.id)));
    const c = project.commonDir ? await this.compute(project, sessions, branch ? [branch] : []) : undefined;
    const since = (b && (await this.forkedAt(project, b))) ?? Date.now() - 7 * DAY;
    const landed = (project.landed ?? []).filter((l) => l.at > since && l.branch !== branch);
    const feature = [...views.values()].find((v) => v.branch === branch && v.feature)?.feature;
    const all = sentDecisions(project);
    const notes = this.notes(project);
    // Decisions about this branch first, then about the feature it belongs to.
    const mine = searchDecisions(all, notes, { branch, limit: 5, kinds: ['decision', 'risk'] });
    const more = feature && mine.length < 5 ? searchDecisions(all.filter((d) => d.branch !== branch), [], { feature: feature.id, limit: 5 - mine.length }) : [];
    const waiting = this.waitingMessages(project, who, input);
    let reviewed: string[] = [];
    if (!snap.projects.some(p => p.id !== project.id && p.slug === project.slug)) {
      try { reviewed = reviewedCheckIn(project,branch,branch ? mine.filter(d=>d.source !== 'agent').map(d=>[d.question,d.text].join(' ')) : []); } catch { /* Keep the other briefing sections available. */ }
    }
    let shared: RecordContext['shared'];
    // Drop a late result if a rescan remapped the caller while computing the briefing.
    const latest = this.engine.snapshot ?? snap;
    const current = latest.projects.find(p=>p.id === project.id);
    if (current && who.verified) {
      try { shared = checkInShared(latest,current,who.thread); } catch { /* Ordinary check-ins remain available. */ }
    }
    const answer: RecordContext = {
      mergeOrder: mergeNotice(current ?? project, branch),
      ...(shared ? {shared} : {}),
      ...(reviewed.length ? {reviewedEvidence:reviewed} : {}),
      landingBrief:landingBrief(project,undefined,Date.now(),branch??''),
      ...envelope(project),
      cwd: input.cwd,
      ...(branch ? { branch } : {}),
      base: project.baseBranch || undefined,
      ...(b?.ahead !== undefined ? { ahead: b.ahead } : {}),
      ...(b?.behind !== undefined ? { behind: b.behind } : {}),
      ...(who.session ? { you: toThread(who.session, views.get(who.session.id)) } : {}),
      others,
      overlaps: c && branch ? overlapsFor(c.all, branch).slice(0, 8) : [],
      landed: { count: landed.length, newest: landed.slice(0, 5).map(toLanding) },
      decisions: branch ? [...mine, ...more] : searchDecisions(all, notes, { limit: 5 }),
      notes: branch ? searchDecisions([], notes.filter((x) => x.thread !== who.thread || !who.thread), { branch, limit: 3, kinds: ['handoff'] }) : [],
      messages: waiting.map(({ id, at, text }) => ({ id, at, text })),
    };
    this.deliveredMessages(project, waiting, who.thread ? 'thread' : 'checkout');
    return answer;
  }

  // ---- One place to manage (Part 6) ----

  async needs(): Promise<RecordEnvelope & { needs: RecordNeed[] }> {
    const snap = await this.engine.current();
    const sessions = new Map(snap.sessions.map((s) => [s.id, s]));
    const inputs = [];
    for (const project of snap.projects) inputs.push({ project, sessions, views: [...(await this.views(project)).values()], overlaps: this.cachedComparison(project)?.published ?? [] });
    return { ...envelope(), needs: rankNeeds(inputs).slice(0, 60) };
  }

  async portfolio(): Promise<RecordEnvelope & { projects: RecordPortfolioRow[] }> {
    const snap = await this.engine.current();
    const sessions = new Map(snap.sessions.map((s) => [s.id, s]));
    const week = Date.now() - 7 * DAY;
    const projects: RecordPortfolioRow[] = [];
    for (const p of snap.projects) {
      const mains = p.sessionIds.map((sid) => sessions.get(sid)).filter((s): s is Session => !!s && s.kind === 'main' && !s.closed);
      const views = [...(await this.views(p)).values()];
      projects.push({
        project: { id: p.id, name: p.name },
        ...projectCounts(mains.map(s => s.status), Date.now()),
        live: mains.filter((s) => s.activity === 'live').length,
        active: mains.filter((s) => s.activity === 'live' || s.activity === 'active').length,
        open: p.branches.filter(isOpen).length,
        ready: p.branches.filter(isReady).length,
        waiting: views.filter((v) => v.phase === 'asked' || v.phase === 'approval').length,
        conflicts: (this.cachedComparison(p)?.published ?? []).filter((o) => o.severity === 'conflict').length,
        landed7: (p.landed ?? []).filter((l) => l.at >= week).length,
        lastActivityAt: p.lastActivityAt,
      });
    }
    return { ...envelope(), projects };
  }

  /** Close or reopen threads and branches in Nethos only. The tools themselves, and git, are untouched. */
  async trackWork(input: { project: string; threads?: unknown; branches?: unknown; closed?: unknown }): Promise<RecordEnvelope & { ok: boolean; message: string }> {
    const { project } = await this.scope(input.project);
    const list = (v: unknown) => (Array.isArray(v) ? v.map(String).slice(0, 50) : []);
    const threads = list(input.threads).filter((t) => project.sessionIds.includes(t));
    const branches = list(input.branches).filter((n) => project.branches.some((b) => b.name === n && !b.isBase));
    if (!threads.length && !branches.length) throw new RecordError('bad-request', `Nothing named matches a thread or branch of ${project.name}.`);
    const closed = input.closed !== false;
    await this.engine.track(project.id, { sessions: threads, branches, closed });
    const what = [threads.length ? `${threads.length} thread${threads.length === 1 ? '' : 's'}` : '', branches.length ? `${branches.length} branch${branches.length === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' and ');
    return { ...envelope(project), ok: true, message: `${closed ? 'Closed' : 'Reopened'} ${what} in Nethos. Nothing changed in the tools or in git.` };
  }

  /** The last call each agent thread made, newest first: what the Connect page shows as "Seen from agents". */
  seenFromAgents(limit = 12): RecordCall[] {
    const last = new Map<string, RecordCall>();
    for (const c of readCalls()) if (c.via === 'mcp') last.set(c.thread ?? `unknown:${c.project ?? ''}`, c);
    return [...last.values()].sort((a, b) => b.at - a.at).slice(0, limit);
  }
}
