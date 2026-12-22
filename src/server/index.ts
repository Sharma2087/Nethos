// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../core/product-env';
import { FolderAccess, suggestedAccessFolder, type FolderAccessCallbacks } from './folder-access';
import { AwayAccess, type PhoneLauncher } from './away';
import { setupFacts } from '../core/loops/setup';
import { ResolutionWorkspaces, resolutionSources } from '../core/record/resolution';
import { linkedReviewThreads, verifyPair, conflictPaths, readConflictFile, explainSide, conflictInstructions, type ConflictPair } from '../core/record/conflict-review';
import { branchReview } from './branch-review';
import { ThreadSummaries, summaryInstructions } from '../core/thread-summaries';
import { ThreadSpace } from '../core/thread-space';
import { widgetText as isolatedText } from '../core/widgets/designer';
import { guideAnswer, guideInput, guidePrefs } from '../core/desktop-guide';
import { readFile as readGuideManual } from 'node:fs/promises';
import { readProjectImage } from './project-image';
import http from 'node:http';
import { createReadStream, existsSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { listBranches } from '../core/git';
import { configureCommitCaches, flushCommitCaches } from '../core/commit-cache';
import { ProjectThreadLinks, threadReferenceIdentity, uniqueThreads } from '../core/project-links';
import { threadChoices } from '../core/project-members';
import { PeerReviews } from '../core/coord/peer-reviews';
import { DesignDrafts } from '../core/widgets/drafts';
import { designRequestLimit } from '../core/widgets/design-input';
import { NotificationJournal } from '../core/notifications';
import { Engine } from '../core/engine';
import { JiraProgress } from '../core/work/jira-progress';
import { CheckReceipts, finishedCheck, transitionCheck, type CheckView } from '../core/loops/check-receipts';
import { startCodexCheck } from '../core/loops/codex-check';
import os from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { getLoopProviderCapabilities, type LoopProvider } from '../core/loops/providers';
import { startProviderScratchCheck, type LoopProviderCheckHandle } from '../core/loops/providers-check';
import { runPilotRehearsal, type PilotRehearsal } from '../core/loops/pilot-rehearsal';
import { reviewContext, reviewHandoff, reviewSuggestion } from '../core/loops/review';
import { loopReport } from '../core/loops/summary';
import { ProjectLoops } from '../core/loops/store';
import { LoopBoard } from '../core/loops/board';
import type { RunAction } from '../core/loops/run-types';
import { threadRuns } from './thread-runs';
import { LoopDecisions } from './loop-decisions';
import { LoopPower, type IdleSleepBlocker } from './loop-power';
import { pinReference } from '../core/loops/references';
import { loopReferences, MEETING_NOTE_LIMITS, type LoopDraftGuard, type LoopView } from '../core/loops/preview';
import { ReplyAttempts, ReplyEdits, type ReplyEditor } from '../core/coord/reply-edits';
import { replyIdentity } from '../core/coord/deliver';
import { Coordinator } from '../core/coord';
import { EVERYWHERE, Follower } from '../core/follow';
import { home, saveLayout } from '../core/home';
import { connectedTools, hiddenTools, listClaudeServers, setRelevant, signInTool, toolsView, type ConnectedTool } from '../core/tools';
import { claudeServices } from '../core/tools-discovery';
import { readPlan } from '../core/work';
import { loadAppearance, saveAppearance, type Appearance } from '../core/appearance';
import { cleanDeepRuns, PROVIDERS, ask, deepAskDefaults, projectDigest, threadDigest, threadAskAvailability, refreshMemory, saveAnswer } from '../core/agent';
import { readApiKey, saveApiKey } from '../core/agent/api';
import { openSignIn } from '../core/agent/cli';
import type { Snapshot, Project } from '../core/types';
import type { ThreadView } from '../core/coord/types';
import { ToolHub } from '../core/tool-hub/hub';
import { HubError, type HubRequest } from '../core/tool-hub/types';
import { DATA_DIR, cleanProjectDefs, type Settings } from '../core/settings';
import { LandingPlans } from '../core/landing/store';
import { connectGitLabReader } from '../core/landing/source';
import { sharedReference, sharedView, updateShared } from '../core/shared-context';
import { reviewMemory, reviewedReferences } from '../core/memory-review';
import { noteRevision, notesPath, readProjectNotes, writeProjectNotes } from '../core/memory';
import { SOURCES, sourceById } from '../core/sources';
import type { ThreadContextView } from '../core/sources/threadContext';
import { readCalls } from '../core/record/store';
import { ciTargets, healthRoutes } from '../core/health/routes';
import { RepositoryDiscovery } from '../core/health/discovery';
import { saveVerifiedCiToken, readCiToken, CI_PROVIDERS } from '../core/health/ci';
import { knownHealth, repositoryStatus } from '../core/health';
import { historyStart, targetHistory, type TargetHistory } from '../core/health/history';
import { readModelUsage, clearModelUsage } from '../core/agent/usage';
import { ActivityBriefs } from './activity-brief';
import { briefModels } from './brief-models';
import { suggest, SuggestionError } from './thread-suggestions';
import { threadCoverage } from '../core/status';
import { githubSource } from '../core/work/trackers/github';
import { gitlabSource } from '../core/work/trackers/gitlab';
import { DAY, HOME, run, git } from '../core/util';
import { RULES, lastTidy, memoryUsage, tidy } from '../core/hygiene';
import { usageReader } from '../core/account-usage';
import { modelCatalog } from '../core/models';
import { METRICS, REFRESH, Widgets, WidgetConflict } from '../core/widgets';
import { threadEvidence } from '../core/coord/thread-evidence';
import { renderDecisions, sentDecisions } from '../core/coord/store';
import type { Decision } from '../core/coord/types';
import { WorkRecord } from '../core/record';
import { lastDockerCheck } from '../core/record/pipeline';
import { readTmuxPanes } from '../core/tmux';
import { PROFILE } from '../core/profile';
import { IntegrationDesk, type Request as IntegrationRequest } from '../core/integration/desk';
import { RECORD_PREFIX, allowed, removeRunFile, writeRunFile } from './auth';
import { compareThread } from '../core/merge-priority';
import { readBody, RequestBodyError } from './body';
import { recordRoute } from './record';
import { recordWorkflow } from '../core/record/workflow';
import pkg from '../../package.json';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

export interface ServerHandle {
  url: string;
  token: string;
  port: number;
  engine: Engine;
  /** How many things wait on you (agent questions and messages asking you), for the dock badge. */
  waiting(): Promise<number>;
  resume(): void;
  close(): Promise<void>;
}

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/**
 * Starts the engine and an HTTP server bound to 127.0.0.1. Every /api call must
 * carry the per-launch token, so other local pages can't read your sessions.
 */
export async function startServer(opts: {
  port?: number;
  preferPort?: number;
  uiDir: string;
  token?: string;
  /** The desktop app sets its window up to match (translucency, light or dark). */
  onAppearance?: (a: Appearance) => void;
  desktopAlerts?: { show: (ids: string[]) => void; reconcile: (unread: Set<string>) => void };
  scratchLoopChecks?: boolean;
  idleSleepBlocker?: IdleSleepBlocker;
  phoneLauncher?: PhoneLauncher;
  /** Optional native recovery controls; standalone web servers provide manual instructions. */
  folderAccess?: FolderAccessCallbacks;
}): Promise<ServerHandle> {
  if (opts.scratchLoopChecks) {
    const root = realpathSync(DATA_DIR);
    const inTemp = [os.tmpdir(), '/tmp'].some(dir => existsSync(dir) && root.startsWith(realpathSync(dir) + path.sep));
    if (!inTemp || opts.port !== 0) throw new Error('Use an ephemeral port and a scratch data directory for supervised provider checks.');
  }
  const readUsage = usageReader();
  let probe: { project: string; provider: LoopProvider; check: LoopProviderCheckHandle } | undefined;
  const summaries = new ThreadSummaries(path.join(DATA_DIR, 'cache', 'thread-summaries'));
  const checkReceipts = new CheckReceipts(path.join(DATA_DIR, 'scratch-checks'));
  let startingProbe: { project: string; provider: LoopProvider; view: CheckView; controller: AbortController } | undefined;
  const checkStatus = (id: string) => {
    const live = startingProbe?.project === id ? startingProbe :
      probe?.project === id ? { provider: probe.provider, view: probe.check.view } : undefined;
    return checkReceipts.view(id, live);
  };
  let closing = false;
  let rehearsal: Promise<PilotRehearsal> | undefined;
  configureCommitCaches(path.join(DATA_DIR, 'cache'));
  cleanDeepRuns();
  const engine = new Engine();
  const space = new ThreadSpace(DATA_DIR, {
    snapshot: () => engine.snapshot,
    scanning: () => engine.scanningThreads,
    memory: (s, release, owners) => engine.threadMemory(s, release, owners),
    writing: (project, thread) => summaries.busy(project, thread),
  });
  const away = new AwayAccess(() => engine.snapshot, () => engine.settings.refreshSeconds === 0, opts.phoneLauncher);
  async function checkProjectBase(id: string, branch: string | null) {
    const project = (await engine.current()).projects.find(p => p.id === id);
    if (!project) return { status: 404, error: 'This project is no longer available.' };
    if (!project.commonDir) return { status: 400, error: 'Choose a project with a Git repository.' };
    if (branch !== null && !(await listBranches(project.root)).some(ref => ref.name === branch)) {
      return { status: 400, error: 'This local branch is no longer available. Refresh the project and choose a branch.' };
    }
  }
  const landing = new LandingPlans(path.join(DATA_DIR,'landing'),engine);
  const repositoryDiscovery = new RepositoryDiscovery();
  const landingTimer = setInterval(()=>void landing.tick().catch(()=>{}),30_000);
  landingTimer.unref();
  const coord = new Coordinator(engine);
  const threadLinks = new ProjectThreadLinks(path.join(DATA_DIR, 'thread-links'));
  const resolutions = new ResolutionWorkspaces(path.join(DATA_DIR,'conflict-resolutions'));
  // Legacy installs keep app data inside the Nethos checkout. Rehearsing Nethos
  // itself still needs an independent repository outside that working tree.
  const legacyResolutionStore = new ResolutionWorkspaces(path.join(PROFILE.support, 'conflict-resolutions'));
  const loops = new ProjectLoops(path.join(DATA_DIR, 'project-loops'));
  const threadsAt = (id: string, snapshot: Snapshot) => {
    const sessions = new Map(snapshot.sessions.filter(s => s.projectId === id && !s.closed).map(s => [s.id, s]));
    return (coord.threadsEverywhere().get(id) ?? []).filter(t => {
      const s = sessions.get(t.id);
      if (!s || s.updatedAt !== t.updatedAt || s.tool !== t.tool || s.branch !== t.branch || (s.worktreePath ?? s.cwd) !== t.cwd) return false;
      return !!s.live === t.live && (!s.live || !s.waiting || s.waiting === t.waiting);
    });
  };
  const contextAt = (id: string, snapshot: Snapshot) => {
    const project = snapshot.projects.find(p => p.id === id);
    if (!project) throw new Error('This project is no longer available.');
    return [loops.read(id).policy, project, threadsAt(id, snapshot), snapshot.sources] as const;
  };
  const loopContext = async (id: string) => contextAt(id, await engine.current());
  const validateReply = (thread: string, guard: LoopDraftGuard) => {
    if (!guard || typeof guard.project !== 'string') throw new Error('Reopen the run review to see the current question.');
    return (snapshot: Snapshot) => {
      const ctx = contextAt(guard.project, snapshot);
      if (guard.kind==='conflict') {
        const project=ctx[1], pair=guard.pair;
        if (!pair || pair.project!==project.id || !['left','right'].includes(guard.side) || thread!==guard.thread ||
            ![pair.left,pair.right].every(t=>t?.head && project.branches.some(b=>b.name===t.branch && b.head===t.head)) ||
            !linkedReviewThreads(project,snapshot.sessions,pair[guard.side]).some(s=>s.id===thread && !s.closed && (s.tool==='claude' || s.tool==='codex')))
          throw Error('The branch or recipient changed. Reopen the comparison to review the draft.');
        return {thread,guard,text:''};
      }
      return guard.kind === 'handoff' ? reviewHandoff(...ctx, thread, guard) : reviewSuggestion(...ctx, thread, guard);
    };
  };
  const rehearse = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'nethos-loop-rehearsal-'));
    try { return await runPilotRehearsal(dir); }
    finally { await rm(dir, { recursive: true, force: true }); }
  };
  coord.start();
  const follower = new Follower(engine);
  follower.start();
  engine.start();
  const toolHub = new ToolHub(
    path.join(PROFILE.service === 'CrossOver' ? PROFILE.support : DATA_DIR, 'tools-hub', 'connections.json'),
    async id => (await engine.current()).projects.find(p => p.id === id),
  );
  const widgets = new Widgets(engine, coord, follower, undefined, undefined, toolHub);
  widgets.start();
  const record = new WorkRecord(engine, coord);
  coord.record = record;
  record.start();
  const startedAt = Date.now();
  const token = opts.token || crypto.randomBytes(18).toString('base64url');
  // For the `nethos` command and the tool server: opens /api/record/ and nothing else (see auth.ts).
  const recordToken = crypto.randomBytes(18).toString('base64url');
  const folderAccess = new FolderAccess({
    ...opts.folderAccess,
    platform: process.platform,
    suggestedFolder: () => suggestedAccessFolder(engine.snapshot?.accessIssues),
    refresh: async () => {
      const snap = await engine.rescan();
      return { projects: snap.projects.length, remaining: snap.accessIssues?.length ?? 0 };
    },
    closing: () => closing,
  });
  const board = new LoopBoard();
  const records = {
    board,
    engine, record, bin: path.join(__dirname, '..', 'bin', 'nethos'), version: pkg.version, startedAt,
    workflow: (project: Project, snapshot: Snapshot) =>
      recordWorkflow(project, loops.read(project.id, { persistExpiry: false }), threadsAt(project.id, snapshot), snapshot.sources),
  };
  const listeners = new Set<http.ServerResponse>();
  const broadcast = (e: unknown) => {
    const msg = `data: ${JSON.stringify(e)}\n\n`;
    for (const l of listeners) l.write(msg);
  };
  const peerReviews = new PeerReviews(path.join(DATA_DIR, 'peer-reviews'));
  const integrations = new IntegrationDesk(path.join(PROFILE.service==='CrossOver' ? PROFILE.support : DATA_DIR,'integrations'),{
    snapshot:()=>engine.current(),
    changed:(project,message)=>broadcast({type:'integration',project,
      message:message && (engine.snapshot?.projects.find(p=>p.id===project)?.name ?? 'Branch watch')+' · '+message}),
    policy:project=>loops.read(project,{persistExpiry:false}).policy,
    ask:async(provider,system,packet,signal)=>{
      const agent=engine.settings.agent;
      const chosen={...agent,provider,model:provider===agent.provider ? agent.model : '',
        effort:provider===agent.provider && agent.effort ? agent.effort : 'high'};
      return (await isolatedText(chosen,system,packet,'Review the proposed integration. Return only the requested JSON.',signal,false,'conflict review')).output;
    },
  });
  const jiraProgress = new JiraProgress(engine,path.join(DATA_DIR,'jira-progress'),{
    evidence: async project => ({
      now:Date.now(), landing:await landing.view(project.id), attempts:integrations.recordedAttempts(project.id),
    }),
  });
  const watchTimer=setInterval(()=>void integrations.heartbeat(()=>engine.refresh()),30_000);
  watchTimer.unref();
  const decisionReviews = new LoopDecisions(loops, id=>{
    const snap=engine.snapshot, project=snap?.projects.find(p=>p.id===id);
    return snap && project ? {project,threads:threadsAt(id,snap),health:snap.sources} : undefined;
  }, (provider,system,packet,signal)=>{
    const agent=engine.settings.agent;
    return isolatedText(provider===agent.provider?agent:{...agent,provider,model:'',effort:''},system,packet,
      'Review this workflow decision using only the supplied evidence.',signal,false,'workflow decision');
  }, project=>broadcast({type:'loop',project}));
  const power = new LoopPower(opts.idleSleepBlocker, project => broadcast({ type:'loop', project }));
  const projectLoopView = (v: LoopView) => ({
    upcoming:decisionReviews.upcoming(v),
    decisionKeys:decisionReviews.currentKeys(v),
    ...v, ...loopReport(v, Date.now()), scratchCheck: !!opts.scratchLoopChecks,
    power: power.status(v.policy.project), manualScans: engine.settings.refreshSeconds === 0,
  });
  const edits = new ReplyEdits(thread => broadcast({type:'reply-edit',thread}));
  const attempts = new ReplyAttempts();
  async function deliverReply<T>(thread:string, editor:ReplyEditor | undefined, reviewGuard:LoopDraftGuard | undefined,
    operation:(check:(snapshot:Snapshot)=>void)=>Promise<T>):Promise<T> {
    const draftCheck = reviewGuard === undefined ? undefined : validateReply(thread,reviewGuard);
    const delivery = edits.delivery(thread,editor);
    const check = (snapshot:Snapshot) => {
      draftCheck?.(snapshot);
      delivery.check(coord.editingQuestion(snapshot,thread));
    };
    try {
      if (draftCheck || editor) {
        const snapshot=await engine.current();
        check(snapshot);
        if (reviewGuard?.kind==='conflict') await verifyPair(contextAt(reviewGuard.project,snapshot)[1],reviewGuard.pair);
      }
      const result = await operation(check);
      delivery.finish(true);
      return result;
    } catch (error) {
      delivery.finish(false);
      throw error;
    }
  }
  const supervised = threadRuns(DATA_DIR,engine,coord,board,
    (id,operation)=>deliverReply(id,undefined,undefined,operation),opts.idleSleepBlocker);
  // The brief reads saved Git refs only. It must never trigger a fetch, CI probe or tracker sync.
  const historyCache = new Map<string,{key:string; at:number; result:Promise<TargetHistory>}>();
  function briefHistory(project: Project) {
    if (!project.commonDir) return;
    const saved = knownHealth(project)?.history;
    if (saved && !saved.issue) return saved;
    const branch = project.branches.find(b => b.isBase);
    const remote = project.remotes.find(r => branch?.upstream === r.name + '/' + project.baseBranch);
    const now = Date.now();
    const key = JSON.stringify([project.root,project.baseBranch,branch?.head,remote,historyStart(now,1)]);
    const hit = historyCache.get(project.id);
    if (hit?.key === key && now-hit.at < 60_000) return hit.result;
    const result = (async () => {
      const ref = remote ? 'refs/remotes/'+remote.name+'/'+project.baseBranch : 'refs/heads/'+project.baseBranch;
      const resolved = await git(project.root,['--no-replace-objects','rev-parse','--verify','-q',ref+'^{commit}']);
      const head = resolved.code === 0 ? resolved.stdout.trim() : undefined;
      return targetHistory(project.root,project.baseBranch,remote ? undefined : head,branch?.upstream,
        remote ? [{...remote,head}] : [],now);
    })();
    historyCache.set(project.id,{key,at:now,result});
    return result;
  }
  const recapModels = briefModels(()=>engine.settings.agent);
  const briefs = new ActivityBriefs(path.join(DATA_DIR,'daily-summaries.json'),{
    now:Date.now,
    projects:()=>engine.snapshot?.projects ?? [],
    ...recapModels,
    collect:from=>{
      const events = new Map(coord.eventsEverywhere(from).map(item=>[item.projectId,item.events]));
      const threads = coord.threadsEverywhere();
      const runs = supervised.runs.recorded();
      const sessions = new Map((engine.snapshot?.sessions ?? []).map(s=>[s.id,s]));
      const sources = engine.snapshot?.sources ?? [];
      const partial = !!threadCoverage(sources) || sources.some(s=>!s.disabled && !!s.degraded?.length);
      return async project=>{
        const [history,plan,work] = await Promise.all([
          Promise.resolve(briefHistory(project)).catch(()=>undefined),
          project.commonDir ? landing.view(project.id).catch(()=>undefined) : undefined,
          engine.observedWork(project.id,false),
        ]);
        const partialThreads = partial || (!!project.sessionIds.length && !threads.has(project.id));
        return {project,partialThreads,events:events.get(project.id) ?? [],threads:threads.get(project.id) ?? [],
          sessions:project.sessionIds.flatMap(id=>sessions.get(id) ?? []),runs,history,landing:plan,work};
      };
    },
  });
  const briefTimer = setInterval(()=>void briefs.tick().catch(()=>{}),30_000);
  briefTimer.unref();
  // The last listing of Claude Code's tools, the listing under way, and whether something changed since (a sign-in, a server added).
  let toolsCache: { at: number; tools: ConnectedTool[]; error?: string } | undefined;
  let toolsRefreshing: Promise<void> | undefined;
  let toolsDirty = false;
  /** Apply the memory rules now, with project names for the report and the decisions' readable copy. */
  const tidyNow = () =>
    tidy(
      (engine.snapshot?.projects ?? []).map((p) => ({ slug: p.slug, name: p.name })),
      Date.now(),
      (p, list) => renderDecisions(p, list as Decision[]),
    );
  // Once a day while the app runs, and soon after it starts if a day has gone by.
  const tidyTick = () => {
    if (!engine.settings.memory.autoTidy || Date.now() - (lastTidy()?.at ?? 0) < DAY) return;
    try {
      tidyNow();
    } catch (e) {
      console.error('[nethos] tidy failed', e);
    }
  };
  setTimeout(tidyTick, 3 * 60_000).unref();
  setInterval(tidyTick, 60 * 60_000).unref();
  const notices = new NotificationJournal(path.join(DATA_DIR,'notifications.json'), !!opts.desktopAlerts, coord);
  const noticesChanged = () => {
    const view = notices.view();
    opts.desktopAlerts?.reconcile(new Set(view.desktop ? view.items.filter(n => !n.read && n.active).map(n => n.id) : []));
    broadcast({type:'notifications', fresh:[]});
  };
  const syncDrafts = () => {
    if (drafts.available && notices.syncPreviews(drafts.notices(), id => engine.snapshot?.projects.find(p => p.id === id)?.name ?? 'Project Overview')) noticesChanged();
  };
  const updateNotices = (source: Snapshot | string) => {
    try {
      const changed = typeof source === 'string' ? notices.reconcile(source) : notices.observe(source);
      if (changed) noticesChanged();
    } catch (error) { console.warn('[nethos] Could not save notification history', (error as NodeJS.ErrnoException).code); }
  };
  const drafts = new DesignDrafts(path.join(DATA_DIR,'widget-drafts.json'),
    (job,signal,checking,input) => widgets.draft(job.ask,job.place,job.previous,signal,job.choice,checking,job.sourceReceipt,input),syncDrafts);
  engine.on('updated', (snap: Snapshot) => {
    void jiraProgress.tick().catch(()=>{});
    void integrations.tick();
    if (opts.idleSleepBlocker && !closing) power.restore(snap.projects.flatMap(p => {
      try { return [loops.read(p.id, {persistExpiry:false}).policy]; }
      catch { return []; }
    }));
    widgets.invalidateObservation();
    updateNotices(snap);
    broadcast({ type: 'updated', generatedAt: snap.generatedAt });
  });
  const noticeTimer = setInterval(() => {
    syncDrafts();
    const ids = notices.due();
    if (!ids.length) return;
    broadcast({type:'notifications', fresh:ids});
    if (notices.view().desktop) opts.desktopAlerts?.show(ids);
  }, 1000);
  noticeTimer.unref();
  engine.on('project-git', (project: string) => {updateNotices(project);widgets.invalidateObservation();broadcast({ type: 'project-git', project });});
  // Collisions or evidence changed what the window shows, with no rescan.
  const lastLoopBroadcast = new Map<string, string>();
  const notifyLoop = (view: LoopView) => {
    if (!view.policy.preview && !view.window?.endedAt) return;
    const key = JSON.stringify([view.policy.revision, view.rows,decisionReviews.currentKeys(view)]);
    if (key === lastLoopBroadcast.get(view.policy.project)) return;
    lastLoopBroadcast.set(view.policy.project, key);
    broadcast({ type: 'loop', project: view.policy.project });
  };
  const observeLoop = (snap: Snapshot, project: Project, threads: ThreadView[]) => {
    if (snap !== engine.snapshot) return;
    try {
      const v=loops.observe(project,threads,snap.sources);
      notifyLoop(v);
      if (v.policy.reviewer && v.policy.preview || v.decisionReviews?.some(r=>r.state==='reviewing')) decisionReviews.tick(project.id);
    } catch (error) { console.error('[nethos] project loop observation failed', error); }
  };
  engine.on('record', (id: string) => {
    widgets.invalidateObservation();
    const snap = engine.snapshot;
    const project = snap?.projects.find(p => p.id === id);
    const threads = coord.threadsEverywhere().get(id);
    if (snap && project && threads) observeLoop(snap, project, threads);
    broadcast({ type: 'updated', generatedAt: snap?.generatedAt });
  });
  coord.on('observed', observeLoop);
  coord.on('observed', (snap: Snapshot, project: Project) => {
    if (snap === engine.snapshot) updateNotices(project.id);
  });
  coord.on('changed', (project: string) => {
    updateNotices(project);
    broadcast({ type: 'coord', project });
  });
  follower.on('changed', (project: string) => broadcast({ type: 'follow', project }));
  widgets.on('changed', () => broadcast({ type: 'widgets' }));

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const host = (req.headers.host ?? '').split(':')[0];
    if (host !== '127.0.0.1' && host !== 'localhost') return json(res, 403, { error: 'Bad host' });

    if (!url.pathname.startsWith('/api/')) return serveStatic(opts.uiDir, url.pathname, res);

    // The record token is taken from the header only, so it never sits in an address or a log.
    const header = req.headers['x-nethos-token'] ??
      (url.pathname.startsWith(RECORD_PREFIX) ? req.headers['x-crossover-token'] : undefined);
    if (!allowed(url.pathname, header, token, recordToken) && url.searchParams.get('token') !== token) return json(res, 401, { error: 'Missing or wrong token' });

    try {
      await route(req, res, url);
    } catch (e) {
      json(res, e instanceof RequestBodyError ? e.status : 500, { error: String((e as Error).message ?? e) });
    }
  });

  function memoryReferences(snap: Snapshot, project: Project) {
    // Only the older note store depends on the project slug. Briefs use the project ID.
    const ambiguous = snap.projects.some(p => p.id !== project.id && p.slug === project.slug);
    return [...sharedReference(project), ...(ambiguous ? [] : reviewedReferences(project))];
  }

  async function observedEvidence(projectId: string, id: string) {
    const initial = await engine.current();
    const owner = initial.projects.find(p => p.id === projectId);
    if (!owner?.sessionIds.includes(id) || !initial.sessions.some(s => s.id === id && s.projectId === projectId)) throw new Error('Reopen this thread in its current project.');
    const detail = await coord.thread(id);
    const work = await engine.observedWork(projectId);
    const snap = await engine.current();
    const project = snap.projects.find(p => p.id === projectId);
    const session = snap.sessions.find(s => s.id === id);
    if (!project || !session || session.projectId !== projectId || session.updatedAt !== detail.session.updatedAt) throw new Error('The thread changed. Reopen it to review the current evidence.');
    return threadEvidence(project, detail, work, sentDecisions(project), coord.threadsEverywhere().get(projectId) ?? [], snap.sessions);
  }

  async function route(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<void> {
    const p = url.pathname;
    const q = (k: string) => url.searchParams.get(k) ?? '';

    if (p === '/api/folder-access' || p.startsWith('/api/folder-access/')) {
      const result = await folderAccess.route(req.method, p, req.headers['x-nethos-token'], token);
      if (result) return json(res, result.status, result.body);
    }

    if (p === '/api/away') {
      if (req.headers['x-nethos-token'] !== token) return json(res,403,{error:'Use the desktop settings window.'});
      if (req.method === 'GET') return json(res,200,away.status());
      if (req.method !== 'POST') return json(res,405,{error:'Use GET or POST.'});
      const request = await readBody(req);
      if (closing) return json(res,409,{error:'Nethos is closing.'});
      try { return json(res,200,away.change(request)); }
      catch (e) { return json(res,400,{error:(e as Error).message}); }
    }
    if (p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': hello\n\n');
      listeners.add(res);
      req.on('close', () => listeners.delete(res));
      return;
    }

    if (p.startsWith(RECORD_PREFIX)) return recordRoute(records, req, res, url, readBody, json);

    // The review packet with the end of the thread's last message: transcript text, so it is the window's alone.
    if (p === '/api/packet' && req.method === 'GET') {
      const result = await record.packet(q('project'), q('branch') || undefined, true);
      const {branch,head,evidence} = result.packet;
      if (result.project && evidence.ci)
        evidence.ci.docker = lastDockerCheck(supervised.runs.recorded(),result.project.id,branch,head);
      return json(res, 200, result);
    }

    if (p === '/api/overview' && req.method === 'GET') {
      const snap = await engine.current();
      const byId = uniqueThreads(snap.sessions);
      const unassigned = snap.unassigned.map(id => byId.get(id)).filter((s): s is NonNullable<typeof s> => s?.kind === 'main');
      return json(res, 200, {
        generatedAt: snap.generatedAt,
        durationMs: snap.durationMs,
        windowDays: snap.windowDays,
        sources: snap.sources,
        accessIssues: snap.accessIssues,
        tools: SOURCES.map((s) => ({ id: s.id, label: s.label, color: s.color })),
        projects: engine.summaries(snap),
        folders: snap.folders,
        myProjects: engine.settings.myProjects,
        unassignedCount: unassigned.length,
        unassigned: unassigned
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 60),
        dataDir: DATA_DIR,
      });
    }

    if (p === '/api/project' && req.method === 'GET') {
      const snap = await engine.current();
      const found = engine.project(snap, q('id'));
      if (!found) return json(res, 404, { error: 'Unknown project' });
      return json(res, 200, found);
    }

    if (p === '/api/project/image' && req.method === 'POST') {
      const body = await readBody(req);
      const snap = await engine.current();
      const project = snap.projects.find(project => project.id === body?.project);
      const thread = body?.thread && snap.sessions.find(session => session.id === body.thread);
      const image = project && (!body.thread || thread) && await readProjectImage(project, thread, body.path);
      if (!image) return json(res, 404, { error: 'Image unavailable in this project. Preview supports PNG, JPEG, GIF and WebP up to 6 MB.' });
      res.writeHead(200, { 'content-type': image.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(image.data);
      return;
    }

    if (p === '/api/refresh' && req.method === 'POST') {
      const snap = await engine.refresh();
      return json(res, 200, { generatedAt: snap.generatedAt, durationMs: snap.durationMs });
    }

    if (p === '/api/branch' && req.method === 'GET') {
      return json(res, 200, await engine.branchDetail(q('project'), q('branch')));
    }

    if (p === '/api/cleanup' && req.method === 'GET') {
      return json(res, 200, await engine.cleanup(q('project'), q('force') === '1', q('branch') || undefined));
    }

    if (p === '/api/work' && req.method === 'GET') {
      const target = url.searchParams.get('tracker');
      if ((target === 'gitlab' || target === 'github') && req.headers['x-nethos-token'] !== token)
        return json(res, 401, { error: 'Open Plan in Nethos to refresh issues.' });
      if (target !== null && !/^[a-z]+$/.test(target)) return json(res, 400, { error: 'Choose an enabled tracker to refresh.' });
      return json(res, 200, await engine.work(q('project'), target ?? (q('force') === '1'), url.searchParams.get('connectionVersion') ?? undefined));
    }

    if (p === '/api/tracker' && req.method === 'PUT') {
      const b = await readBody(req);
      try {
        return json(res, 200, await engine.saveTracker(q('project'), String(b.id), b.config ?? {}));
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (p === '/api/tracker/token' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        return json(res, 200, await engine.saveTrackerToken(q('project'), String(b.id), String(b.token ?? '')));
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (p === '/api/tracker/test' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        return json(res, 200, { ok: true, message: await engine.testTracker(q('project'), String(b.id)) });
      } catch (e) {
        return json(res, 200, { ok: false, message: (e as Error).message });
      }
    }

    if (p.startsWith('/api/tracker/workspace/')) {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, { error: 'Open the Nethos window to use tracker workspace actions.' });
      const project = q('project');
      try {
        if (p === '/api/tracker/workspace/activity' && req.method === 'GET') return json(res, 200, await engine.trackerIssueActivity(project));
        if (req.method !== 'POST') return json(res, 405, { error: 'Tracker workspace action requires POST.' });
        const b = await readBody(req);
        const id = typeof b?.id === 'string' ? b.id : '';
        const secret = typeof b?.token === 'string' ? b.token : undefined;
        if (secret && (secret.length > 4096 || /[\r\n]/.test(secret))) return json(res, 400, { error: 'The token must fit on one line.' });
        switch (p) {
          case '/api/tracker/workspace/jira-progress':
            return json(res, 200, await jiraProgress.request(project,b?.thread,b?.request));
          case '/api/tracker/workspace/jira-issue':
            if (typeof b?.key !== 'string' || typeof b.url !== 'string' || b.key.length > 100 || b.url.length > 2048)
              return json(res, 400, { error: 'Choose an issue from this project.' });
            return json(res, 200, await engine.jiraIssueDetail(project, b.key, b.url));
          case '/api/tracker/workspace/discover': return json(res, 200, await engine.trackerSetupOptions(project, id, b.config ?? {}, secret, b.browse === true));
          case '/api/tracker/workspace/preview': return json(res, 200, await engine.previewTracker(project, id, b.config ?? {}, secret));
          case '/api/tracker/workspace/apply': return json(res, 200, await engine.applyTracker(project, id, b.config ?? {}, secret));
          case '/api/tracker/workspace/options': return json(res, 200, await engine.trackerCreateOptions(project, id, b.selection ?? {}));
          case '/api/tracker/workspace/create': return json(res, 200, await engine.createTrackedIssue(project, id, String(b.requestId ?? ''), b.input, typeof b.featureId === 'string' ? b.featureId : undefined, b.transport === 'mcp' ? 'mcp' : 'api'));
          case '/api/tracker/workspace/verify': return json(res, 200, await engine.verifyTrackedIssue(project, String(b.requestId ?? '')));
          case '/api/tracker/workspace/mcp': return json(res, 200, await engine.configureTrackerMcp(project, id, secret, b.save === true, b.useTrackerToken === true));
          default: return json(res, 404, { error: 'Unknown tracker workspace action.' });
        }
      } catch (error) {
        return json(res, 400, { error: (error as Error).message });
      }
    }

    if (p === '/api/home' && req.method === 'GET') {
      return json(res, 200, await home(engine, coord, follower));
    }

    if (p === '/api/guide' && (req.method === 'GET' || req.method === 'POST')) {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{ error: 'Open the guide in the Nethos window.' });
      const action = req.method === 'POST' ? (await readBody(req))?.action : undefined;
      if (req.method === 'POST' && !['claim','hide','enable'].includes(action)) return json(res,400,{ error: 'Unknown guide preference.' });
      return json(res,200,{ ...guidePrefs(action), provider: engine.settings.agent.provider });
    }
    if (p === '/api/guide/ask' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{ error: 'Open the guide in the Nethos window.' });
      const body = await readBody(req);
      const ctl = new AbortController();
      res.on('close', () => ctl.abort());
      try {
        const input = guideInput(body);
        const snap = input.project ? await engine.current() : undefined;
        const project = snap?.projects.find(item => item.id === input.project);
        if (input.project && !project) throw new Error('This project is no longer available.');
        if (input.thread && !project?.sessionIds.includes(input.thread)) throw new Error('Reopen this chat in its project before including it.');
        const detail = input.thread ? await coord.thread(input.thread) : undefined;
        if (detail && (detail.project?.id !== project?.id || detail.session.id !== input.thread)) throw new Error('The selected chat changed.');
        const manual = await readGuideManual(path.join(opts.uiDir,'Nethos-Manual.md'),'utf8');
        const result = await guideAnswer(input, { project: project?.name, title: detail?.session.title, tool: detail?.session.tool, excerpt: detail?.reply }, manual, engine.settings.agent, ctl.signal);
        return json(res,200,result);
      } catch (err) { if (!ctl.signal.aborted) return json(res,400,{error: (err as Error).message}); return; }
    }

    if (p === '/api/notifications') {
      if (req.method === 'GET') {
        await engine.current();
        return json(res,200,notices.view());
      }
      if (req.method !== 'POST') return json(res,405,{error:'Use GET or POST.'});
      const body = await readBody(req);
      if (body?.action === 'read' && Array.isArray(body.ids) && body.ids.length <= 1000 && body.ids.every((id: unknown) => typeof id === 'string' && id.length <= 64)) {
        if (notices.change({action:'read',ids:body.ids})) noticesChanged();
      } else if (body?.action === 'preferences' && (typeof body.popups === 'boolean' || typeof body.desktop === 'boolean') &&
        (body.popups === undefined || typeof body.popups === 'boolean') && (body.desktop === undefined || typeof body.desktop === 'boolean') &&
        (body.desktop !== true || opts.desktopAlerts)) {
        if (notices.change({action:'preferences',popups:body.popups,desktop:body.desktop})) noticesChanged();
      } else return json(res,400,{error:'Invalid notification action.'});
      return json(res,200,notices.view());
    }

    if (p === '/api/appearance') {
      if (req.method === 'GET') return json(res, 200, loadAppearance());
      if (req.method === 'POST') {
        const a = saveAppearance(await readBody(req));
        opts.onAppearance?.(a);
        return json(res, 200, a);
      }
    }

    if (p === '/api/home/layout') {
      if (req.method === 'GET') return json(res, 200, widgets.homeLayout());
      if (req.method === 'POST') {
        const body = await readBody(req);
        try {
          return json(res, 200, body?.preserveWidgets === true ? widgets.saveHomeLayout(body.layout) : saveLayout(body));
        } catch (error) {
          if (error instanceof WidgetConflict) return json(res, 409, { error: error.message });
          throw error;
        }
      }
    }

    if (p === '/api/tools/discovery' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, {error: 'Open Connected tools in Nethos.'});
      res.setHeader('Cache-Control', 'no-store');
      // On launch check account catalogs independently. Don't visit repositories,
      // request account content, or return MCP arguments to the browser.
      const host = q('host');
      if (host !== 'claude' && host !== 'codex') return json(res, 400, { error: 'Choose Claude or Codex.' });
      if (productEnv('NO_SECRETS') === '1' || !engine.settings.sources[host]) return json(res, 200, []);
      try {
        if (host === 'claude') return json(res, 200, claudeServices(await listClaudeServers(HOME, false)));
        const catalog = await follower.catalog(EVERYWHERE, false);
        return json(res, 200, [...new Set([...catalog.services, ...(catalog.hubServices || [])])]);
      } catch {
        return json(res, 503, { error: 'Tool discovery is unavailable. Retry in Connected tools.' });
      }
    }
    if (p === '/api/tools/hub' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, {error: 'Open Connected tools in Nethos.'});
      const controller = new AbortController();
      res.once('close', () => controller.abort());
      res.setHeader('Cache-Control', 'no-store');
      try {
        const result = await toolHub.request(await readBody(req) as unknown as HubRequest, controller.signal);
        if (!res.destroyed) json(res, 200, result);
      } catch (e) {
        if (!res.destroyed) json(res, 400, {error: e instanceof HubError ? e.message : 'Could not complete this connection request. Check your settings and try again.'});
      }
      return;
    }
    if (p === '/api/tools' && req.method === 'GET') {
      const h = await home(engine, coord, follower);
      const snap = await engine.current();
      const metadata=new Map(snap.projects.map(project=>{
        const plan = readPlan(project);
        const trackers = ['jira', 'linear', 'github', 'gitlab'].filter(id => plan.trackers?.[id]?.enabled);
        const issueTargets = trackers.flatMap(id => {
          try {
            const config = plan.trackers![id];
            const target = id === 'github' ? githubSource(project, config).target :
              id === 'gitlab' ? gitlabSource(project, config).target : undefined;
            return target ? [target] : [];
          } catch { return []; } // An invalid tracker address shouldn't hide unrelated connections.
        });
        const trackerRoutes = Object.fromEntries(trackers.filter(id => id === 'jira' || id === 'linear').map(id => [id,
          id === 'jira' && plan.trackers?.jira?.jiraSource === 'codex' ? 'codex' : 'direct']));
        const repositories = ciTargets(project).map(t=>{
          const status=repositoryStatus(project,t);
          const source=status.access!;
          const via=source.implicit ? '' : source.via;
          return {provider:t.provider,host:t.host,project:t.project,via,
            requestsVerified:healthRoutes.requestsVerified(project,t,source),noPipelines:source.noPipelines,
            primary:source.primary, sourceId:source.implicit ? undefined : source.id,
            issues:issueTargets.some(x => x.provider === t.provider && x.host === t.host && x.project === t.project),
            verified:status.connected, problem:!!via && !!status.error};
        });
        return [project.id, { baseBranch:project.baseBranch, trackers, trackerRoutes, repositories }] as const;
      }));
      // The connection directory covers every detected project. Home intentionally
      // filters quiet projects, which must not remove their local MCP scope here.
      const projects = snap.projects.map((x) => ({ id: x.id, name: x.name, root: x.root, ...metadata.get(x.id) }));
      const slack = (await follower.view(EVERYWHERE)).slack;
      // Claude Code checks every server when it lists them (10 s or more), so the page gets the
      // last listing at once and a fresh one is fetched behind it. Kept in memory only: a
      // server's command line can hold a secret.
      const refresh = (fresh: boolean) =>
        (toolsRefreshing ??= connectedTools(projects, fresh)
          .then(
            (tools) => {
              toolsCache = { at: Date.now(), tools };
            },
            (e: Error) => {
              toolsCache = { at: Date.now(), tools: toolsCache?.tools ?? [], error: e.message };
            },
          )
          .finally(() => {
            toolsRefreshing = undefined;
            toolsDirty = false;
            broadcast({ type: 'tools' });
          }));
      if (q('refresh') === '1' || toolsDirty) void refresh(true);
      else if (!toolsCache || Date.now() - toolsCache.at > 5 * 60_000) void refresh(false);
      return json(res, 200, toolsView(toolsCache?.tools ?? [], projects, h.sources, slack, toolsCache?.error, { checkedAt: toolsCache?.at ?? 0, checking: !!toolsRefreshing }));
    }

    if (p === '/api/tools/relevance' && req.method === 'POST') {
      const b = await readBody(req);
      if (typeof b.projectId !== 'string' || typeof b.key !== 'string') return json(res, 400, { error: 'projectId and key are needed' });
      return json(res, 200, { hidden: setRelevant(b.projectId, b.key, b.relevant !== false) });
    }

    if (p === '/api/tools/sign-in' && req.method === 'POST') {
      const b = await readBody(req);
      const name = String(b.name ?? '');
      if (!/^[\w .:@/-]{1,120}$/.test(name)) return json(res, 400, { error: 'Unknown tool' });
      // Claude Code opens the browser and waits for you; this answers once it is under way.
      const cwd = typeof b.root === 'string' && b.root ? b.root : HOME;
      const done = signInTool(cwd, name).then(
        () => undefined,
        (e: Error) => e.message,
      );
      done.then(() => {
        toolsDirty = true;
        broadcast({ type: 'tools' });
      });
      const early = await Promise.race([done, new Promise<'waiting'>((r) => setTimeout(() => r('waiting'), 2500))]);
      if (typeof early === 'string' && early !== 'waiting') return json(res, 400, { error: early });
      return json(res, 200, { state: early === 'waiting' ? 'signing-in' : 'connected' });
    }

    if (p === '/api/follow' && req.method === 'GET') {
      return json(res, 200, await follower.view(q('project')));
    }

    if (p.startsWith('/api/follow/') && req.method === 'POST') {
      const b = await readBody(req);
      const project = q('project');
      try {
        switch (p.slice('/api/follow/'.length)) {
          case 'detail': return json(res,200,await follower.detail(project,{id:String(b.id),at:Number(b.at)},b.thread===true));
          case 'assist': {
            const controller=new AbortController();
            const cancel=()=>controller.abort();
            res.once('close',cancel);
            try { return json(res,200,await follower.assist(project,b as unknown as import('../core/follow/types').InboxRequest,controller.signal)); }
            finally { res.off('close',cancel); }
          }
          case 'drafts': case 'track': case 'primary':
            return json(res,200,await follower.preferences(project,p.slice('/api/follow/'.length) as 'drafts'|'track'|'primary',String(b.id),b.on===true,Number(b.at)));
          case 'catalog': return json(res,200,await follower.catalog(project,b.refresh === true));
          case 'jira-options': return json(res,200,await follower.jiraOptions(project,b.site,b.key));
          case 'jira-access': return json(res,200,await follower.issue(project,{id:String(b.id),at:Number(b.at)}));
          case 'jira-update':
            if (b.confirmed !== true || !b.change) throw new Error('Confirm the Jira change first.');
            return json(res,200,await follower.issue(project,{id:String(b.id),at:Number(b.at)},b.change));
          case 'workspaces': return json(res,200,await follower.workspaces(project));
          case 'channels': return json(res,200,await follower.channels(project,String(b.prefix ?? ''),String(b.team ?? '')));
          case 'preview': return json(res,200,await follower.preview(project,b));
          case 'pin': return json(res,200,await follower.pin(project,String(b.id),b.on===true));
          case 'apply': return json(res,200,await follower.apply(project,String(b.key)));
          case 'source':
            return json(res, 200, await follower.saveSource(project, b));
          case 'remove':
            return json(res, 200, await follower.removeSource(project, String(b.id)));
          case 'check':
            return json(res, 200, await follower.checkNow(project, String(b.id)));
          case 'done':
            return json(res, 200, await follower.markDone(project, Array.isArray(b.ids) ? b.ids.map(String) : [], b.done !== false, b.mute === true));
          case 'keywords':
            return json(res, 200, await follower.saveKeywords(project, Array.isArray(b.words) ? b.words.map(String) : []));
          case 'slack-token-remove':
            return json(res, 200, await follower.removeSlackToken(project));
          case 'slack-token':
            return json(res, 200, await follower.saveSlackToken(project, String(b.token ?? '')));
          case 'tools': {
            // Tools you marked not relevant to this project stay out of its picker.
            const hidden = new Set(hiddenTools()[project] ?? []);
            return json(res, 200, (await follower.findTools(project)).filter((t) => !hidden.has(t.server)));
          }
          case 'mcp': {
            // The secret goes straight to the Keychain; it is never echoed back or logged.
            const { secret, ...server } = b as Record<string, unknown>;
            toolsDirty = true;
            return json(res, 200, await follower.saveMcp(project, server, typeof secret === 'string' ? secret.trim() : ''));
          }
          case 'mcp-remove':
            toolsDirty = true;
            return json(res, 200, await follower.removeMcp(project, String(b.name)));
          case 'mcp-test':
            return json(res, 200, await follower.testMcp(project, String(b.name)));
          case 'mcp-sign-in':
            toolsDirty = true;
            return json(res, 200, await follower.signInMcp(project, String(b.name)));
          default:
            return json(res, 404, { error: 'Not found' });
        }
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (p === '/api/widgets' && req.method === 'GET') {
      const place = q('place');
      return json(res, 200, { widgets: await widgets.list(place), placement:place ? widgets.placement(place) : undefined, removed: widgets.removed(place), metrics: METRICS, refresh: REFRESH });
    }

    if (p.startsWith('/api/widgets/') && req.method === 'POST') {
      const b = await readBody(req, p === '/api/widgets/start-design' ? designRequestLimit : undefined);
      try {
        switch (p.slice('/api/widgets/'.length)) {
          case 'arrange':
            await widgets.arrange(b.place,b.arrangement,b.expected);
            return json(res,200,{ok:true});
          case 'plan-tools':
          case 'plan-sources':
          case 'issue-scopes': {
            const controller=new AbortController();
            res.once('close',()=>controller.abort());
            if (p.endsWith('/plan-tools')) return json(res,200,await widgets.planTools(b.place,b.ask,b.choice,controller.signal,b.refresh===true,b.existing));
            return json(res,200,p.endsWith('/plan-sources')
              ? await widgets.planSources(b.place,b.ask,b.choice,controller.signal,b.refresh===true,b.existing)
              : await widgets.issueScopes(b.place,b.service,b.host,controller.signal));
          }
          case 'gitlab-sources':
            return json(res,200,await widgets.gitLabSources(b.place));
          case 'studio': {
            const controller=new AbortController();
            res.once('close',()=>controller.abort());
            return json(res,200,await widgets.studio(b,controller.signal));
          }
          case 'start-design':
            return json(res,202,drafts.start(b));
          case 'design':
            if (!['watch','background','seen','discard'].includes(b.action)) throw Error('Unknown preview action.');
            {
              const job = drafts.action(b.id,b.action);
              const pending = job.state === 'designing' || job.state === 'checking';
              return json(res,200,pending && b.action === 'watch' ? {id:job.id,state:job.state,revision:job.revision} : job);
            }
          case 'snapshot-fields':
            return json(res, 200, await widgets.snapshotFields(b.place, b.payload));
          case 'snapshot-preview':
            return json(res, 200, await widgets.preview(b.spec, undefined, { payload: b.payload }));
          case 'tools':
          case 'sample': {
            const controller = new AbortController();
            res.once('close', () => controller.abort());
            const result = p.endsWith('/tools')
              ? await widgets.tools(b.place, b.provider, controller.signal, b.refresh === true)
              : await widgets.sample(b.place, b.tool, b.args, controller.signal);
            return json(res, 200, result);
          }
          case 'draft': {
            const controller = new AbortController();
            res.once('close', () => controller.abort());
            return json(res, 200, await widgets.draft(String(b.ask ?? ''), typeof b.place === 'string' ? b.place : undefined, b.previous, controller.signal));
          }
          case 'preview': {
            const controller = new AbortController();
            res.once('close', () => controller.abort());
            return json(res, 200, await widgets.preview(b.spec, controller.signal));
          }
          case 'save': {
            const result = await widgets.save(b.spec,typeof b.briefText === 'string' ? b.briefText : undefined,b.expected,typeof b.receipt === 'string' ? b.receipt : undefined,undefined,b.page,b.expectedPage);
            if (typeof b.designId === 'string') drafts.saved(b.designId,result.spec.id);
            return json(res,200,result);
          }
          case 'remove':
            widgets.remove(String(b.id ?? ''), b.expected);
            drafts.forgetWidget(String(b.id ?? ''));
            return json(res, 200, { ok: true });
          case 'restore':
          case 'delete':
            widgets.manageRemoved(p.endsWith('/restore') ? 'restore' : 'delete', String(b.id ?? ''), String(b.place ?? ''), String(b.token ?? ''), id => drafts.forgetWidget(id));
            return json(res, 200, { ok: true });
          case 'run': {
            const id = String(b.id ?? '');
            const refresh = widgets.refreshSource(id);
            if (refresh) await refresh;
            else void widgets.run(id);
            return json(res, 200, { ok: true });
          }
          default:
            return json(res, 404, { error: 'Not found' });
        }
      } catch (e) {
        return json(res, e instanceof WidgetConflict ? 409 : 400, { error: (e as Error).message });
      }
    }

    if (p==='/api/integration' && req.method==='POST') {
      if(req.headers['x-nethos-token']!==token) return json(res,401,{error:'Open the integration in Nethos.'});
      try {
        const request=await readBody(req) as unknown as IntegrationRequest;
        return json(res,200,await integrations.request(request));
      } catch(error) {
        return json(res,400,{error:error instanceof Error ? error.message : 'Review the integration inputs.'});
      }
    }
    if (['/api/conflict/paths','/api/conflict/file','/api/conflict/explain','/api/conflict/review-context','/api/conflict/review','/api/conflict/resolution','/api/conflict/prepare','/api/conflict/check-ci'].includes(p) && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open the conflict in the Nethos window.'});
      const body = await readBody(req);
      const request = body.pair as ConflictPair | undefined;
      const pair = request?.left && request.right ? {
        project:request.project, mergeFirst:request.mergeFirst,
        left:{branch:request.left.branch,head:request.left.head},
        right:{branch:request.right.branch,head:request.right.head},
      } : undefined;
      if (!pair) return json(res,404,{error:'Reopen the comparison from its project.'});
      const controller = new AbortController();
      res.once('close',()=>controller.abort());
      if (p.endsWith('/review-context') || p.endsWith('/review')) {
        const result=await branchReview(engine,DATA_DIR,pair,p.endsWith('/review')?body:undefined,controller.signal,body.selection);
        if (!res.destroyed) json(res,result.status,result.body);
        return;
      }
      const snap = await engine.current();
      const project = snap.projects.find(item => item.id === pair.project);
      if (!project) return json(res,404,{error:'Reopen the comparison from its project.'});
      try {
        await verifyPair(project,pair);
        if (['/api/conflict/resolution','/api/conflict/prepare','/api/conflict/check-ci'].includes(p)) {
          const store=DATA_DIR===path.join(project.root,'data') ? legacyResolutionStore : resolutions;
          const ci=p.endsWith('/check-ci') ? await store.check(project,pair,body.remote,body.source,body.expected) : undefined;
          const workspace=p.endsWith('/prepare') ? await store.prepare(project,pair) : await store.status(pair);
          if (ci && (workspace?.state!=='combined' || workspace.sha!==ci.sha)) throw Error('Refresh the changed checkout.');
          await verifyPair(project,pair);
          const sources=resolutionSources(project);
          if (ci && !sources.some(s=>s.key===ci.source)) throw Error('The CI source changed. Refresh and check again.');
          return json(res,200,{workspace,ci,sources,remotes:sources.map(s=>s.remote)});
        }
        if (p.endsWith('/paths')) return json(res,200,await conflictPaths(project,pair));
        const provider = PROVIDERS.find(item=>item.id === engine.settings.agent.provider)?.label ?? 'configured provider';
        const file = await readConflictFile(project,pair,body.path,snap.sessions,provider,p.endsWith('/file'));
        if (p.endsWith('/file')) {
          await verifyPair(project,pair);
          return json(res,200,file);
        }
        if ((body.side !== 0 && body.side !== 1) || file.fingerprint !== body.fingerprint)
          return json(res,409,{error:'The file or its thread evidence changed. Reopen the file before summarizing.'});
        const explanation = await explainSide(file.path,file.sides[body.side],async context => {
          const result = await isolatedText(engine.settings.agent,conflictInstructions,context,'Explain the change and cite its source.',controller.signal,true,'conflict review');
          return result.output;
        });
        const latest=await engine.current(), current=latest.projects.find(item=>item.id===pair.project);
        if (!current) throw Error('Reopen the comparison from its project.');
        const latestProvider=PROVIDERS.find(item=>item.id===engine.settings.agent.provider)?.label ?? 'configured provider';
        const refreshed=await readConflictFile(current,pair,file.path,latest.sessions,latestProvider,false);
        await verifyPair(current,pair);
        if (refreshed.fingerprint!==file.fingerprint) throw Error('The file or its thread evidence changed. Reopen the file before summarizing.');
        return json(res,200,explanation);
      } catch (e) {
        if (!res.destroyed) return json(res,409,{error:e instanceof SyntaxError ? 'The model returned an unreadable summary. Try again.' : (e as Error).message});
        return;
      }
    }

    if (p === '/api/model-usage' && (req.method === 'GET' || req.method === 'POST')) {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open usage in Nethos.'});
      const clear = req.method === 'POST';
      const body = clear ? await readBody(req) : undefined;
      const month = clear ? body?.month : q('month') || undefined;
      if ((clear && (body?.action !== 'clear' || !month)) ||
          (month !== undefined && (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))))
        return json(res,400,{error:'Choose a month.'});
      try {
        return json(res,200,clear ? clearModelUsage(month) : readModelUsage(month));
      } catch { return json(res,500,{error:'Couldn’t access the local usage file.'}); }
    }

    if (p === '/api/account-usage' && req.method === 'GET') {
      const provider = q('provider');
      if (provider !== 'claude' && provider !== 'codex') return json(res, 400, { error: 'Unknown subscription provider' });
      return json(res, 200, await readUsage(provider, q('refresh') === '1'));
    }

    if (p === '/api/models' && req.method === 'GET') {
      const snap = await engine.current();
      const projectId = url.searchParams.get('project');
      const project = projectId === null ? undefined : snap.projects.find(item => item.id === projectId);
      if (projectId !== null && !project) return json(res, 404, { error: 'Unknown project' });
      return json(res, 200, await modelCatalog(snap.sessions, q('refresh') === '1', project?.root));
    }

    if (p === '/api/thread/branches' && req.method === 'GET') {
      try {
        const snap = await engine.current();
        const result = await compareThread(snap, q('project'), q('thread'));
        if (engine.snapshot !== snap) throw Error('The project changed. Check again.');
        return json(res, 200, result ?? null);
      } catch (e) { return json(res, 409, { error:(e as Error).message }); }
    }
    if (p === '/api/merge-priority' && req.method === 'PUT') {
      if (req.headers['x-nethos-token'] !== token) return json(res, 403, {error:'Use the Nethos window to change merge order.'});
      const change = await readBody(req);
      try { return json(res, 200, { priority:await engine.setMergePriority(change) }); }
      catch (e) { return json(res, 409, { error:(e as Error).message }); }
    }
    if (p === '/api/thread/evidence' && req.method === 'GET') {
      try { return json(res, 200, await observedEvidence(q('project'), q('id'))); }
      catch (e) { return json(res, 409, { error: (e as Error).message }); }
    }

    if (p === '/api/thread/reviews' && (req.method === 'GET' || req.method === 'POST')) {
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      const snap = await engine.current();
      const thread = snap.sessions.find(item => item.id === q('thread'));
      if (!thread) return json(res, 404, { error: 'Reopen the source thread to view its reviews.' });
      const identity = threadReferenceIdentity(thread, snap.projects.find(item => item.id === thread.projectId));
      if (identity !== q('identity')) return json(res, 409, { error: 'The source thread changed. Reopen it before continuing.' });
      try {
        if (req.method === 'POST') peerReviews.save(thread.id, body ?? {});
        return json(res, 200, peerReviews.list(thread.id));
      } catch (e) { return json(res, 409, { error: (e as Error).message }); }
    }

    if (p === '/api/thread/availability' && req.method === 'GET') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open this thread in Nethos.'});
      return json(res,200,{version:await coord.checkAvailability(q('id'))});
    }

    if (p === '/api/thread' && req.method === 'GET') {
      try {
        const thread = q('id');
        const prior = coord.editingQuestion(await engine.current(),thread);
        const detail = await coord.thread(thread);
        const snap = await engine.current();
        // The drawer must bind its draft to the exact exchange the window just read.
        const current = snap.sessions.find(s=>s.id===thread);
        if (!current || current.updatedAt !== detail.session.updatedAt || current.projectId !== detail.session.projectId ||
            replyIdentity(current) !== replyIdentity(detail.session)) throw new Error('Thread changed. Refresh its exchange.');
        const identity = coord.editingQuestion(snap,thread);
        if (prior !== identity) throw new Error('The question changed. Refresh its exchange.');
        const window = req.headers['x-nethos-window'];
        if (detail.deliver?.send.ok || (detail.deliver && current.tool === 'claude' && current.kind === 'main'))
          detail.deliver.sendTarget = replyIdentity(detail.session);
        return json(res, 200, {...detail, suggestionProvider:recapModels.choice(),
          threadLinkIdentity:threadReferenceIdentity(detail.session, snap.projects.find(p => p.id === detail.session.projectId)),
          replyEdit:edits.view(thread,identity,typeof window==='string' ? window : undefined)});
      } catch (e) {
        return json(res, 404, { error: (e as Error).message });
      }
    }

    if (p === '/api/activity-brief' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open the daily summary in Nethos.'});
      const request = await readBody(req);
      await engine.current();
      try {
        return json(res,200,await briefs.read(request));
      } catch { return json(res,409,{error:'Couldn’t refresh the summary. Check the project and model in Settings.'}); }
    }

    if (p === '/api/thread/space' && (req.method === 'GET' || req.method === 'POST')) {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, { error: 'Open storage in the Nethos window.' });
      const selection = req.method === 'POST' ? await readBody(req, 96 * 1024) : undefined;
      const read = req.method === 'GET' ? new AbortController() : undefined;
      if (read) res.once('close', () => read.abort());
      await engine.current();
      try {
        const result = read ? await space.view(q('project'), q('thread') || undefined, read.signal) : await space.clear(selection);
        return json(res, 200, result);
      } catch {
        if (read?.signal.aborted) return;
        return json(res, 409, { error: 'Storage could not be verified. Refresh and review the thread selection.' });
      }
    }
    if (p === '/api/thread/suggest' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open this thread in Nethos.'});
      const input = await readBody(req,16*1024);
      const controller = new AbortController();
      res.once('close',()=>controller.abort());
      try {
        await engine.current();
        const current = () => {
          if (!engine.snapshot || !input?.choice || input.choice!==recapModels.choice()?.id)
            throw new SuggestionError('Check the quick model in Settings and reopen this thread.');
          return engine.snapshot;
        };
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(30_000)]);
        const result=await suggest(input,coord,current,async (system,packet,question,purpose) =>
          (await isolatedText(engine.settings.agent,system,packet,question,signal,true,purpose)).output);
        return json(res,200,result);
      } catch (e) {
        if (controller.signal.aborted) return;
        return e instanceof SuggestionError ? json(res,409,{error:e.message})
          : json(res,503,{error:'The model couldn’t respond. Check your connection or model settings.'});
      }
    }
    if (p === '/api/thread/summary' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, { error: 'Open Threads in Nethos.' });
      const b = await readBody(req);
      const agent = engine.settings.agent;
      const provider = PROVIDERS.find(item => item.id === agent.provider);
      if (!provider || b.provider !== agent.provider || b.model !== agent.quickModel)
        return json(res, 409, { error: 'Check your quick model in Settings.' });
      const snap = await engine.current();
      const s = snap.sessions.find(x => x.id === b.thread && x.projectId === b.project);
      if (!s || s.closed || s.updatedAt !== b.updatedAt || !snap.projects.some(x => x.id === b.project && x.sessionIds.includes(s.id)))
        return json(res, 409, { error: 'Refresh this thread.' });
      try {
        const turn = await sourceById(s.tool)?.turn?.(s);
        const current = () => !res.destroyed && engine.settings.agent.provider === b.provider && engine.settings.agent.quickModel === b.model;
        const line = await summaries.get({
          project: String(b.project), id: s.id, provider: provider.id, model: agent.quickModel,
          request: turn?.lastAsk || s.lastPrompt || s.firstPrompt, reply: turn?.reply,
        }, async packet => {
          const latest = await engine.current();
          if (!latest.sessions.some(x => x.id === s.id && !x.closed && x.projectId === s.projectId && x.updatedAt === s.updatedAt)) return '';
          return (await isolatedText(agent, summaryInstructions, packet, 'Summarize this exchange in one line.',
            AbortSignal.timeout(30_000), true, 'thread summary')).output;
        }, current);
        return json(res, 200, { line });
      } catch { return json(res, 503, { error: 'Summary unavailable.' }); }
    }

    if (p === '/api/thread/reply-edit' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open this thread in Nethos.'});
      const b = await readBody(req);
      const thread = String(b.thread ?? '');
      try {
        if (b.action === 'release') edits.release(thread,b.editor);
        else if (b.action === 'claim') edits.claim(thread,coord.editingQuestion(await engine.current(),thread),b.editor);
        else return json(res,400,{error:'Choose a reply editing action.'});
        return json(res,200,{ok:true});
      } catch (error) { return json(res,409,{error:(error as Error).message}); }
    }

    // These routes are outside /api/record/: only the window's token may write a user's message.
    if ((p === '/api/thread/queue' || p === '/api/thread/queue/cancel') && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const thread = String(b.thread ?? '');
        if (p.endsWith('/cancel')) return json(res, 200, await record.cancelMessage(thread, String(b.id ?? '')));
        return json(res, 200, await attempts.once(b.attempt, () =>
          deliverReply(thread,b.editor,b.reviewGuard,check=>record.queueMessage(thread,b.text,check))));
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (p === '/api/thread/codex-queue' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open this thread in Nethos.'});
      const b = await readBody(req);
      try {
        const thread = String(b.thread ?? '');
        await attempts.once(b.attempt, () => deliverReply(thread, b.editor, b.reviewGuard, check =>
          coord.queueCodex(thread, b.target, typeof b.text === 'string' ? b.text : '', check)));
        return json(res, 200, { queued: true });
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (p === '/api/thread/claude-inbox' && req.method === 'POST') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open this thread in Nethos.'});
      const b = await readBody(req);
      try {
        if (![b.thread,b.target,b.inbox,b.text,b.attempt].every(x => typeof x === 'string' && x.trim()))
          throw Error('Review the current conversation before sending.');
        await attempts.once(b.attempt, () => deliverReply(b.thread,b.editor,b.reviewGuard,check =>
          coord.messageClaude(b.thread,b.target,b.inbox,b.text,b.attempt,check)));
        return json(res,200,{submitted:true});
      } catch (error) { return json(res,409,{error:(error as Error).message}); }
    }

    if (p === '/api/thread/message' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const thread = String(b.thread ?? '');
        await attempts.once(b.attempt, () => deliverReply(thread,b.editor,b.reviewGuard,check =>
          coord.message(thread, String(b.text ?? ''), { model: typeof b.model === 'string' ? b.model : undefined, effort: typeof b.effort === 'string' ? b.effort : undefined }, snapshot => {
            check(snapshot);
            const session = snapshot.sessions.find(s => s.id === thread);
            if (b.attempt !== undefined && (!session || b.target !== replyIdentity(session)))
              throw new Error('This conversation changed. Refresh and review the latest message before sending.');
          })));
        return json(res, 200, { ok: true });
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    // How full a thread's context is, what it runs in and the MCP servers it has. Read from the tool's own
    // files when asked for; it starts no agent and lists no tools itself. The window's token only.
    if (p === '/api/thread/context' && req.method === 'GET') {
      const snap = await engine.current();
      const s = snap.sessions.find((x) => x.id === q('id'));
      if (!s) return json(res, 404, { error: 'That thread is no longer tracked.' });
      const project = snap.projects.find((x) => x.id === s.projectId);
      const read = await sourceById(s.tool)?.context?.(s).catch(() => undefined);
      const context = read ?? { runner: { tool: s.tool, name: SOURCES.find((x) => x.id === s.tool)?.label ?? s.tool, model: s.model, effort: s.effort }, session: [], coverage: 'nothing: its transcript could not be read' };
      // Claude Code's set-up comes from the last listing the Connected tools page made; this never starts one.
      if (s.tool === 'claude' && !context.configured && toolsCache?.tools.length) {
        const mine = toolsCache.tools.filter((t) => !t.projects.length || (project && t.projects.includes(project.id)));
        const words: Record<string, string> = { 'needs-sign-in': 'needs sign-in', failed: 'cannot connect', pending: 'waiting for approval', 'not-configured': 'not set up' };
        context.configured = mine.map((t) => `${t.name}${words[t.state] ? ` (${words[t.state]})` : ''}`).slice(0, 60);
        context.configuredFrom = 'Claude Code’s own list, as last read on the Connected tools page';
      }
      // A claude.ai connector is known to the session by an id; the last tool listing has its name.
      const named = new Map((toolsCache?.tools ?? []).map((t) => [t.key, t.name]));
      context.session = context.session.map((m) => (named.has(m.server) && named.get(m.server) !== m.server ? { ...m, label: named.get(m.server) } : m));
      const calls = readCalls().filter((c) => c.thread === s.id && c.via === 'mcp');
      const direct: string[] = [];
      const throughAgent: string[] = [];
      if (project?.commonDir) direct.push('Git');
      if (project) {
        const work = await engine.work(project.id).catch(() => undefined);
        for (const t of work?.trackers ?? []) if (t.enabled) {
          const via = (t.github ?? t.gitlab)?.via;
          if (via === 'claude') throughAgent.push('Claude · ' + t.label);
          else if (via === 'codex' || (t.id === 'jira' && t.config.jiraSource === 'codex')) throughAgent.push('Codex · ' + t.label);
          else if (via === 'direct' || !['github','gitlab'].includes(t.id)) direct.push(t.label);
        }
        const followed = await follower.view(project.id).catch(() => undefined);
        for (const f of followed?.sources ?? []) if (f.enabled || f.manual) (f.kind === 'slack' ? direct : throughAgent).push((f.kind === 'slack' ? 'Slack' : f.kind==='codex'?'Codex':'Claude')+' · '+f.label);
      }
      const view: ThreadContextView = { ...context, nethos: { calls: calls.length, seenAt: calls.filter((c) => c.ok).pop()?.at }, direct: [...new Set(direct)], throughAgent: [...new Set(throughAgent)] };
      return json(res, 200, view);
    }

    if (p === '/api/thread/open' && req.method === 'POST') {
      const b = await readBody(req);
      try {
        const snap = await engine.current();
        const s = snap.sessions.find((x) => x.id === String(b.thread ?? ''));
        if (!s?.projectId) throw new Error('That thread is no longer tracked.');
        return json(res, 200, await coord.open(s.projectId, s.id, b.destination));
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }

    if (p === '/api/loop-runs') {
      if (req.method !== 'GET' && req.method !== 'POST') return json(res,405,{error:'Use GET or POST.'});
      const action = req.method === 'POST' ? await readBody(req) : undefined;
      if (closing) return json(res,409,{error:'Nethos is closing.'});
      try {
        if (req.method==='GET' && url.searchParams.has('project'))
          return json(res,200,supervised.runs.summary(q('project'),q('thread')));
        return json(res,200,req.method==='GET' ? supervised.runs.view() : supervised.runs.act(action as unknown as RunAction));
      } catch (e) { return json(res,400,{error:(e as Error).message}); }
    }
    if (p === '/api/project-loop/review-reply' && req.method === 'POST') {
      try {
        const b = await readBody(req);
        return json(res, 200, validateReply(String(b.thread ?? ''), b.guard)(await engine.current()));
      } catch (e) { return json(res, 400, { error: (e as Error).message }); }
    }
    if (p === '/api/project-loop/setup' && req.method==='GET') {
      const project=(await engine.current()).projects.find(x=>x.id===q('project'));
      if (!project) return json(res,404,{error:'Select a current project.'});
      return json(res,200,await setupFacts(project.root));
    }
    if (p === '/api/project-loop/retry-decision' && req.method === 'POST') {
      if (req.headers['x-nethos-token']!==token) return json(res,401,{error:'Open the review in Nethos.'});
      const body=await readBody(req);
      const id=q('project');
      if (!engine.snapshot?.projects.some(proj=>proj.id===id) || typeof body.key!=='string' || !body.key) return json(res,400,{error:'Select a current review.'});
      return decisionReviews.tick(id,body.key) ? json(res,200,{ok:true}) : json(res,409,{error:'This review changed, another review is running, or the preview limit was reached.'});
    }
    if ((p === '/api/project-loop/providers' && req.method === 'GET') || (p === '/api/project-loop/rehearsal' && req.method === 'POST')) {
      const project = (await engine.current()).projects.find(project => project.id === q('project'));
      if (!project) return json(res, 404, { error: 'Unknown project' });
      if (p.endsWith('/providers')) return json(res, 200, await getLoopProviderCapabilities());
      // Every project sees the same example, built in a disposable workspace with synthetic threads.
      rehearsal ??= rehearse().catch(error => { rehearsal = undefined; throw error; });
      return json(res, 200, await rehearsal);
    }
    if (p === '/api/project-loop/check' && opts.scratchLoopChecks) {
      const id = q('project');
      const snap = await engine.current();
      if (!snap.projects.some(p => p.id === id)) return json(res, 404, { error: 'Unknown project' });
      if (req.method === 'GET') return json(res, 200, checkStatus(id));
      if (req.method !== 'POST') return json(res, 405, { error: 'Unsupported method' });
      const body = await readBody(req);
      try {
        if (body.action === 'start') {
          if (startingProbe || (probe && !finishedCheck(probe.check.view.phase))) throw new Error('A scratch check is already running.');
          const provider: LoopProvider = body.provider === undefined ? 'codex' : body.provider;
          if (provider !== 'codex' && provider !== 'claude' && provider !== 'cursor') throw new Error('Choose a supported provider.');
          if (closing) throw new Error('The scratch server is closing.');
          const recording = checkReceipts.begin(id, provider);
          const controller = new AbortController();
          startingProbe = { project: id, provider, view: recording.initial, controller };
          probe = undefined;
          const changed = () => broadcast({ type: 'loop-check', project: id });
          changed();
          try {
            const check = provider === 'codex' ? await startCodexCheck(changed, recording, controller.signal) : await startProviderScratchCheck(provider, changed, recording, controller.signal);
            if (closing) { check.close('The scratch server closed.'); throw new Error('The scratch server closed.'); }
            probe = { project: id, provider, check };
          } catch (error) {
            recording.save(controller.signal.aborted
              ? transitionCheck(recording.initial, 'stopped', 'The scratch check ended during setup.')
              : transitionCheck(recording.initial, 'failed', (error as Error).message));
          } finally { startingProbe = undefined; changed(); }
        } else if (body.action === 'stop' && startingProbe?.project === id && startingProbe.view.run === body.run) {
          startingProbe.controller.abort();
          startingProbe.view = transitionCheck(startingProbe.view, 'stopping', 'Ending the scratch check.');
          broadcast({type:'loop-check', project:id});
        } else if (body.action === 'stop' && probe?.project === id && probe.check.run === body.run && !finishedCheck(probe.check.view.phase)) {
          probe.check.close(probe.check.view.evidence.reservedAt !== undefined ? 'Scratch check ended. The final result is unconfirmed.' : 'You ended the scratch check.', true);
        } else if (body.action === 'answer' && probe?.project === id) {
          probe.check.answer(body.run,body.request,body.answer);
        } else throw new Error('Choose a current scratch check.');
        return json(res, 200, checkStatus(id));
      } catch (e) { return json(res, 400, { error: (e as Error).message }); }
    }
    if (p === '/api/project-loop/active' && req.method === 'GET') {
      const snap = await engine.current();
      const active = snap.projects.flatMap(project => {
        const v = loops.read(project.id);
        return v.policy.preview ? [{ id: project.id, name: project.name, needs: loopReport(v, Date.now()).summary.needsYou, threads: v.rows.length }] : [];
      });
      return json(res,200,active.sort((a,b) => b.needs-a.needs || a.name.localeCompare(b.name)));
    }

    if (p === '/api/project-loop' && (req.method === 'GET' || req.method === 'PUT')) {
      const id = q('project');
      const draft = req.method === 'PUT' ? await readBody(req) : undefined;
      const snap = await engine.current();
      const project = snap.projects.find(p => p.id === id);
      if (!project) return json(res, 404, { error: 'Unknown project' });
      if (req.method === 'GET') {
        if (q('memory') === '1') return json(res, 200, memoryReferences(snap, project));
        return json(res, 200, projectLoopView(loops.read(id)));
      }
      try {
        const old = loops.read(id);
        if (!draft || draft.revision !== old.policy.revision) throw new Error('This workflow changed in another window. Reload before saving.');
        if (draft.preview && draft.keepAwake === true && !opts.idleSleepBlocker) throw new Error('Start this preview in the Nethos desktop app to keep the computer awake.');
        const needsReferences = Array.isArray(draft?.referenceIds) && draft.referenceIds.some((ref: unknown) => !old.policy.references.some(r => r.id === ref));
        if (needsReferences && draft.referenceIds.length > 32 + MEETING_NOTE_LIMITS.count) throw new Error('Select up to 32 snapshot references and 8 meeting notes.');
        const newIds: string[] = needsReferences ? draft.referenceIds.filter((ref: string) => !old.policy.references.some(r => r.id === ref)) : [];
        const catalog = newIds.some(ref => typeof ref === 'string' && !ref.startsWith('memory:')) ? loopReferences(project, await engine.work(id)) : [];
        const refs = await Promise.all(catalog.filter(r => draft.referenceIds.includes(r.id) && !old.policy.references.some(saved => saved.id === r.id)).map(r => pinReference(project,r)));
        const current = await engine.current();
        const verified = current.projects.find(p => p.id === id);
        if (!verified) return json(res, 404, { error: 'Project is no longer available.' });
        if (newIds.some(ref => typeof ref === 'string' && ref.startsWith('memory:')))
          refs.push(...memoryReferences(current, verified).filter(r => newIds.includes(r.id)));
        if (draft.answerReviewKey!==undefined && !decisionReviews.currentKeys(loops.read(id)).includes(draft.answerReviewKey))
          throw Error('The review changed. Open the current decision before pinning an answer.');
        const result = loops.save(verified, coord.threadsEverywhere().get(id) ?? [], current.sources, draft, refs);
        decisionReviews.tick(id);
        power.update(result.policy);
        // Saving is a user action. Notify other windows even when editing an inactive workflow.
        lastLoopBroadcast.set(id, JSON.stringify([result.policy.revision,result.rows,decisionReviews.currentKeys(result)]));
        broadcast({ type: 'loop', project: id });
        return json(res, 200, projectLoopView(loops.read(id)));
      } catch (e) { return json(res, 400, { error: (e as Error).message }); }
    }

    if (p === '/api/coord/tmux' && req.method === 'GET') {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, { error: 'Open the Nethos window to inspect local panes.' });
      const project = (await engine.current()).projects.find((candidate) => candidate.id === q('project'));
      if (!project) return json(res, 404, { error: 'Unknown project.' });
      return json(res, 200, await readTmuxPanes(project));
    }

    if (p === '/api/coord/review' && req.method === 'GET') {
      return json(res, 200, await coord.review(q('project'), q('days') ? Number(q('days')) : undefined));
    }

    if (p === '/api/coord' && req.method === 'GET') {
      return json(res, 200, await coord.view(q('project')));
    }

    if (p.startsWith('/api/coord/') && req.method === 'POST') {
      const b = await readBody(req);
      const project = q('project');
      try {
        switch (p.slice('/api/coord/'.length)) {
          case 'reviewed':
            await coord.markReviewed(project,b.scope,b.marks,b.expected);
            break;
          case 'priority':
            await coord.prioritize(project,String(b.item),String(b.operation),String(b.thread??''));
            break;
          case 'draft':
            await coord.draft(project, String(b.item));
            break;
          case 'resolve':
          case 'send': {
            const item = String(b.item);
            const thread = await coord.recipientForItem(project,item);
            if (!thread) return json(res,404,{error:'This question is no longer available.'});
            const answer = typeof b.answer === 'string' ? b.answer : undefined;
            await deliverReply(thread,b.editor,b.reviewGuard,check=>p.endsWith('/send')
              ? coord.send(project,item,answer ?? '',{model:typeof b.model === 'string' ? b.model : undefined,effort:typeof b.effort === 'string' ? b.effort : undefined},check)
              : coord.resolve(project,item,b.action,answer,check));
            break;
          }
          case 'open':
            await coord.open(project, String(b.thread), b.destination);
            break;
          case 'guidance':
            await coord.saveGuidance(project, String(b.text ?? ''));
            break;
          case 'settings': {
            const c = engine.settings.coord;
            const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
            engine.updateSettings({
              ...engine.settings,
              coord: {
                lookbackDays: num(b.lookbackDays, 1, 30, c.lookbackDays),
                autoDraft: typeof b.autoDraft === 'boolean' ? b.autoDraft : c.autoDraft,
                draftsPerHour: num(b.draftsPerHour, 1, 60, c.draftsPerHour),
                send: typeof b.send === 'boolean' ? b.send : c.send,
              },
            });
            coord.refresh();
            break;
          }
          default:
            return json(res, 404, { error: 'Not found' });
        }
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
      return json(res, 200, await coord.view(project));
    }

    if (p === '/api/plan' && req.method === 'PUT') {
      const b = await readBody(req);
      return json(res, 200, await engine.savePlan(q('project'), b.plan));
    }

    if(p==='/api/health/source' && req.method==='POST'){
      if(req.headers['x-nethos-token']!==token)return json(res,401,{error:'Open Health in Nethos.'});
      res.setHeader('Cache-Control','no-store');
      const b=await readBody(req);
      const project=(await engine.current()).projects.find(x=>x.id===b.projectId);
      if(!project?.commonDir || project.baseBranch!==b.branch)return json(res,409,{error:'The project changed. Reopen its connection.'});
      if (b.action === 'inspect' || b.action === 'connect') {
        const activate = b.action === 'connect';
        if (activate && (typeof b.address !== 'string' || typeof b.source !== 'string' || typeof b.onOpen !== 'boolean'))
          return json(res,400,{error:'Check this repository again.'});
        const enabled = {claude:!!engine.settings.sources.claude,codex:!!engine.settings.sources.codex};
        const version = healthRoutes.version(project);
        try {
          const result = await repositoryDiscovery.inspect(project,enabled, async () => {
            if (enabled.claude!==!!engine.settings.sources.claude || enabled.codex!==!!engine.settings.sources.codex) return;
            return (await engine.current()).projects.find(x=>x.id===project.id);
          },activate ? {address:b.address,id:b.source,onOpen:b.onOpen} : undefined,b.refresh===true,b.onEntry===true);
          if (activate && !result) return json(res,409,{error:'The repository changed. Check again.'});
          return json(res,200,{result});
        } catch {
          return json(res,409,{error:'Couldn’t verify this connection. Check again in Connected tools.'});
        } finally {
          if (version!==healthRoutes.version(project)) {
            engine.repositorySourceChanged(project.id);
            broadcast({type:'repository-source',project:project.id});
          }
        }
      }
      if (b.action === 'onOpen' && typeof b.enabled === 'boolean') {
        const target = ciTargets(project).find(t=>t.host+'/'+t.project===b.address);
        if (!target) return json(res,409,{error:'The repository changed.'});
        try {
          healthRoutes.setOnOpen(project,target,b.source,b.enabled);
          engine.repositorySourceChanged(project.id);
          broadcast({type:'repository-source',project:project.id});
          return json(res,200,{ok:true});
        } catch {return json(res,409,{error:'The connection changed or is busy. Try again.'});}
      }
      if (b.action === 'status' || b.action === 'prefer') {
        const target = ciTargets(project).find(t => t.host + '/' + t.project === b.address);
        if (!target) return json(res,409,{error:'This repository is no longer in the project.'});
        if (b.action === 'prefer') {
          try {
            healthRoutes.prefer(project, target, b.source);
            engine.repositorySourceChanged(project.id);
            broadcast({ type:'repository-source', project:project.id });
            return json(res,200,{ ok:true });
          } catch { return json(res,409,{error:'Check the saved connection and try again.'}); }
        }
        const status = { ...repositoryStatus(project, target) };
        if (status.access?.via === 'direct') status.tokenSource = (await readCiToken(target)).source;
        return json(res,200,{ ...status, sourceVersion: healthRoutes.version(project) });
      }
      const host:'claude'|'codex'|undefined=b.host==='claude'||b.host==='codex'?b.host:undefined;
      if (host && (!engine.settings.sources[host] || productEnv('NO_SECRETS')==='1')) {
        if (b.action==='list') return json(res,200,[]);
        return json(res,409,{error:'Enable this agent in Settings first.'});
      }
      if(b.action==='list' && host){
        try{return json(res,200,await healthRoutes.catalog(project,host,b.refresh===true));}
        catch{return json(res,409,{error:'Could not list connections. Check the app and try again.'});}
      }
      const target=ciTargets(project).find(t=>t.provider===b.provider && t.host===b.domain && t.project===b.repo && t.remote===b.remote);
      if ((b.action === 'requests' || b.action === 'issues' || b.action === 'project') &&
          target?.provider === 'gitlab' && typeof b.source === 'string') {
        if (b.sourceVersion !== healthRoutes.version(project) || (b.source !== 'direct' && !host))
          return json(res,409,{error:'The connection changed. Refresh connections and choose again.'});
        try {
          const result = await connectGitLabReader(project, target, b.source, b.action, host, async () => {
            const current = (await engine.current()).projects.find(x => x.id === project.id);
            return !!current && current.root === project.root && current.baseBranch === project.baseBranch &&
              ciTargets(current).some(t => t.provider === target.provider && t.host === target.host &&
                t.project === target.project && t.remote === target.remote);
          });
          engine.repositorySourceChanged(project.id);
          broadcast({type:'repository-source',project:project.id});
          return json(res,200,result);
        } catch (error) {
          return json(res,409,{error:error instanceof Error && !('code' in error) ? error.message : 'Could not verify GitLab access.'});
        }
      }
      if (b.action === 'branch' && target && typeof b.source === 'string' &&
          typeof b.name === 'string' && typeof b.sha === 'string') {
        try {
          const result = await healthRoutes.previewBranch(project,target,b.name,b.sha,b.source);
          const current = (await engine.current()).projects.find(x => x.id === project.id);
          if (!current || current.baseBranch !== project.baseBranch || !current.branches.some(row => row.name === b.name && row.head === b.sha && row.exists))
            throw Error('The branch changed. Refresh Health and choose it again.');
          return json(res,200,result);
        } catch (e) { return json(res,409,{error:e instanceof Error ? e.message : 'Could not check this branch.'}); }
      }
      if((b.action!=='choose' && b.action!=='preview')|| !target || typeof b.source!=='string')return json(res,400,{error:'Choose a current project remote.'});
      try{
        const preview=await healthRoutes.choose(project,target,b.source,host,b.action==='preview');
        if (b.action === 'choose') {
          engine.repositorySourceChanged(project.id);
          broadcast({type:'repository-source',project:project.id});
        }
        return json(res,200,{ok:true,preview});
      }catch(e){
        return json(res,409,{error:e instanceof Error && !('code' in e)?e.message:'Could not save the Health source.'});
      }
    }
    if (p === '/api/health' && req.method === 'GET') {
      return json(res, 200, await engine.health(q('project'), q('force') === '1'));
    }

    if (p === '/api/landing') {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open the landing plan in Nethos.'});
      try {
        if (req.method === 'GET') return json(res,200,await landing.view(q('project')));
        if (req.method === 'POST') {
          const project = q('project');
          const action = await readBody(req);
          try { return json(res,200,await landing.act(project,action)); }
          finally {
            if (action?.action==='discover') broadcast({type:'repository-requests',project});
          }
        }
        return json(res,405,{error:'Unsupported landing request.'});
      } catch (error) { return json(res,409,{error:(error as Error).message}); }
    }
    if (p === '/api/branch-ci' && req.method === 'GET') {
      if (url.searchParams.has('branch')) {
        const project = (await engine.current()).projects.find(x => x.id === q('project'));
        const branch = q('branch'), head = q('head');
        const base = project?.baseBranch;
        const baseHead = project?.branches.find(b => b.isBase)?.head;
        if (!project || !branch || !head || base !== q('base') || (baseHead ?? '') !== q('baseHead'))
          return json(res,409,{error:'The review changed. Reopen the branch.'});
        const result = await record.refreshPipeline(project,branch,head);
        if (!result) return json(res,409,{error:'The commit changed. Reopen the branch.'});
        result.ci.docker = lastDockerCheck(supervised.runs.recorded(),project.id,branch,head);
        return json(res,200,{...result,project:project.id,branch,head,base,baseHead,at:Date.now()});
      }
      return json(res, 200, await engine.branchCi(q('project')));
    }

    if (p === '/api/citoken' && req.method === 'POST') {
      const b = await readBody(req);
      const host = String(b.host ?? '');
      if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return json(res, 400, { error: 'Bad host' });
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open Health in Nethos.'});
      const project = (await engine.current()).projects.find(x=>x.id === b.projectId);
      const target = project?.remotes.flatMap(r=>CI_PROVIDERS.map(provider=>provider.target(r.name,r.url)))
        .find(t=>t && t.host===host && t.project===b.repo && t.provider===b.provider);
      const value=String(b.token ?? '').trim();
      if (!target || !value || /[\r\n]/.test(value)) return json(res,400,{error:'Review this project and enter a token for its host.'});
      if (healthRoutes.route(project!,target).via !== 'direct')
        return json(res,409,{error:'The repository connection changed. Select Direct before saving a token.'});
      try {
        const ok = await saveVerifiedCiToken(target,project!.baseBranch,value);
        if (ok) {
          for (const other of (await engine.current()).projects) {
            if (!ciTargets(other).some(t => t.host === host && healthRoutes.route(other,t).via === 'direct')) continue;
            healthRoutes.invalidate(other);
            engine.repositorySourceChanged(other.id);
            broadcast({type:'repository-source',project:other.id});
          }
        }
        return json(res,200,{ok});
      } catch (error) {
        return json(res,400,{error:error instanceof Error && !('code' in error) ? error.message : 'Could not save the token in Keychain.'});
      }
    }

    if (p === '/api/thread/tracking' && req.method === 'PUT') {
      await engine.trackThread(await readBody(req));
      return json(res, 200, { ok: true });
    }

    if (p === '/api/track' && req.method === 'POST') {
      const b = await readBody(req);
      await engine.track(String(b.project), { sessions: b.sessions, branches: b.branches, closed: !!b.closed });
      return json(res, 200, { ok: true });
    }

    if (p === '/api/session' && req.method === 'GET') {
      return json(res, 200, { excerpt: await engine.sessionExcerpt(q('id'), 12000) });
    }

    if (p === '/api/digest' && req.method === 'GET') {
      if (url.searchParams.has('threadId')) {
        if (q('branch')) return json(res, 400, { error: 'Choose only a thread for this question.' });
        try {
          const text = await threadDigest(engine, q('project'), q('threadId'));
          return json(res, 200, { text, approxTokens: Math.round(text.length / 4) });
        } catch (e) { return json(res, 404, { error: (e as Error).message }); }
      }
      const snap = await engine.current();
      const found = engine.project(snap, q('project'));
      if (!found) return json(res, 404, { error: 'Unknown project' });
      const text = await projectDigest(engine, found.project, q('branch') || undefined, undefined, undefined, true);
      return json(res, 200, { text, approxTokens: Math.round(text.length / 4) });
    }

    if (p === '/api/providers/sign-in' && req.method === 'POST') {
      const b = await readBody(req);
      if (b?.id !== 'claude-cli' && b?.id !== 'codex-cli') return json(res, 400, { error: 'This provider has no sign-in to open.' });
      try { return json(res, 200, await openSignIn(b.id)); }
      catch (e) { return json(res, 500, { error: String((e as Error).message ?? e) }); }
    }

    if (p === '/api/providers' && req.method === 'GET') {
      const list = await Promise.all(PROVIDERS.map(async (pr) => ({
        id: pr.id, label: pr.label, description: pr.description, ...(await pr.available()),
        defaults: deepAskDefaults(engine.settings.agent, pr.id),
        threadAsk: threadAskAvailability(pr),
        acrossDeep: pr.id === 'codex-cli' ? { ok: false, detail: 'Codex cross-project Deep is unavailable until connected tools can be reliably disabled for this run.' } : { ok: true },
      })));
      return json(res, 200, { providers: list, selected: engine.settings.agent.provider });
    }

    if ((p === '/api/ask' || p === '/api/memory/refresh') && req.method === 'POST') {
      const body = await readBody(req);
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
      const ctl = new AbortController();
      res.on('close', () => ctl.abort());
      const emit = (e: unknown) => res.write(JSON.stringify(e) + '\n');
      try {
        if (p === '/api/ask') {
          await ask(engine, body, emit, ctl.signal, {
            portfolio: (ids) => widgets.digest(ids, source => emit({ type: 'thread-source', source })),
            visibleProjects: async () => (await home(engine, coord, follower)).projects.map((p) => p.id),
            threads: (projectId) => coord.threadViews(projectId),
            evidence: async (pid, tid, key) => {
              const evidence = await observedEvidence(pid, tid);
              if (evidence.key !== key) throw new Error('The evidence changed. Open linked evidence again before asking.');
              return evidence;
            },
            workflowReview: async (pid, tid, revision) => reviewContext(...await loopContext(pid), tid, revision),
          });
        } else {
          const file = await refreshMemory(engine, body.projectId, body.provider, emit, ctl.signal);
          if (file) emit({ type: 'saved', path: file });
        }
      } catch (e) {
        emit({ type: 'error', message: String((e as Error).message ?? e) });
      }
      return void res.end();
    }

    if (p === '/api/journal' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, { path: saveAnswer(engine, b.projectId, b.question, b.answer, typeof b.provider === 'string' && b.provider ? b.provider : engine.settings.agent.provider) });
    }

    if (p === '/api/memory/usage' && req.method === 'GET') {
      return json(res, 200, { ...memoryUsage(), auto: engine.settings.memory.autoTidy, rules: RULES });
    }

    if (p === '/api/memory/tidy' && req.method === 'POST') {
      const report = tidyNow();
      return json(res, 200, { ...memoryUsage(), auto: engine.settings.memory.autoTidy, rules: RULES, report });
    }

    if (p === '/api/memory/shared' && (req.method === 'GET' || req.method === 'POST')) {
      if (req.headers['x-nethos-token'] !== token) return json(res,401,{error:'Open Shared context in the Nethos window.'});
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      const snap = await engine.current();
      const project = snap.projects.find(item => item.id === q('project'));
      if (!project) return json(res,404,{error:'Unknown project'});
      try {
        return json(res,200,req.method === 'GET' ? sharedView(snap,project) : updateShared(snap,project,body));
      } catch (error) {
        return json(res,409,{error:(error as Error).message});
      }
    }
    if (p === '/api/memory/review' && (req.method === 'GET' || req.method === 'POST')) {
      const id = q('project');
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      if (req.method === 'POST' && (!body || !['accept','dismiss'].includes(body.action) || typeof body.id !== 'string' || typeof body.revision !== 'string'))
        return json(res, 400, {error:'Choose a memory suggestion to review.'});
      const snap = await engine.current();
      const project = snap.projects.find(p => p.id === id);
      if (!project) return json(res,404,{error:'Unknown project'});
      if (snap.projects.some(p => p.id !== id && p.slug === project.slug)) return json(res,409,{error:'Two projects share this older notes file. Suggestions are paused until the notes can be attributed.'});
      const work = req.method === 'GET' && q('refresh') === '1'
        ? await engine.work(id,true) : await engine.observedWork(id);
      const refreshed = await engine.current();
      const current = refreshed.projects.find(p => p.id === id);
      if (!current) return json(res,404,{error:'Unknown project'});
      if (current.slug !== project.slug || refreshed.projects.some(p => p.id !== id && p.slug === current.slug))
        return json(res,409,{error:'The project mapping changed. Reopen the notes to check the current scope.'});
      try { return json(res,200,reviewMemory(current,work,body)); }
      catch (error) { return json(res,409,{error:(error as Error).message}); }
    }

    if (p === '/api/memory') {
      const snap = await engine.current();
      const found = engine.project(snap, q('project'));
      if (!found) return json(res, 404, { error: 'Unknown project' });
      const { slug } = found.project;
      if (req.method === 'PUT') {
        const b = await readBody(req);
        try {
          const file = writeProjectNotes(slug, String(b.text ?? ''), 'you', b.revision);
          const text = readProjectNotes(slug);
          return json(res,200,{path:file, text, revision:noteRevision(text)});
        } catch (error) { return json(res,409,{error:(error as Error).message}); }
      }
      const text = readProjectNotes(slug);
      return json(res, 200, { text, revision:noteRevision(text), path: notesPath(slug) });
    }

    if (p === '/api/project/thread-links') {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, { error: 'Open this project in Nethos.' });
      try {
        if (req.method === 'GET') return json(res, 200, threadLinks.view(await engine.current(), q('project'), url.searchParams.get('search') ?? undefined, q('thread'), Number(q('page'))));
        if (req.method === 'PUT') {
          const change = await readBody(req);
          if (!change || !['link', 'unlink'].includes(change.action) || typeof change.id !== 'string' || !change.id || !Number.isSafeInteger(change.revision)) return json(res, 400, { error: 'Choose a thread and project.' });
          const updated = threadLinks.change(await engine.current(), change);
          broadcast({ type: 'thread-links', project: change.project });
          return json(res, 200, updated);
        }
      } catch (e) { return json(res, 409, { error: (e as Error).message }); }
    }

    if (p === '/api/project/add-threads') {
      if (req.headers['x-nethos-token'] !== token) return json(res, 401, { error: 'Open this project in Nethos.' });
      try {
        if (req.method === 'GET') {
          const limit = Math.max(1, Math.trunc(Number(q('limit')) || 30));
          return json(res, 200, threadChoices(await engine.current(), q('project'), q('search'), limit, q('filter')));
        }
        if (req.method === 'PUT') {
          const b = await readBody(req);
          if (!b || typeof b.project !== 'string' || !Array.isArray(b.selections)) return json(res, 400, { error: 'Choose threads to add.' });
          return json(res, 200, await engine.addThreads(b));
        }
      } catch (e) { return json(res, 409, { error: (e as Error).message }); }
    }

    if (p === '/api/projects/preview' && req.method === 'POST') {
      const b = await readBody(req);
      if (!Array.isArray(b.projects) || typeof b.id !== 'string') return json(res, 400, { error: 'Choose project folders.' });
      return json(res, 200, await engine.projectPreview(cleanProjectDefs(b.projects), b.id));
    }

    if (p === '/api/projects' && req.method === 'PUT') {
      const b = await readBody(req);
      if (!Array.isArray(b.projects)) return json(res, 400, { error: 'Choose a project mapping.' });
      if (b.expected !== undefined && JSON.stringify(cleanProjectDefs(b.expected)) !== JSON.stringify(cleanProjectDefs(engine.settings.myProjects))) {
        return json(res, 409, { error: 'The project folders changed in another window. Reopen the editor to use the current mapping.' });
      }
      const snap = await engine.saveProjects(cleanProjectDefs(b.projects));
      return json(res, 200, { projects: engine.summaries(snap), myProjects: engine.settings.myProjects });
    }

    if (p === '/api/project/base-branch' && req.method === 'PUT') {
      const b = await readBody(req);
      const branchValue = (v: unknown) => v === null || (typeof v === 'string' && v.length > 0);
      if (!b || typeof b.project !== 'string' || !branchValue(b.baseBranch) || !branchValue(b.expected)
          || (b.scope !== undefined && b.scope !== 'session' && b.scope !== 'project')
          || (b.expectedSession !== undefined && !branchValue(b.expectedSession))) {
        return json(res, 400, { error: 'Choose a local branch or Automatic.' });
      }
      const invalid = await checkProjectBase(b.project, b.baseBranch);
      if (invalid) return json(res, invalid.status, { error: invalid.error });
      const settings = engine.settings;
      const updated = { ...settings.projects[b.project] };
      if ((updated.baseBranch ?? null) !== b.expected || (engine.sessionBase(b.project) ?? null) !== (b.expectedSession ?? null)) {
        return json(res, 409, { error: 'The base branch changed in another window. Review the current choice and try again.' });
      }
      if (b.scope === 'session') {
        engine.setSessionBase(b.project, b.baseBranch);
      } else {
        if (b.baseBranch === null) delete updated.baseBranch;
        else updated.baseBranch = b.baseBranch;
        engine.updateSettings({ ...settings, projects: { ...settings.projects, [b.project]: updated } });
        engine.setSessionBase(b.project, null);
      }
      const project = (await engine.rescan()).projects.find(item => item.id === b.project);
      if (!project) return json(res, 404, { error: 'This project is no longer available.' });
      return json(res, 200, { baseBranch: project.baseBranch, baseBranchOverride: project.baseBranchOverride, sessionBaseBranch: project.sessionBaseBranch });
    }

    if (p === '/api/settings') {
      if (req.method === 'PUT') {
        const body = await readBody(req);
        const next: Settings = body?.settings ?? body;
        if (!next?.projects || typeof next.projects !== 'object' || Array.isArray(next.projects)) {
          return json(res, 400, { error: 'Open Settings to load the current project preferences.' });
        }
        for (const [id, preference] of Object.entries(next.projects)) {
          if (!preference || typeof preference !== 'object') return json(res, 400, { error: 'Invalid project preference.' });
          if (preference.baseBranch === undefined || preference.baseBranch === engine.settings.projects[id]?.baseBranch) continue;
          if (typeof preference.baseBranch !== 'string' || !preference.baseBranch) return json(res, 400, { error: 'Choose a local branch or Automatic.' });
          const invalid = await checkProjectBase(id, preference.baseBranch);
          if (invalid) return json(res, invalid.status, { error: invalid.error });
        }
        // Compare the same JSON shape the window received, after all asynchronous checks.
        if (body.settings && !isDeepStrictEqual(body.expected, JSON.parse(JSON.stringify(engine.settings)))) {
          return json(res, 409, { error: 'Settings changed in another window. Review the current settings and save again.' });
        }
        const previous = engine.settings.projects;
        const projectIds = new Set([...Object.keys(previous), ...Object.keys(next.projects)]);
        const baseChanged = [...projectIds].some(id => previous[id]?.baseBranch !== next.projects[id]?.baseBranch);
        engine.updateSettings(next);
        if (baseChanged) await engine.rescan();
        else engine.rescan().catch(() => {});
      }
      return json(res, 200, { settings: engine.settings, hasApiKey: !!(await readApiKey()), dataDir: DATA_DIR });
    }

    if (p === '/api/apikey' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, { ok: await saveApiKey(String(b.key ?? '').trim()) });
    }

    if (p === '/api/open' && req.method === 'POST') {
      const b = await readBody(req);
      const target = String(b.path ?? '');
      if (!target.startsWith('/') || !existsSync(target)) return json(res, 400, { error: 'Path not found' });
      const how = String(b.app ?? 'finder');
      const args =
        how === 'cursor' ? ['-a', 'Cursor', target] : how === 'terminal' ? ['-a', 'Terminal', target] : how === 'reveal' ? ['-R', target] : [target];
      const r = await run('open', args);
      return json(res, r.code === 0 ? 200 : 500, { ok: r.code === 0, error: r.stderr || undefined });
    }

    json(res, 404, { error: 'Not found' });
  }

  const listen = (port: number) =>
    new Promise<boolean>((resolve) => {
      const failed = () => {
        server.off('listening', ok);
        resolve(false);
      };
      const ok = () => {
        server.off('error', failed);
        resolve(true);
      };
      server.once('error', failed);
      server.once('listening', ok);
      server.listen(port, '127.0.0.1');
    });
  // The desktop app asks for the same port each launch, so the page keeps its origin (and what it
  // remembers in the browser) across restarts; if something else has it, any free port does.
  if (!(opts.preferPort && opts.port === undefined && (await listen(opts.preferPort))) && !(await listen(opts.port ?? 0))) {
    closing = true;
    power.close();
    throw new Error(`Nethos couldn’t open its local port ${opts.port ?? ''}`.trim());
  }
  const port = (server.address() as { port: number }).port;
  try {
    writeRunFile({ pid: process.pid, port, recordToken, startedAt, version: pkg.version });
    process.once('exit', () => { flushCommitCaches(); removeRunFile(process.pid); });
  } catch (e) {
    console.error('[nethos] could not write run.json; the nethos command will not find this server', e);
  }
  return {
    url: `http://127.0.0.1:${port}/#token=${token}`,
    token,
    port,
    engine,
    resume: () => {
      if (closing) return;
      power.refresh();
      void engine.refresh().catch(e => console.error('[nethos] Could not refresh after wake', e));
    },
    waiting: async () => {
      const t = (await home(engine, coord, follower)).totals;
      return t.waiting + t.asks;
    },
    close: () => {
      closing = true;
      const cleanup = supervised.close();
      away.stop();
      toolHub.close();
      clearInterval(watchTimer);
      jiraProgress.stop();
      integrations.close();
      decisionReviews.close();
      power.close();
      clearInterval(noticeTimer);
      clearInterval(briefTimer);
      briefs.close();
      clearInterval(landingTimer);
      landing.stop();
      drafts.stop();
      widgets.stop();
      startingProbe?.controller.abort();
      probe?.check.close('The scratch server closed.');
      flushCommitCaches();
      removeRunFile(process.pid);
      follower.stop();
      server.close();
      return cleanup;
    },
  };
}

function serveStatic(uiDir: string, pathname: string, res: http.ServerResponse): void {
  const rel = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html';
  let file = path.resolve(uiDir, rel);
  if (!file.startsWith(path.resolve(uiDir))) {
    res.writeHead(403).end();
    return;
  }
  if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(uiDir, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('UI not built. Run `npm run build`.');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  createReadStream(file).pipe(res);
}

// `node dist/server.cjs` runs headless; the bundled integration tests import it without starting it.
if (require.main === module && !process.versions.electron && !process.env.NODE_TEST_CONTEXT) {
  const uiDir = path.join(__dirname, 'ui');
  const portArg = process.argv.find((a) => a.startsWith('--port='));
  if (process.argv.includes('--scan')) {
    const e = new Engine();
    e.refresh().then((snap) => {
      console.log(`Scanned in ${snap.durationMs} ms: ${snap.sessions.length} sessions`);
      for (const s of snap.sources) console.log(`  ${s.label.padEnd(8)} ${s.ok ? 'ok ' : 'ERR'} ${String(s.sessions).padStart(5)} sessions  ${s.detail}`);
      for (const p of e.summaries(snap)) console.log(`  ${p.name.padEnd(28)} working ${p.counts.working}  needs you ${p.counts.needsYou}  active ${p.counts.active}  branches ${p.counts.branches}  signals ${p.counts.signals}`);
      process.exit(0);
    });
  } else {
    startServer({ uiDir, scratchLoopChecks: process.argv.includes('--loop-checks'), port: portArg ? Number(portArg.split('=')[1]) : 4317, token: productEnv('TOKEN') }).then((h) => {
      console.log(`Nethos running at ${h.url}`);
      console.log(`Data folder: ${DATA_DIR}`);
      // Stopped from outside: take run.json away so the nethos command does not look for a server that is gone.
      for (const sig of ['SIGINT', 'SIGTERM'] as const) {
        process.once(sig, () => {
          h.close();
          process.exit(0);
        });
      }
    });
  }
}
