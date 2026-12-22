// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ConnectedFilter, Proposal } from '../../src/core/widget-sources/connected-plan';
import type { ToolFilter, ToolProposal } from '../../src/core/widget-sources/tool-plan';
import type { ProjectWidgetPage, WidgetPosition } from '../../src/core/widgets/placement';
import type { GitLabSource } from '../../src/core/widget-sources/gitlab-intent';
import type { BriefRequest, BriefView } from '../../src/server/activity-brief';
import type { BranchNote, ComparisonTarget } from '../../src/server/thread-suggestions';
import type { LoopTarget } from './threadLoop';
import type { ConflictPair, ConflictFile, FileExplanation } from '../../src/core/record/conflict-review';
import type { ReviewContext, ReviewProvider, MergeAdvice } from '../../src/core/record/merge-review';
import type { ReviewProblem } from '../../src/server/branch-review';
import type { Appearance } from '../../src/core/appearance-options';
import type { PeerReview, Reviewer } from '../../src/core/coord/types';
import type { ReplyEditor } from '../../src/core/coord/reply-edits';
import type { PublishedCheck } from '../../src/core/loops/check-receipts';
import type { LoopProviderCapability, LoopProvider } from '../../src/core/loops/providers';
import type { PilotRehearsal } from '../../src/core/loops/pilot-rehearsal';
import type { loopReport } from '../../src/core/loops/summary';
import type { LoopDraft, LoopView, LoopDraftGuard, LoopReference } from '../../src/core/loops/preview';
import type { LoopPowerStatus } from '../../src/server/loop-power';
import type { Branch, BranchState, FolderAccessIssue, FolderInfo, Project, ProjectSummary, Session, Signal, SourceHealth, Worktree, WorktreeStatus } from '../../src/core/types';
import type { ProjectDef, Settings } from '../../src/core/settings';
import type { MemoryUsage, TidyReport } from '../../src/core/hygiene';
import type { SpaceView, SpaceReceipt, SpaceSelection } from '../../src/core/thread-space';
import type { ModelCatalog, ModelOption, ToolModels } from '../../src/core/models';
import type { MetricInfo, Series, WidgetData, WidgetResult, WidgetSpec } from '../../src/core/widgets/types';
import type { WidgetHost, WidgetInventory, WidgetToolRef } from '../../src/core/widget-sources/providers';
import type { TaskSample } from '../../src/core/widget-sources/types';
import type { FeatureView, Lane, MergeItem, Pace, PlanFile, TicketView, Velocity, WorkView } from '../../src/core/work';
import type { Progress, ProgressPoint } from '../../src/core/work/progress';
import type { BaseHealth, CiStatus } from '../../src/core/health';
import type { BranchCi } from '../../src/core/health/branches';
import type { CleanupItem, CleanupView } from '../../src/core/cleanup';
import type { TrackerConfig, TrackerStatus } from '../../src/core/work/trackers';
import type { TrackerCreateOptions, TrackerCreateSelection, TrackerScopePreview, TrackerSetupOptions, TrackerTicketCreateInput } from '../../src/core/work/trackers/action-types';
import type { IssueActivity } from '../../src/core/work/issue-journal';
import type { TicketMcpStatus } from '../../src/core/work/vendor-mcp';
import type { TmuxView } from '../../src/core/tmux';
import type { CoordEvent, CoordSettings, CoordView, Decision, Draft, InboxItem, Phase, ThreadDetail, ThreadMessage, ThreadView, ThreadReviewView } from '../../src/core/coord/types';
import type { ReadCatalog, ReadPreview, FollowItem, FollowSource, FollowView, FoundTool, McpServer, McpStatus, SourceStatus } from '../../src/core/follow/types';
import type { HomeBranch, HomeEvent, HomeItem, HomeLayout, HomeProject, HomeSection, HomeSource, HomeView, SectionType } from '../../src/core/home';
import type { ConnectedTool, ToolsView, ToolUse } from '../../src/core/tools';
import type { RecordCall, RecordMessage, RecordNote, RecordOverlap, RecordPacket } from '../../src/core/record/schema';
import type { PipelineReview } from '../../src/core/record/pipeline';

import type { McpInSession, ThreadContextView } from '../../src/core/sources/threadContext';
type ProjectLoopResponse = LoopView & ReturnType<typeof loopReport> & {
  upcoming?:{title:string;priority?:string;thread:string;key:string}[];
  decisionKeys:string[];
  scratchCheck: boolean;
  power: LoopPowerStatus;
  manualScans: boolean;
};

export type { McpInSession, ThreadContextView };
export type { Branch, BranchState, FolderInfo, Project, ProjectDef, ProjectSummary, Session, Signal, SourceHealth, Worktree, Settings };
export type { FeatureView, Lane, MergeItem, Pace, PlanFile, Progress, ProgressPoint, TicketView, Velocity, WorkView, BaseHealth, CiStatus, TrackerConfig, TrackerStatus };
export type { TrackerCreateOptions, TrackerCreateSelection, TrackerScopePreview, TrackerSetupOptions, TrackerTicketCreateInput, IssueActivity, TicketMcpStatus };
export type { CoordEvent, CoordSettings, CoordView, Decision, Draft, InboxItem, Phase, ThreadDetail, ThreadMessage, ThreadView };
export type { ThreadReviewView };
export type { TmuxPane, TmuxView } from '../../src/core/tmux';
export type { CleanupItem, CleanupView, BranchCi };
export type { FollowItem, FollowSource, FollowView, FoundTool, McpServer, McpStatus, SourceStatus, HomeItem, HomeProject, HomeView };
export type { HomeBranch, HomeEvent, HomeLayout, HomeSection, HomeSource, SectionType, ConnectedTool, ToolsView, ToolUse };
export type { RecordCall, RecordMessage, RecordNote, RecordOverlap, RecordPacket };

/** The commands that connect an agent to Nethos, and the agents that have called it. */
export interface AgentDoor {
  bin: string;
  exists: boolean;
  claude: string;
  codex: string;
  manager: string;
  seen: RecordCall[];
}

/** The server hands out a per-launch token in the URL hash; keep it for the tab's lifetime. */
function readToken(): string {
  const m = location.hash.match(/token=([^&]+)/);
  if (m) {
    try {
      sessionStorage.setItem('nethos-token', m[1]);
    } catch {
      /* storage blocked */
    }
    history.replaceState(null, '', location.pathname);
    return m[1];
  }
  try {
    return sessionStorage.getItem('nethos-token') ?? '';
  } catch {
    return '';
  }
}

export const TOKEN = readToken();
// Per document, including duplicated tabs. Reloading starts a different editor.
let editWindow: string | undefined;
const replyWindow = () => editWindow ??= crypto.randomUUID();
export const replyEditor = (key: string): ReplyEditor => ({key,window:replyWindow()});
const pendingEdits = new Map<string,Promise<unknown>>();
function editReply(thread:string, action:'claim'|'release', key:string) {
  // A quick close/reopen must deliver release and re-acquisition in order.
  const request = (pendingEdits.get(thread) ?? Promise.resolve()).catch(()=>{}).then(()=>
    call<{ok:boolean}>('/api/thread/reply-edit',{method:'POST',body:JSON.stringify({thread,action,editor:replyEditor(key)})}));
  pendingEdits.set(thread,request);
  const clean = () => { if (pendingEdits.get(thread) === request) pendingEdits.delete(thread); };
  request.then(clean,clean);
  return request;
}

export class BranchReviewError extends Error {
  constructor(message:string, readonly review:ReviewProblem) { super(message); }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const read = !init.method && /^\/api\/(overview|home|project|work|coord|landing|follow|health|branch-ci)(?:\?|$)/.exec(path);
  const timeout = read && (read[1] === 'health' || read[1] === 'branch-ci') ? 120_000
    : /[?&]tracker=(github|gitlab)(&|$)/.test(path) ? 90_000 : 30_000;
  const res = await fetch(path, {
    ...(read ? {signal:AbortSignal.timeout(timeout)} : {}),
    ...init,
    headers: { 'content-type': 'application/json', 'x-nethos-token': TOKEN, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && body.review?.diagnostic) throw new BranchReviewError(body.error,body.review);
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body as T;
}

export interface ToolInfo {
  id: string;
  label: string;
  color: string;
}

export interface Overview {
  generatedAt: number;
  durationMs: number;
  windowDays: number;
  sources: SourceHealth[];
  accessIssues?: FolderAccessIssue[];
  tools: ToolInfo[];
  projects: ProjectSummary[];
  /** Folders the tools work in, for mapping projects. */
  folders: FolderInfo[];
  myProjects: ProjectDef[];
  unassigned: Session[];
  unassignedCount?: number;
  dataDir: string;
}

export type { TidyReport, ModelCatalog, ModelOption, ToolModels, MetricInfo, Series, WidgetData, WidgetResult, WidgetSpec };
/** Saved widgets with their data, and what a widget can be made of. */
export interface WidgetsView {
  placement?: Record<string, ProjectWidgetPage>;
  widgets: WidgetResult[];
  removed: { id: string; title: string; token: string; at: number; metric?: string }[];
  metrics: MetricInfo[];
  /** Minutes a widget may refresh at on its own; 0 is only when you ask. */
  refresh: number[];
}
/** How much Nethos's memory holds, by kind, with each kind's rule. */
export type MemoryView = MemoryUsage & { auto: boolean };

export interface ProjectData {
  project: Project;
  sessions: Session[];
  generatedAt: number;
}

export interface CommitLine {
  sha: string;
  at: number;
  author: string;
  subject: string;
}

export interface BranchDetail {
  baseHead?: string;
  branch: Branch;
  baseBranch: string;
  commits: CommitLine[];
  diff?: { files: number; insertions: number; deletions: number; top: string[] };
  worktrees: (Worktree & { status?: WorktreeStatus; files: string[] })[];
  sessions: Session[];
  signals: Signal[];
}

export interface ProviderInfo {
  signIn?: boolean;
  defaults?: { model?: string; effort?: string };
  acrossDeep?: { ok: boolean; detail?: string };
  threadAsk?: { ok: boolean; detail?: string };
  id: string;
  label: string;
  description: string;
  ok: boolean;
  detail: string;
}

export type AgentEvent =
  | { type: 'thread-source'; source: import('../../src/core/agent/home-answer').HomeThreadSource }
  | { type: 'provider'; id: string }
  | { type: 'text'; text: string }
  | { type: 'status'; text: string }
  | { type: 'done'; usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number } }
  | { type: 'error'; message: string }
  | { type: 'note-proposal'; revision:string }
  | { type: 'saved'; path: string };

export type { Appearance } from '../../src/core/appearance-options';

const trackerWorkspace = <T,>(project: string, action: string, body: object) =>
  call<T>(`/api/tracker/workspace/${action}?project=${encodeURIComponent(project)}`, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  runSummaries: (project:string) =>
    call<import('../../src/core/loops/thread-status').RunSummary[]>('/api/loop-runs?'+new URLSearchParams({project}),{signal:AbortSignal.timeout(10_000)}),
  threadLoop: (project:string,thread:string) =>
    call<import('../../src/core/loops/thread-status').ThreadLoopStatus>('/api/loop-runs?'+new URLSearchParams({project,thread}),{signal:AbortSignal.timeout(10_000)}),
  runLoops: (action?: import('../../src/core/loops/run-types').RunAction) =>
    call<import('../../src/core/loops/run-types').RunView>('/api/loop-runs', action ? { method: 'POST', body: JSON.stringify(action) } : {}),
  away: (request?: import('../../src/server/away').AwayRequest) =>
    call<import('../../src/server/away').AwayView>('/api/away', request ? {method:'POST',body:JSON.stringify(request)} : {}),
  integration: (request: import('../../src/core/integration/desk').Request) =>
    call<import('../../src/core/integration/desk').DeskView>('/api/integration',{method:'POST',body:JSON.stringify(request)}),
  notifications: (action?: import('../../src/core/notifications').NoticeAction) =>
    call<import('../../src/core/notifications').NoticeList>('/api/notifications', action ? {method:'POST',body:JSON.stringify(action)} : undefined),
  modelUsage: (month?: string) =>
    call<import('../../src/core/agent/usage').ModelUsageView>('/api/model-usage' + (month ? '?month='+encodeURIComponent(month) : '')),
  clearModelUsage: (month: string) =>
    call<import('../../src/core/agent/usage').ModelUsageView>('/api/model-usage', {method:'POST',body:JSON.stringify({action:'clear',month})}),
  accountUsage: (provider: import('../../src/core/account-usage').UsageProvider, refresh = false) =>
    call<import('../../src/core/account-usage').AccountUsage>(`/api/account-usage?provider=${provider}&refresh=${refresh ? '1' : '0'}`),
  overview: () => call<Overview>('/api/overview'),
  project: (id: string) => call<ProjectData>(`/api/project?id=${encodeURIComponent(id)}`),
  refresh: () => call<{ generatedAt: number; durationMs: number }>('/api/refresh', { method: 'POST' }),
  folderAccess: () => call<{ platform: string; canChooseFolder: boolean; canOpenSettings: boolean }>('/api/folder-access'),
  chooseAccessFolder: () => call<{ ok: true; canceled: boolean; path?: string }>('/api/folder-access/choose', { method: 'POST' }),
  openFolderAccessSettings: () => call<{ ok: true }>('/api/folder-access/settings', { method: 'POST' }),
  branch: (project: string, branch: string) =>
    call<BranchDetail>(`/api/branch?project=${encodeURIComponent(project)}&branch=${encodeURIComponent(branch)}`),
  session: (id: string) => call<{ excerpt: string }>(`/api/session?id=${encodeURIComponent(id)}`),
  digest: (project: string, branch?: string) =>
    call<{ text: string; approxTokens: number }>(`/api/digest?project=${encodeURIComponent(project)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`),
  guide: (action?: import('../../src/core/desktop-guide').GuideAction) =>
    call<import('../../src/core/desktop-guide').GuidePrefs & {welcome: boolean; provider: string}>('/api/guide', action ? { method:'POST', body:JSON.stringify({action}) } : undefined),
  guideAnswer: (body: import('../../src/core/desktop-guide').GuideScreen & { question:string; article?:import('../../src/core/guide-topics').GuideTopic; route:import('../../src/core/desktop-guide').GuideRoute }, signal: AbortSignal) =>
    call<{ answer?:string; destination?:import('../../src/core/guide-topics').GuideTopic; brief?:string; sources:import('../../src/core/guide-topics').GuideTopic[] }>('/api/guide/ask',{method:'POST',body:JSON.stringify(body),signal}),
  providers: () => call<{ providers: ProviderInfo[]; selected: string }>('/api/providers'),
  providerSignIn: (id: string) => call<{ command: string; opened: boolean }>('/api/providers/sign-in', { method: 'POST', body: JSON.stringify({ id }) }),
  settings: () => call<{ settings: Settings; hasApiKey: boolean; dataDir: string }>('/api/settings'),
  projectLinks: (project: string, search?: string, thread?: string, page = 0) => call<import('../../src/core/project-links').LinkView>(`/api/project/thread-links?${new URLSearchParams({ project, ...(search === undefined ? {} : { search }), ...(thread ? { thread } : {}), ...(page ? { page: String(page) } : {}) })}`),
  changeLink: (edit: import('../../src/core/project-links').LinkChange) => call<import('../../src/core/project-links').LinkView>('/api/project/thread-links', { method: 'PUT', body: JSON.stringify(edit) }),
  threadChoices: (project: string, search: string, limit: number, filter: string) =>
    call<import('../../src/core/project-members').ThreadChoices>('/api/project/add-threads?' + new URLSearchParams({project, search, limit: String(limit), filter})),
  addThreads: (change: import('../../src/core/project-members').AddProjectThreads) =>
    call<{ added: number }>('/api/project/add-threads', { method: 'PUT', body: JSON.stringify(change) }),
  previewProject: (id: string, projects: ProjectDef[]) => call<{ threads: number; tools: Record<string, number>; primary: string | null; moves: { folder: string; from: string }[]; incomplete: string[] }>('/api/projects/preview', { method: 'POST', body: JSON.stringify({ id, projects }) }),
  saveProjects: (projects: ProjectDef[], expected?: ProjectDef[]) => call<{ projects: ProjectSummary[]; myProjects: ProjectDef[] }>('/api/projects', { method: 'PUT', body: JSON.stringify({ projects, expected }) }),
  setBaseBranch: (project: string, baseBranch: string | null, expected: string | null, scope: 'project' | 'session', expectedSession: string | null) =>
    call<{ baseBranch: string; baseBranchOverride?: string; sessionBaseBranch?: string }>('/api/project/base-branch', {
      method: 'PUT', body: JSON.stringify({ project, baseBranch, expected, scope, expectedSession }),
    }),
  saveSettings: (settings: Settings, expected?: Settings) => call<{ settings: Settings }>('/api/settings', {
    method: 'PUT', body: JSON.stringify(expected ? { settings, expected } : settings),
  }),
  saveApiKey: (key: string) => call<{ ok: boolean }>('/api/apikey', { method: 'POST', body: JSON.stringify({ key }) }),
  memory: (project: string) => call<{ text: string; revision: string; path: string }>(`/api/memory?project=${encodeURIComponent(project)}`),
  saveMemory: (project: string, text: string, revision?:string) =>
    call<{ path: string; text:string; revision:string }>(`/api/memory?project=${encodeURIComponent(project)}`, { method: 'PUT', body: JSON.stringify({ text, revision }) }),
  sharedContext: (project:string, edit?:import('../../src/core/shared-context').SharedAction & {revision:string}) =>
    call<import('../../src/core/shared-context').SharedView>(`/api/memory/shared?project=${encodeURIComponent(project)}`, { signal:AbortSignal.timeout(15_000), ...(edit ? {method:'POST',body:JSON.stringify(edit)} : {}) }),
  memoryReview: (project:string, edit?:import('../../src/core/memory-review').ReviewAction, refresh = false) =>
    call<import('../../src/core/memory-review').MemoryReview>(`/api/memory/review?project=${encodeURIComponent(project)}${refresh ? '&refresh=1' : ''}`, edit ? {method:'POST',body:JSON.stringify(edit)} : undefined),
  journal: (projectId: string, question: string, answer: string, provider: string) =>
    call<{ path: string }>('/api/journal', { method: 'POST', body: JSON.stringify({ projectId, question, answer, provider }) }),
  work: (project: string, force: boolean | string = false, version?:number) => call<WorkView>(`/api/work?project=${encodeURIComponent(project)}${version===undefined ? '' : '&connectionVersion='+version}${typeof force === 'string' ? `&tracker=${encodeURIComponent(force)}` : force ? '&force=1' : ''}`),
  saveTracker: (project: string, id: string, config: Partial<TrackerConfig>) =>
    call<WorkView>(`/api/tracker?project=${encodeURIComponent(project)}`, { method: 'PUT', body: JSON.stringify({ id, config }) }),
  saveTrackerToken: (project: string, id: string, token: string) =>
    call<WorkView>(`/api/tracker/token?project=${encodeURIComponent(project)}`, { method: 'POST', body: JSON.stringify({ id, token }) }),
  testTracker: (project: string, id: string) =>
    call<{ ok: boolean; message: string }>(`/api/tracker/test?project=${encodeURIComponent(project)}`, { method: 'POST', body: JSON.stringify({ id }) }),
  previewTracker: (project: string, id: string, config: Partial<TrackerConfig>, token?: string) =>
    trackerWorkspace<TrackerScopePreview>(project, 'preview', { id, config, token }),
  discoverTracker: (project: string, id: string, config: Partial<TrackerConfig>, token?: string, browse = false) =>
    trackerWorkspace<TrackerSetupOptions>(project, 'discover', { id, config, token, browse }),
  applyTracker: (project: string, id: string, config: Partial<TrackerConfig>, token?: string) =>
    trackerWorkspace<WorkView>(project, 'apply', { id, config, token }),
  trackerCreateOptions: (project: string, id: string, selection: TrackerCreateSelection = {}) =>
    trackerWorkspace<TrackerCreateOptions>(project, 'options', { id, selection }),
  trackerActivity: (project: string) => call<IssueActivity[]>(`/api/tracker/workspace/activity?project=${encodeURIComponent(project)}`),
  jiraProgress: (project:string, thread:string, request:import('../../src/core/work/jira-progress-types').JiraProgressRequest) =>
    trackerWorkspace<import('../../src/core/work/jira-progress-types').JiraProgressView>(project, 'jira-progress', {thread, request}),
  jiraIssueDetail: (project: string, key: string, url: string) =>
    trackerWorkspace<import('../../src/core/work/trackers/jira-detail').JiraIssueDetail>(project, 'jira-issue', { key, url }),
  trackerCreate: (project: string, id: string, requestId: string, input: TrackerTicketCreateInput, featureId?: string, transport: 'api' | 'mcp' = 'api') =>
    trackerWorkspace<IssueActivity>(project, 'create', { id, requestId, input, featureId, transport }),
  trackerVerify: (project: string, requestId: string) => trackerWorkspace<IssueActivity>(project, 'verify', { requestId }),
  trackerMcp: (project: string, id: string, token?: string, save = false, useTrackerToken = false) =>
    trackerWorkspace<TicketMcpStatus>(project, 'mcp', { id, token, save, useTrackerToken }),
  savePlan: (project: string, plan: PlanFile) =>
    call<WorkView>(`/api/plan?project=${encodeURIComponent(project)}`, { method: 'PUT', body: JSON.stringify({ plan }) }),
  preferRepository: (projectId:string,branch:string,address:string,source:string) =>
    call<{ok:true}>('/api/health/source',{method:'POST',body:JSON.stringify({action:'prefer',projectId,branch,address,source})}),
  inspectRepository: (projectId:string,branch:string,activation?:import('../../src/core/health/discovery').Activation,refresh=false,onEntry=false) =>
    call<{result?:import('../../src/core/health/discovery').RepositoryCheck}>('/api/health/source',{method:'POST',
      body:JSON.stringify({action:activation?'connect':'inspect',projectId,branch,refresh,onEntry,
        address:activation?.address,source:activation?.id,onOpen:activation?.onOpen})}),
  refreshRepositoryOnOpen: (projectId:string,branch:string,address:string,source:string,enabled:boolean) =>
    call<{ok:boolean}>('/api/health/source',{method:'POST',body:JSON.stringify({action:'onOpen',projectId,branch,address,source,enabled})}),
  repositoryStatus: (projectId:string,branch:string,address:string) =>
    call<CiStatus & {sourceVersion:number}>('/api/health/source',{method:'POST',body:JSON.stringify({action:'status',projectId,branch,address})}),
  connectGitLab: (projectId:string,branch:string,t:CiStatus['target'],source:string,host:string,sourceVersion:number,
    action:'requests'|'issues'|'project') =>
    call<{ discovery?:import('../../src/core/landing/requests').Discovery; sourceId:string; sourceVersion:number }>(
      '/api/health/source',{ method:'POST', body:JSON.stringify({ action, projectId, branch, source, host,
        sourceVersion, domain:t.host, repo:t.project, provider:t.provider, remote:t.remote }) }),
  healthSources: (projectId:string,branch:string,host:'claude'|'codex',refresh=false) =>
    call<import('../../src/core/health/routes').Directory>('/api/health/source',{method:'POST',body:JSON.stringify({action:'list',projectId,branch,host,refresh})}),
  checkBranchSource: (projectId:string,branch:string,t:CiStatus['target'],source:string,name:string,sha:string) =>
    call<import('../../src/core/health/routes').HealthPreview>('/api/health/source',{method:'POST',
      body:JSON.stringify({action:'branch',projectId,branch,source,name,sha,domain:t.host,repo:t.project,provider:t.provider,remote:t.remote})}),
  chooseHealthSource: (projectId:string,branch:string,t:CiStatus['target'],source:string,host?:string,preview=false) =>
    call<{ok:true; preview?: import('../../src/core/health/routes').HealthPreview}>('/api/health/source',{method:'POST',body:JSON.stringify({action:preview?'preview':'choose',projectId,branch,source,host,domain:t.host,repo:t.project,provider:t.provider,remote:t.remote})}),
  health: (project: string, force = false) => call<BaseHealth>(`/api/health?project=${encodeURIComponent(project)}${force ? '&force=1' : ''}`),
  landing: (project:string, action?:import('../../src/core/landing/store').LandingAction) =>
    call<import('../../src/core/landing/store').LandingView>(`/api/landing?project=${encodeURIComponent(project)}`,action ? {method:'POST',body:JSON.stringify(action)} : undefined),
  branchCi: (project: string) => call<BranchCi[]>(`/api/branch-ci?project=${encodeURIComponent(project)}`),
  refreshPipeline: (project: string, {branch,head,base,baseHead}:RecordPacket) =>
    call<PipelineReview & {project:string;at:number} & Pick<RecordPacket,'branch'|'head'|'base'|'baseHead'>>(
      '/api/branch-ci?' + new URLSearchParams({project,branch,head:head ?? '',base,baseHead:baseHead ?? ''})),
  saveCiToken: (projectId:string, host: string, repo:string, provider:string, token: string) => call<{ ok: boolean }>('/api/citoken', { method: 'POST', body: JSON.stringify({ projectId, host, repo, provider, token }) }),
  trackThread: (change: import('../../src/core/types').ThreadTrackingChange) =>
    call<{ ok: boolean }>('/api/thread/tracking', { method: 'PUT', body: JSON.stringify(change) }),
  track: (project: string, change: { sessions?: string[]; branches?: string[]; closed: boolean }) =>
    call<{ ok: boolean }>('/api/track', { method: 'POST', body: JSON.stringify({ project, ...change }) }),
  open: (path: string, app: 'finder' | 'reveal' | 'cursor' | 'terminal') =>
    call<{ ok: boolean }>('/api/open', { method: 'POST', body: JSON.stringify({ path, app }) }),
  cleanup: (project: string, force = false, branch?: string) => call<CleanupView>(`/api/cleanup?project=${encodeURIComponent(project)}${force ? '&force=1' : ''}${branch ? '&branch='+encodeURIComponent(branch) : ''}`),
  memoryUsage: () => call<MemoryView>('/api/memory/usage'),
  memoryTidy: () => call<MemoryView & { report: TidyReport }>('/api/memory/tidy', { method: 'POST' }),
  threadSpace: (project: string, thread?: string, signal?: AbortSignal) =>
    call<SpaceView>('/api/thread/space?' + new URLSearchParams({project, ...(thread ? {thread} : {})}), {signal}),
  clearThreadSpace: (selection: SpaceSelection) =>
    call<SpaceReceipt>('/api/thread/space', {method: 'POST', body: JSON.stringify(selection)}),
  editReply,
  activityBrief: (input: BriefRequest, signal: AbortSignal) =>
    call<BriefView>('/api/activity-brief', {method:'POST',body:JSON.stringify(input),signal}),
  threadSummary: (input: { project: string; thread: string; updatedAt: number; provider: string; model: string }, signal: AbortSignal) =>
    call<{ line: string }>('/api/thread/summary', { method: 'POST', body: JSON.stringify(input), signal }),
  thread: (id: string) => call<ThreadDetail>(`/api/thread?id=${encodeURIComponent(id)}`,{headers:{'x-nethos-window':replyWindow()}}),
  compareQuestions: (project:string, targets:ComparisonTarget[], choice:string, signal:AbortSignal) =>
    call<{notes:BranchNote[]}>('/api/thread/suggest', {method:'POST',signal,
      body:JSON.stringify({action:'compare',project,choice,targets})}),
  suggestLoopGoal: (project:string, target:LoopTarget, signal?:AbortSignal) =>
    call<{goal:string}>('/api/thread/suggest', {method:'POST',signal,
      body:JSON.stringify({action:'goal',project,thread:target.thread,branch:target.branch,
        identity:target.identity,updatedAt:target.updatedAt,choice:target.suggestionProvider?.id})}),
  threadAvailability: (id:string) => call<{version:string}>(`/api/thread/availability?id=${encodeURIComponent(id)}`,{signal:AbortSignal.timeout(15_000)}),
  widgets: (place?: string) => call<WidgetsView>(`/api/widgets${place ? `?place=${encodeURIComponent(place)}` : ''}`),
  widgetTools: (place: string, provider: WidgetHost, signal?: AbortSignal, refresh = false) =>
    call<WidgetInventory>('/api/widgets/tools', { method: 'POST', body: JSON.stringify({ place, provider, refresh: refresh || undefined }), signal }),
  widgetSample: (place: string, tool: WidgetToolRef, args: Record<string, unknown>, signal?: AbortSignal) =>
    call<TaskSample>('/api/widgets/sample', { method: 'POST', body: JSON.stringify({ place, tool, args }), signal }),
  widgetSnapshotSample: (place: string, payload: unknown, signal?: AbortSignal) =>
    call<TaskSample>('/api/widgets/snapshot-fields', { method: 'POST', body: JSON.stringify({ place, payload }), signal }),
  widgetSnapshotPreview: (spec: Partial<WidgetSpec>, payload: unknown, signal?: AbortSignal) =>
    call<WidgetResult>('/api/widgets/snapshot-preview', { method: 'POST', body: JSON.stringify({ spec, payload }), signal }),
  widgetStudio: (request:import('../../src/core/widgets/studio').StudioRequest,signal?:AbortSignal) =>
    call<import('../../src/core/widgets/studio').StudioView>('/api/widgets/studio',{method:'POST',body:JSON.stringify(request),signal}),
  startDesign: (request: import('../../src/core/widgets/drafts').DesignRequest) =>
    call<import('../../src/core/widgets/drafts').DesignJob>('/api/widgets/start-design',{method:'POST',body:JSON.stringify(request)}),
  design: (id:string,action:'watch'|'seen'|'background'|'discard') =>
    call<import('../../src/core/widgets/drafts').DesignJob>('/api/widgets/design',{method:'POST',body:JSON.stringify({id,action})}),
  widgetDraft: (ask: string, place?: string, previous?: WidgetSpec, signal?: AbortSignal) =>
    call<{ result: WidgetResult; how: 'model' | 'words'; provider?: string; model?: string }>('/api/widgets/draft', {
      method: 'POST', body: JSON.stringify({ ask, place, previous }), signal,
    }),
  widgetPreview: (spec: Partial<WidgetSpec>, signal?: AbortSignal) => call<WidgetResult>('/api/widgets/preview', { method: 'POST', body: JSON.stringify({ spec }), signal }),
  widgetPlanTools:(place:string,ask:string,choice:WidgetSpec['designer'],signal:AbortSignal,refresh=false,existing?:ToolFilter)=>
    call<ToolProposal>('/api/widgets/plan-tools',{method:'POST',body:JSON.stringify({place,ask,choice,refresh,existing}),signal}),
  widgetPlanSources:(place:string,ask:string,choice:WidgetSpec['designer'],signal:AbortSignal,refresh=false,existing?:ConnectedFilter)=>
    call<Proposal>('/api/widgets/plan-sources',{method:'POST',body:JSON.stringify({place,ask,choice,refresh,existing}),signal}),
  widgetIssueScopes:(place:string,service:string,host:string,signal:AbortSignal)=>
    call<{key:string;name:string}[]>('/api/widgets/issue-scopes',{method:'POST',body:JSON.stringify({place,service,host}),signal}),
  widgetGitLabSources: (place:string, signal?:AbortSignal) =>
    call<GitLabSource[]>('/api/widgets/gitlab-sources', {method:'POST',body:JSON.stringify({place}),signal}),
  widgetArrange: (place:string, arrangement:WidgetPosition[], expected:WidgetPosition[]) =>
    call<{ok:boolean}>('/api/widgets/arrange',{method:'POST',body:JSON.stringify({place,arrangement,expected})}),
  widgetSave: (spec: Partial<WidgetSpec>, briefText?: string, expected?: WidgetSpec | null, receipt?: string, designId?: string, page?:ProjectWidgetPage, expectedPage?:ProjectWidgetPage) =>
    call<WidgetResult>('/api/widgets/save', { method: 'POST', body: JSON.stringify({ spec, briefText, expected, receipt, designId, page, expectedPage }) }),
  widgetRemove: (id: string, expected?: WidgetSpec) => call<{ ok: boolean }>('/api/widgets/remove', { method: 'POST', body: JSON.stringify({ id, expected }) }),
  manageRemovedWidget: (action:'restore'|'delete', id:string, place:string, token:string) =>
    call<{ ok: boolean }>('/api/widgets/'+action, { method:'POST', body:JSON.stringify({id,place,token}) }),
  widgetRun: (id: string) => call<{ ok: boolean }>('/api/widgets/run', { method: 'POST', body: JSON.stringify({ id }) }),
  models: (refresh = false, project?: string) => {
    const params = new URLSearchParams();
    if (refresh) params.set('refresh', '1');
    if (project) params.set('project', project);
    return call<ModelCatalog>(`/api/models${params.size ? '?' + params : ''}`);
  },
  threadClaude: (thread: string, text: string, target: string, inbox: string, attempt: string, reviewGuard?: LoopDraftGuard, editor?: ReplyEditor) =>
    call<{submitted:true}>('/api/thread/claude-inbox',{method:'POST',body:JSON.stringify({thread,text,target,inbox,attempt,reviewGuard,editor})}),
  threadMessage: (thread: string, text: string, choice: { target?: string; model?: string; effort?: string; reviewGuard?: LoopDraftGuard; editor?:ReplyEditor }) =>
    call<{ ok: boolean }>('/api/thread/message', { method: 'POST', body: JSON.stringify({ thread, text, ...choice, attempt: crypto.randomUUID() }) }),
  threadQueue: (thread: string, text: string, reviewGuard?: LoopDraftGuard, editor?:ReplyEditor) => call<{ message: RecordMessage }>('/api/thread/queue', { method: 'POST', body: JSON.stringify({ thread, text, reviewGuard, editor, attempt: crypto.randomUUID() }) }),
  threadQueueCodex: (thread: string, target: string, text: string, reviewGuard?: LoopDraftGuard, editor?: ReplyEditor) =>
    call<{ queued: true }>('/api/thread/codex-queue', { method: 'POST', body: JSON.stringify({ thread, target, text, reviewGuard, editor, attempt: crypto.randomUUID() }) }),
  threadQueueCancel: (thread: string, id: string) => call<{ ok: boolean; status: RecordMessage['status'] }>('/api/thread/queue/cancel', { method: 'POST', body: JSON.stringify({ thread, id }) }),
  evidence: (project: string, id: string) => call<import('../../src/core/coord/thread-evidence').ThreadEvidence>(`/api/thread/evidence?project=${encodeURIComponent(project)}&id=${encodeURIComponent(id)}`),
  peerReviews: (thread: string, identity: string, change?: {action: 'prepare'; id: string; reviewer: Reviewer; brief: string} | {action: 'attach'; id: string; findings: string}) =>
    call<PeerReview[]>(`/api/thread/reviews?${new URLSearchParams({thread, identity})}`, change ? {method: 'POST', body: JSON.stringify(change)} : {}),
  threadContext: (thread: string) => call<ThreadContextView>(`/api/thread/context?id=${encodeURIComponent(thread)}`),
  threadBranches: (project:string, thread:string, signal:AbortSignal) =>
    call<import('../../src/core/merge-priority').ThreadComparison | null>('/api/thread/branches?' + new URLSearchParams({project,thread}), {signal}),
  mergePriority: (change:import('../../src/core/merge-priority').PriorityChange) =>
    call<{priority?:import('../../src/core/merge-priority').MergePriority}>('/api/merge-priority', {method:'PUT', body:JSON.stringify(change)}),
  threadOpen: (thread: string, destination: string) => call<{ kind: ThreadDetail['destinations'][number]['kind']; message: string }>('/api/thread/open', { method: 'POST', body: JSON.stringify({ thread, destination }) }),
  coord: (project: string) => call<CoordView>(`/api/coord?project=${encodeURIComponent(project)}`),
  activeLoops: () => call<{id:string; name:string; needs:number; threads:number}[]>('/api/project-loop/active'),
  setupFacts:(project:string)=>call<Awaited<ReturnType<typeof import('../../src/core/loops/setup').setupFacts>>>('/api/project-loop/setup?project='+encodeURIComponent(project)),
  retryDecision:(project:string,key:string)=>call<{ok:true}>('/api/project-loop/retry-decision?project='+encodeURIComponent(project),{method:'POST',body:JSON.stringify({key})}),
  loopProviders: (project: string) => call<LoopProviderCapability[]>(`/api/project-loop/providers?project=${encodeURIComponent(project)}`),
  rehearseLoop: (project: string) => call<PilotRehearsal>(`/api/project-loop/rehearsal?project=${encodeURIComponent(project)}`, {method:'POST'}),
  reviewLoopReply: (thread: string, guard: LoopDraftGuard) => call<{thread:string; text:string; guard:LoopDraftGuard}>('/api/project-loop/review-reply', {method:'POST', body:JSON.stringify({thread,guard})}),
  loopCheck: (project: string) => call<PublishedCheck | null>(`/api/project-loop/check?project=${encodeURIComponent(project)}`),
  runLoopCheck: (project: string, action: {action:'start';provider?:LoopProvider} | {action:'stop';run:string} | {action:'answer'; run:string; request:string; answer:string}) =>
    call<PublishedCheck>(`/api/project-loop/check?project=${encodeURIComponent(project)}`,{method:'POST',body:JSON.stringify(action)}),
  projectLoop: (project: string) => call<ProjectLoopResponse>(`/api/project-loop?project=${encodeURIComponent(project)}`),
  loopMemoryReferences: (project: string) => call<LoopReference[]>(`/api/project-loop?memory=1&project=${encodeURIComponent(project)}`),
  saveProjectLoop: (project: string, draft: LoopDraft) => call<ProjectLoopResponse>(`/api/project-loop?project=${encodeURIComponent(project)}`, { method: 'PUT', body: JSON.stringify(draft) }),
  coordReview: (project: string, days: number) => call<ThreadReviewView>(`/api/coord/review?project=${encodeURIComponent(project)}&days=${encodeURIComponent(days)}`),
  tmuxPanes: (project: string) => call<TmuxView>(`/api/coord/tmux?project=${encodeURIComponent(project)}`),
  coordDo: (project: string, action: 'reviewed' | 'priority' | 'draft' | 'resolve' | 'send' | 'open' | 'guidance' | 'settings', body: Record<string, unknown>) =>
    call<CoordView>(`/api/coord/${action}?project=${encodeURIComponent(project)}`, { method: 'POST', body: JSON.stringify(body) }),
  home: () => call<HomeView>('/api/home'),
  resolution: (pair:ConflictPair,action:'resolution'|'prepare'|'check-ci',signal:AbortSignal,remote?:string,source?:string,expected?:{sha:string;branch?:string}) =>
    call<{workspace?:import('../../src/core/record/resolution').ResolutionStatus;remotes:string[];
      sources:ReturnType<typeof import('../../src/core/record/resolution').resolutionSources>;
      ci?:Awaited<ReturnType<typeof import('../../src/core/record/resolution').readCombinedCI>>}>('/api/conflict/'+action,{method:'POST',body:JSON.stringify({pair,remote,source,expected}),signal}),
  conflictPaths: (pair: ConflictPair, signal: AbortSignal) => call<string[]>('/api/conflict/paths',{method:'POST',body:JSON.stringify({pair}),signal}),
  mergeReviewContext: (pair: ConflictPair, signal: AbortSignal, selection?: number | string) =>
    call<{facts:ReviewContext;preferred:ReviewProvider}>('/api/conflict/review-context',{method:'POST',body:JSON.stringify({pair,selection}),signal}),
  reviewMerge: (pair:ConflictPair, provider:ReviewProvider, fingerprint:string, signal:AbortSignal, sharedId?:string, selection?:number) =>
    call<{sharedId?:string;advice:MergeAdvice;rejected?:string[];repaired?:string[];fingerprint:string;provider:string;providerId:ReviewProvider;effort:string;model?:string;checkedAt:number}>('/api/conflict/review',
      {method:'POST',body:JSON.stringify({pair,provider,fingerprint,sharedId,selection}),signal}),
  conflictFile: (pair: ConflictPair, path: string, signal: AbortSignal) => call<ConflictFile>('/api/conflict/file',{method:'POST',body:JSON.stringify({pair,path}),signal}),
  explainConflict: (pair: ConflictPair, path: string, side: number, fingerprint: string, signal: AbortSignal) =>
    call<FileExplanation | null>('/api/conflict/explain',{method:'POST',body:JSON.stringify({pair,path,side,fingerprint}),signal}),
  overlaps: (project: string, branch?: string) =>
    call<{ overlaps: RecordOverlap[]; pairsChecked: number; tookMs: number }>(`/api/record/overlaps?project=${encodeURIComponent(project)}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`),
  packet: (project: string, branch: string) => call<{ at: number; project?: { id: string; name: string }; packet: RecordPacket }>(`/api/packet?project=${encodeURIComponent(project)}&branch=${encodeURIComponent(branch)}`),
  agentDoor: () => call<AgentDoor>('/api/record/connect'),
  agentNotes: (project: string) => call<{ notes: RecordNote[] }>(`/api/record/notes?project=${encodeURIComponent(project)}`),
  agentsMd: (project: string, ids: string[]) => call<{ text: string; count: number }>('/api/record/agentsmd', { method: 'POST', body: JSON.stringify({ project, ids }) }),
  appearance: () => call<Appearance>('/api/appearance'),
  saveAppearance: (a: Appearance) => call<Appearance>('/api/appearance', { method: 'POST', body: JSON.stringify(a) }),
  homeLayout: () => call<HomeLayout>('/api/home/layout'),
  saveHomeLayout: (layout: HomeLayout, preserveWidgets = true) => call<HomeLayout>('/api/home/layout', {
    method: 'POST', body: JSON.stringify(preserveWidgets ? { layout, preserveWidgets } : layout),
  }),
  toolHub: (body: import('../../src/core/tool-hub/types').HubRequest, signal?: AbortSignal) =>
    call<import('../../src/core/tool-hub/types').HubView>('/api/tools/hub', { method: 'POST', body: JSON.stringify(body), signal }),
  discoverServices: (host: 'claude' | 'codex') =>
    call<import('../../src/core/tools-discovery').DetectedService[]>('/api/tools/discovery?host=' + host, { method: 'POST', body: '{}' }),
  tools: (refresh = false) => call<ToolsView>(`/api/tools${refresh ? '?refresh=1' : ''}`),
  toolRelevant: (projectId: string, key: string, relevant: boolean) =>
    call<{ hidden: Record<string, string[]> }>('/api/tools/relevance', { method: 'POST', body: JSON.stringify({ projectId, key, relevant }) }),
  toolSignIn: (name: string, root?: string) => call<{ state: string }>('/api/tools/sign-in', { method: 'POST', body: JSON.stringify({ name, root }) }),
  follow: (project: string) => call<FollowView>(`/api/follow?project=${encodeURIComponent(project)}`),
  followCatalog: (project: string, refresh = false) => call<ReadCatalog>('/api/follow/catalog?project='+encodeURIComponent(project),{ method:'POST',body:JSON.stringify({refresh}) }),
  followWorkspaces: (project:string) => call<{id:string;name:string}[]>('/api/follow/workspaces?project='+encodeURIComponent(project),{method:'POST',body:'{}'}),
  jiraOptions: (project:string,site:string,key:string) => call<import('../../src/core/follow/types').JiraOptions>('/api/follow/jira-options?project='+encodeURIComponent(project),{method:'POST',body:JSON.stringify({site,key})}),
  jiraAccess: (project:string,id:string,at:number) => call<import('../../src/core/follow/types').JiraAccess>('/api/follow/jira-access?project='+encodeURIComponent(project),{method:'POST',body:JSON.stringify({id,at})}),
  followChannels: (project: string, prefix: string,team?:string) => call<{id:string;name:string;team:string}[]>('/api/follow/channels?project='+encodeURIComponent(project),{ method:'POST',body:JSON.stringify({prefix,team}) }),
  followPreview: (project: string, source: Partial<FollowSource>) => call<ReadPreview>('/api/follow/preview?project='+encodeURIComponent(project),{ method:'POST',body:JSON.stringify(source) }),
  followDetail: (project:string, ref:import('../../src/core/follow/types').ItemRef, thread:boolean, signal:AbortSignal) =>
    call<import('../../src/core/follow/types').ReaderDetail>('/api/follow/detail?project='+encodeURIComponent(project),{method:'POST',body:JSON.stringify({...ref,thread}),signal}),
  followAssist: (project:string, request:import('../../src/core/follow/types').InboxRequest, signal:AbortSignal) =>
    call<import('../../src/core/follow/types').InboxAnswer>('/api/follow/assist?project='+encodeURIComponent(project),{method:'POST',body:JSON.stringify(request),signal}),
  followDo: (project: string, action: 'jira-update' | 'track' | 'drafts' | 'primary' | 'pin' | 'apply' | 'source' | 'remove' | 'check' | 'done' | 'keywords' | 'slack-token' | 'slack-token-remove' | 'mcp' | 'mcp-remove' | 'mcp-test' | 'mcp-sign-in', body: Record<string, unknown>) =>
    call<FollowView>(`/api/follow/${action}?project=${encodeURIComponent(project)}`, { method: 'POST', body: JSON.stringify(body) }),
  followTools: (project: string) => call<FoundTool[]>(`/api/follow/tools?project=${encodeURIComponent(project)}`, { method: 'POST', body: '{}' }),
};

/** POST and read newline-delimited JSON events as they arrive. */
export async function stream(path: string, body: unknown, onEvent: (e: AgentEvent) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nethos-token': TOKEN },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line) onEvent(JSON.parse(line));
    }
  }
}

export type ServerEvent = {type:'repository-source';project:string} | {type:'repository-requests';project:string} | {type:'integration';project:string;message?:string} | {type:'notifications';fresh:string[]} | { type: 'thread-links'; project: string } | {type:'reply-edit';thread:string} | { type: 'loop-check'; project: string } | { type: 'loop'; project: string } | { type: 'updated'; generatedAt: number } | { type: 'project-git'; project: string } | { type: 'coord'; project: string } | { type: 'follow'; project: string } | { type: 'tools' } | { type: 'widgets' };

type WindowSubscription = { event: (e: ServerEvent) => void; reconnect?: () => void; connection?: (online: boolean) => void };
const subscriptions = new Set<WindowSubscription>();
let windowEvents: EventSource | undefined;

export function subscribe(onEvent: (e: ServerEvent) => void, reconnect?: () => void, connection?: (online: boolean) => void): () => void {
  const subscription = { event: onEvent, reconnect, connection };
  subscriptions.add(subscription);
  if (!windowEvents) {
    const stream = windowEvents = new EventSource(`/api/events?token=${encodeURIComponent(TOKEN)}`);
    let connected = false;
    stream.onopen = () => {
      if (connected) for (const listener of subscriptions) listener.reconnect?.();
      connected = true;
      for (const listener of subscriptions) listener.connection?.(true);
    };
    stream.onerror = () => {
      for (const listener of subscriptions) listener.connection?.(false);
    };
    stream.onmessage = m => {
      let event: ServerEvent;
      try { event = JSON.parse(m.data); } catch { return; }
      for (const listener of subscriptions) listener.event(event);
    };
  }
  connection?.(windowEvents.readyState === EventSource.OPEN);
  return () => {
    subscriptions.delete(subscription);
    if (!subscriptions.size) { windowEvents?.close(); windowEvents = undefined; }
  };
}
