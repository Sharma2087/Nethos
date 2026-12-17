// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { projectCounts, workingAt, STATUS_LIMITS } from './status';
import { StatusScan } from './status-scan';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Activity, Branch, FolderInfo, Project, ProjectSummary, Session, Snapshot, SourceHealth, Worktree } from './types';
import { landedOnBase } from './landed';
import { changePriority, heldFor, priorityFor, reconcilePriority, type PriorityChange } from './merge-priority';
import { SOURCES, sourceById, type ProjectHint } from './sources';
import { ProjectThreadLinks, projectKey } from './project-links';
import { DATA_DIR, loadSettings, saveSettings, type ProjectDef, type Settings } from './settings';
import {
  aheadBehind,
  clearLocateCache,
  commitsBetween,
  comparisonBase,
  comparisonInputs,
  detectBaseBranch,
  diffStat,
  listBranches,
  listRemotes,
  listWorktrees,
  locateRepo,
  statusMany,
  uncommittedFiles,
  worktreeStatus,
  type BranchRef,
} from './git';
import { runRules } from './drift';
import { DAY, HOME, HOUR, MINUTE, git, isDir, pool } from './util';
import { projectSlug, recordLedger } from './memory';
import { applyLifecycle, isOpen } from './lifecycle';
import { changeMissingTracking, changeTracking, readTracking, retainedIds, setBranchesClosed, setSessionsClosed } from './tracking';
import { buildWork, readPlan, writePlan, type PlanFile, type WorkView } from './work';
import { checkIssueSource, createTrackerTicket, forgetTrackers, previewTracker, readTrackerAccess, readTrackerTicket, saveTrackerSecret, testTracker, trackedJiraDetail, trackerById, trackerCacheExpiry, trackerConfig, trackerCreateOptions, trackerSetupOptions, updateTrackerConfig, type TrackerConfig, type TrackerRefresh } from './work/trackers';
import { cleanTicketCreateInput, TrackerCreateNotSentError, type TrackerCreateSelection, type TrackerTicketCreateInput } from './work/trackers/action-types';
import { issueActivity, recordIssueCreation, verifyIssueActivity } from './work/issue-journal';
import { checkTicketMcp, hasSavedTicketMcp, openSavedTicketMcp, type TicketMcpConfig } from './work/vendor-mcp';
import { baseHealth, type BaseHealth } from './health';
import { branchCi, type BranchCi } from './health/branches';
import { cleanup, type CleanupView } from './cleanup';
import { explainReadError, judgeScan } from './record/canary';
import type { RecordOverlap } from './record/schema';
import { isReady } from './lifecycle';

export function activityOf(updatedAt: number, live: boolean | undefined, now: number): Activity {
  if (live) return 'live';
  if (now - updatedAt < 24 * HOUR) return 'active';
  if (now - updatedAt < 7 * DAY) return 'recent';
  return 'idle';
}

/** Where a session's folder was, when the folder has since been deleted. */
function guessRepoForMissing(cwd: string, byName: Map<string, string>): string | undefined {
  const claude = cwd.match(/^(.*?)\/\.claude\/worktrees\/[^/]+/);
  if (claude) return locateRepo(claude[1])?.commonDir;
  const codex = cwd.match(/\/\.codex\/worktrees\/[^/]+\/([^/]+)/);
  if (codex) return byName.get(codex[1].toLowerCase());
  const cursor = cwd.match(/\/\.cursor\/worktrees\/([^/]+)\/[^/]+/);
  if (cursor) return byName.get(cursor[1].toLowerCase());
  return locateRepo(path.dirname(cwd))?.commonDir;
}

const detachedName = (sha: string) => `(detached ${sha.slice(0, 8)})`;

/** Closest branch for each commit, e.g. "feature/x~2". */
async function nameRev(root: string, shas: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!shas.length) return out;
  const res = await git(root, ['name-rev', '--name-only', '--refs=refs/heads/*', ...shas]);
  res.stdout.split('\n').forEach((line, i) => {
    const v = line.trim();
    if (shas[i] && v && v !== 'undefined') out.set(shas[i], v);
  });
  return out;
}

interface RepoData {
  worktrees: Worktree[];
  branches: BranchRef[];
  remotes: { name: string; url: string }[];
  base: string;
  baseOverride?: string;
  sessionBase?: string;
  defaultBase: string;
}

async function loadRepo(root: string, baseOverride?: string, sessionBase?: string, requireRead = false): Promise<RepoData> {
  const [worktrees, branches, remotes] = await Promise.all([listWorktrees(root), listBranches(root, requireRead), listRemotes(root)]);
  if (requireRead && !worktrees.length) throw new Error('Could not read the project’s local Git checkouts. Check the repository folder and try again.');
  const main = worktrees.find((w) => w.isMain);
  const defaultBase = await detectBaseBranch(root, main?.branch, branches);
  const base = [sessionBase, baseOverride].find(name => name && branches.some(b => b.name === name)) ?? defaultBase;
  return { worktrees, branches, remotes, base, defaultBase, baseOverride: baseOverride || undefined, sessionBase };
}

function repoInputs(repo: RepoData): string {
  const checkouts = repo.worktrees.map(w => [w.path, w.head, w.branch, w.exists]);
  return JSON.stringify([repo.base, repo.baseOverride, repo.sessionBase, repo.branches, repo.remotes, checkouts]);
}

const normRemote = (u: string) => u.replace(/\.git$/, '').replace(/^git@([^:]+):/, 'https://$1/').toLowerCase();

/**
 * Separate clones are shown under the project they came from: a clone whose
 * remote is a local path joins that repo; clones of one URL join the busiest.
 */
function groupClones(projects: Project[]): void {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const localParent = (p: Project) =>
    p.remotes
      .map((r) => r.url.replace(/^file:\/\//, ''))
      .filter((u) => u.startsWith('/') && existsSync(u))
      .map((u) => byId.get(locateRepo(u)?.commonDir ?? ''))
      .find((o) => o && o !== p);
  const owner = new Map<string, Project>();
  for (const p of projects) {
    for (const r of p.remotes) {
      const key = normRemote(r.url);
      const cur = owner.get(key);
      if (!cur || p.sessionIds.length > cur.sessionIds.length) owner.set(key, p);
    }
  }
  for (const p of projects) {
    let lead = localParent(p) ?? p.remotes.map((r) => owner.get(normRemote(r.url))).find((o) => o && o !== p);
    // Follow chains (clone of a clone) up to the top project.
    for (let i = 0; lead && i < 5; i++) {
      const up = localParent(lead);
      if (!up || up === p) break;
      lead = up;
    }
    if (lead) p.group = lead.name;
  }
}

const repoRoot = (commonDir: string) => (commonDir.endsWith(`${path.sep}.git`) ? path.dirname(commonDir) : commonDir);
const inside = (dir: string, folder: string) => dir === folder || dir.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);

/** App internals and scratch space, not anyone's project. */
const INTERNAL = [path.join(HOME, 'Library'), '/private/tmp', '/tmp', '/private/var/folders', '/var/folders'];

/** The folders the tools work in: a repository once (worktrees and all), else the thread's own folder. */
function folderList(sessions: Session[], commonOf: WeakMap<Session, string>, named: Map<string, string>, settings: Settings): FolderInfo[] {
  const out = new Map<string, FolderInfo>();
  const add = (p: string, repo: boolean, s?: Session) => {
    if (INTERNAL.some((d) => inside(p, d))) return;
    const f = out.get(p) ?? out.set(p, { path: p, repo, threads: {}, lastActivityAt: 0, named: named.get(p) }).get(p)!;
    if (!s) return;
    f.threads[s.tool] = (f.threads[s.tool] ?? 0) + 1;
    f.lastActivityAt = Math.max(f.lastActivityAt, s.updatedAt);
  };
  // Scripted runs (probes, CI agents) work in throwaway folders; only folders with your threads count.
  for (const s of sessions) {
    if (s.kind !== 'main') continue;
    const common = commonOf.get(s);
    add(common ? repoRoot(common) : s.cwd, !!common, s);
  }
  for (const [root] of named) if (existsSync(root)) add(root, !!locateRepo(root));
  for (const r of settings.pinnedRepos) if (existsSync(r)) add(r, true);
  return [...out.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
}

function claimProjects(defs: ProjectDef[], sessions: Session[], commonOf: WeakMap<Session, string>, pinnedRepos: string[]) {
  const byCommon = new Map<string, Session[]>();
  const unassigned: string[] = [];
  const defFor = (dir: string) => defs.find((d) => d.folders.some((f) => inside(dir, f)));
  const claimed = new Map<string, { sessions: Session[]; repos: Map<string, Session[]> }>(defs.map((d) => [d.id, { sessions: [], repos: new Map() }]));
  const addRepo = (repos: Map<string, Session[]>, common: string, s?: Session) => {
    const list = repos.get(common) ?? repos.set(common, []).get(common)!;
    if (s) list.push(s);
  };
  // Mapping a checkout is enough to follow its repository, even with no recent sessions.
  // Worktrees share a Git directory. Only one project can own its plan, comparison and records.
  const mappedRepos = new Map<string, ProjectDef>();
  for (const def of defs) {
    for (const folder of def.folders) {
      const common = isDir(folder) ? locateRepo(folder)?.commonDir : undefined;
      if (!common || mappedRepos.has(common)) continue;
      const owner = defFor(repoRoot(common)) ?? def;
      mappedRepos.set(common, owner);
      addRepo(claimed.get(owner.id)!.repos, common);
    }
  }
  const ownerOf = (common: string) => mappedRepos.get(common) ?? defFor(repoRoot(common));
  for (const s of sessions) {
    const common = commonOf.get(s);
    const owner = common ? ownerOf(common) : undefined;
    const def = defFor(s.cwd) ?? owner;
    if (def) {
      const c = claimed.get(def.id)!;
      c.sessions.push(s);
      if (common && (!owner || owner === def)) addRepo(c.repos, common, s);
    } else if (common) {
      addRepo(byCommon, common, s);
    } else unassigned.push(s.id);
  }
  for (const r of pinnedRepos) {
    const loc = existsSync(r) ? locateRepo(r) : undefined;
    if (!loc) continue;
    const def = ownerOf(loc.commonDir);
    if (def) addRepo(claimed.get(def.id)!.repos, loc.commonDir);
    else if (!byCommon.has(loc.commonDir)) byCommon.set(loc.commonDir, []);
  }

  return { claimed, byCommon, unassigned };
}

function primaryRepository(def: ProjectDef, repos: Map<string, Session[]>) {
  const listed = (commonDir: string) => {
    const root = repoRoot(commonDir);
    const i = def.folders.findIndex((f) => inside(root, f) || inside(f, root) || (isDir(f) && locateRepo(f)?.commonDir === commonDir));
    return i < 0 ? Infinity : i;
  };
  return [...repos].sort((a, b) => listed(a[0]) - listed(b[0]) || b[1].length - a[1].length)[0];
}

export class Engine extends EventEmitter {
  private statusScan = new StatusScan();
  settings: Settings = loadSettings();
  snapshot?: Snapshot;
  private sessionRepos = new WeakMap<Session, string>();

  async projectPreview(defs: ProjectDef[], id: string) {
    const snap = await this.current();
    const def = defs.find(item => item.id === id);
    if (!def) throw new Error('Choose folders for this project.');
    const { claimed } = claimProjects(defs, snap.sessions, this.sessionRepos, this.settings.pinnedRepos);
    const group = claimed.get(id)!;
    const tools: Record<string, number> = {};
    const threads = new Map(group.sessions.filter(s => s.kind === 'main').map(s => [s.id, s]));
    for (const s of threads.values()) tools[s.tool] = (tools[s.tool] ?? 0) + 1;
    const primary = primaryRepository(def, group.repos);
    const moves = this.settings.myProjects.filter(p => p.id !== id).flatMap(p =>
      p.folders.filter(folder => def.folders.includes(folder)).map(folder => ({ folder, from: p.name })));
    return { threads: threads.size, tools, primary: primary ? repoRoot(primary[0]) : null, moves,
      incomplete: snap.sources.filter(s => !s.disabled && (!s.ok || s.degraded?.length)).map(s => s.label) };
  }

  private inflight?: Promise<Snapshot>;
  private timer?: NodeJS.Timeout;
  /** Bumped whenever states change without a rescan, so derived views recompute. */
  private version = 0;
  private repoInputsByProject = new WeakMap<Project, string>();
  private repoReads = new Map<string, Promise<void>>();
  private projectTimes = new WeakMap<Project, number>();
  private lastRepoChange = 0;
  private workCache = new Map<string, { key: string; view: Promise<WorkView>; generatedAt: number; force: TrackerRefresh; pending: boolean; expiresAt: number }>();
  /** What the record worked out per project: collisions, and evidence for the branches the lifecycle calls ready. */
  private overlapsBy = new Map<string, { base: string; overlaps: RecordOverlap[] }>();
  private evidenceBy = new Map<string, { base: string; evidence: Map<string, { head?: string; verdict: NonNullable<Branch['evidence']>['verdict']; summary: string }> }>();
  /** Threads each source read on its last good scan, and the window that count belongs to. */
  private lastParsed = new Map<string, { parsed: number; windowDays: number }>();
  private cleanupCache = new Map<string, { at: number; base: string; view: Promise<CleanupView> }>();

  start(): void {
    this.refresh().catch((e) => console.error('[nethos] refresh failed', e));
    this.schedule();
  }

  private schedule(): void {
    if (this.timer) clearInterval(this.timer);
    const s = this.settings.refreshSeconds;
    if (s > 0) this.timer = setInterval(() => this.refresh().catch(() => {}), Math.max(STATUS_LIMITS.minimumScanMs, s * 1000));
  }

  private readonly sessionBases = new Map<string, string>();

  sessionBase(id: string) { return this.sessionBases.get(id); }

  setSessionBase(id: string, branch: string | null) {
    if (branch) this.sessionBases.set(id, branch);
    else this.sessionBases.delete(id);
  }

  updateSettings(next: Settings): void {
    for (const id of this.sessionBases.keys()) {
      if (this.settings.projects[id]?.baseBranch !== next.projects[id]?.baseBranch) this.sessionBases.delete(id);
    }
    this.settings = next;
    saveSettings(next);
    this.schedule();
  }

  /** Save your projects and rescan; a scan already running started before the change, so wait it out. */
  async saveProjects(defs: ProjectDef[]): Promise<Snapshot> {
    this.updateSettings({ ...this.settings, myProjects: defs });
    return this.rescan();
  }

  /** A scan that sees the settings as they are now: one already running started before the change. */
  async rescan(): Promise<Snapshot> {
    await this.inflight?.catch(() => {});
    return this.refresh();
  }

  /** Single-flight: concurrent callers share one scan. */
  refresh(): Promise<Snapshot> {
    if (!this.inflight) {
      this.inflight = this.scan()
        .then((snap) => {
          // An explicit local read may have published a detail before the next full scan.
          if (this.lastRepoChange) snap.generatedAt = Math.max(snap.generatedAt, this.lastRepoChange + 1);
          this.snapshot = snap;
          this.emit('updated', snap);
          recordLedger(snap);
          return snap;
        })
        .finally(() => {
          this.inflight = undefined;
        });
    }
    return this.inflight;
  }

  async current(): Promise<Snapshot> {
    return this.snapshot ?? this.refresh();
  }

  private async scan(): Promise<Snapshot> {
    const t0 = Date.now();
    const settings = this.settings;
    const now = Date.now();
    const since = now - settings.windowDays * DAY;
    clearLocateCache();

    // 1. Sessions from every enabled tool.
    const tracking = readTracking();
    const owners = new Set(settings.myProjects.map(d => 'mapping:' + d.id));
    for (const id of [...Object.keys(settings.projects), ...settings.pinnedRepos]) owners.add('repository:' + id);
    for (const project of this.snapshot?.projects ?? []) if (!project.def) owners.add(projectKey(project));
    const linked = new ProjectThreadLinks(path.join(DATA_DIR, 'thread-links')).retained(owners);
    for (const pref of Object.values(tracking.preferences ?? {})) if (pref.mode === 'stopped') linked.delete(pref.id);
    const health: SourceHealth[] = [];
    const sessions: Session[] = [];
    const hints: ProjectHint[] = [];
    await Promise.all(
      SOURCES.map(async (src) => {
        const t = Date.now();
        const enabled = (settings.sources as Record<string, boolean>)[src.id] !== false;
        if (!enabled) {
          health.push({ tool: src.id, label: src.label, ok: true, disabled: true, sessions: 0, detail: 'Turned off in settings', durationMs: 0 });
          return;
        }
        try {
          const det = await src.detect();
          if (!det.ok) {
            health.push({ tool: src.id, label: src.label, ok: false, sessions: 0, detail: det.detail, durationMs: Date.now() - t });
            return;
          }
          const retained = retainedIds(tracking, src.id);
          for (const id of linked) if (id.startsWith(src.id + ':')) retained.add(id.slice(src.id.length + 1));
          const [found, h] = await Promise.all([src.collect({ since, settings, retained }), src.projectHints?.() ?? []]);
          sessions.push(...found);
          hints.push(...h);
          // The canary: entries were there and none could be read, or far fewer than on the last scan.
          const report = src.report?.();
          const last = this.lastParsed.get(src.id);
          const verdict = judgeScan(report, last?.windowDays === settings.windowDays ? last.parsed : undefined);
          if (report && verdict.ok) this.lastParsed.set(src.id, { parsed: report.parsed, windowDays: settings.windowDays });
          health.push({
            tool: src.id,
            label: src.label,
            ok: verdict.ok,
            sessions: found.length,
            detail: verdict.detail ?? det.detail,
            durationMs: Date.now() - t,
            found: report?.found,
            degraded: report?.degraded.length ? report.degraded : undefined,
            seenVersion: report?.seenVersion,
            second: report?.second,
          });
        } catch (e) {
          health.push({ tool: src.id, label: src.label, ok: false, sessions: 0, detail: explainReadError(String((e as Error).message ?? e)), durationMs: Date.now() - t });
        }
      }),
    );

    const cadence = settings.refreshSeconds > 0 ? Math.max(STATUS_LIMITS.minimumScanMs, settings.refreshSeconds * 1000) : STATUS_LIMITS.scanMs;
    await this.statusScan.publish(sessions, health, now, since, settings.coord.lookbackDays * DAY, cadence);

    // 2. Map every session to a repository by walking up from its folder.
    const rootNames = new Map<string, string>();
    for (const s of sessions) {
      if (!existsSync(s.cwd)) continue;
      const loc = locateRepo(s.cwd);
      if (loc) rootNames.set(path.basename(path.dirname(loc.commonDir)).toLowerCase(), loc.commonDir);
    }
    const commonOf = this.sessionRepos;
    for (const s of sessions) {
      const exists = existsSync(s.cwd);
      let common: string | undefined;
      if (exists) {
        const loc = locateRepo(s.cwd);
        if (loc) {
          common = loc.commonDir;
          s.worktreePath = loc.toplevel;
        }
      } else {
        s.meta = { ...s.meta, cwdMissing: true };
        common = guessRepoForMissing(s.cwd, rootNames);
      }
      s.activity = activityOf(s.updatedAt, s.live, now);
      if (common) commonOf.set(s, common);
    }
    const hintByRoot = new Map(hints.map((h) => [path.resolve(h.root), h.name]));
    const folders = folderList(sessions, commonOf, hintByRoot, settings);

    // 3. Your projects claim the threads in their folders, and the repositories there; the rest
    //    go to their repository as before, or stay unassigned outside any.
    const defs = settings.myProjects.filter((d) => d.folders.length);
    const { claimed, byCommon, unassigned } = claimProjects(defs, sessions, commonOf, settings.pinnedRepos);
    for (const [id, members] of byCommon) for (const session of members) session.projectId = id;

    // 4. Build each project from git.
    const sessionMap = new Map(sessions.map((s) => [s.id, s]));
    const projects: Project[] = [];
    await pool([...byCommon], 3, async ([commonDir, projSessions]) => {
      const override = settings.projects[commonDir] ?? {};
      if (override.hidden) return;
      const root = repoRoot(commonDir);
      const repo = await loadRepo(root, override.baseBranch, this.sessionBase(commonDir));
      projects.push(await this.buildProject(commonDir, root, repo, projSessions, sessionMap, override.name || hintByRoot.get(root) || path.basename(root), now));
    });
    projects.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    groupClones(projects);
    const mine = await Promise.all(defs.map((d) => this.buildDefined(d, claimed.get(d.id)!, sessionMap, now)));
    projects.unshift(...mine);
    for (const f of folders) f.project = defs.find((d) => d.folders.some((x) => inside(f.path, x)))?.name;

    return {
      generatedAt: now,
      windowDays: settings.windowDays,
      projects,
      folders,
      sessions,
      unassigned,
      sources: health.sort((a, b) => a.label.localeCompare(b.label)),
      durationMs: Date.now() - t0,
    };
  }

  private async buildProject(
    commonDir: string,
    root: string,
    repo: RepoData,
    projSessions: Session[],
    sessionMap: Map<string, Session>,
    name: string,
    now: number,
  ): Promise<Project> {
    const wtByPath = new Map(repo.worktrees.map((w) => [w.path, w]));
    const refByName = new Map(repo.branches.map((b) => [b.name, b]));
    const detachedHeads = new Map<string, string>();

    // Resolve each session's branch: the checkout's HEAD for recent sessions,
    // what the tool recorded for older ones (the checkout may have moved on).
    for (const s of projSessions) {
      const wt = s.worktreePath ? wtByPath.get(s.worktreePath) : undefined;
      const fresh = s.activity === 'live' || s.activity === 'active';
      if (wt && wt.branch && (fresh || !s.reportedBranch)) s.branch = wt.branch;
      else if (s.reportedBranch) s.branch = s.reportedBranch;
      else if (wt) {
        s.branch = wt.branch ?? detachedName(wt.head);
        if (!wt.branch) detachedHeads.set(s.branch, wt.head);
      }
    }
    const near = await nameRev(root, [...detachedHeads.values()]);

    // Which branches are worth showing.
    const since = now - this.settings.windowDays * DAY;
    const names = new Set<string>(repo.base ? [repo.base] : []);
    for (const s of projSessions) if (s.branch) names.add(s.branch);
    for (const w of repo.worktrees) if (w.branch && refByName.has(w.branch) && w.owner !== 'scratch' && w.exists) names.add(w.branch);
    for (const b of repo.branches) if (b.committedAt >= since) names.add(b.name);
    // Branches a thread made along the way, however old their last commit, while they exist here.
    for (const s of projSessions) for (const n of s.branches ?? []) if (refByName.has(n)) names.add(n);

    // Dirty/ahead state for checkouts that matter; live ones are re-checked more often.
    const liveTrees = new Set(projSessions.filter((s) => s.activity === 'live').map((s) => s.worktreePath));
    const wanted = repo.worktrees.filter(
      (w) =>
        w.exists &&
        w.owner !== 'scratch' &&
        (w.isMain || projSessions.some((s) => s.worktreePath === w.path) || (w.branch && (refByName.get(w.branch)?.committedAt ?? 0) >= now - 14 * DAY)),
    );
    const [hot, cold] = await Promise.all([
      statusMany(wanted.filter((w) => liveTrees.has(w.path)).map((w) => w.path), 45_000),
      statusMany(wanted.filter((w) => !liveTrees.has(w.path)).map((w) => w.path), 10 * MINUTE),
    ]);
    for (const w of repo.worktrees) w.status = hot.get(w.path) ?? cold.get(w.path);

    const baseSha = refByName.get(repo.base)?.head ?? '';
    const branches: Branch[] = [];
    await pool([...names], 8, async (n) => {
      const ref = refByName.get(n);
      const detachedHead = detachedHeads.get(n);
      const head = ref?.head ?? detachedHead;
      const ss = projSessions.filter((s) => s.branch === n);
      const mains = ss.filter((s) => s.kind === 'main').sort((a, b) => b.updatedAt - a.updatedAt);
      const ab = head && n !== repo.base ? await aheadBehind(root, baseSha, head) : undefined;
      const lastActivityAt = Math.max(ref?.committedAt ?? 0, ...ss.map((s) => s.updatedAt));
      const tools = [...new Set(ss.filter((s) => s.kind === 'main').map((s) => s.tool))];
      branches.push({
        name: n,
        head,
        lastCommitAt: ref?.committedAt,
        upstream: ref?.upstream,
        ahead: n === repo.base ? 0 : ab?.ahead,
        behind: n === repo.base ? 0 : ab?.behind,
        matchingPatches: ab?.matchingPatches,
        sameTree: ab?.ahead && ref?.tree && ref.tree === refByName.get(repo.base)?.tree ? true : undefined,
        isBase: n === repo.base,
        worktrees: repo.worktrees.filter((w) => (w.branch ?? detachedName(w.head)) === n).map((w) => w.path),
        sessionIds: ss.map((s) => s.id),
        tools,
        lastActivityAt,
        activity: activityOf(lastActivityAt, ss.some((s) => s.live && s.kind === 'main'), now),
        features: [...new Set(mains.map((s) => s.title))].slice(0, 8),
        exists: !!ref || !!detachedHead,
        detached: !!detachedHead || undefined,
        near: detachedHead ? near.get(detachedHead) : undefined,
        state: 'active',
        dirty: 0,
      });
    });
    branches.sort((a, b) => Number(b.isBase) - Number(a.isBase) || b.lastActivityAt - a.lastActivityAt);

    // What landed on base in the window, and which branches never had a commit of their own.
    const { landed, noCommits } = await landedOnBase(root, commonDir, repo.base, baseSha, branches, since).catch(() => ({ landed: [], noCommits: new Set<string>() }));
    const byBranch = new Map(landed.map(l => [l.branch,l]));
    for (const b of branches) {
      if (noCommits.has(b.name)) b.noCommits = true;
      if (b.ahead === 0 && !b.isBase) b.inclusion = byBranch.get(b.name)?.inclusion;
    }

    const project: Project = {
      id: commonDir,
      name,
      slug: projectSlug(path.basename(root), commonDir),
      root,
      commonDir,
      baseBranch: repo.base,
      baseBranchOverride: repo.baseOverride,
      sessionBaseBranch: repo.sessionBase,
      defaultBaseBranch: repo.defaultBase,
      baseBranchChoices: repo.branches.map((b) => b.name),
      remotes: repo.remotes,
      worktrees: repo.worktrees,
      branches,
      sessionIds: projSessions.map((s) => s.id),
      signals: [],
      lastActivityAt: Math.max(0, ...projSessions.map((s) => s.updatedAt)),
      landed,
    };
    await reconcilePriority(project).catch(() => { /* An inconclusive Git check cannot release a hold. */ });
    this.judge(project, sessionMap, now);
    this.repoInputsByProject.set(project, repoInputs(repo));
    return project;
  }

  /**
   * One of your projects. With a repository among its folders it is that repository's project
   * (the one in the first folder you listed, which keeps its id, so the plan and the coordinator's
   * records carry over and stay put as activity shifts), plus every other thread in its folders.
   * With none, it is just those threads, filed under the project's own id so a rename keeps them.
   */
  private async buildDefined(def: ProjectDef, claimed: { sessions: Session[]; repos: Map<string, Session[]> }, sessionMap: Map<string, Session>, now: number): Promise<Project> {
    const primary = primaryRepository(def, claimed.repos);
    let project: Project;
    if (primary) {
      const [commonDir, own] = primary;
      const root = repoRoot(commonDir);
      const repo = await loadRepo(root, this.settings.projects[commonDir]?.baseBranch, this.sessionBase(commonDir));
      project = await this.buildProject(commonDir, root, repo, own, sessionMap, def.name, now);
    } else {
      const id = `def:${def.id}`;
      const root = def.folders[0];
      project = { id, name: def.name, slug: projectSlug('project', id), root, commonDir: '', baseBranch: '', remotes: [], worktrees: [], branches: [], sessionIds: [], signals: [], lastActivityAt: 0 };
    }
    const ids = new Set(project.sessionIds);
    for (const s of claimed.sessions) {
      s.projectId = project.id;
      // Threads in another repository keep the branch their tool recorded.
      if (!ids.has(s.id)) project.sessionIds.push(s.id), (s.branch ??= s.reportedBranch);
    }
    project.lastActivityAt = Math.max(project.lastActivityAt, ...claimed.sessions.map((s) => s.updatedAt));
    Object.assign(project, { def: def.id, folders: def.folders });
    // The mapping, including sessions outside the primary repo, is now complete.
    this.judge(project, sessionMap, now);
    return project;
  }

  /** Lifecycle states, then drift rules; closed branches raise no signals. */
  private judge(project: Project, sessionMap: Map<string, Session>, now: number): void {
    applyLifecycle(project, sessionMap, this.settings, now);
    project.mergePriority = priorityFor(project);
    const base = comparisonInputs(project);
    const cached = this.evidenceBy.get(project.id);
    const evidence = cached?.base === base ? cached.evidence : undefined;
    for (const b of project.branches) {
      const e = b.state === 'ready' ? evidence?.get(b.name) : undefined;
      b.evidence = e && e.head === b.head ? { verdict: e.verdict, summary: e.summary } : undefined;
      const hold = heldFor(project, b.name);
      if (hold && b.state === 'ready') b.evidence = { verdict:'not-ready', summary:hold };
    }
    const closed = new Set(project.branches.filter((b) => b.state === 'closed').map((b) => b.name));
    const cachedOverlaps = this.overlapsBy.get(project.id);
    const overlaps = cachedOverlaps?.base === base ? cachedOverlaps.overlaps : undefined;
    project.signals = runRules({ project, sessions: sessionMap, settings: this.settings, now, overlaps }).filter((s) => !s.branch || !closed.has(s.branch));
  }

  /**
   * Take in what the record worked out (collisions, evidence for ready branches) and re-judge the
   * project without a rescan. Emits `record` only when something the window shows has changed.
   */
  applyRecord(projectId: string, r: { overlaps?: RecordOverlap[]; evidence?: Map<string, { head?: string; verdict: NonNullable<Branch['evidence']>['verdict']; summary: string }> }): void {
    const snap = this.snapshot;
    const project = snap?.projects.find((p) => p.id === projectId);
    if (!snap || !project) return;
    const base = comparisonInputs(project);
    if (r.overlaps) this.overlapsBy.set(projectId, { base, overlaps: r.overlaps });
    if (r.evidence) this.evidenceBy.set(projectId, { base, evidence: r.evidence });
    const shown = () => JSON.stringify([project.signals.map((s) => [s.id, s.severity, s.title, s.overlap]), project.branches.map((b) => b.evidence)]);
    const before = shown();
    this.judge(project, new Map(snap.sessions.map((s) => [s.id, s])), Date.now());
    if (shown() === before) return;
    this.version++;
    this.emit('record', projectId);
  }

  async setMergePriority(change: PriorityChange) {
    const snap = await (this.inflight ?? this.current());
    await changePriority(snap, change, () => this.snapshot);
    const project = this.projectOf(snap, change.project);
    this.judge(project, new Map(snap.sessions.map(s => [s.id, s])), Date.now());
    const at = Math.max(Date.now(), (this.projectTimes.get(project) ?? snap.generatedAt) + 1);
    this.projectTimes.set(project, at);
    this.lastRepoChange = Math.max(this.lastRepoChange, at);
    this.version++;
    this.emit('project-git', project.id);
    return project.mergePriority;
  }

  async trackThread(change: import('./types').ThreadTrackingChange): Promise<void> {
    const snap = await (this.inflight ?? this.current());
    const project = this.projectOf(snap, change.project);
    if (change.action === 'recover' || change.action === 'forget') {
      changeMissingTracking(project, change);
      if (change.action === 'recover') {
        await this.rescan();
        return;
      }
    } else {
      const matches = snap.sessions.filter(s => s.id === change.id);
      if (matches.length !== 1) throw new Error('The original thread is unavailable or ambiguous.');
      changeTracking(project, matches[0], change);
    }
    this.judge(project, new Map(snap.sessions.map(s => [s.id,s])), Date.now());
    this.version++;
    this.emit('updated', snap);
  }

  /** Close or reopen sessions and branches, then re-judge without a rescan. */
  async track(projectId: string, change: { sessions?: string[]; branches?: string[]; closed: boolean }): Promise<void> {
    const snap = await this.current();
    const project = snap.projects.find((p) => p.id === projectId);
    if (!project) throw new Error('Unknown project');
    if (change.sessions?.length) {
      if (change.sessions.some(id => !project.sessionIds.includes(id))) throw new Error('Choose threads in this project.');
      setSessionsClosed(change.sessions, change.closed);
    }
    if (change.branches?.length) {
      const refs = change.branches.map((n) => project.branches.find((b) => b.name === n)).filter((b): b is Branch => !!b);
      setBranchesClosed(projectId, refs, change.closed);
    }
    this.judge(project, new Map(snap.sessions.map((s) => [s.id, s])), Date.now());
    this.version++;
    this.emit('updated', snap);
  }

  private projectOf(snap: Snapshot, projectId: string): Project {
    const project = snap.projects.find((p) => p.id === projectId);
    if (!project) throw new Error('Unknown project');
    return project;
  }

  private async refreshLocalRepo(projectId: string): Promise<void> {
    const running = this.repoReads.get(projectId);
    if (running) return running;
    const read = this.readLocalRepo(projectId).finally(() => this.repoReads.delete(projectId));
    this.repoReads.set(projectId, read);
    return read;
  }

  /** Refresh local Git inputs for a planning source without collecting agent sessions or triggering a coordinator sweep. */
  private async readLocalRepo(projectId: string): Promise<void> {
    for (;;) {
      const snap = await (this.inflight ?? this.current());
      const project = this.projectOf(snap, projectId);
      if (!project.commonDir) return;
      if (!existsSync(project.commonDir)) throw new Error('Could not read the project’s local Git repository. Check the folder and try again.');
      const override = this.settings.projects[projectId]?.baseBranch;
      const temporary = this.sessionBase(projectId);
      const repo = await loadRepo(project.root, override, temporary, true);
      // A global scan or a change of base has a newer view of project membership and settings.
      const superseded = () => !!this.inflight || this.snapshot?.projects.find(p => p.id === projectId) !== project || this.settings.projects[projectId]?.baseBranch !== override || this.sessionBase(projectId) !== temporary;
      if (superseded()) continue;
      if (this.repoInputsByProject.get(project) === repoInputs(repo)) return;

      const projectIds = new Set(project.sessionIds);
      const sessions = new Map(snap.sessions.filter(s => projectIds.has(s.id)).map(s => [s.id, { ...s }]));
      const branchIds = new Set(project.branches.flatMap(b => b.sessionIds));
      const trees = new Set([...project.worktrees, ...repo.worktrees].map(w => w.path));
      const primary = [...sessions.values()].filter(s => !project.def || branchIds.has(s.id) || (s.worktreePath && trees.has(s.worktreePath)));
      const fresh = await this.buildProject(project.commonDir, project.root, repo, primary, sessions, project.name, Date.now());
      if (superseded()) continue;
      // A mapped project can also own threads in unrelated folders. Keep its full membership.
      Object.assign(fresh, { group: project.group, def: project.def, folders: project.folders, sessionIds: project.sessionIds, lastActivityAt: project.lastActivityAt });
      this.judge(fresh, sessions, Date.now());
      const latest = this.snapshot!;
      this.snapshot = {
        ...latest,
        projects: latest.projects.map(p => p.id === projectId ? fresh : p),
        sessions: latest.sessions.map(s => sessions.get(s.id) ?? s),
      };
      const at = Math.max(Date.now(), (this.projectTimes.get(project) ?? latest.generatedAt) + 1);
      this.projectTimes.set(fresh, at);
      this.lastRepoChange = Math.max(this.lastRepoChange, at);
      this.cleanupCache.delete(projectId);
      this.emit('project-git', projectId);
      return;
    }
  }

  /**
   * Features, velocity and merge order for a project; recomputed when the
   * snapshot or plan changes, and every few minutes so remote trackers refresh.
   * A force bypasses one or all tracker TTLs while retaining last-known scope on errors.
   */
  /** A local observation for a thread review. Reading it never starts a tracker refresh. */
  async observedWork(projectId: string, waitForPending = true): Promise<WorkView | undefined> {
    const cached = this.workCache.get(projectId);
    if (!waitForPending && cached?.pending) return undefined;
    return cached?.view.catch(() => undefined);
  }

  async work(projectId: string, force: TrackerRefresh = false, connectionVersion?: string): Promise<WorkView> {
    let snap = await this.current();
    let project = this.projectOf(snap, projectId);
    let refreshGit = false;
    if (typeof force === 'string') {
      checkIssueSource(project, force, connectionVersion);
      const source = trackerById(force);
      if (!source) throw new Error(`Unknown tracker ${force}`);
      if (!trackerConfig(source, readPlan(project).trackers).enabled) throw new Error('Enable this tracker before refreshing it.');
      refreshGit = force === 'docs' || force === 'tasks';
    } else if (force && project.commonDir) {
      const trackers = readPlan(project).trackers;
      refreshGit = ['docs', 'tasks'].some(id => trackerConfig(trackerById(id)!, trackers).enabled);
    }
    if (project.commonDir && refreshGit) {
      await this.refreshLocalRepo(projectId);
      snap = await this.current();
      project = this.projectOf(snap, projectId);
    }
    const key = `${this.projectTimes.get(project) ?? snap.generatedAt}:${this.version}:${Math.floor(Date.now() / (5 * MINUTE))}`;
    const hit = this.workCache.get(projectId);
    if (hit?.key === key && ((!force && Date.now() < hit.expiresAt) || (hit.pending && ((hit.force === true && force !== 'gitlab' && force !== 'github') || hit.force === force)))) return hit.view;
    const generatedAt = Math.max(Date.now(), (hit?.generatedAt ?? 0) + 1);
    const assemble = async () => {
      // The read may have waited behind an earlier poll while the source changed.
      if (typeof force === 'string') checkIssueSource(project, force, connectionVersion);
      const work = await buildWork(project, new Map(snap.sessions.map((s) => [s.id, s])), this.settings, undefined, force);
      if (typeof force === 'string') checkIssueSource(project, force, connectionVersion);
      return { ...work, generatedAt };
    };
    // A force behind a poll still makes a new read. Serialize project views so a later refresh of a
    // different source already incorporates the earlier refresh when it recomputes the forecast.
    const view = hit?.pending ? hit.view.catch(() => undefined).then(assemble) : assemble();
    const entry = { key, view, generatedAt, force, pending: true, expiresAt: Infinity };
    this.workCache.set(projectId, entry);
    void view.then(work => {
      entry.pending = false;
      // The work clock can roll over just before Jira's five-minute cache
      // expires. Don't pin the outgoing sprint for another full clock window.
      if (work.trackers.some(t => t.enabled && t.id === 'jira' && t.config.periods === 'current')) {
        entry.expiresAt = trackerCacheExpiry(projectId, 'jira');
      }
    }, () => {
      if (this.workCache.get(projectId) === entry) this.workCache.delete(projectId);
    });
    return view;
  }

  async savePlan(projectId: string, plan: PlanFile): Promise<WorkView> {
    const project = this.projectOf(await this.current(), projectId);
    const saved = readPlan(project);
    // Tracker settings change only through saveTracker, which validates them.
    writePlan(project, { ...saved, ...plan, trackers: saved.trackers, version: 1 });
    this.version++;
    return this.work(projectId);
  }

  async saveTracker(projectId: string, trackerId: string, patch: Partial<TrackerConfig>): Promise<WorkView> {
    const project = this.projectOf(await this.current(), projectId);
    const plan = readPlan(project);
    const config = updateTrackerConfig(trackerId, plan.trackers, patch);
    writePlan(project, { ...plan, trackers: { ...plan.trackers, [trackerId]: config } });
    this.version++;
    return this.work(projectId, config.enabled ? trackerId : false);
  }

  private async trackerContext(projectId: string) {
    const project = this.projectOf(await this.current(), projectId);
    const baseSha = project.branches.find((b) => b.isBase)?.head ?? '';
    const open = project.branches.filter(isOpen);
    return { project, base: { project, baseSha, open, settings: this.settings }, saved: readPlan(project).trackers };
  }

  async previewTracker(projectId: string, trackerId: string, patch: Partial<TrackerConfig>, token?: string) {
    const { base, saved } = await this.trackerContext(projectId);
    return previewTracker(trackerId, base, saved, patch, token);
  }

  async trackerSetupOptions(projectId: string, trackerId: string, patch: Partial<TrackerConfig>, token?: string, browse = false) {
    const { base, saved } = await this.trackerContext(projectId);
    return trackerSetupOptions(trackerId, base, saved, patch, token, browse);
  }

  async applyTracker(projectId: string, trackerId: string, patch: Partial<TrackerConfig>, token?: string) {
    const { project } = await this.trackerContext(projectId);
    const plan = readPlan(project);
    checkIssueSource(project, trackerId, patch.connectionVersion);
    const config = updateTrackerConfig(trackerId, plan.trackers, { ...patch, enabled: true });
    const priorJira = plan.trackers?.jira;
    if (trackerId === 'jira' && config.jiraSource === 'codex' && token !== undefined) throw new Error('Codex manages this Jira connection.');
    if (trackerId === 'jira' && config.jiraSource !== 'codex' && (priorJira?.jiraSource === 'codex' || String(config.site ?? '') !== String(priorJira?.site ?? '') || String(config.email ?? '') !== String(priorJira?.email ?? '') || String(config.scopedToken ?? false) !== String(priorJira?.scopedToken ?? false)) && !token?.trim()) throw new Error('Enter the token for this Jira site, account and token type before applying.');
    const trackers = { ...plan.trackers, [trackerId]: config };
    if (token?.trim() && !(await saveTrackerSecret(trackerId, trackers, token, project.id))) throw new Error('Couldn’t save to the Keychain.');
    checkIssueSource(project, trackerId, patch.connectionVersion);
    // The plan can change while Keychain is open. Preserve unrelated changes.
    const current = readPlan(project);
    writePlan(project, { ...current, trackers: { ...current.trackers, [trackerId]: config } });
    this.version++;
    return this.work(projectId, trackerId, typeof patch.connectionVersion === 'string' ? patch.connectionVersion : undefined);
  }

  async trackerCreateOptions(projectId: string, trackerId: string, selection: TrackerCreateSelection) {
    const { base, saved } = await this.trackerContext(projectId);
    const options = trackerCreateOptions(trackerId, base, saved, selection);
    if (selection.externalProject || !saved?.[trackerId]?.enabled || (trackerId !== 'jira' && trackerId !== 'linear')) return options;
    // Remember which project has opted in, without contacting either MCP endpoint.
    const [choices, mcpSaved] = await Promise.all([
      options,
      hasSavedTicketMcp(this.trackerMcpConfig(projectId, trackerId, saved)).catch(() => false),
    ]);
    return { ...choices, mcpSaved };
  }

  async jiraIssueDetail(projectId: string, key: string, url: string) {
    const { base, saved } = await this.trackerContext(projectId);
    const detail = await trackedJiraDetail(base, saved, key, url);
    if (JSON.stringify(readPlan(base.project).trackers?.jira) !== JSON.stringify(saved?.jira))
      throw new Error('The Jira source changed. Refresh the sprint.');
    return detail;
  }

  async trackerIssueActivity(projectId: string) {
    this.projectOf(await this.current(), projectId);
    return issueActivity(projectId);
  }

  private trackerMcpConfig(projectId: string, provider: string, trackers?: Record<string, TrackerConfig>): TicketMcpConfig {
    if (provider !== 'jira' && provider !== 'linear') throw new Error('Choose Jira or Linear.');
    const current = trackers?.[provider];
    if (!current?.enabled) throw new Error('Set up and verify this tracker’s Plan scope first.');
    return { provider, projectId, site: String(current.site ?? ''), email: String(current.email ?? '') };
  }

  async configureTrackerMcp(projectId: string, provider: string, token: string | undefined, save: boolean, useTrackerToken: boolean) {
    const { saved } = await this.trackerContext(projectId);
    const config = this.trackerMcpConfig(projectId, provider, saved);
    if (useTrackerToken) {
      token = (await readTrackerAccess(config.provider, projectId, saved![config.provider])).value;
      if (!token) throw new Error('The tracker has no saved token to test with MCP.');
    }
    return checkTicketMcp(config, token, save);
  }

  async createTrackedIssue(projectId: string, trackerId: string, requestId: string, raw: TrackerTicketCreateInput, featureId?: string, transport: 'api' | 'mcp' = 'api') {
    if (trackerId !== 'jira' && trackerId !== 'linear') throw new Error('Choose Jira or Linear.');
    const input = cleanTicketCreateInput(raw);
    const { base, saved } = await this.trackerContext(projectId);
    if (!saved?.[trackerId]?.enabled) throw new Error('Enable and verify this tracker in Plan first.');
    if (saved[trackerId].ticketAccess === 'read') throw new Error('Track only is enabled. Change Ticket actions in Plan → Trackers to create issues.');
    if (featureId) {
      const feature = (await this.work(projectId)).features.find((f) => f.id === featureId);
      if (!feature) throw new Error('The local feature is no longer in this project.');
    }
    const result = await recordIssueCreation(projectId, requestId, trackerId, transport, input, featureId, async () => {
      if (transport === 'api') return createTrackerTicket(trackerId, base, saved, input);
      const mcp = await openSavedTicketMcp(this.trackerMcpConfig(projectId, trackerId, saved));
      try {
        if (!mcp.status.canCreate || !mcp.status.canRead) throw new TrackerCreateNotSentError('This MCP connection needs both issue read and create access. Check its setup or choose Tracker API.');
        // The creation tool may return a compact issue. Verify the complete draft through the API.
        return await createTrackerTicket(trackerId, base, saved, input, {
          createJira: mcp.ticketTransport.createJira,
          createLinear: mcp.ticketTransport.createLinear,
        });
      } finally {
        await mcp.close();
      }
    });
    if (result.issue) {
      forgetTrackers(projectId, trackerId);
      this.workCache.delete(projectId);
    }
    return result;
  }

  repositorySourceChanged(projectId: string) {
    forgetTrackers(projectId, 'github');
    forgetTrackers(projectId, 'gitlab');
    this.workCache.delete(projectId);
  }

  jiraChanged(projectId: string) {
    forgetTrackers(projectId,'jira');
    this.workCache.delete(projectId);
    this.version++;
  }

  async verifyTrackedIssue(projectId: string, requestId: string) {
    const { base, saved } = await this.trackerContext(projectId);
    const result = await verifyIssueActivity(projectId, requestId, async (row, key) => {
      if (row.provider === 'jira' && !row.issue?.url.startsWith(`${saved?.jira?.site}/browse/`)) throw new Error('The Jira site for this ticket has changed. Open the original tracker link to verify it.');
      const reference = row.provider === 'linear' ? row.issue!.id : key;
      if (row.transport === 'mcp' && row.issue?.verified) {
        const mcp = await openSavedTicketMcp(this.trackerMcpConfig(projectId, row.provider, saved)).catch(() => undefined);
        if (mcp?.status.canRead) {
          try {
            const observed = await readTrackerTicket(row.provider, base, saved, reference, mcp.ticketTransport);
            if (observed.id === row.issue.id && observed.status && (!row.issue.releaseVersion || observed.releaseVersion) && (!row.issue.parent || observed.parent)) return observed;
          } catch { /* A compact or unavailable MCP read can be checked against the API. */ }
          finally { await mcp.close(); }
        } else await mcp?.close();
      }
      return readTrackerTicket(row.provider, base, saved, reference);
    });
    if (result.issue?.verified && !result.problem) {
      forgetTrackers(projectId, result.provider);
      this.workCache.delete(projectId);
    }
    return result;
  }

  async saveTrackerToken(projectId: string, trackerId: string, token: string): Promise<WorkView> {
    const project = this.projectOf(await this.current(), projectId);
    const config = readPlan(project).trackers;
    if (!(await saveTrackerSecret(trackerId, config, token, project.id))) throw new Error('Couldn’t save to the Keychain.');
    this.version++;
    const source = trackerById(trackerId);
    return this.work(projectId, source && trackerConfig(source, config).enabled ? trackerId : false);
  }

  async testTracker(projectId: string, trackerId: string): Promise<string> {
    const project = this.projectOf(await this.current(), projectId);
    const open = project.branches.filter((b) => isOpen(b));
    const baseSha = project.branches.find((b) => b.isBase)?.head ?? '';
    return testTracker(trackerId, { project, baseSha, open, settings: this.settings }, readPlan(project).trackers);
  }

  async health(projectId: string, force = false): Promise<BaseHealth> {
    const snap = await this.current();
    const project = snap.projects.find((p) => p.id === projectId);
    if (!project) throw new Error('Unknown project');
    if (!project.commonDir) throw new Error('This project has no git repository to check');
    return baseHealth(project, force);
  }

  /** CI on the branches in the merge order: ready ones first, then the ones in progress. */
  async branchCi(projectId: string): Promise<BranchCi[]> {
    const snap = await this.current();
    const project = this.projectOf(snap, projectId);
    if (!project.commonDir) return [];
    const { merge } = await this.work(projectId);
    return branchCi(project, [...merge.ready, ...merge.inProgress].map((m) => m.branch));
  }

  /** Checkouts that can go and ones holding work nobody is on; a list to act on, nothing is removed. */
  async cleanup(projectId: string, force = false, branch?: string): Promise<CleanupView> {
    const snap = await this.current();
    const project = snap.projects.find((p) => p.id === projectId);
    if (!project) throw new Error('Unknown project');
    if (!project.commonDir) throw new Error('This project has no git repository to clean up');
    // A single-branch review must never reuse a project-wide result or scan unrelated checkouts.
    if (branch) {
      const worktrees = project.worktrees.filter(w => w.branch === branch && w.exists && !w.isMain);
      return cleanup({...project, worktrees}, snap.sessions);
    }
    // A full check runs git in every checkout, so a look back within two minutes reuses it.
    const hit = this.cleanupCache.get(projectId);
    const base = comparisonBase(project);
    if (!force && hit?.base === base && hit.at > Date.now() - 2 * MINUTE) return hit.view;
    const view = cleanup(project, snap.sessions);
    this.cleanupCache.set(projectId, { at: Date.now(), base, view });
    view.catch(() => { if (this.cleanupCache.get(projectId)?.view === view) this.cleanupCache.delete(projectId); });
    return view;
  }

  // ---- Queries used by the server and the agent ----

  summaries(snap: Snapshot): ProjectSummary[] {
    const byId = new Map(snap.sessions.map((s) => [s.id, s]));
    const now = Date.now();
    return snap.projects.map((p) => {
      const ss = p.sessionIds.map((id) => byId.get(id)!).filter((s) => s.kind === 'main' && !s.closed);
      const byTool: Record<string, number> = {};
      for (const s of ss) if (s.activity === 'live' || s.activity === 'active') byTool[s.tool] = (byTool[s.tool] ?? 0) + 1;
      return {
        id: p.id,
        name: p.name,
        root: p.root,
        baseBranch: p.baseBranch,
        lastActivityAt: p.lastActivityAt,
        group: p.group,
        def: p.def,
        workingSeenAt: ss.flatMap(s => workingAt(s.status, now) ? [s.status!.seenAt] : []),
        counts: {
          ...projectCounts(ss.map(s => s.status), now),
          open: ss.filter(s => s.live).length,
          live: ss.filter((s) => s.activity === 'live').length,
          active: ss.filter((s) => s.activity === 'live' || s.activity === 'active').length,
          branches: p.branches.filter(isOpen).length,
          ready: p.branches.filter(isReady).length,
          signals: p.signals.filter((s) => s.severity !== 'info').length,
          byTool,
        },
      };
    });
  }

  project(snap: Snapshot, id: string): { project: Project; sessions: Session[]; generatedAt: number } | undefined {
    const project = snap.projects.find((p) => p.id === id);
    if (!project) return;
    const ids = new Set(project.sessionIds);
    return { project, sessions: snap.sessions.filter((s) => ids.has(s.id)), generatedAt: this.projectTimes.get(project) ?? snap.generatedAt };
  }

  async branchDetail(projectId: string, branch: string) {
    const snap = await this.current();
    const found = this.project(snap, projectId);
    if (!found) throw new Error('Unknown project');
    const { project, sessions } = found;
    const b = project.branches.find((x) => x.name === branch);
    if (!b) throw new Error('Unknown branch');
    const baseHead = project.branches.find((x) => x.isBase)?.head;
    const [commits, diff] = b.head && baseHead && !b.isBase
      ? await Promise.all([commitsBetween(project.root, baseHead, b.head, 25), diffStat(project.root, baseHead, b.head)])
      : [b.head ? await commitsBetween(project.root, '', b.head, 15) : [], undefined];
    const worktrees = await Promise.all(
      b.worktrees.map(async (p) => {
        const w = project.worktrees.find((x) => x.path === p)!;
        const status = w.exists ? await worktreeStatus(p, 5_000) : undefined;
        const files = status && status.staged + status.unstaged + status.untracked ? await uncommittedFiles(p) : [];
        return { ...w, status, files };
      }),
    );
    const members = new Set(b.sessionIds);
    const ss = sessions.filter((s) => members.has(s.id)).sort((x, y) => y.updatedAt - x.updatedAt);
    return {
      branch: b,
      baseBranch: project.baseBranch,
      baseHead,
      commits,
      diff,
      worktrees,
      sessions: ss,
      signals: project.signals.filter((s) => s.branch === branch || s.overlap?.b.branch === branch),
    };
  }

  async sessionExcerpt(id: string, maxChars = 6000): Promise<string> {
    const snap = await this.current();
    const s = snap.sessions.find((x) => x.id === id);
    if (!s) throw new Error('Unknown session');
    const src = sourceById(s.tool);
    return (await src?.excerpt?.(s, maxChars)) ?? '';
  }
}
