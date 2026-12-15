// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { currentWorking, workingAt } from '../../src/core/status';
import { useStatusClock } from './StatusChip';
import { NotificationCenter } from './NotificationCenter';
import { pendingThreadQuestion } from '../../src/core/coord/types';
import { threadDrafts } from './threadDrafts';
import { UsageBadge } from './AccountUsage';
import { LaunchIntro } from './LaunchIntro';
import { GuideBot } from './GuideBot';
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, subscribe, type BaseHealth, type CoordView, type FollowView, type HomeView as Home, type Overview, type PlanFile, type ProjectData, type ProjectDef, type ProjectSummary, type WorkView as Work } from './api';
import { SHOWS, since as relativeTime, tildify, type Show } from './format';
import { BaseBranchSelect } from './BaseBranchSelect';
import { ProjectReads, type Comparison } from './projectReads';
import { branchShows, buildView, DEFAULT_FILTERS, type Filters } from './model';
import { Spinner, toolColor, toolLabel } from './bits';
import { OverviewView } from './views/Overview';
import { SinceStrip } from './views/Since';
import { WorkView, type Track } from './views/Work';
import { PlanView, type PlanMode } from './views/Plan';
import { CoordinateView, showWaitingThreads } from './views/Coordinate';
import { HealthView } from './views/Health';
import { AskView, type ThreadAskScope } from './views/Ask';
import { ViewHelp, ViewSectionContext, type ViewSection } from './views/ViewHelp';
import { NotesView } from './views/Notes';
import { BranchDrawer } from './views/BranchDrawer';
import { ThreadDrawer, type ThreadAskTarget } from './views/ThreadDrawer';
import { ProjectChats } from './views/ProjectChats';
import { FeatureDrawer } from './views/FeatureDrawer';
import { DesktopGuide, type GuideRequest } from './views/DesktopGuide';
import { SettingsModal } from './views/Settings';
import { AwayDialog, useAway } from './views/Away';
import { ProjectEditor } from './views/ProjectEditor';
import { HomeView, addToHome as addHomeSection } from './views/Home';
import { InboxView } from './views/Inbox';
import { ToolsPage } from './views/Tools';
import { Icon, type IconName } from './icons';
import { useAppearance } from './appearance';
import { WorkflowProjectPicker } from './views/WorkflowDialogs';

const SampleWorkspace = lazy(() => import('./views/SampleWorkspace').then((module) => ({ default: module.SampleWorkspace })));

type Tab = 'overview' | 'chats' | 'coord' | 'inbox' | 'plan' | 'work' | 'health' | 'ask';

function rememberedView(id:string) {
  const v=stored<{tab?:Tab;mode?:PlanMode}>('nethos-view:'+id,{});
  return {
    tab:v.tab && ['overview','chats','coord','inbox','plan','work','health','ask'].includes(v.tab)?v.tab:undefined,
    mode:v.mode && ['roadmap','merge','trackers','forecast'].includes(v.mode)?v.mode:'roadmap' as PlanMode,
  };
}

function stored<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? { ...fallback, ...JSON.parse(v) } : fallback;
  } catch {
    return fallback;
  }
}

const isElectron = typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron');

const THEMES: { id: 'light' | 'system' | 'dark'; label: string; icon: IconName }[] = [
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'system', label: 'Match the system', icon: 'monitor' },
  { id: 'dark', label: 'Dark', icon: 'moon' },
];
/** A sidebar section that folds under its label; the choice is remembered. */
function SideSection({ id, label, count, actions, pinned, children }: { id: string; label: string; count?: number; actions?: ReactNode; pinned?: ReactNode; children: ReactNode }) {
  const key = `nethos-fold-${id}`;
  const [shut, setShut] = useState(() => { try { return localStorage.getItem(key) === 'true'; } catch { return false; } });
  const toggle = () => {
    setShut(!shut);
    try { localStorage.setItem(key, JSON.stringify(!shut)); } catch { /* remembering the choice is optional */ }
  };
  return (
    <>
      <div className="side-label">
        <button data-guide={id === 'sources' ? 'usage' : undefined} className="side-fold-btn" aria-expanded={!shut} onClick={toggle} title={shut ? `Show ${label.toLowerCase()}` : `Hide ${label.toLowerCase()}`}>
          <span>{label}</span>
          {shut && count !== undefined && <span className="side-fold-count">{count}</span>}
          <Icon name="chevronDown" size={12} className={`side-chevron${shut ? ' shut' : ''}`} />
        </button>
        {actions && <span className="side-actions">{actions}</span>}
      </div>
      {shut && pinned}
      <div className={`side-fold${shut ? ' shut' : ''}`}>
        <div>{children}</div>
      </div>
    </>
  );
}

const NEXT_THEME = { system: 'light', light: 'dark', dark: 'system' } as const;

const initials = (name: string) =>
  name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

/** Green while an agent is live, blue while active today, else quiet. */
const dotColor = (p: ProjectSummary) => (currentWorking(p, Date.now()) ? 'var(--live)' : p.counts.active ? 'var(--accent)' : 'var(--line-strong)');

export function App() {
  const clock = useStatusClock();
  const [overview, setOverview] = useState<Overview>();
  const [entered, setEntered] = useState(false);
  const enterWorkspace = useCallback(() => setEntered(true), []);
  const [projectData, setData] = useState<ProjectData>();
  const [projectId, setProjectId] = useState<string>(() => {
    try {
      return localStorage.getItem('nethos-project') ?? '';
    } catch {
      return '';
    }
  });
  const data = projectData?.project.id === projectId ? projectData : undefined;
  const [setupOffer,offerSetup]=useState('');
  const [guidedTarget,requestSetup]=useState('');
  const [loopTarget, setLoopTarget] = useState('');
  const [tab, setTab] = useState<Tab>(()=>rememberedView(projectId).tab??'overview');
  const [helpSection, setHelpSection] = useState<ViewSection>();
  const [filtersOpen, setFiltersOpen]=useState(false);
  const [filters, setFilters] = useState<Filters>(() => stored('nethos-filters', DEFAULT_FILTERS));
  const [previewJob,setPreviewJob] = useState<import('../../src/core/widgets/drafts').DesignJob>();
  const [widgetAsk, setWidgetAsk] = useState<{ projectId: string; ask: string }>();
  const [drawer, setDrawer] = useState<string>();
  /** The thread whose drawer is open (any project's; it sits above everything else). */
  const [thread, setThread] = useState<string>();
  const [chatByProject, setChatByProject] = useState<Record<string,string | undefined>>({});
  const [feature, setFeature] = useState<string>();
  const [workFailed, setWorkFailed] = useState(false);
  const [coordFailed, setCoordFailed] = useState(false);
  const [projectFailed,setProjectFailed] = useState('');
  const coordRead=useRef(0);
  const workRead=useRef(0);
  const [workResult, setWork] = useState<Work>();
  const [healthResult, setHealth] = useState<BaseHealth>();
  const [baseChange, setBaseChange] = useState<{ project: string; value: string }>();
  const changingBase = !!baseChange && baseChange.project === data?.project.id;
  const work = changingBase ? undefined : workResult;
  const health = changingBase ? undefined : healthResult;
  const [coord, setCoord] = useState<CoordView>();
  const [inboxFocus,focusInbox] = useState<{project:string; id?:string; message?:string}>();
  const [follow, setFollow] = useState<FollowView>();
  const [home, setHome] = useState<Home>();
  const [homeError, setHomeError] = useState<string>();
  // Home is where the app opens, unless you were last in a project.
  const [homeOpen, setHomeOpen] = useState(() => {
    try {
      return localStorage.getItem('nethos-home') !== '0';
    } catch {
      return true;
    }
  });
  const [toolsOpen, setToolsOpen] = useState(false);
  // A link from Home is a one-time selection. Reopening a project later should
  // never re-fetch a message just because it was the previous destination.
  useEffect(()=>{
    if (homeOpen || toolsOpen || tab!=='inbox') focusInbox(undefined);
  },[homeOpen,toolsOpen,tab]);
  const [homeEdit, setHomeEdit] = useState(0);
  // Project search in the sidebar (⌘K), and the name shown beside a folded rail's icon.
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [tip, setTip] = useState<{ text: string; top: number; left: number }>();
  // The left pane folds to a rail of icons (⌘\), remembered between launches.
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('nethos-side') === '1';
    } catch {
      return false;
    }
  });
  const [notesOpen, setNotesOpen] = useState<'notes' | 'review'>();
  const [sampleOpen, setSampleOpen] = useState<'home' | 'workflow'>();
  const [noticeDock,setNoticeDock] = useState<HTMLSpanElement | null>(null);
  const [guideDock, setGuideDock] = useState<HTMLDivElement | null>(null);
  const [guideRequest, setGuideRequest] = useState<GuideRequest>();
  const [chooseWorkflow, setChooseWorkflow] = useState(false);
  const workflowAfterMapping = useRef(false);
  const [planSetup, setPlanSetup] = useState<PlanMode>(()=>rememberedView(projectId).mode);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [awayOpen,setAwayOpen] = useState(false);
  const away = useAway(awayOpen);
  const sharing = away.view && away.view.phase !== 'off';
  const awayLabel = away.view?.phase === 'live' ? 'Sharing status' : 'Pairing phone';
  const [editor, setEditor] = useState<Partial<ProjectDef>>();
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>();
  const [toast, setToast] = useState<string>();
  const [showQuiet, setShowQuiet] = useState(false);
  const [landingBrief,setLandingBrief] = useState<{project:string;context:import('./views/LandingPlan').PlanContext}>();
  const [askBranch, setAskBranch] = useState<string>();
  const [askThread, setAskThread] = useState<{ projectId: string; scope: ThreadAskScope }>();
  const askThreadRequest = useRef(0);
  const pidRef = useRef(projectId);
  pidRef.current = projectId;

  const reads = useRef(new ProjectReads());
  const comparison = reads.current.active;

  const receiveWork = useCallback((scope: Comparison | undefined, next: Work) => {
    if (!scope || !reads.current.acceptsWork(scope, next.comparison)) return;
    setWorkFailed(false);
    setWork(previous => previous && previous.generatedAt > next.generatedAt ? previous : next);
  }, []);

  const readHealth = useCallback(async (scope: Comparison, force = false) => {
    const request = reads.current.beginHealth(scope, force);
    if (request === undefined) return;
    if (force) setHealth(undefined);
    try {
      const result = await api.health(scope.project, force);
      if (reads.current.acceptsHealth(scope, request, result.branch)) setHealth(result);
    } catch (error) {
      if (reads.current.acceptsHealth(scope, request, scope.base)) throw error;
    } finally {
      if (scope.healthRequest === request) scope.checking = false;
    }
  }, []);

  const loadCoord = useCallback((pid: string) => {
    const n=++coordRead.current;
    api.coord(pid).then(c=>{
      if(pidRef.current===pid&&n===coordRead.current){setCoordFailed(false);setCoord(c);}
    },()=>{if(pidRef.current===pid&&n===coordRead.current)setCoordFailed(true);});
  }, []);
  const followRequest = useRef(0);
  const loadFollow = useCallback((pid: string) => {
    const request=++followRequest.current;
    api.follow(pid).then((f) => pidRef.current === pid && request===followRequest.current && setFollow(f), () => {});
  }, []);
  const readWork = useCallback((scope:Comparison)=>{
    const n=++workRead.current;
    api.work(scope.project).then(next=>{
      if (n!==workRead.current || reads.current.active!==scope) return;
      if (!reads.current.acceptsWork(scope,next.comparison)) setWorkFailed(true);
      else receiveWork(scope,next);
    },()=>{if(n===workRead.current && reads.current.active===scope)setWorkFailed(true);});
  },[receiveWork]);

  const receiveProject = useCallback((d: ProjectData, refreshed?: Work) => {
    if (pidRef.current !== d.project.id) return;
    const previous = reads.current.active;
    const previousHealth = previous?.healthKey;
    const scope = reads.current.accept(d);
    if (!scope) return;
    setProjectFailed('');
    if (scope !== previous) {setWork(undefined);setWorkFailed(false);}
    if (scope.healthKey !== previousHealth) setHealth(undefined);
    setData(d);
    if (refreshed && reads.current.acceptsWork(scope, refreshed.comparison)) receiveWork(scope, refreshed);
    else readWork(scope);
    if (d.project.commonDir) void readHealth(scope).catch(() => {});
    loadCoord(scope.project);
    loadFollow(scope.project);
  }, [receiveWork, readHealth, loadCoord, loadFollow, readWork]);

  // A source refresh can discover a commit before the next workspace scan or live event.
  const receiveRefreshedWork = useCallback(async (scope: Comparison | undefined, next: Work) => {
    if (!scope || reads.current.active !== scope) return;
    if (reads.current.acceptsWork(scope, next.comparison)) return receiveWork(scope, next);
    const detail = await api.project(scope.project);
    if (reads.current.active === scope) receiveProject(detail, next);
  }, [receiveWork, receiveProject]);

  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const notify = useCallback((msg: string) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(undefined), msg.length > 70 ? 5500 : 2600);
  }, []);

  const [look, setLook] = useAppearance(notify);

  const load = useCallback(async () => {
    // Home gathers every project on its own; it doesn't wait for this project.
    loadHome();
    try {
      const ov = await api.overview();
      setOverview(ov);
      setError(undefined);
      const pid = ov.projects.some((p) => p.id === pidRef.current) ? pidRef.current : ov.projects[0]?.id;
      if (pid) {
        if (pid !== pidRef.current) {
          const last=rememberedView(pid);
          setTab(last.tab??'overview');
          setPlanSetup(last.mode);
          setAskBranch(undefined);
          setCoord(undefined);
          setFollow(undefined);
          setWork(undefined);
          setHealth(undefined);
          pidRef.current = pid;
          reads.current.leave();
          setProjectId(pid);
        }
        try { receiveProject(await api.project(pid)); }
        catch { if(pid===pidRef.current)setProjectFailed(pid); }
      }
    } catch (e) {
      setError(String((e as Error).message));
    }
  }, []);

  // Home gathers every project; several events in a row reload it once.
  const homeTimer = useRef<ReturnType<typeof setTimeout>>();
  const homeAsk = useRef(0);
  const loadHome = useCallback(() => {
    clearTimeout(homeTimer.current);
    homeTimer.current = setTimeout(() => {
      // Only the newest answer is shown.
      const n = ++homeAsk.current;
      api.home().then(
        (h) => {
          if (n !== homeAsk.current) return;
          setHome(h);
          setHomeError(undefined);
        },
        (e: Error) => n === homeAsk.current && setHomeError(e.message),
      );
    }, 300);
  }, []);

  useEffect(() => {
    load();
    return subscribe((e) => {
      if (e.type === 'integration') {
        if (e.message) notify(e.message + ' See Settings → Background checks.');
        return;
      }
      if (e.type === 'notifications' || e.type === 'reply-edit' || e.type === 'tools' || e.type === 'loop' || e.type === 'loop-check') return;
      if (e.type === 'project-git') {
        if (e.project === pidRef.current) {
          api.project(e.project).then(detail=>receiveProject(detail),()=>{if(e.project===pidRef.current)setProjectFailed(e.project);});
        }
        return;
      }
      if (e.type === 'coord' || e.type === 'follow') {
        if (e.project === pidRef.current) (e.type === 'coord' ? loadCoord : loadFollow)(e.project);
        if(e.type==='follow' && e.project==='~everywhere' && pidRef.current) loadFollow(pidRef.current);
        loadHome();
      } else load();
    }, load);
  }, [load, loadCoord, loadFollow, loadHome, receiveProject, notify]);

  useEffect(() => {
    try {
      localStorage.setItem('nethos-filters', JSON.stringify(filters));
      if (projectId) localStorage.setItem('nethos-project', projectId);
      localStorage.setItem('nethos-home', homeOpen ? '1' : '0');
    } catch {
      /* storage blocked */
    }
  }, [filters, projectId, homeOpen]);

  useEffect(() => {
    try {
      localStorage.setItem('nethos-side', collapsed ? '1' : '0');
    } catch {
      /* storage blocked */
    }
  }, [collapsed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.widget-surface:modal, .welcome-tour[open], .guide-handbook[open], .settings-dialog[open], .project-memory[open], .view-help-dialog[open]') || (e.target instanceof Element && e.target.closest('.guide-panel, .guide-handbook'))) return;
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        e.preventDefault();
        setCollapsed((c) => !c);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCollapsed(false);
        setTimeout(() => searchRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(()=>{
    if(!projectId || !data) return;
    try { localStorage.setItem('nethos-view:'+projectId, JSON.stringify({tab,mode:planSetup})); } catch { /* optional navigation memory */ }
  },[data?.project.id,projectId,tab,planSetup]);

  const goHome = () => {
    setHomeOpen(true);
    setToolsOpen(false);
  };

  const selectProject = async (id: string, to?: string) => {
    setHomeOpen(false);
    setToolsOpen(false);
    if (to) setTab(to as Tab);
    if (id === pidRef.current && data?.project.id === id) return;
    const last=rememberedView(id);
    if(!to)setTab(last.tab??'overview');
    setPlanSetup(last.mode);
    setAskBranch(undefined);
    setProjectFailed('');
    setCoordFailed(false);
    setWorkFailed(false);
    setProjectId(id);
    pidRef.current = id;
    reads.current.leave();
    setDrawer(undefined);
    setFeature(undefined);
    setWork(undefined);
    setHealth(undefined);
    setCoord(undefined);
    setFollow(undefined);
    let d: ProjectData;
    try {
      d = await api.project(id);
    } catch {
      if(pidRef.current===id)setProjectFailed(id);
      return;
    }
    receiveProject(d);
  };

  const markDone = async (pid: string, itemId: string) => {
    // The same thread found by another source (a channel, and mentions anywhere) is done there too.
    const it = home?.needs.find((n) => n.projectId === pid && n.id === itemId);
    const copies = home?.needs.filter((n) => n === it || (it?.thread && n.thread === it.thread)) ?? [];
    const byProject = new Map<string, string[]>();
    for (const c of copies.length ? copies : [{ projectId: pid, id: itemId }]) byProject.set(c.projectId, [...(byProject.get(c.projectId) ?? []), c.id]);
    // Gone from Home at once; the server's answer follows.
    setHome((h) => {
      if (!h || !it) return h;
      const t = { ...h.totals, replies: h.totals.replies - 1, asks: h.totals.asks - (it.ask ? 1 : 0) };
      return { ...h, totals: t, needs: h.needs.filter((n) => !copies.includes(n)) };
    });
    try {
      let f: FollowView | undefined;
      for (const [p, ids] of byProject) {
        const v = await api.followDo(p, 'done', { ids });
        if (p === pid) f = v;
      }
      if (f && pid === pidRef.current) setFollow(f);
      loadHome();
      notify('Done. A new reply brings it back.');
    } catch (e) {
      notify(String((e as Error).message));
    }
  };

  const projectsSaved = async (defId: string) => {
    setEditor(undefined);
    const ov = await api.overview();
    setOverview(ov);
    const target = ov.projects.find((p) => defId && p.def === defId) ?? ov.projects.find((p) => p.id === pidRef.current) ?? ov.projects[0];
    const created=target && target.def===defId && !!defId && !editor?.id && !workflowAfterMapping.current;
    if (created) offerSetup(target.id);
    if (target && workflowAfterMapping.current && defId) {
      setLoopTarget(target.id);
      await selectProject(target.id, 'coord');
    } else if (target) await selectProject(target.id,created?'overview':undefined);
    workflowAfterMapping.current = false;
    notify(defId ? 'Project saved' : 'Project removed. Its folders show on their own again.');
  };

  const track: Track = async (change) => {
    try {
      await api.track(pidRef.current, change);
      const n = (change.sessions?.length ?? 0) + (change.branches?.length ?? 0);
      notify(change.closed ? `Closed ${n === 1 ? 'it' : n} here. New activity brings ${n === 1 ? 'it' : 'them'} back.` : 'Tracking again');
    } catch (e) {
      notify(String((e as Error).message));
    }
  };

  const savePlan = async (plan: PlanFile) => {
    try {
      if (comparison) receiveWork(comparison, await api.savePlan(comparison.project, plan));
    } catch (e) {
      notify(String((e as Error).message));
    }
  };

  const reloadHealth = async (force = false) => {
    if (!comparison || reads.current.active !== comparison) return;
    try {
      await readHealth(comparison, force);
    } catch (e) {
      if (reads.current.active === comparison) notify((e as Error).message);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      const r = await api.refresh();
      await load();
      notify(`Rescanned in ${(r.durationMs / 1000).toFixed(1)}s`);
    } catch { notify("Rescan failed. Try again."); } finally {
      setRefreshing(false);
    }
  };

  const view = useMemo(() => (data ? buildView(data.project, data.sessions, filters) : undefined), [data, filters, clock]);
  const project = data?.project;
  const finishBaseChange = async (change: { project: string; value: string }) => {
    await load();
    setBaseChange(current => current === change ? undefined : current);
  };
  const chooseBase = async (name: string) => {
    if (!project) return;
    const change = { project: project.id, value: name };
    setBaseChange(change);
    try {
      const result = await api.setBaseBranch(project.id, name || null, project.baseBranchOverride ?? null);
      notify(result.baseBranchOverride ? `Comparing ${project.name} against ${result.baseBranch}.` : `Automatic base restored for ${project.name}.`);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      await finishBaseChange(change);
    }
  };
  const focusedAsk = askThread?.projectId === project?.id ? askThread?.scope : undefined;

  // When you last had each project open, kept per viewer: the "since you looked" strip counts from it.
  const [since, setSince] = useState<number>();
  useEffect(() => {
    if (!projectId) return;
    const read = () => stored<Record<string, number>>('nethos-seen', {})[projectId];
    const mark = () => {
      try {
        localStorage.setItem('nethos-seen', JSON.stringify({ ...stored<Record<string, number>>('nethos-seen', {}), [projectId]: Date.now() }));
      } catch {
        /* storage blocked: the strip just doesn't show */
      }
    };
    // Back after a real break (half an hour away), the strip counts from when you left.
    const back = () => {
      const seen = read();
      if (seen && Date.now() - seen >= 30 * 60_000) setSince(seen);
    };
    setSince(read());
    window.addEventListener('blur', mark);
    window.addEventListener('focus', back);
    window.addEventListener('beforeunload', mark);
    return () => {
      mark();
      window.removeEventListener('blur', mark);
      window.removeEventListener('focus', back);
      window.removeEventListener('beforeunload', mark);
    };
  }, [projectId]);
  // Health checks a repository's base branch; a project with none has no Health tab.
  const repo = !project || !!project.commonDir;
  useEffect(() => {
    if (!repo && tab === 'health') setTab('overview');
    if (!repo && filters.show !== 'open' && filters.show !== 'done') setFilters((f) => ({ ...f, show: 'open' }));
  }, [repo, tab, filters.show]);
  // Per-tool thread counts for the chips under the current filters, ignoring the tool toggle itself.
  const toolCounts = useMemo(() => {
    const m: Record<string, number> = {};
    if (!data) return m;
    const all = buildView(data.project, data.sessions, { ...filters, tools: ['claude', 'codex', 'cursor'], q: '' });
    for (const s of all.visible) m[s.tool] = (m[s.tool] ?? 0) + 1;
    return m;
  }, [data, filters, clock]);
  const showCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const w of SHOWS) m[w.id] = data?.project.branches.filter((b) => !b.isBase && branchShows(b, w.id)).length ?? 0;
    m.working = data?.sessions.filter(s => s.kind === 'main' && !s.closed && workingAt(s.status,clock)).length ?? 0;
    return m;
  }, [data, clock]);

  const askAbout = (branch?: string) => {
    setLandingBrief(undefined);
    askThreadRequest.current++;
    setAskThread(undefined);
    setAskBranch(branch);
    setDrawer(undefined);
    setTab('ask');
  };

  const focusThreadAsk = async (pid: string, scope: ThreadAskScope, request: number) => {
    await selectProject(pid);
    if (pidRef.current !== pid || askThreadRequest.current !== request) return;
    setAskThread({ projectId: pid, scope });
    setAskBranch(undefined);
    setThread(undefined);
    setDrawer(undefined);
    setFeature(undefined);
    setTab('ask');
  };

  const openThreadBranch = async (pid: string, branch: string) => {
    setThread(undefined);
    await selectProject(pid);
    if (pidRef.current === pid) setDrawer(branch);
  };
  const askFromThread = (pid: string, { id, title, tool, pendingQuestion }: ThreadAskTarget) =>
    void focusThreadAsk(pid, { id, title, tool, pendingQuestion }, ++askThreadRequest.current);
  const threadStamp = `${overview?.generatedAt}:${coord?.generatedAt}:${home?.generatedAt}`;

  const askAboutThread = async (id: string) => {
    const request = ++askThreadRequest.current;
    const pid = pidRef.current;
    try {
      const detail = await api.thread(id);
      if (askThreadRequest.current !== request || pidRef.current !== pid) return;
      if (detail.session.id !== id || detail.project?.id !== pid) return notify('This thread is no longer mapped to the selected project.');
      const { title, tool } = detail.session;
      const pendingQuestion = pendingThreadQuestion(detail);
      await focusThreadAsk(pid, { id, title, tool, pendingQuestion }, request);
    } catch (e) {
      if (askThreadRequest.current === request && pidRef.current === pid) notify((e as Error).message);
    }
  };

  const guideProject = !homeOpen && !toolsOpen ? data?.project.id : undefined;
  const selectedChat = guideProject && tab === 'chats' ? chatByProject[guideProject] : undefined;
  const guideHost = <DesktopGuide dock={guideDock} request={guideRequest} compact={collapsed} section={guideProject ? helpSection : undefined}
    context={{ screen: !overview ? 'loading' : toolsOpen ? 'tools' : homeOpen ? 'home' : tab,
      project: guideProject, thread: data?.sessions.some(s => s.id === selectedChat && !s.closed) ? selectedChat : undefined }}
    projects={overview?.projects ?? []} blocked={!!(sampleOpen || editor || settingsOpen || notesOpen || chooseWorkflow || thread || drawer || feature)}
    explore={() => setSampleOpen('home')}
    navigate={(topic, id) => {
      if (topic === 'home') { goHome(); return; }
      if (topic === 'settings') return;
      if (topic === 'widgets' && !id) { goHome(); return; }
      if (topic === 'usage' || topic === 'notifications') { setCollapsed(false); setQuery(''); return; }
      if (topic === 'projects') { setCollapsed(false); setQuery(''); return; }
      if (topic === 'tools') { setToolsOpen(true); return; }
      if (topic === 'ask') { setAskThread(undefined); setAskBranch(undefined); }
      if (id) void selectProject(id, topic === 'coordinate' ? 'coord' : topic === 'widgets' ? 'overview' : topic);
    }} />;
  if (!overview || !entered) {
    return <LaunchIntro sources={overview?.sources} error={overview ? undefined : error}
      onEnter={enterWorkspace} onRetry={() => { setError(undefined); void load(); }} />;
  }

  // Yours always show, in your order; repositories no project covers show while active.
  const mine = overview.projects.filter((p) => p.def);
  const leads = overview.projects.filter((p) => !p.group && !p.def);
  const visibleProjects = leads.filter((p) => showQuiet || p.counts.active > 0 || p.id === projectId);
  const quiet = leads.length - visibleProjects.length;
  const quietToggle =
    quiet > 0 || showQuiet ? (
      <button className="btn ghost small" onClick={() => setShowQuiet(!showQuiet)}>
        {showQuiet ? 'Hide quiet' : `+${quiet} quiet`}
      </button>
    ) : null;
  // A folded section still shows the project that is open, so the selection never disappears.
  const holdsOpen = (p: ProjectSummary) => !homeOpen && !toolsOpen && (p.id === projectId || overview!.projects.some((c) => c.group === p.name && c.id === projectId));
  const projButton = (p: ProjectSummary) => (
    <div key={p.id}>
      <button className={`proj${p.id === projectId && !homeOpen && !toolsOpen ? ' sel' : ''}`} onClick={() => selectProject(p.id)} title={p.root}>
        <span className="dot" style={{ background: dotColor(p) }} />
        <span className="name">{p.name}</span>
        {p.counts.active > 0 && (
          <span className="count" title="Sessions active in the last 24 hours">
            {p.counts.active}
          </span>
        )}
      </button>
      {overview.projects
        .filter((c) => c.group === p.name && (showQuiet || c.counts.active > 0 || c.id === projectId))
        .map((c) => (
          <button key={c.id} className={`proj child${c.id === projectId && !homeOpen && !toolsOpen ? ' sel' : ''}`} onClick={() => selectProject(c.id)} title={`Another clone of ${p.name}: ${c.root}`}>
            <span className="name">
              {c.name} <span className="sub">clone</span>
            </span>
            {c.counts.active > 0 && <span className="count">{c.counts.active}</span>}
          </button>
        ))}
    </div>
  );
  const riskCount = project?.signals.filter((s) => s.severity === 'risk').length ?? 0;
  const coordWaiting = coord?.items.filter((i) => i.status === 'open').length ?? 0;
  const allTabs: { id: Tab; label: string; pill?: number | string; risk?: boolean; accent?: boolean }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'chats', label: 'Chats' },
    { id: 'coord', label: 'Coordinate', pill: coordWaiting || undefined, accent: coordWaiting > 0 },
    { id: 'inbox', label: 'Inbox', pill: (follow ? follow.items.length + follow.related.length : 0) || undefined, accent: !!follow && [...follow.items, ...follow.related].some((i) => i.kind === 'ask') },
    { id: 'plan', label: 'Plan' },
    { id: 'work', label: 'Work', pill: changingBase ? undefined : view?.rows.filter((r) => !r.b.isBase).length },
    { id: 'health', label: 'Health', pill: changingBase ? undefined : health?.verdict === 'failing' ? 'failing' : riskCount || undefined, risk: !changingBase && (health?.verdict === 'failing' || riskCount > 0) },
    { id: 'ask', label: 'Ask' },
  ];
  const tabs = allTabs.filter((t) => repo || t.id !== 'health');
  const showFilters = tab === 'work' || (tab === 'overview'&&filtersOpen);
  const filterActive = filters.show!==DEFAULT_FILTERS.show || filters.tools.length!==DEFAULT_FILTERS.tools.length || !!filters.q || filters.everything;
  const waitingAll = home ? home.totals.waiting + home.totals.asks : 0;
  const q = query.trim().toLowerCase();
  const matches = q ? overview.projects.filter((p) => p.name.toLowerCase().includes(q) || p.root.toLowerCase().includes(q)).slice(0, 40) : [];
  const tipFor = (text: string) => ({
    'aria-label': text,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ text, top: r.top + r.height / 2, left: r.right + 12 });
    },
    onMouseLeave: () => setTip(undefined),
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect();
      setTip({ text, top: r.top + r.height / 2, left: r.right + 12 });
    },
    onBlur: () => setTip(undefined),
    // A click can change what the label says (Glass on or off), so it shows again on the next hover.
    onPointerDown: () => setTip(undefined),
  });

  return (
    <div className={`app${collapsed ? ' side-collapsed' : ''}`}>
      {guideHost}
      <NotificationCenter dock={noticeDock} openThread={setThread} openPreview={async id => {
        const job = await api.design(id,'watch');
        if (job.place) {
          if (!overview?.projects.some(p => p.id === job.place)) throw Error('The project for this preview is unavailable.');
          await selectProject(job.place,'overview');
          if (pidRef.current !== job.place) return;
        } else goHome();
        setPreviewJob(job);
      }}
        viewing={thread ?? (!homeOpen && !toolsOpen && tab === 'chats' ? chatByProject[projectId] : undefined)} />
      {collapsed ? (
        <aside key="rail" className="sidebar rail" aria-label="Sidebar, folded">
          <div className="sidebar-top drag">{!isElectron && <span className="logo" />}</div>
          <div className="rail-items">
            <span className="notice-dock" ref={setNoticeDock}/>
            <button className="rail-btn" onClick={() => setCollapsed(false)} {...tipFor('Show the sidebar  ⌘\\')}>
              <Icon name="sidebar" />
            </button>
            <button
              className="rail-btn"
              onClick={() => {
                setCollapsed(false);
                setTimeout(() => searchRef.current?.focus(), 0);
              }}
              {...tipFor('Search projects  ⌘K')}
            >
              <Icon name="search" />
            </button>
            <div className="rail-sep" />
            <button data-guide="home" className={`rail-btn${homeOpen && !toolsOpen ? ' sel' : ''}`} onClick={goHome} {...tipFor('Home')}>
              <Icon name="home" />
              {waitingAll > 0 && <span className="rail-badge">{waitingAll}</span>}
            </button>
            <button data-guide="tools" className={`rail-btn${toolsOpen ? ' sel' : ''}`} onClick={() => setToolsOpen(true)} {...tipFor('Connected tools')}>
              <Icon name="plug" />
            </button>
            <div className="rail-sep" />
            {[...mine, ...visibleProjects].map((p) => (
              <button key={p.id} className={`rail-btn rail-proj${p.id === projectId && !homeOpen && !toolsOpen ? ' sel' : ''}`} onClick={() => selectProject(p.id)} {...tipFor(p.name)}>
                {initials(p.name)}
                {(currentWorking(p, clock) > 0 || p.counts.active > 0) && <span className="rail-dot" style={{ background: currentWorking(p, Date.now()) ? 'var(--live)' : 'var(--accent)' }} />}
              </button>
            ))}
          </div>
          <div className="rail-items rail-foot">
            {sharing && <button className="rail-btn sel" aria-label={awayLabel} title={awayLabel} onClick={()=>setAwayOpen(true)}><Icon name="phone"/></button>}
              <div className="guide-port" ref={setGuideDock} />
            <button className="rail-btn" onClick={() => setLook({ theme: NEXT_THEME[look.theme] })} {...tipFor(`Theme: ${THEMES.find((t) => t.id === look.theme)!.label}`)}>
              <Icon name={THEMES.find((t) => t.id === look.theme)!.icon} />
            </button>
            <button className={`rail-btn${look.glass ? ' sel' : ''}`} onClick={() => setLook({ glass: !look.glass })} aria-pressed={look.glass} {...tipFor(look.glass ? 'Glass is on' : 'Glass is off')}>
              <Icon name="glass" />
            </button>
            <button className="rail-btn" onClick={refresh} disabled={refreshing} {...tipFor('Rescan')}>
              {refreshing ? <Spinner /> : <Icon name="refresh" />}
            </button>
            <button data-guide="settings" className="rail-btn" onClick={() => setSettingsOpen(true)} {...tipFor('Settings')}>
              <Icon name="gear" />
            </button>
          </div>
          {tip && (
            <div className="rail-tip" style={{ top: tip.top, left: tip.left }} role="tooltip">
              {tip.text}
            </div>
          )}
        </aside>
      ) : (
        <aside key="sidebar" className="sidebar">
          <div className="sidebar-top drag">
            <span className="logo" />
            <span className="brand">
              <b>Nethos</b>
              {!isElectron && <span>Agents, branches, messages</span>}
            </span>
            <span className="spacer" />
            <span className="notice-dock" ref={setNoticeDock}/>
            <button className="side-toggle no-drag" onClick={() => setCollapsed(true)} title="Fold the sidebar (⌘\)" aria-label="Fold the sidebar">
              <Icon name="sidebar" size={17} />
            </button>
          </div>
          <label className="side-search">
            <Icon name="search" />
            <input
              ref={searchRef}
              value={query}
              placeholder="Search projects"
              aria-label="Search projects"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setQuery('');
                  e.currentTarget.blur();
                }
                if (e.key === 'Enter' && matches[0]) {
                  selectProject(matches[0].id);
                  setQuery('');
                }
              }}
            />
            {query ? (
              <button className="side-search-clear" onClick={() => setQuery('')} aria-label="Clear the search">
                ✕
              </button>
            ) : (
              <kbd>⌘K</kbd>
            )}
          </label>
          <div className="side-scroll">
            {query ? (
              <>
                <div className="side-label">
                  {matches.length ? `${matches.length} ${matches.length === 1 ? 'project' : 'projects'}` : 'No project matches'}
                </div>
                {matches.map((p) => (
                  <button
                    key={p.id}
                    className={`proj${p.id === projectId && !homeOpen && !toolsOpen ? ' sel' : ''}`}
                    onClick={() => {
                      selectProject(p.id);
                      setQuery('');
                    }}
                    title={p.root}
                  >
                    <span className="dot" style={{ background: dotColor(p) }} />
                    <span className="name">{p.name}</span>
                    {p.counts.active > 0 && <span className="count">{p.counts.active}</span>}
                  </button>
                ))}
              </>
            ) : (
              <>
                <div className="side-label">Main</div>
                <button data-guide="home" className={`proj home-link${homeOpen && !toolsOpen ? ' sel' : ''}`} onClick={goHome}>
                  <Icon name="home" className="home-icon" />
                  <span className="name">Home</span>
                  {waitingAll > 0 && <span className="count alert">{waitingAll}</span>}
                </button>
                <button data-guide="tools" className={`proj home-link${toolsOpen ? ' sel' : ''}`} onClick={() => setToolsOpen(true)} title="Connect accounts and agent tools and control project reads">
                  <Icon name="plug" className="home-icon" />
                  <span className="name">Connected tools</span>
                </button>
                <SideSection
                  id="projects"
                  label="Projects"
                  count={(mine.length ? mine : visibleProjects).length}
                  pinned={(mine.length ? mine : visibleProjects).filter(holdsOpen).map(projButton)}
                  actions={<>
                    {!mine.length && quietToggle}
                    <button data-guide="projects" className="btn ghost small" onClick={() => setEditor({})} title="Name a project and pick the folders it covers">
                      + New
                    </button>
                  </>}
                >
                  {(mine.length ? mine : visibleProjects).map(projButton)}
                </SideSection>
                {mine.length > 0 && visibleProjects.length + quiet > 0 && (
                  <SideSection id="repos" label="Other repositories" count={visibleProjects.length} pinned={visibleProjects.filter(holdsOpen).map(projButton)} actions={quietToggle}>
                    {visibleProjects.map(projButton)}
                  </SideSection>
                )}

                <SideSection id="sources" label="Sources" count={overview.sources.length}>
                {overview.sources.map((s) => (
                  <Fragment key={s.tool}><div
                    className="source"
                    title={[s.detail, s.seenVersion ? `Version ${s.seenVersion}` : '', s.degraded?.length ? `Could not read on the last scan: ${s.degraded.join(', ')}` : ''].filter(Boolean).join(' · ')}
                  >
                    <span className="dot" style={{ background: s.ok ? (s.degraded?.length ? 'var(--warn)' : toolColor(s.tool)) : 'var(--risk)' }} />
                    {s.label}
                    <span className="detail">{s.ok ? `${s.sessions} sessions${s.degraded?.length ? ' · partial' : ''}` : /format may have changed/i.test(s.detail) ? 'format changed?' : 'not found'}</span>
                  </div>
                  {(s.tool === 'claude' || s.tool === 'codex') && <div className="source-usage"><UsageBadge tool={s.tool} /></div>}
                  </Fragment>
                ))}
                <div className="source muted side-note">
                  Scanned {relativeTime(overview.generatedAt)} · {(overview.durationMs / 1000).toFixed(1)}s · last {overview.windowDays} days
                </div>
                {overview.unassigned.length > 0 && (
                  <button className="source muted link-btn side-note" title="Threads whose folder is in no repository and no project of yours" onClick={() => setEditor({})}>
                    {overview.unassigned.length} threads in no project · Map them
                  </button>
                )}
                </SideSection>
              </>
            )}
          </div>
          <div className="sidebar-foot">
            {sharing && <button className="btn small tonal" onClick={()=>setAwayOpen(true)}><Icon name="phone" size={14}/> {awayLabel}</button>}
            <div className="side-look">
              <div className="seg icons" role="group" aria-label="Theme">
                {THEMES.map((t) => (
                  <button key={t.id} className={look.theme === t.id ? 'sel' : ''} aria-pressed={look.theme === t.id} onClick={() => setLook({ theme: t.id })} title={t.label} aria-label={t.label}>
                    <Icon name={t.icon} size={15} />
                  </button>
                ))}
              </div>
              <span className="spacer" />
              <span className="switch-label" id="glass-label">
                Glass
              </span>
              <button className={`switch${look.glass ? ' on' : ''}`} role="switch" aria-checked={look.glass} aria-labelledby="glass-label" onClick={() => setLook({ glass: !look.glass })} title="Translucent, blurred panels over a soft colour backdrop">
                <span />
              </button>
            </div>
            <div className="side-buttons">
              <div className="guide-port" ref={setGuideDock} />
              <button className="btn" style={{ flex: 1, justifyContent: 'center' }} onClick={refresh} disabled={refreshing}>
                {refreshing ? <GuideBot working /> : <Icon name="refresh" size={14} />} Rescan
              </button>
              <button data-guide="settings" className="btn icon-btn" onClick={() => setSettingsOpen(true)} title="Settings" aria-label="Settings">
                <Icon name="gear" size={15} />
              </button>
            </div>
          </div>
        </aside>
      )}

      <main className="main">
        {toolsOpen ? (
          <>
            <div className="header drag">
              <h1>Connected tools</h1>
            </div>
            <div className="content home-content">
              <ToolsPage
                projectId={projectId}
                notify={notify}
                openSource={(pid,id)=>{focusInbox({project:pid,id});void selectProject(pid,'inbox');loadFollow(pid);}}
                addToHome={async (id,scope) => {
                  if(pidRef.current===scope)loadFollow(scope);
                  try {
                    await addHomeSection(id,scope);
                    await loadHome();
                    goHome();
                  } catch (e) {
                    notify((e as Error).message);
                  }
                }}
              />
            </div>
          </>
        ) : homeOpen ? (
          <HomeView
            home={home}
            error={homeError}
            retry={loadHome}
            open={async (id, to, branch, message) => {
              if(to==='inbox')focusInbox({project:id,message});
              if(to==='coord')showWaitingThreads(id);
              const selected=selectProject(id,to==='merge'?'plan':to);
              if(to==='merge')setPlanSetup('merge');
              await selected;
              if (branch && pidRef.current===id) setDrawer(branch);
            }}
            done={markDone}
            notify={notify}
            explore={() => setSampleOpen('home')}
            openSettings={() => setSettingsOpen(true)}
            previewJob={previewJob?.place ? undefined : previewJob} clearPreview={() => setPreviewJob(undefined)}
            editRequest={homeEdit}
            openThread={setThread}
          />
        ) : project && view ? (
          <>
            <div className="header drag project-header">
              <h1 title={project.name}>{project.name}</h1>
              <span className="meta" title={(project.folders ?? [project.root]).join('\n')}>
                <span className="project-path">{project.folders && project.folders.length > 1 ? `${project.folders.length} folders` : tildify(project.root)}</span>
                {project.commonDir ? (
                  <>
                    {' '}
                    · Compare against{' '}
                    <BaseBranchSelect project={project} value={changingBase ? baseChange.value : project.baseBranchOverride ?? ''}
                      choose={chooseBase} disabled={changingBase} />
                  </>
                ) : (
                  ' · no git repository'
                )}
                {project.remotes[0] && <span className="project-remotes"> · {project.remotes.map((r) => r.name).join(', ')}</span>}
              </span>
              <div className="no-drag project-header-actions">
                <button
                  className="btn small"
                  title={project.def ? 'Rename it, or change the folders it covers' : 'Make this a project of yours and add the other folders that belong with it'}
                  onClick={() => setEditor(project.def ? { id: project.def, name: project.name, folders: project.folders } : { name: project.name, folders: [project.root] })}
                >
                  {project.def ? 'Edit project' : 'Map folders'}
                </button>
                <button className="btn small" onClick={() => api.open(project.root, 'cursor')}>
                  Open in Cursor
                </button>
                <button className="btn small" onClick={() => api.open(project.root, 'reveal')}>
                  Finder
                </button>
              </div>
            </div>
            <div className="project-tabbar"><nav className="tabs project-tabs" aria-label="Project views">
              {tabs.map((t) => (
                <button data-guide={t.id} key={t.id} aria-current={tab === t.id ? 'page' : undefined} className={`tab${tab === t.id ? ' sel' : ''}`} onClick={() => {focusInbox(undefined);setTab(t.id);}}>
                  {t.label}
                  {t.pill ? <span className={`pill${t.risk ? ' risk' : t.accent ? ' accent' : ''}`}>{t.pill}</span> : null}
                </button>
              ))}
            </nav>
              {tab==='overview' && <button className="btn small ghost filter-toggle" aria-controls={filtersOpen?"project-filters":undefined} aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
                <Icon name="sliders" size={14}/>{filterActive?'Filters on':'Filters'}
              </button>}
              <ViewHelp key={project.id} project={project.name} tab={tab} selected={helpSection} /></div>
            {showFilters && (
              <div className="filters" id="project-filters">
                {['claude', 'codex', 'cursor'].map((t) => {
                  const on = filters.tools.includes(t);
                  return (
                    <button
                      key={t}
                      aria-pressed={on} className={`toolchip${on ? '' : ' off'}`}
                      onClick={(e) => {
                        // ⌥-click isolates one tool.
                        const tools = e.altKey ? [t] : on ? filters.tools.filter((x) => x !== t) : [...filters.tools, t];
                        setFilters({ ...filters, tools });
                      }}
                      title="Click to toggle, ⌥-click to show only this tool"
                    >
                      <span className="dot" style={{ background: toolColor(t) }} />
                      {toolLabel(t)}
                      <span className="n">{toolCounts[t] ?? 0}</span>
                    </button>
                  );
                })}
                {filters.tools.length === 1 && <UsageBadge tool={filters.tools[0]} />}
                <div className="seg">
                  {/* Without a repository there are no branch states, only open and closed threads. */}
                  {SHOWS.filter((w) => repo || w.id === 'open' || w.id === 'done').map((w) => (
                    <button key={w.id} className={filters.show === w.id ? 'sel' : ''} title={w.hint} onClick={() => setFilters({ ...filters, show: w.id as Show })}>
                      {w.label}
                      {repo && <span className="n">{showCounts[w.id]}</span>}
                    </button>
                  ))}
                </div>
                <input className="search" aria-label="Filter branches and threads" placeholder="Filter…" value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} />
                <label className="check" title="Also show subagents, reviewers, side chats and scripted runs">
                  <input type="checkbox" checked={filters.everything} onChange={(e) => setFilters({ ...filters, everything: e.target.checked })} />
                  Subagents
                </label>
                {filterActive&&<button className="btn small ghost" onClick={()=>setFilters(DEFAULT_FILTERS)}>Reset filters</button>}
              </div>
            )}
            <ViewSectionContext.Provider value={setHelpSection}>
            <div key={tab} className={tab === 'chats' ? 'content chats-content' : 'content'} style={tab === 'ask' ? { overflow: 'hidden', paddingBottom: 18 } : undefined}>
              {tab === 'overview' && since && Date.now() - since >= 10 * 60_000 && (
                <SinceStrip since={since} work={work} health={health} coord={coord} goto={(t) => setTab(t as Tab)} dismiss={() => setSince(undefined)} />
              )}
              {tab==='overview' && setupOffer===project.id && <section className="card workflow-setup">
                <strong>Would you like help setting up coding agents and a review workflow?</strong>
                <div className="loop-actions">
                  <button className="btn primary small" onClick={()=>{offerSetup('');requestSetup(project.id);setLoopTarget(project.id);setTab('coord');}}>Open guided setup</button>
                  <button className="btn small" onClick={()=>{offerSetup('');setSampleOpen('workflow');}}>Try a sample</button>
                  <button className="btn small ghost" onClick={()=>{offerSetup('');setTab('chats');}}>Keep using my threads</button>
                </div>
              </section>}
              {tab === 'overview' && <OverviewView inbox={follow} openInbox={(id,message)=>{focusInbox({project:project.id,id,message});setTab('inbox');}} previewJob={previewJob?.place === project.id ? previewJob : undefined} clearPreview={() => setPreviewJob(undefined)} v={view} filters={filters} open={setDrawer} openFeature={setFeature} goto={(t) => {
                      if(t==='coord')showWaitingThreads(project.id);
                      if(t==='merge'||t==='plan'||t==='forecast'){
                        setPlanSetup(t==='merge'?'merge':t==='forecast'?'forecast':'roadmap');setTab('plan');
                      }else setTab(t as Tab);
                    }} health={health} work={work} waiting={coord ? coordWaiting : undefined} windowDays={overview?.windowDays} openThread={setThread} notify={notify} widgetAsk={widgetAsk?.projectId === project.id ? widgetAsk.ask : undefined} clearWidgetAsk={() => setWidgetAsk(undefined)} />}
              {tab === 'chats' && data && <ProjectChats key={project.id} sessions={data.sessions} threads={coord?.threads ?? []}
                selected={chatByProject[project.id]} select={id => setChatByProject(previous => ({ ...previous, [project.id]: id }))}
                projects={overview.projects} stamp={threadStamp} notify={notify} openBranch={openThreadBranch}
                askAbout={askFromThread} openOriginal={setThread} />}
              {tab === 'coord' &&
                (coord ? (
                  <CoordinateView
                    sources={overview.sources}
                    exploreWorkflow={() => setSampleOpen('workflow')}
                    openMergeOrder={()=>{setPlanSetup('merge');setTab('plan');}}
                    startInLoop={loopTarget === project.id}
                    guidedSetup={guidedTarget===project.id ? ()=>requestSetup('') : undefined}
                    openProjectLoop={id => { setLoopTarget(id); void selectProject(id, 'coord'); }}
                    project={project}
                    coord={coord}
                    setCoord={setCoord}
                    work={work}
                    notify={notify}
                    openBranch={setDrawer}
                    openFeature={setFeature}
                    askAbout={askAbout}
                    askThread={askAboutThread}
                    reviewReply={async (id, text, expected) => {
                      const pid = project.id;
                      const reply = await api.reviewLoopReply(id,{project:pid,thread:id,...expected});
                      if (pidRef.current !== pid) return;
                      if (reply.thread !== id || reply.text !== text) throw new Error('The suggestion changed. Reopen the run review.');
                      if (!threadDrafts.fromLoop(id,reply.text,reply.guard)) notify('Kept your existing draft.');
                      setThread(id);
                    }}
                    prepareHandoff={async (source,destination,revision,head) => {
                      const pid = project.id;
                      const packet = await api.reviewLoopReply(destination,{kind:'handoff',project:pid,source,destination,revision,head});
                      if (pidRef.current !== pid) return;
                      if (packet.thread !== destination) throw new Error('The enrolled recipient changed.');
                      if (!threadDrafts.fromLoop(destination,packet.text,packet.guard)) notify('Kept your existing draft. Clear it to prepare this handoff.');
                      setThread(destination);
                    }}
                    reviewInAsk={async (id,revision) => {
                      const pid = project.id;
                      const request = ++askThreadRequest.current;
                      const [state,detail] = await Promise.all([api.projectLoop(pid),api.thread(id)]);
                      if (pidRef.current !== pid || askThreadRequest.current !== request) return;
                      if (!state.policy.preview || state.policy.revision !== revision || !state.rows.some(row => row.id === id && row.state === 'needs' && row.goal) || detail.project?.id !== pid || detail.session.id !== id)
                        throw new Error('The workflow or thread changed. Reopen its run review.');
                      await focusThreadAsk(pid,{id,title:detail.session.title,tool:detail.session.tool,loopRevision:revision},request);
                    }}
                    track={track}
                    openThread={setThread}
                  />
                ) : (
                  <div className="empty" role="status">{coordFailed ? <>Couldn’t read thread status. <button className="btn small" onClick={()=>{setCoordFailed(false);loadCoord(project.id);}}>Retry threads</button></> : <><GuideBot working /> Reading where each thread stands…</>}</div>
                ))}
              {tab === 'inbox' && <InboxView initialMessage={inboxFocus?.project===project.id ? inboxFocus.message : undefined} initialSource={inboxFocus?.project===project.id ? inboxFocus.id : undefined} project={project} view={follow} setView={v=>{if(pidRef.current===project.id){followRequest.current++;setFollow(v);}}} notify={notify} />}
              {tab === 'plan' && (changingBase?<div className="empty" role="status"><Spinner /> Updating branch comparisons…</div>:<PlanView openThread={setThread} askLanding={context=>{askAbout(); setLandingBrief({project:project.id,context});}} key={JSON.stringify([project.id, project.baseBranch])} project={project} work={work} savePlan={savePlan} setWork={(next) => void receiveRefreshedWork(comparison, next).catch(e => notify(e.message))} openFeature={setFeature} openBranch={setDrawer} track={track} explore={() => setSampleOpen('home')} mode={planSetup} setMode={setPlanSetup} failed={workFailed} retry={()=>{setWorkFailed(false);if(comparison)readWork(comparison);}} />)}
              {changingBase && (tab === 'work' || tab === 'health') && <div className="empty" role="status"><Spinner /> Updating branch comparisons…</div>}
              {tab === 'work' && !changingBase && <WorkView v={view} open={setDrawer} track={track} show={filters.show} notify={notify} openThread={setThread} coord={coord} />}
              {tab === 'health' && !changingBase && <HealthView openThread={setThread} sources={overview.sources} key={comparison?.healthKey} project={project} health={health} reload={reloadHealth} v={view} open={setDrawer} notify={notify} />}
              {tab === 'ask' && (
                <AskView inbox={follow} initialPlan={!focusedAsk && landingBrief?.project===project.id ? landingBrief.context : undefined} returnToPlan={()=>{setPlanSetup('merge');setTab('plan');}} consumeQuestion={()=>setLandingBrief(undefined)}
                  project={project}
                  branch={askBranch}
                  setBranch={setAskBranch}
                  thread={focusedAsk}
                  openThread={focusedAsk ? () => setThread(focusedAsk.id) : undefined}
                  clearThread={() => askAbout()}
                  notify={notify}
                  editNotes={setNotesOpen}
                  pin={(ask) => { setWidgetAsk({ projectId: project.id, ask }); setTab('overview'); }}
                  projects={overview?.projects.filter((p) => !p.group).map((p) => ({ id: p.id, name: p.name }))}
                  openProject={(id) => selectProject(id, 'ask')}
                />
              )}
            </div>
            </ViewSectionContext.Provider>
          </>
        ) : (
          <div className="loading">
            {overview.projects.length ? (
              projectFailed===projectId ? <div role="alert">Couldn’t open this project. <button className="btn small" onClick={()=>void selectProject(projectId)}>Retry project</button></div>:<Spinner />
            ) : (
              <div style={{ textAlign: 'center' }}>
                No git projects with Claude, Codex or Cursor sessions in the last {overview.windowDays} days.
                <br />
                <button className="btn" style={{ marginTop: 10 }} onClick={() => setSettingsOpen(true)}>
                  Open settings
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {sampleOpen && <Suspense fallback={null}><SampleWorkspace initialStep={sampleOpen} close={() => setSampleOpen(undefined)} finish={(target) => {
        const id = overview?.projects.find((item) => item.id === pidRef.current)?.id ?? overview?.projects[0]?.id;
        if (target === 'workflow') {
          const current = !homeOpen && !toolsOpen ? project?.id : undefined;
          const selected = current ?? (overview?.projects.length === 1 ? overview.projects[0].id : undefined);
          if (selected) { setLoopTarget(selected); void selectProject(selected, 'coord'); }
          else if (overview?.projects.length) setChooseWorkflow(true);
          else { workflowAfterMapping.current = true; setEditor({}); }
          return;
        }
        if (target === 'map' || !id) { setEditor({}); return; }
        void selectProject(id, 'plan').then(() => { if (pidRef.current === id) setPlanSetup('trackers'); });
      }} /></Suspense>}

      {chooseWorkflow && overview && <WorkflowProjectPicker projects={overview.projects} close={() => setChooseWorkflow(false)}
        open={id => { setChooseWorkflow(false); setLoopTarget(id); void selectProject(id, 'coord'); }} />}
      {feature && project && work && !drawer && !homeOpen && !toolsOpen && (
        <FeatureDrawer key={JSON.stringify([project.id, project.baseBranch, feature])} project={project} work={work} id={feature} close={() => setFeature(undefined)} savePlan={savePlan} openBranch={setDrawer} notify={notify} refreshWork={async (source) => {
          const next = await api.work(project.id, source);
          await receiveRefreshedWork(comparison, next);
          return next;
        }} />
      )}
      {drawer && project && view && !homeOpen && !toolsOpen && (
        <BranchDrawer project={project} branch={drawer} close={() => setDrawer(undefined)} askAbout={askAbout} track={track} openThread={setThread} openBranch={setDrawer} />
      )}
      {thread && (
        <ThreadDrawer
          projects={overview.projects}
          id={thread}
          stamp={threadStamp}
          close={() => setThread(undefined)}
          notify={notify}
          openThread={setThread}
          openBranch={openThreadBranch}
          askAbout={askFromThread}
        />
      )}
      {notesOpen && project && <NotesView key={project.id} project={project} initial={notesOpen} close={() => setNotesOpen(undefined)} />}
      {editor && <ProjectEditor overview={overview} start={editor} close={() => { workflowAfterMapping.current = false; setEditor(undefined); }} saved={projectsSaved} />}
      {awayOpen && <AwayDialog state={away} projects={overview.projects} close={()=>setAwayOpen(false)}/>}
      {settingsOpen && (
        <SettingsModal
          openAway={()=>setAwayOpen(true)}
          openGuide={kind => { setSettingsOpen(false); setGuideRequest(previous => ({ seq: (previous?.seq ?? 0) + 1, kind })); }}
          overview={overview}
          project={homeOpen || toolsOpen ? undefined : project}
          openTools={() => {
            setSettingsOpen(false);
            setToolsOpen(true);
          }}
          look={look}
          setLook={setLook}
          customizeHome={() => {
            setSettingsOpen(false);
            goHome();
            setHomeEdit(Date.now());
          }}
          close={() => setSettingsOpen(false)}
          saved={branchChange => {
            notify('Settings saved. Rescanning…');
            if (branchChange) {
              setBaseChange(branchChange);
              void finishBaseChange(branchChange);
            } else setTimeout(load, 1500);
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
