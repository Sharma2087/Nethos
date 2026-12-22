// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BrandMark } from './BrandMark';
import { RepositoryContext, useRepositoryCheck } from './views/RepositoryCheck';
import { currentWorking, threadCoverage, workingAt } from '../../src/core/status';
import { projectRequests } from './overviewFocus';
import { useStatusClock } from './StatusChip';
import { NotificationCenter } from './NotificationCenter';
import { threadDrafts } from './threadDrafts';
import { UsageBadge } from './AccountUsage';
import { LaunchIntro } from './LaunchIntro';
import { FolderAccessNotice } from './FolderAccessNotice';
import { GuideBot } from './GuideBot';
import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, subscribe, type BaseHealth, type CoordView, type FollowView, type HomeView as Home, type Overview, type PlanFile, type ProjectData, type ProjectDef, type ProjectSummary, type WorkView as Work } from './api';
import { SHOWS, since as relativeTime, tildify, type Show } from './format';
import { MergePlanContext, ReviewProviderContext, useReviewProvider } from './views/MergeReview';
import type { ConflictPair } from '../../src/core/record/conflict-review';
import { ProjectBase } from './BaseBranchSelect';
import { ProjectReads, type Comparison } from './projectReads';
import { currentProjectSignals } from './projectSessions';
import { ProjectPicker } from './ProjectPicker';
import { sidebarProjects } from './projectFolders';
import { branchShows, buildView, DEFAULT_FILTERS, projectTools, resolveTools, type Filters } from './model';
import { Spinner, toolLabel } from './bits';
import { OverviewView } from './views/Overview';
import { ProjectWidgets, ProjectWidgetScope } from './views/ProjectWidgets';
import { previousVisit, SinceStrip } from './views/Since';
import { WorkView, type Track } from './views/Work';
import { PlanView, type PlanMode } from './views/Plan';
import { CoordinateView } from './views/Coordinate';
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
import { AddThreads } from './views/AddThreads';
import { CliHint } from './CliSetup';
import { HomeView, addToHome as addHomeSection } from './views/Home';
import { InboxView } from './views/Inbox';
import { ToolsPage } from './views/Tools';
import { serviceNames, type DetectedService } from '../../src/core/tools-discovery';
import { Icon, type IconName } from './icons';
import { useAppearance } from './appearance';

const SampleWorkspace = lazy(() => import('./views/SampleWorkspace').then((module) => ({ default: module.SampleWorkspace })));

type Tab = 'overview' | 'chats' | 'coord' | 'inbox' | 'plan' | 'work' | 'health' | 'ask';

interface ProjectTab { id: Tab; label: string; pill?: number | string; risk?: boolean; accent?: boolean }

function ProjectNavigation({ tabs, current, choose }: { tabs:ProjectTab[]; current:Tab; choose:(tab:Tab)=>void }) {
  const nav = useRef<HTMLElement>(null);
  const [limit, setLimit] = useState(tabs.length);
  useLayoutEffect(() => {
    const bar = nav.current?.parentElement;
    if (!bar) return;
    // Measure the whole bar so toggling Overview's filters does not move the selected view.
    const measure = () => {
      const width = bar.clientWidth;
      setLimit(width >= (tabs.length > 6 ? 950 : 765) ? tabs.length : width >= 630 ? 3 : width >= 510 ? 2 : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [tabs.length]);
  const more = tabs.slice(limit);
  const selected = more.find(t => t.id === current);
  return <nav ref={nav} className="tabs project-tabs" aria-label="Project views">
    {tabs.slice(0,limit).map(t => (
      <button data-guide={t.id} key={t.id} aria-current={current === t.id ? 'page' : undefined} className={`tab${current === t.id ? ' sel' : ''}`} onClick={() => choose(t.id)}>
        {t.label}
        {t.pill ? <span className={`pill${t.risk ? ' risk' : t.accent ? ' accent' : ''}`}>{t.pill}</span> : null}
      </button>
    ))}
    {!!more.length && <select className="field project-view-select" aria-label={limit ? 'More project views' : 'Project view'}
      value={selected?.id ?? ''} onChange={e=>choose(e.currentTarget.value as Tab)}>
      {!selected && <option value="" disabled>More views</option>}
      {more.map(t=><option key={t.id} data-guide={t.id} value={t.id}>{t.label}{t.pill ? ' (' + t.pill + ')' : ''}</option>)}
    </select>}
  </nav>;
}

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

// Only the pin is a preference. A pointer preview never changes layout or storage.
function useSidebar() {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('nethos-side') === '1'; }
    catch { return false; }
  });
  const [preview, setPreview] = useState(false);
  const action = !collapsed ? 'Hide sidebar' : preview ? 'Pin sidebar' : 'Show sidebar';
  const timer = useRef<number>();
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = () => window.clearTimeout(timer.current);
  const dismiss = () => { cancel(); setPreview(false); };
  const toggle = () => { dismiss(); setCollapsed(value => !value); };
  const peek = () => { cancel(); if (collapsed) setPreview(true); };
  useEffect(() => {
    try { localStorage.setItem('nethos-side', collapsed ? '1' : '0'); }
    catch { /* storage blocked */ }
  }, [collapsed]);
  useEffect(() => {
    if (!collapsed) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
          document.querySelector('dialog:modal, .guide-panel, .guide-target')) return;
      cancel();
      if (preview) {
        dismiss();
        trigger.current?.focus({ preventScroll: true });
      }
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !event.target.closest('.side-host, .guide-pointer-card')) dismiss();
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('blur', dismiss);
    return () => {
      cancel();
      window.removeEventListener('keydown', escape);
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('blur', dismiss);
    };
  }, [collapsed, preview]);
  const leave = () => {
    cancel();
    if (preview) timer.current = window.setTimeout(() => {
      if (!document.querySelector('.side-peek .guide-target')) dismiss();
    }, 130);
  };
  const hover = (event: React.PointerEvent) => {
    if (!collapsed || preview || event.pointerType === 'touch' || event.buttons) return;
    cancel();
    timer.current = window.setTimeout(peek, 110);
  };
  return { collapsed, preview, action, trigger, toggle, peek, hover, cancel, leave, dismiss };
}

const THEMES: { id: 'light' | 'system' | 'dark'; label: string; icon: IconName }[] = [
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'system', label: 'Match the system', icon: 'monitor' },
  { id: 'dark', label: 'Dark', icon: 'moon' },
];
/** A sidebar section that folds under its label; the choice is remembered. */
function SideSection({ id, label, count, actions, pinned, children }: { id: string; label: string; count?: number; actions?: ReactNode; pinned?: ReactNode; children: ReactNode }) {
  const key = `nethos-fold-${id}`;
  const [shut, setShut] = useState(() => {
    try { return (localStorage.getItem(key) ?? String(id === 'sources')) === 'true'; }
    catch { return id === 'sources'; }
  });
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
      <div className={`side-fold${shut ? ' shut' : ''}`} ref={node => { if (node) node.inert = shut; }}>
        <div>{children}</div>
      </div>
    </>
  );
}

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
  // Keep the reader mounted during a branch inspection, including its draft and scroll position.
  const [reader, updateReader] = useState<string | { chat: string }>();
  const [inspecting, inspectBranch] = useState<{ project:string; name:string }>();
  const inspection = useRef(0);
  const setReader = useCallback((next?:string | { chat:string }) => {
    inspection.current++;
    inspectBranch(undefined);
    updateReader(next);
  }, []);
  const thread = typeof reader === 'string' ? reader : reader?.chat;
  const setThread = useCallback((id?: string) => setReader(id), []);
  const readFullThread = useCallback((chat: string) => setReader({chat}), []);
  const [chatByProject, setChatByProject] = useState<Record<string,string | undefined>>({});
  const [fromOverview, setFromOverview] = useState<string>();
  const [needsOnly, setNeedsOnly] = useState(false);
  const originButton = useRef<HTMLElement | null>(null);
  const overviewHistory = useRef<HTMLDetailsElement>(null);
  const openOverviewChat = (chat: string) => {
    if (!data?.sessions.some(s => s.id === chat && !s.closed)) return setReader({ chat });
    const project = data.project.id;
    originButton.current = document.activeElement as HTMLElement;
    setFromOverview(project);
    setNeedsOnly(false);
    setChatByProject(prev => ({ ...prev, [project]: chat }));
    setTab('chats');
  };
  const [feature, setFeature] = useState<string>();
  const [workFailed, setWorkFailed] = useState(false);
  const [coordFailed, setCoordFailed] = useState(false);
  const [projectFailed,setProjectFailed] = useState('');
  const coordRead=useRef(0);
  const workRead=useRef(0);
  const [workResult, setWork] = useState<Work>();
  const [healthSource,showHealthSource]=useState<{project:string;address:string}>();
  const [healthResult, setHealth] = useState<BaseHealth>();
  const [healthFailed, setHealthFailed] = useState(false);
  const [baseChange, setBaseChange] = useState<{ project: string; value: string }>();
  const changingBase = !!baseChange && baseChange.project === data?.project.id;
  const work = changingBase ? undefined : workResult;
  const health = changingBase ? undefined : healthResult;
  const [coord, setCoord] = useState<CoordView>();
  const [inboxFocus,focusInbox] = useState<{project:string; id?:string; message?:string}>();
  const [follow, setFollow] = useState<FollowView>();
  const [followFailed, setFollowFailed] = useState(false);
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
  useEffect(() => {
    if (!fromOverview || (!homeOpen && !toolsOpen && tab === 'chats' && fromOverview === projectId)) return;
    if (tab === 'overview' && fromOverview === projectId) originButton.current?.focus({ preventScroll: true });
    setFromOverview(undefined);
    setNeedsOnly(false);
    originButton.current = null;
  }, [tab, fromOverview, projectId, homeOpen, toolsOpen]);
  const [discovered, setDiscovered] = useState<DetectedService[]>([]);
  const [openedDirectory, setOpenedDirectory] = useState(false);
  useEffect(() => {
    let mounted = true;
    for (const host of ['codex', 'claude'] as const) {
      api.discoverServices(host).then(found => {
        if (mounted && found.length) setDiscovered(previous => [...new Set([...previous, ...found])]);
      }, () => { /* The full directory has a host status and retry controls. */ });
    }
    return () => { mounted = false; };
  }, []);
  useEffect(() => { if (toolsOpen) setOpenedDirectory(true); }, [toolsOpen]);
  const toolsTitle = !openedDirectory && discovered.length
    ? 'Detected at startup · ' + discovered.map(id => serviceNames[id]).join(', ')
    : 'Connect accounts and agent tools and control project reads';
  useEffect(()=>{if(tab!=='health' || toolsOpen)showHealthSource(undefined);},[tab,toolsOpen]);
  // A link from Home is a one-time selection. Reopening a project later should
  // never re-fetch a message just because it was the previous destination.
  useEffect(()=>{
    if (homeOpen || toolsOpen || tab!=='inbox') focusInbox(undefined);
  },[homeOpen,toolsOpen,tab]);
  const [homeEdit, setHomeEdit] = useState(0);
  type Setup = 'workflow' | 'tracker' | 'assign';
  const [picker, setPicker] = useState<'browse' | Setup>();
  const setupAfterMapping = useRef<Setup>();
  const sidebar = useSidebar();
  const { collapsed } = sidebar;
  const [notesOpen, setNotesOpen] = useState<'notes' | 'review'>();
  const [sampleOpen, setSampleOpen] = useState<'home' | 'workflow'>();
  const [noticeDock,setNoticeDock] = useState<HTMLSpanElement | null>(null);
  const [guideDock, setGuideDock] = useState<HTMLDivElement | null>(null);
  const [guideRequest, setGuideRequest] = useState<GuideRequest>();
  const [reviewPair, setReviewPair] = useState<{ pair:ConflictPair; target:string }>();
  const [planSetup, setPlanSetup] = useState<PlanMode>(()=>rememberedView(projectId).mode);
  const [trackerTarget, setTrackerTarget] = useState<{ project: string; id: string }>();
  useEffect(() => {
    if (tab !== 'plan' || planSetup !== 'trackers' || homeOpen || toolsOpen) setTrackerTarget(undefined);
  }, [tab, planSetup, homeOpen, toolsOpen]);
  const [settingsOpen, setSettingsOpen] = useState<boolean | 'sources' | 'agent'>(false);
  const reviewProvider = useReviewProvider(!!settingsOpen);
  const [awayOpen,setAwayOpen] = useState(false);
  const away = useAway(awayOpen);
  const sharing = away.view && away.view.phase !== 'off';
  const awayLabel = away.view?.phase === 'live' ? 'Sharing status' : 'Pairing phone';
  const [editor, setEditor] = useState<Partial<ProjectDef>>();
  const [addTo, setAddTo] = useState<{id: string; name: string; unassigned?: boolean}>();
  const [membershipRevision, setMembershipRevision] = useState(0);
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
    try {
      const result = await api.health(scope.project, force);
      if (!reads.current.acceptsHealth(scope, request, scope.base)) return;
      setHealthFailed(result.branch !== scope.base);
      setHealth(result.branch === scope.base ? result : undefined);
    } catch {
      if (reads.current.acceptsHealth(scope, request, scope.base)) {
        setHealth(undefined);
        setHealthFailed(true);
      }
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
  const publishFollow = useCallback((pid: string, view: FollowView) => {
    if (pidRef.current !== pid) return;
    followRequest.current++;
    setFollowFailed(false);
    setFollow(view);
  }, []);
  const loadFollow = useCallback((pid: string) => {
    const request=++followRequest.current;
    api.follow(pid).then(
      f => { if (request === followRequest.current) publishFollow(pid, f); },
      () => { if (pidRef.current === pid && request === followRequest.current) setFollowFailed(true); },
    );
  }, [publishFollow]);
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
    if (scope.healthKey !== previousHealth) { setHealth(undefined); setHealthFailed(false); }
    setData({ ...d, project: { ...d.project, signals: currentProjectSignals(d.project) } });
    if (refreshed && reads.current.acceptsWork(scope, refreshed.comparison)) receiveWork(scope, refreshed);
    else readWork(scope);
    if (d.project.commonDir) void readHealth(scope);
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
          setCoordFailed(false);
          setFollow(undefined);
          setFollowFailed(false);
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
      return e instanceof Error ? e : new Error(String(e));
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
      if (e.type === 'repository-requests') return;
      if (e.type === 'repository-source') {
        const scope = reads.current.active;
        if (scope && scope.project === e.project) {
          readWork(scope);
          void readHealth(scope, true);
        }
        return;
      }
      if (e.type === 'project-git') {
        loadHome();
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
  }, [load, loadCoord, loadFollow, loadHome, readHealth, readWork, receiveProject, notify]);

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
    if (sampleOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !(e.metaKey || e.ctrlKey)) return;
      if (e.key !== '\\' && e.key.toLowerCase() !== 'k') return;
      // A sample can open from the tour or the project. Keep shortcuts out of
      // the real workspace while the sample loads and while a dialog owns focus.
      if (!sidebar.trigger.current || document.querySelector('dialog:modal, .sample-overlay, .chat-reader.is-focused') || (e.target instanceof Element && e.target.closest('.guide-panel, .guide-handbook'))) return;
      e.preventDefault();
      if (e.key === '\\') {
        sidebar.toggle();
      } else {
        sidebar.dismiss();
        setPicker('browse');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sampleOpen, collapsed]);
  useEffect(()=>{
    if(!projectId || !data) return;
    try { localStorage.setItem('nethos-view:'+projectId, JSON.stringify({tab,mode:planSetup})); } catch { /* optional navigation memory */ }
  },[data?.project.id,projectId,tab,planSetup]);

  const goHome = () => {
    setHomeOpen(true);
    setToolsOpen(false);
  };

  const selectProject = async (id: string, to?: string, keepSurface = false) => {
    if (!keepSurface) {
      setHomeOpen(false);
      setToolsOpen(false);
    }
    if (to) setTab(to as Tab);
    if (id === pidRef.current && data?.project.id === id) return true;
    // A retry already has a destination, including a pending tracker or loop setup.
    if (id !== pidRef.current) {
      const last=rememberedView(id);
      if(!to)setTab(last.tab??'overview');
      setPlanSetup(last.mode);
    }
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
    setFollowFailed(false);
    let d: ProjectData;
    try {
      d = await api.project(id);
    } catch {
      if(pidRef.current===id)setProjectFailed(id);
      return;
    }
    receiveProject(d);
    return d.project.id === id && pidRef.current === id;
  };

  const savingMessages = useRef(new Set<string>());
  const markDone = async (pid: string, itemId: string) => {
    // The same thread found by another source (a channel, and mentions anywhere) is done there too.
    const it = home?.needs.find((n) => n.type === 'message' && n.projectId === pid && n.id === itemId);
    if (!it) return;
    const key = it.thread || JSON.stringify([pid, itemId]);
    if (savingMessages.current.has(key)) return;
    savingMessages.current.add(key);
    const copies = home?.needs.filter((n) => n === it || (it?.thread && n.thread === it.thread)) ?? [];
    const byProject = new Map<string, string[]>();
    for (const c of copies) byProject.set(c.projectId, [...(byProject.get(c.projectId) ?? []), c.id]);
    let saved = 0;
    try {
      for (const [p, ids] of byProject) {
        await api.followDo(p, 'done', { ids });
        saved++;
      }
      notify('Done. A new reply brings it back.');
    } catch {
      notify(saved ? 'Some copies are still open. Mark the remaining message done to retry.' : 'Couldn’t mark this message done. Try again.');
    } finally {
      // Only a fresh read knows which copies still exist after a partial save
      // or a new reply. Keep the row and counts intact until we have one.
      savingMessages.current.delete(key);
      if (byProject.has(pidRef.current) || byProject.has('~everywhere') && pidRef.current) loadFollow(pidRef.current);
      loadHome();
    }
  };

  const openProjectFor = (id: string, purpose?: 'browse' | Setup, projects = overview?.projects) => {
    if (purpose === 'assign') {
      const target = projects?.find(p => p.id === id);
      if (target) setAddTo({id, name: target.name, unassigned: true});
      return;
    }
    if (purpose === 'workflow') {
      setLoopTarget(id);
      return selectProject(id, 'coord');
    }
    if (purpose === 'tracker') {
      const selected = selectProject(id, 'plan');
      setPlanSetup('trackers');
      return selected;
    }
    return selectProject(id);
  };

  const projectsSaved = async (defId: string) => {
    const setup = setupAfterMapping.current;
    setupAfterMapping.current = undefined;
    setEditor(undefined);
    try {
      const ov = await api.overview();
      setOverview(ov);
      const target = defId ? ov.projects.find(p => p.def === defId)
        : ov.projects.find(p => p.id === pidRef.current) ?? ov.projects[0];
      if (defId && !target) {
        notify('Project saved. Rescan to find it in All projects.');
        return;
      }
      if (target && setup && defId) await openProjectFor(target.id, setup, ov.projects);
      else if (target) {
        const created = !!defId && !editor?.id;
        if (created) offerSetup(target.id);
        await selectProject(target.id, created ? 'overview' : undefined);
      }
      notify(defId ? 'Project saved' : 'Project removed. Its folders show on their own again.');
    } catch {
      notify('Project list unavailable. Rescan to see your changes.');
    }
  };

  const track: Track = async (change) => {
    try {
      await api.track(pidRef.current, change);
      const n = (change.sessions?.length ?? 0) + (change.branches?.length ?? 0);
      notify(change.closed ? `Stopped tracking ${n === 1 ? 'it' : n} here. New activity brings ${n === 1 ? 'it' : 'them'} back.` : 'Tracking again');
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
    setHealthFailed(false);
    await readHealth(comparison, force);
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

  const retryFolderAccess = async () => {
    // Re-read the filesystem after a native permission change; overview alone is cached.
    await api.refresh();
    const failure = await load();
    if (failure) throw failure;
  };

  const view = useMemo(() => (data ? buildView(data.project, data.sessions, filters) : undefined), [data, filters, clock]);
  const reviewRequests = useMemo(() => projectRequests(data?.sessions ?? [], coordFailed ? undefined : coord, clock),
    [data, coord, coordFailed, clock]);
  const project = data?.project;
  const activeRepo = entered && !homeOpen && !toolsOpen && !sampleOpen && !changingBase &&
    project?.commonDir && project.remotes?.length ? project : undefined;
  const repository = useRepositoryCheck(activeRepo?.id,activeRepo?.baseBranch,
    activeRepo && JSON.stringify([activeRepo.root,activeRepo.remotes,activeRepo.branches.find(b=>b.isBase)?.head]));
  useEffect(() => {
    document.querySelector<HTMLElement>('.project-tabs [aria-current=page]')?.scrollIntoView({inline:'nearest',block:'nearest'});
  }, [tab, project?.id, homeOpen, toolsOpen]);
  useEffect(() => {
    if (loopTarget && loopTarget === project?.id && tab === 'coord' && coord && !homeOpen && !toolsOpen)
      setLoopTarget('');
  }, [loopTarget, project?.id, tab, coord, homeOpen, toolsOpen]);
  const finishBaseChange = async (change: { project: string; value: string }) => {
    await load();
    setBaseChange(current => current === change ? undefined : current);
  };
  const chooseBase = async (name: string, scope: 'session' | 'project') => {
    if (!project) return;
    const change = { project: project.id, value: name };
    setBaseChange(change);
    try {
      const result = await api.setBaseBranch(project.id, name || null, project.baseBranchOverride ?? null, scope, project.sessionBaseBranch ?? null);
      notify(`Comparing against ${result.baseBranch}${result.sessionBaseBranch ? ' until Nethos quits' : ''}.`);
    } catch (e) {
      notify((e as Error).message);
    } finally {
      await finishBaseChange(change);
    }
  };
  const focusedAsk = askThread?.projectId === project?.id ? askThread?.scope : undefined;

  // A background Home refresh or a change of project while on Home isn't a visit.
  const visitId = homeOpen ? (home?.projects.length ? 'home' : undefined) : project?.id;
  const visitKey = homeOpen ? 'nethos-home-seen' : 'nethos-seen';
  const [visit, setVisit] = useState<{key:string; id:string; since?:number}>();
  const since = visit?.key===visitKey && visit.id===visitId ? visit.since : undefined;
  useEffect(() => {
    if (!entered || toolsOpen || sampleOpen || !visitId) return;
    let away = false;
    const read = () => stored<Record<string, number>>(visitKey, {});
    const mark = () => {
      if (away) return;
      away = true;
      try {
        localStorage.setItem(visitKey, JSON.stringify({ ...read(), [visitId]: Date.now() }));
      } catch {
        /* Storage blocked. Keep the ordinary summary ranges. */
      }
    };
    // A quick switch to another window keeps the current summary boundary.
    const back = () => {
      if (!away) return;
      away = false;
      const since = previousVisit(read()[visitId]);
      if (since) setVisit({key:visitKey,id:visitId,since});
    };
    setVisit({key:visitKey,id:visitId,since:previousVisit(read()[visitId])});
    window.addEventListener('blur', mark);
    window.addEventListener('focus', back);
    window.addEventListener('beforeunload', mark);
    return () => {
      mark();
      window.removeEventListener('blur', mark);
      window.removeEventListener('focus', back);
      window.removeEventListener('beforeunload', mark);
    };
  }, [visitId, visitKey, entered, toolsOpen, sampleOpen]);
  // Health checks a repository's base branch; a project with none has no Health tab.
  const repo = !project || !!project.commonDir;
  useEffect(() => {
    if (!repo && tab === 'work') setTab('chats');
    if (!repo && tab === 'health') setTab('overview');
    if (!repo && filters.show !== 'open' && filters.show !== 'done') setFilters((f) => ({ ...f, show: 'open' }));
  }, [repo, tab, filters.show]);
  // Per-tool thread counts for the chips under the current filters, ignoring the tool toggle itself.
  const choices = useMemo(() => projectTools(data?.sessions ?? []), [data]);
  const selectedTools = resolveTools(filters, choices);
  const allSelected = choices.every(t => selectedTools.includes(t));
  const chooseTools = (selected: string[]) => {
    const all = !selected.length || choices.every(t => selected.includes(t));
    setFilters(f => ({ ...f, tools: all ? DEFAULT_FILTERS.tools : selected, explicitTools: !all }));
  };
  const toolCounts = useMemo(() => {
    const m: Record<string, number> = Object.create(null);
    if (!data) return m;
    const all = buildView(data.project, data.sessions, { ...filters, tools: choices, q: '' });
    for (const s of all.visible) m[s.tool] = (m[s.tool] ?? 0) + 1;
    return m;
  }, [data, filters, choices, clock]);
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
    setHomeOpen(false);
    setToolsOpen(false);
    setThread(undefined);
    setFeature(undefined);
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
    const request = ++inspection.current;
    const ready = await selectProject(pid, undefined, !!thread);
    if (request !== inspection.current || pidRef.current !== pid) return;
    if (!ready) return notify('Couldn’t open this project. Try the branch again.');
    if (thread) {
      if (drawer === branch && project?.id === pid) setThread(undefined);
      else inspectBranch({project:pid, name:branch});
    } else setDrawer(branch);
  };
  const askFromThread = (pid: string, { id, title, tool, pendingQuestion }: ThreadAskTarget) =>
    void focusThreadAsk(pid, { id, title, tool, pendingQuestion }, ++askThreadRequest.current);
  const threadStamp = `${overview?.generatedAt}:${coord?.generatedAt}:${home?.generatedAt}`;

  const guideProject = !homeOpen && !toolsOpen ? data?.project.id : undefined;
  const selectedChat = guideProject && tab === 'chats' ? chatByProject[guideProject] : undefined;
  const guideHost = <DesktopGuide dock={guideDock} request={guideRequest} section={guideProject ? helpSection : undefined}
    context={{ screen: !overview ? 'loading' : toolsOpen ? 'tools' : homeOpen ? 'home' : tab,
      project: guideProject, thread: data?.sessions.some(s => s.id === selectedChat && !s.closed) ? selectedChat : undefined }}
    projects={overview?.projects ?? []} blocked={!!(sampleOpen || editor || addTo || settingsOpen || notesOpen || picker || thread || drawer || feature)}
    explore={() => setSampleOpen('home')}
    navigate={(topic, id, planMode) => {
      if (['home', 'settings', 'usage', 'notifications', 'projects', 'tools'].includes(topic)) {
        sidebar.peek();
      }
      if (topic === 'home') { goHome(); return; }
      if (topic === 'settings') return;
      if (topic === 'widgets' && !id) { goHome(); return; }
      if (topic === 'usage' || topic === 'notifications' || topic === 'projects') return;
      if (topic === 'tools') { setToolsOpen(true); return; }
      if (topic === 'ask') { setAskThread(undefined); setAskBranch(undefined); }
      if (id) {
        void selectProject(id, topic === 'coordinate' ? 'coord' : topic === 'widgets' ? 'overview' : topic);
        // An explicit guide destination takes precedence over the last Plan tab for this project.
        if (topic === 'plan' && planMode) setPlanSetup(planMode);
      }
    }} />;
  if (!overview || !entered) {
    return <LaunchIntro sources={overview?.sources} error={overview ? undefined : error}
      onEnter={enterWorkspace} onRetry={retryFolderAccess} />;
  }

  const { mine, visibleProjects, quiet, childrenOf } = sidebarProjects(overview.projects, projectId, showQuiet);
  const sidebarProject = homeOpen || toolsOpen ? undefined : projectId;
  const unassignedCount = overview.unassignedCount ?? overview.unassigned.length;
  const unassignedLink = unassignedCount > 0 && <button className="source muted link-btn side-note" aria-haspopup="dialog" onClick={() => {
    const target = sidebarProject ?? (overview.projects.length === 1 ? overview.projects[0].id : undefined);
    if (target) void openProjectFor(target, 'assign');
    else if (overview.projects.length) setPicker('assign');
    else { setupAfterMapping.current = 'assign'; setEditor({}); }
  }}>Assign {unassignedCount} {unassignedCount === 1 ? 'thread' : 'threads'}</button>;
  const currentProject = (p: ProjectSummary) => p.id === sidebarProject;
  const appearanceControls = (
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
  );
  const quietToggle =
    quiet > 0 || showQuiet ? (
      <button className="btn ghost small" aria-expanded={showQuiet} onClick={() => setShowQuiet(!showQuiet)}>
        {showQuiet ? 'Show fewer' : `+${quiet} more`}
      </button>
    ) : null;
  // A folded section still shows the project that is open, so the selection never disappears.
  const holdsOpen = (p: ProjectSummary) => currentProject(p) || childrenOf(p).some(currentProject);
  const projButton = (p: ProjectSummary) => (
    <div key={p.id}>
      <button className={`proj${currentProject(p) ? ' sel' : ''}`} aria-current={currentProject(p) ? 'page' : undefined} onClick={() => selectProject(p.id)} title={p.root}>
        <span className="dot" style={{ background: dotColor(p) }} />
        <span className="name">{p.name}</span>
        {p.counts.active > 0 && (
          <span className="count" title="Sessions active in the last 24 hours">
            {p.counts.active}
          </span>
        )}
      </button>
      {childrenOf(p).map((c) => (
        <button key={c.id} className={`proj child${currentProject(c) ? ' sel' : ''}`} aria-current={currentProject(c) ? 'page' : undefined} onClick={() => selectProject(c.id)} title={`Another clone of ${p.name}: ${c.root}`}>
          <span className="name">
            {c.name} <span className="sub">clone</span>
          </span>
          {c.counts.active > 0 && <span className="count">{c.counts.active}</span>}
        </button>
      ))}
    </div>
  );
  const riskCount = project?.signals.filter((s) => s.severity === 'risk').length ?? 0;
  const currentInbox = followFailed ? undefined : follow;
  // The overview action and the thread list already surface this queue.
  const coordWaiting = tab === 'overview' || tab === 'chats' ? 0 : reviewRequests.length;
  const allTabs: ProjectTab[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'chats', label: 'Threads', pill: coordWaiting || undefined, accent: coordWaiting > 0 },
    { id: 'coord', label: 'Coordinate' },
    { id: 'inbox', label: 'Inbox', pill: (currentInbox ? currentInbox.items.length + currentInbox.related.length : 0) || undefined, accent: !!currentInbox && [...currentInbox.items, ...currentInbox.related].some((i) => i.kind === 'ask') },
    { id: 'plan', label: 'Plan' },
    { id: 'work', label: 'Branches' },
    { id: 'health', label: 'Health', pill: changingBase ? undefined : health?.verdict === 'failing' ? 'failing' : riskCount || undefined, risk: !changingBase && (health?.verdict === 'failing' || riskCount > 0) },
    { id: 'ask', label: 'Ask' },
  ];
  const coverage = threadCoverage(overview.sources);
  const scanNotice = coverage && <div className="scan-notice" role="status">
    <span>{coverage === 'off' ? 'Agent scanning is off.' : 'Agent activity is unavailable.'}</span>
    <button className="btn small" onClick={() => setSettingsOpen('sources')}>Review sources</button>
  </div>;
  const tabs = allTabs.filter((t) => repo || (t.id !== 'health' && t.id !== 'work'));
  const overviewMounted = tab === 'overview' || (tab === 'chats' && fromOverview === project?.id);
  const widgetPage = tab === 'plan' || tab === 'health' || tab === 'work' ? tab : undefined;
  const showFilters = tab === 'overview' && filtersOpen;
  const filterActive = filters.show!==DEFAULT_FILTERS.show || !allSelected || !!filters.q || filters.everything;
  const openFromOverview = (destination: string) => {
    if (!project) return;
    if (destination === 'history') {
      const history = overviewHistory.current;
      if (!history) return setTab('health');
      history.open = true;
      history.querySelector('summary')?.focus({preventScroll:true});
      history.scrollIntoView({block:'nearest'});
      return;
    }
    if (destination === 'chats' || destination === 'needs') {
      originButton.current = document.activeElement as HTMLElement;
      setChatByProject(previous => ({ ...previous, [project.id]: undefined }));
      setFromOverview(project.id);
      setNeedsOnly(destination === 'needs');
      if (coordFailed) loadCoord(project.id);
      setTab('chats');
      return;
    }
    if (destination === 'merge' || destination === 'plan' || destination === 'forecast') {
      setPlanSetup(destination === 'plan' ? 'roadmap' : destination);
      setTab('plan');
    } else setTab(destination as Tab);
  };
  const waitingAll = home?.needs.filter(x=>x.ask && !x.also).length ?? 0;
  // Keep each view's title bar first, beside the native window controls.
  const folderAccess = !!overview.accessIssues?.length &&
    <FolderAccessNotice compact issues={overview.accessIssues} onRetry={retryFolderAccess} />;
  return (
    <ReviewProviderContext.Provider value={reviewProvider}>
    <RepositoryContext.Provider value={repository}>
    <MergePlanContext.Provider value={project?.commonDir && !changingBase ? {
      project:project.id, snapshot:project, target:project.baseBranch,
      incoming:reviewPair?.pair.project===project.id && reviewPair.target===project.baseBranch ? reviewPair.pair : undefined,
      consumed:()=>setReviewPair(undefined),
      plan:tab==='plan' && planSetup==='merge' ? undefined : pair=>{
        setReviewPair({pair,target:project.baseBranch});
        setDrawer(undefined);setFeature(undefined);setThread(undefined);
        setHomeOpen(false);setToolsOpen(false);
        setPlanSetup('merge');setTab('plan');
      },
    }:undefined}>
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
      <div className={`side-host${sidebar.preview ? ' side-peek' : ''}`}
        onPointerEnter={sidebar.cancel} onPointerLeave={sidebar.leave}
        onBlur={event => {
          if (sidebar.preview && event.relatedTarget instanceof Element &&
              !event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) sidebar.leave();
        }}>
        <button type="button" className="side-toggle no-drag" ref={sidebar.trigger}
          aria-label={sidebar.action} aria-controls="workspace-sidebar"
          aria-expanded={!collapsed || sidebar.preview} aria-pressed={!collapsed}
          title={sidebar.action + ' (⌘\\)'}
          onPointerEnter={sidebar.hover} onClick={sidebar.toggle}>
          <Icon name="sidebar" size={18} />
        </button>
        <aside className="sidebar" id="workspace-sidebar" aria-label="Sidebar" hidden={collapsed && !sidebar.preview}
          onClick={event => {
            if (event.target instanceof Element && event.target.closest('.proj')) sidebar.dismiss();
          }}>
          <div className="sidebar-top drag">
            <span className="logo" />
            <span className="brand"><b>Nethos</b></span>
            <span className="spacer" />
            <span className="notice-dock" ref={setNoticeDock}/>
          </div>
          <div className="side-find">
            <button type="button" className="side-search" aria-haspopup="dialog" aria-label="Search projects"
              onClick={() => { sidebar.dismiss(); setPicker('browse'); }}>
              <Icon name="search" /><span>Search projects</span><kbd>⌘K</kbd>
            </button>
            <ProjectPicker projects={overview.projects} current={sidebarProject}
              select={id => { sidebar.dismiss(); void openProjectFor(id, picker); }}
              create={() => {
                setupAfterMapping.current = picker === 'browse' ? undefined : picker;
                setEditor({});
              }}
              purpose={picker} openAll={!!picker} showAll={() => setPicker('browse')} closeAll={() => setPicker(undefined)} />
          </div>
          <div className="side-scroll">
            <button data-guide="home" className={`proj home-link${homeOpen && !toolsOpen ? ' sel' : ''}`} aria-current={homeOpen && !toolsOpen ? 'page' : undefined} onClick={goHome}>
              <Icon name="home" className="home-icon" />
              <span className="name">Home</span>
              {waitingAll > 0 && <span className="count alert">{waitingAll}</span>}
            </button>
            <button data-guide="tools" className={`proj home-link${toolsOpen ? ' sel' : ''}`} aria-current={toolsOpen ? 'page' : undefined} onClick={() => setToolsOpen(true)} title={toolsTitle}>
              <Icon name="plug" className="home-icon" />
              <span className="name">Connected tools</span>
              {!openedDirectory && discovered.length > 0 && <span className="count">{discovered.length} found</span>}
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
              <SideSection id="repos" label="Discovered" count={visibleProjects.length} pinned={visibleProjects.filter(holdsOpen).map(projButton)} actions={quietToggle}>
                {visibleProjects.map(projButton)}
              </SideSection>
            )}

            <CliHint sources={overview.sources} open={() => setSettingsOpen('sources')} />
            <SideSection id="sources" label="Sources" count={overview.sources.length} pinned={<>
              {overview.sources.some(s => !!s.degraded?.length || (!s.ok && /format may have changed|^sqlite3 /i.test(s.detail))) &&
                <button className="source link-btn side-note warn-text" onClick={() => setSettingsOpen('sources')}>Review incomplete scan</button>}
              {unassignedLink}
            </>}>
            {overview.sources.map((s) => (
              <Fragment key={s.tool}><div
                className="source"
                title={[!s.ok && /format may have changed|^sqlite3 /i.test(s.detail) ? 'Scan incomplete. Rescan or review sources in Settings.' : s.detail, s.seenVersion ? `Version ${s.seenVersion}` : '', s.degraded?.length ? `Could not read on the last scan: ${s.degraded.join(', ')}` : ''].filter(Boolean).join(' · ')}
              >
                <BrandMark name={s.tool} size={15}/>
                {s.label}
                <span className="detail" style={{ color: !s.ok ? 'var(--risk)' : s.degraded?.length ? 'var(--warn)' : undefined }}>{s.ok ? `${s.sessions} sessions${s.degraded?.length ? ' · partial' : ''}` : /format may have changed|^sqlite3 /i.test(s.detail) ? 'scan incomplete' : 'not found'}</span>
              </div>
              {(s.tool === 'claude' || s.tool === 'codex') && <div className="source-usage"><UsageBadge tool={s.tool} /></div>}
              </Fragment>
            ))}
            <div className="source muted side-note">
              Scanned {relativeTime(overview.generatedAt)} · {(overview.durationMs / 1000).toFixed(1)}s · last {overview.windowDays} days
            </div>
            {unassignedLink}
            </SideSection>
          </div>
          <div className="sidebar-foot">
            {sharing && <button className="btn small tonal" onClick={()=>setAwayOpen(true)}><Icon name="phone" size={14}/> {awayLabel}</button>}
            {appearanceControls}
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
      </div>

      <main className="main">
        {toolsOpen ? (
          <>
            <div className="header drag">
              <h1>Connected tools</h1>
              <span className="spacer"/><div className="no-drag"><ViewHelp tab="tools" project="Nethos"/></div>
            </div>
            {folderAccess}
            <div className="content home-content">
              <ToolsPage
                openTracker={(project,id) => {
                  void selectProject(project, 'plan');
                  setPlanSetup('trackers');
                  setTrackerTarget({ project, id });
                }}
                openHealth={(id,address)=>{showHealthSource({project:id,address});void selectProject(id,'health');}}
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
            folderAccess={folderAccess}
            since={since}
            error={homeError}
            retry={loadHome}
            open={async (id, to, branch, message, sourceId) => {
              if(to==='inbox')focusInbox({project:id,id:sourceId,message});
              if(to==='chats')setChatByProject(previous => ({ ...previous, [id]: undefined }));
              const selected=selectProject(id,to==='merge'?'plan':to);
              if(to==='merge' || to==='plan')setPlanSetup(to==='merge' ? 'merge' : 'roadmap');
              await selected;
              if (branch && pidRef.current===id) setDrawer(branch);
            }}
            done={markDone}
            notify={notify}
            explore={() => setSampleOpen('home')}
            openSettings={() => setSettingsOpen('sources')}
            previewJob={previewJob?.place ? undefined : previewJob} clearPreview={() => setPreviewJob(undefined)}
            editRequest={homeEdit}
            openThread={readFullThread}
          />
        ) : project && view ? (
          <>
            <div className="header drag project-header">
              <h1 title={(project.folders ?? [project.root]).join('\n')}>{project.name}</h1>
              {project.commonDir && project.baseBranch &&
                <ProjectBase key={project.id} project={project} choose={chooseBase} disabled={changingBase} />}
              <div className="no-drag project-header-actions">
                <button className="btn small" onClick={() => api.open(project.root, 'cursor')}>Open in Cursor</button>
                <details key={project.id} className="project-actions"
                  onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
                  onKeyDown={e => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      e.currentTarget.open = false;
                      e.currentTarget.querySelector('summary')?.focus();
                    }
                  }}>
                  <summary className="btn small" aria-label="Project actions" title="Project actions"><Icon name="more" /></summary>
                  <div className="project-popup" onClick={e => { if ((e.target as Element).closest('button')) e.currentTarget.closest('details')!.open = false; }}>
                    <div className="project-location">
                      {(project.folders ?? [project.root]).map(folder => <div key={folder}>{tildify(folder)}</div>)}
                      {project.remotes.length > 0 && <div>Remotes · {project.remotes.map(r => r.name).join(', ')}</div>}
                    </div>
                    <button aria-haspopup="dialog" onClick={() => setAddTo({ id: project.id, name: project.name })}><Icon name="plus" />Add threads</button>
                    <button onClick={() => setEditor(project.def ? { id: project.def, name: project.name, folders: project.folders } : { name: project.name, folders: [project.root] })}>
                      <Icon name="sliders" />{project.def ? 'Edit project' : 'Map folders'}
                    </button>
                    <button onClick={() => api.open(project.root, 'reveal')}><Icon name="folder" />Show in Finder</button>
                  </div>
                </details>
              </div>
            </div>
            {folderAccess}
            <div className="project-tabbar">
              <ProjectNavigation tabs={tabs} current={tab} choose={next=>{focusInbox(undefined);setTab(next);}}/>
              {tab==='overview' && <button className="btn small ghost filter-toggle" aria-controls={filtersOpen?"project-filters":undefined} aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
                <Icon name="sliders" size={14}/>{filterActive?'Filters on':'Filters'}
              </button>}
              <ViewHelp key={project.id} project={project.name} tab={tab} selected={helpSection} /></div>
            {showFilters && (
              <div className="filters" id="project-filters">
                {choices.map((t) => {
                  const on = selectedTools.includes(t);
                  return (
                    <button
                      key={t}
                      aria-pressed={on} className={`toolchip${on ? '' : ' off'}`}
                      onClick={(e) => {
                        // ⌥-click isolates one tool.
                        const tools = e.altKey ? [t] : on ? selectedTools.filter((x) => x !== t) : [...selectedTools, t];
                        chooseTools(tools);
                      }}
                      title="Click to toggle, ⌥-click to show only this tool"
                    >
                      <BrandMark name={t} size={15}/>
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
            <ProjectWidgetScope active={overviewMounted || !!widgetPage} id={project.id} notify={notify}>
            {overviewMounted &&
              <div className="content" style={tab === 'overview' ? undefined : {display:'none'}} key={'overview-' + project.id}>
              <SinceStrip key={project.baseBranch} projects={[project.id]} active={tab==='overview' && !changingBase && !settingsOpen}
                since={since} stamp={threadStamp}
                openAgentSettings={()=>setSettingsOpen('agent')}
                openThread={openOverviewChat} open={(_,to)=>openFromOverview(to)} />
              {tab==='overview' && !coverage && setupOffer===project.id && <section className="card workflow-setup">
                <strong>Would you like help setting up coding agents and a review workflow?</strong>
                <div className="loop-actions">
                  <button className="btn primary small" onClick={()=>{offerSetup('');requestSetup(project.id);setLoopTarget(project.id);setTab('coord');}}>Open guided setup</button>
                  <button className="btn small" onClick={()=>{offerSetup('');setSampleOpen('workflow');}}>Try a sample</button>
                  <button className="btn small ghost" aria-haspopup="dialog" onClick={()=>setAddTo({id:project.id, name:project.name})}>Add threads</button>
                  <button className="btn small ghost" onClick={()=>{offerSetup('');setTab('chats');}}>View threads</button>
                </div>
              </section>}
                <OverviewView key={project.id} scanNotice={scanNotice} requests={reviewRequests} historyRef={overviewHistory}
                resetFilters={filterActive ? () => setFilters(DEFAULT_FILTERS) : undefined}
                inbox={currentInbox} openInbox={(id,message)=>{focusInbox({project:project.id,id,message});setTab('inbox');}} previewJob={previewJob?.place === project.id ? previewJob : undefined} clearPreview={() => setPreviewJob(undefined)} v={view} filters={filters} open={setDrawer} openFeature={setFeature} goto={openFromOverview} health={health} work={work} coord={coordFailed ? undefined : coord} coordFailed={coordFailed} windowDays={overview?.windowDays} openThread={openOverviewChat} notify={notify} widgetAsk={widgetAsk?.projectId === project.id ? widgetAsk.ask : undefined} clearWidgetAsk={() => setWidgetAsk(undefined)} />
              </div>}
            <div key={tab} className={tab === 'chats' ? 'content chats-content' : 'content'} style={tab === 'overview' ? {display:'none'} : tab === 'ask' ? { overflow: 'hidden', paddingBottom: 18 } : undefined}>
              {widgetPage && <ProjectWidgets project={project} page={widgetPage} notify={notify}
                nav={{ project: (_id, destination, branch) => {
                  if (branch) setDrawer(branch);
                  else if (destination) openFromOverview(destination);
                }, thread: readFullThread }}/>}
              {tab === 'chats' && data && <ProjectChats key={project.id} membershipRevision={membershipRevision}
                requests={homeError ? undefined : home?.needs}
                addThreads={() => setAddTo({ id: project.id, name: project.name })}
                scanNotice={coordFailed ? <>{scanNotice}<div className="read-retry" role="status">
                  Questions unavailable. <button className="link-quiet" onClick={()=>loadCoord(project.id)}>Retry</button>
                </div></> : scanNotice}
                sessions={data.sessions} coord={coordFailed ? undefined : coord}
                projectSnapshot={changingBase ? undefined : project} windowDays={overview.windowDays}
                backToOverview={fromOverview === project.id ? () => setTab('overview') : undefined}
                showAll={needsOnly && fromOverview === project.id ? () => setNeedsOnly(false) : undefined}
                selected={chatByProject[project.id]} select={id => setChatByProject(previous => ({ ...previous, [project.id]: id }))}
                projects={overview.projects} stamp={threadStamp} notify={notify} openBranch={openThreadBranch}
                askAbout={askFromThread} openOriginal={readFullThread} track={track} />}
              {tab === 'coord' &&
                (coord ? (
                  <CoordinateView scanNotice={coordFailed ? <>{scanNotice}<div className="read-retry" role="status">
                    Thread status may be out of date. <button className="link-quiet" onClick={()=>loadCoord(project.id)}>Retry</button>
                  </div></> : scanNotice}
                    sources={overview.sources}
                    exploreWorkflow={() => setSampleOpen('workflow')}
                    openFeatures={()=>{setPlanSetup('roadmap');setTab('plan');}}
                    openMergeOrder={()=>{setPlanSetup('merge');setTab('plan');}}
                    startInLoop={loopTarget === project.id}
                    guidedSetup={guidedTarget===project.id ? ()=>requestSetup('') : undefined}
                    openProjectLoop={id => { setLoopTarget(id); void selectProject(id, 'coord'); }}
                    project={project}
                    coord={coord}
                    setCoord={next => {
                      if (pidRef.current !== project.id) return;
                      coordRead.current++;
                      setCoordFailed(false);
                      setCoord(next);
                    }}
                    work={work}
                    notify={notify}
                    openBranch={setDrawer}
                    openFeature={setFeature}
                    reviewReply={async (id, text, expected) => {
                      const pid = project.id;
                      const reply = await api.reviewLoopReply(id,{project:pid,thread:id,...expected});
                      if (pidRef.current !== pid) return;
                      if (reply.thread !== id || reply.text !== text) throw new Error('The suggestion changed. Reopen the run review.');
                      if (!threadDrafts.fromLoop(id,reply.text,reply.guard)) notify('Kept your existing draft.');
                      readFullThread(id);
                    }}
                    prepareHandoff={async (source,destination,revision,head) => {
                      const pid = project.id;
                      const packet = await api.reviewLoopReply(destination,{kind:'handoff',project:pid,source,destination,revision,head});
                      if (pidRef.current !== pid) return;
                      if (packet.thread !== destination) throw new Error('The enrolled recipient changed.');
                      if (!threadDrafts.fromLoop(destination,packet.text,packet.guard)) notify('Kept your existing draft. Clear it to prepare this handoff.');
                      readFullThread(destination);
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
                    openThread={readFullThread}
                  />
                ) : (
                  <div className="empty" role="status">{coordFailed ? <>Couldn’t read thread status. <button className="btn small" onClick={()=>{setCoordFailed(false);loadCoord(project.id);}}>Retry threads</button></> : <><GuideBot working /> Reading where each thread stands…</>}</div>
                ))}
              {tab === 'inbox' && <>
                {followFailed && <div className="read-retry" role="status">
                  <span>{follow ? 'Inbox couldn’t refresh. Showing the last saved messages.' : 'Couldn’t load Inbox sources.'}</span>
                  <button className="btn small" onClick={() => loadFollow(project.id)}>Retry</button>
                </div>}
                {(!followFailed || follow) && <InboxView openPlan={()=>{setPlanSetup('roadmap');setTab('plan');}}
                  initialMessage={inboxFocus?.project===project.id ? inboxFocus.message : undefined}
                  initialSource={inboxFocus?.project===project.id ? inboxFocus.id : undefined}
                  project={project} view={follow} setView={v=>publishFollow(project.id,v)} notify={notify} />}
              </>}
              {tab === 'plan' && (changingBase?<div className="empty" role="status"><Spinner /> Updating branch comparisons…</div>:<PlanView setupTracker={trackerTarget?.project === project.id ? trackerTarget.id : undefined} openThread={readFullThread} askLanding={context=>{askAbout(); setLandingBrief({project:project.id,context});}} key={JSON.stringify([project.id, project.baseBranch])} project={project} work={work} savePlan={savePlan} setWork={(next) => void receiveRefreshedWork(comparison, next).catch(e => notify(e.message))} openFeature={setFeature} openBranch={setDrawer} track={track} explore={() => setSampleOpen('home')} mode={planSetup} setMode={setPlanSetup} failed={workFailed} retry={()=>{setWorkFailed(false);if(comparison)readWork(comparison);}} />)}
              {changingBase && (tab === 'work' || tab === 'health') && <div className="empty" role="status"><Spinner /> Updating branch comparisons…</div>}
              {tab === 'work' && !changingBase && <WorkView key={project.id} v={view} open={setDrawer} track={track} notify={notify}
                plan={()=>{setPlanSetup('merge');setTab('plan');}} health={()=>setTab('health')} />}
              {tab === 'health' && !changingBase && <HealthView initialSource={healthSource?.project===project.id?healthSource.address:undefined} openThread={readFullThread} sources={overview.sources} key={comparison?.healthKey} project={project} health={health} failed={healthFailed} reload={reloadHealth} v={view} open={setDrawer} notify={notify} />}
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
            </ProjectWidgetScope>
            </ViewSectionContext.Provider>
          </>
        ) : (
          <>
            {folderAccess}
            <div className="loading">
              {overview.projects.length ? (
                projectFailed===projectId ? <div role="alert">Couldn’t open this project. <button className="btn small" onClick={()=>void selectProject(projectId)}>Retry project</button></div>:<Spinner />
              ) : (
                <div style={{ textAlign: 'center' }}>
                  {scanNotice || <>No project folders found in the last {overview.windowDays} days.</>}
                  <br />
                  <button className="btn" onClick={() => setEditor({})}>New project</button>
                  {!scanNotice && <button className="btn ghost" onClick={() => setSettingsOpen('sources')}>Review sources</button>}
                </div>
              )}
            </div>
          </>
        )}
      </main>

      {sampleOpen && <Suspense fallback={null}><SampleWorkspace initialStep={sampleOpen} close={() => setSampleOpen(undefined)} finish={(target) => {
        if (target === 'map') { setEditor({}); return; }
        const current = !homeOpen && !toolsOpen ? project?.id : undefined;
        const selected = current ?? (overview.projects.length === 1 ? overview.projects[0].id : undefined);
        if (selected) void openProjectFor(selected, target);
        else if (overview.projects.length) setPicker(target);
        else { setupAfterMapping.current = target; setEditor({}); }
      }} /></Suspense>}

      {feature && project && work && !homeOpen && !toolsOpen && (
        <FeatureDrawer covered={!!(drawer || thread)} key={JSON.stringify([project.id, project.baseBranch, feature])} project={project} work={work} id={feature} close={() => setFeature(undefined)} savePlan={savePlan} openBranch={setDrawer} notify={notify} refreshWork={async (source) => {
          const next = await api.work(project.id, source, work.trackers.find(t=>t.id===source)?.connectionVersion);
          await receiveRefreshedWork(comparison, next);
          return next;
        }} />
      )}
      {drawer && project && view && !homeOpen && !toolsOpen && (
        <BranchDrawer project={project} branch={drawer} returnLabel={feature ? 'feature' : tab === 'chats' ? 'thread' : undefined} covered={!!thread} close={() => setDrawer(undefined)} askAbout={askAbout} track={track} openThread={readFullThread} openBranch={setDrawer} notify={notify} />
      )}
      {thread && (
        <ThreadDrawer
          requests={homeError ? undefined : home?.needs}
          coordinator={coordFailed ? undefined : coord}
          projectSnapshot={changingBase ? undefined : project}
          fullChat={typeof reader === 'object'}
          returnLabel={drawer ? 'branch' : homeOpen ? 'Home' : toolsOpen ? 'Connected tools' : allTabs.find(t => t.id === tab)?.label}
          projects={overview.projects}
          id={thread}
          stamp={threadStamp}
          close={() => setThread(undefined)}
          notify={notify}
          openThread={typeof reader === 'object' ? chat => setReader({chat}) : setThread}
          openBranch={openThreadBranch}
          askAbout={askFromThread}
        />
      )}
      {thread && inspecting && project && inspecting.project === project.id && project.id === projectId && (
        <BranchDrawer project={project} branch={inspecting.name} returnLabel="thread"
          close={() => inspectBranch(undefined)} askAbout={askAbout} track={track} notify={notify}
          openThread={id => { if (id === thread) inspectBranch(undefined); else readFullThread(id); }}
          openBranch={name => inspectBranch({project:project.id, name})}/>
      )}
      {notesOpen && project && <NotesView key={project.id} project={project} initial={notesOpen} close={() => setNotesOpen(undefined)} />}
      {editor && <ProjectEditor overview={overview} start={editor} close={() => { setupAfterMapping.current = undefined; setEditor(undefined); }} saved={projectsSaved} />}
      {addTo && <AddThreads project={addTo} close={() => setAddTo(undefined)} saved={(added, total) => {
        setAddTo(undefined);
        offerSetup('');
        setNeedsOnly(false);
        setMembershipRevision(n => n + 1);
        void load();
        void selectProject(addTo.id, 'chats');
        notify(added === total ? 'Added ' + added + (added === 1 ? ' thread to ' : ' threads to ') + addTo.name
          : 'Saved your selection. ' + added + ' of ' + total + ' were available after the scan.');
      }}/>}
      {awayOpen && <AwayDialog state={away} projects={overview.projects} close={()=>setAwayOpen(false)}/>}
      {settingsOpen && (
        <SettingsModal focusSources={settingsOpen==='sources'} focusAgent={settingsOpen==='agent'}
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
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
    </MergePlanContext.Provider>
    </RepositoryContext.Provider>
    </ReviewProviderContext.Provider>
  );
}
