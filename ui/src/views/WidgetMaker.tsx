// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { CanvasEditor, FileSource } from './CanvasEditor';
import { CanvasExamples } from './CanvasExamples';
import { ViewHelp } from './ViewHelp';
import { WidgetReferences, type DesignReferences } from './WidgetReferences';
import { WidgetAppearance, surface } from './WidgetAppearance';
import { validGroups } from '../../../src/core/widgets/appearance';
import { linkedLayout } from './LinkedView';
import { CopyImage } from './CopyImage';
import { RemovedWidgets } from './RemovedWidgets';
import type { WidgetsView } from '../api';
import { useEffect, useId, useRef, useState } from 'react';
import { api, type MetricInfo, type WidgetResult, type WidgetSpec } from '../api';
import type { DesignJob, DesignerChoice } from '../../../src/core/widgets/drafts';
import type { ModelCatalog } from '../../../src/core/models';
import { Spinner } from '../bits';
import { Icon } from '../icons';
import { WidgetBody, refreshLabel, type WidgetNav } from './Widget';
import { SavedReads } from './InboxSummary';
import { ActivityWidgetSetup } from './ActivityWidgetSetup';
import { ConnectedWidgetSetup } from './ConnectedWidgetSetup';
import { ToolWidgetSetup } from './ToolWidgetSetup';
import type { ToolFilter } from '../../../src/core/widget-sources/tool-plan';
import { needsProjectPlan, needsToolCatalog, type ConnectedFilter } from '../../../src/core/widget-sources/connected-plan';
import { GitLabWidgetSetup } from './GitLabWidgetSetup';
import { parseGitLabIntent, type GitLabFilter } from '../../../src/core/widget-sources/gitlab-intent';
import { projectWidgetPages, type ProjectWidgetPage } from '../../../src/core/widgets/placement';
import { visiblePage } from './ProjectWidgetLayout';
import { parseActivityIntent } from '../../../src/core/widget-sources/activity-intent';
import type { ActivityFilter } from '../../../src/core/widget-sources/activity';
import { ConnectorWidgetSetup } from './ConnectorWidgetSetup';
import { WidgetExport, WidgetImport } from './WidgetTransfer';
import { localRecipeSpec, parseRecipe, type WidgetRecipe } from '../../../src/core/widgets/recipe';
import branchDirectory from '../../../docs/examples/branch-directory.nethos-widget.json';
import { MONTHLY_WORKSPACE, THREAD_LAYOUT } from '../../../src/core/widgets/html-view';
import { EXAMPLE_CHART } from '../../../src/core/widgets/chart-spec';
import { asksForTool, hostNames } from './widgetSourceForm';
import { widgetSourceLabel } from './widgetToolGroups';

const EXAMPLES = [
  { icon: 'layers', prompt: 'Show open tickets by project', local: 'Chart open tickets by feature' },
  { icon: 'merge', prompt: 'Merges per day for the last two weeks' },
  { icon: 'activity', prompt: 'Summarize risks across projects', local: 'Summarize current project risks' },
] as const;
const WIDTHS = [[3, '¼'], [4, '⅓'], [6, '½'], [8, '⅔'], [12, 'Full']] as const;
const VIEW_LABEL: Record<NonNullable<WidgetSpec['view']>, string> = { table: 'Table', bars: 'Bars', line: 'Line', stat: 'Number' };
const GROUP_LABEL = { none: 'All together', project: 'By project', tool: 'By tool' };
const WINDOWS = [1, 7, 14, 30, 60, 90];
const NO_NAV: WidgetNav = { preview:true, project: () => {}, thread: () => {} };

function briefInputs(spec?: WidgetSpec) {
  return spec?.kind === 'brief' ? JSON.stringify([spec.prompt?.trim(), [...spec.projects].sort(), spec.place, spec.designer?.provider, spec.designer?.model]) : '';
}

function viewChoices(spec: WidgetSpec, info?: MetricInfo): NonNullable<WidgetSpec['view']>[] {
  if (spec.chart || spec.html) return [];
  if (spec.kind !== 'query') return info?.views ?? [];
  if (!spec.query?.groupBy) return ['stat'];
  return ['day','month'].includes(spec.query.groupBy) ? ['bars', 'line', 'table'] : ['bars', 'table'];
}

/** Drafts and revisions stay in this dialog until the user saves a reviewed result. */
export function WidgetMaker({ start, metrics, refresh, projects, close, saved, notify, place, page, canUseRepo, library, libraryChanged }: {
  start?: { result?: WidgetResult; ask?: string; importUpdate?: boolean; job?: DesignJob };
  metrics: MetricInfo[];
  refresh: number[];
  projects: { id: string; name: string }[];
  close: () => void;
  saved: (r: WidgetResult, isNew: boolean, page?:ProjectWidgetPage) => void;
  page?:ProjectWidgetPage;
  canUseRepo?:boolean;
  notify: (m: string) => void;
  place?: { id: string; name: string };
  library: WidgetsView['removed'];
  libraryChanged: (restoredId?:string) => void;
}) {
  const resumed = start?.job;
  const original = resumed ? (resumed.expected ? {...start?.result,spec:resumed.expected,at:start?.result?.at ?? 0} : undefined) : start?.result;
  const initial = resumed?.answer?.result ?? resumed?.prior ?? original;
  const [job,setJob] = useState<DesignJob | undefined>(resumed);
  const currentJob = useRef(resumed?.id);
  const mounted = useRef(true);
  const [choice,setChoice] = useState<DesignerChoice | undefined>(resumed ? resumed.choice : original?.spec.designer);
  const [catalog,setCatalog] = useState<ModelCatalog>();
  const [defaultDesigner,setDefaultDesigner] = useState('Configured provider');
  const [modelOptions,setModelOptions] = useState(false);
  useEffect(() => {
    let active = true;
    void api.settings().then(({settings}) => {if (active) setDefaultDesigner([{'claude-cli':'Claude Code','codex-cli':'Codex','anthropic-api':'Anthropic API'}[settings.agent.provider] || settings.agent.provider,settings.agent.model || 'Provider default'].join(' · '));}).catch(() => {});
    return () => {active=false;};
  },[]);
  useEffect(() => {
    if (!modelOptions) return;
    let active = true;
    void api.models(false,place?.id).then(c => {if (active) setCatalog(c);}).catch(() => {});
    return () => {active=false;};
  },[modelOptions,place?.id]);
  const [example,setExample]=useState<number>();
  const [references,setReferences]=useState<DesignReferences>({});
  const [preparing,setPreparing]=useState(false);
  const [words, setWords] = useState(resumed?.state === 'attention' ? resumed.ask : start?.ask ?? '');
  const [result, setResult] = useState<WidgetResult | undefined>(initial);
  const [undo,setUndo]=useState<WidgetResult>();
  const [dirtyHtml,setDirtyHtml] = useState(false);
  const [renderedPlot, setRenderedPlot] = useState<string>();
  const [toolMenu,setToolMenu] = useState(false);
  const [activity,setActivity] = useState<ActivityFilter|GitLabFilter|ConnectedFilter|ToolFilter>();
  const [planning,setPlanning]=useState<false|'connected'|'tools'>(false);
  const [originalPage]=useState(page);
  const [destination,setDestination]=useState(visiblePage(page ?? 'overview',!!canUseRepo));
  const [choosingSource, setChoosingSource] = useState(!!start?.importUpdate && original?.spec.connector?.mode === 'snapshot');
  const [sourceFooter,setSourceFooter]=useState<HTMLDivElement|null>(null);
  const sourceReviewOpen=choosingSource && (planning || activity?.service==='tools' || activity?.service==='connected');
  const [transfer, setTransfer] = useState<'import' | 'export'>();
  const [sourceRecipe, setSourceRecipe] = useState<WidgetRecipe>();
  const [author, setAuthor] = useState('');
  const [reviewedBrief, setReviewedBrief] = useState(briefInputs(initial?.spec));
  const [busy, setBusy] = useState<'draft' | 'preview' | 'save' | 'remove'>();
  const [error, setError] = useState(resumed?.error ?? '');
  const input = useRef<HTMLTextAreaElement>(null);
  const previewPane = useRef<HTMLElement>(null);
  const previewRequest = useRef<AbortController>();
  const dialog = useRef<HTMLDialogElement>(null);
  const formId = useId();
  const spec = result?.spec;
  const source = spec?.connector && widgetSourceLabel(spec.connector.tool);
  const editing = !!original;
  const file=spec?.kind==='snapshot';
  const designer=choice?[(choice.provider==='claude-cli'?'Claude Code':'Codex'),choice.model||'Provider default'].join(' · '):defaultDesigner;
  const locked = busy === 'save' || busy === 'remove';
  const briefChanged = !!spec && spec.kind === 'brief' && briefInputs({...spec,designer:choice}) !== reviewedBrief;
  const validPreview = !!result?.data && !result.error && !briefChanged && (!spec || !linkedLayout(spec) || validGroups(result.data)) && (!spec?.html || !!linkedLayout(spec) || renderedPlot === spec.html);
  const canSave = !dirtyHtml && !preparing && validPreview && !!spec?.title.trim() && !words.trim() && !busy && !choosingSource && !transfer;
  const canCopy = editing && (spec?.kind === 'data' || spec?.kind === 'query');
  const refining = !!result && !!words.trim() && !briefChanged;
  const info = spec?.metric ? metrics.find(m => m.id === spec.metric) : undefined;
  const views = spec ? viewChoices(spec, info) : [];
  const groups = info?.groups.filter(g => !place || g !== 'project') ?? [];
  const namedScope = spec?.projects.map(id => projects.find(project => project.id === id)?.name);
  const missingScope = !place && !!namedScope?.some(name => !name);
  const scopeLabel = file ? 'Local file' : place?.name || (namedScope?.length ? namedScope.map(name => name || 'Unavailable project').join(', ') : 'All projects');
  const updates = !spec || file || spec.connector?.mode === 'snapshot' ? '' : spec.onChange ? 'On source change'
    : spec.refreshMin === 0 ? 'Manual refresh' : (spec.kind === 'brief' ? 'Writes a brief ' : spec.connector ? 'Reads tool ' : 'Refreshes ') + refreshLabel(spec.refreshMin);
  const width = spec?.cols ?? (result?.data?.kind === 'stat' ? 3 : info?.defaults.cols ?? 6);
  const title = transfer === 'import' ? 'Import widget' : transfer === 'export' ? 'Share widget' : editing ? 'Edit widget' : result ? 'Review widget' : place ? 'Add a widget to '+place.name : 'Add a widget';
  const inPlace = (s: Partial<WidgetSpec>) => place ? { ...s, place: place.id, projects: [place.id] } : s;
  const stage = choosingSource ? 'source' : transfer ?? (result ? 'preview' : 'describe');
  const lastStage = useRef(stage);

  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement;
    mounted.current = true;
    node?.showModal();
    if (!original && !start?.ask) input.current?.focus({preventScroll:true});
    else node?.focus();
    return () => {
      mounted.current = false;
      if (currentJob.current) void api.design(currentJob.current,'background').catch(() => {});
      previewRequest.current?.abort();
      node?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(()=>{
    if(example!==undefined) dialog.current?.querySelector<HTMLButtonElement>('.wc-demo button')?.focus();
  },[example]);

  // Stage changes replace the focused control. Keep keyboard users in this
  // dialog without moving focus for each edit to the current preview.
  useEffect(() => {
    if (lastStage.current === stage) return;
    lastStage.current = stage;
    if (stage === 'preview') previewPane.current?.focus();
    if (stage === 'describe') input.current?.focus();
  }, [stage]);

  // The server can give previews fresh IDs. Keep one identity throughout a creation or edit.
  function review(next: WidgetResult) {
    const identity = original?.spec ?? result?.spec;
    const reviewed = identity ? { ...next, spec: { ...next.spec, id: identity.id, createdAt: identity.createdAt } } : next;
    setUndo(result);
    setResult(reviewed);
    setReviewedBrief(briefInputs(reviewed.spec));
  }

  function sourceReview(request:string) {
    if (needsToolCatalog(request)) return 'tools';
    if (needsProjectPlan(request)) return 'connected';
    if (/\b(?:tools? hub|cursor|status breakdown|open and (?:closed|finished))\b/i.test(request)) return false;
    if (asksForTool(request) && !parseActivityIntent(request) && !parseGitLabIntent(request)) return 'tools';
    return false;
  }

  async function draft(request: string, base = result) {
    if (!request.trim() || busy || preparing || briefChanged || file) return;
    const reviewSources=!base?.spec.connector && sourceReview(request);
    if (reviewSources) {
      setWords(request);
      if (!place) setError('Open a project’s Overview to check its connections for this widget.');
      else {setError('');setPlanning(reviewSources);setChoosingSource(true);}
      return;
    }
    const intent = !base?.spec.connector && (parseGitLabIntent(request) ?? parseActivityIntent(request));
    if (intent) {
      setWords(request);
      if (!place) setError('Open the project’s Overview and ask for this chart there. Connections are specific to each project.');
      else { setError(''); setActivity(intent); setChoosingSource(true); }
      return;
    }
    if (!base?.spec.connector && asksForTool(request)) {
      setWords(request);
      if (place) { setError(''); setChoosingSource(true); }
      else setError('To track tasks from a connected tool, open the project’s Overview and choose Ask for a widget.');
      return;
    }
    setBusy('draft');
    setError('');
    const id = crypto.randomUUID();
    const replaces = currentJob.current;
    currentJob.current = id;
    try {
      const next = await api.startDesign({id,ask:request.trim(),place:place?.id,previous:base?.spec,sourceReceipt:base?.receipt,expected:original?.spec,choice,replaces,...references});
      if (mounted.current && currentJob.current === id) setJob(next);
    } catch (e) {
      if (mounted.current && currentJob.current === id) {currentJob.current=replaces;setError((e as Error).message);setBusy(undefined);}
    }
  }

  useEffect(() => {
    if (!job || job.id !== currentJob.current) return;
    let active = true;
    let timer:ReturnType<typeof setTimeout>;
    const receive = (next:DesignJob) => {
      if (!active || next.id !== currentJob.current) return;
      if (next.state === 'ready' || next.state === 'attention') {
        if (next.answer) {
          review(next.answer.result);setWords('');setError('');setReferences({});
          setAuthor(next.answer.how === 'words' ? 'Matched locally' : ['Designed with ' + next.answer.provider,next.answer.model].filter(Boolean).join(' · '));
        } else if (place && next.place===place.id && !original && next.suggestion) {
          const hint=next.suggestion;
          setWords(next.ask);
          setPlanning(hint.service==='connected' || hint.service==='tools' ? hint.service : false);
          setActivity(hint.service==='tasks' || hint.service==='connected' || hint.service==='tools' ? undefined : hint.service==='gitlab' ? {...hint,mine:hint.mine ? true : undefined} : hint);
          setChoosingSource(true);
          setError('');
        } else {setError(next.error || 'Review the request and retry.');setWords(next.ask);}
        setBusy(undefined);
        if (document.hasFocus() && !document.hidden) void api.design(next.id,'seen').catch(() => {});
        return;
      }
      timer=setTimeout(() => {void api.design(next.id,'watch').then(updated => {
        if (active) {if (updated.state !== next.state) setJob(updated);else receive(updated);}
      },e => {if (active) {setError((e as Error).message);setBusy(undefined);}});},550);
    };
    receive(job);
    const acknowledge = () => {
      if (document.hasFocus() && !document.hidden && (job.state === 'ready' || job.state === 'attention')) void api.design(job.id,'seen').catch(() => {});
    };
    window.addEventListener('focus',acknowledge);
    return () => {active=false;clearTimeout(timer);window.removeEventListener('focus',acknowledge);};
  },[job]);

  async function leave(background:boolean) {
    const id = currentJob.current;
    if (id) {
      try {await api.design(id,background ? 'background' : 'discard');}
      catch (e) {setError((e as Error).message);return;}
    }
    currentJob.current=undefined;
    if (background) notify('You can keep working. We’ll let you know in Notifications when your preview is ready.');
    close();
  }

  function backToDraft() {
    setError('');
    if (choosingSource) {
      setChoosingSource(false);
      setPlanning(false);
      setActivity(undefined);
      setToolMenu(false);
      setSourceRecipe(undefined);
    } else setTransfer(undefined);
  }

  useEffect(() => {
    if (!resumed && !original && start?.ask) void draft(start.ask);
  }, []);

  async function preview(next: Partial<WidgetSpec>, template = false, imported = false) {
    if (busy) return;
    setBusy('preview');
    setError('');
    const requestController = new AbortController();
    previewRequest.current = requestController;
    try {
      const reviewed = await api.widgetPreview(inPlace({...next,designer:next.kind==='snapshot'?undefined:choice}), requestController.signal);
      if (reviewed.error || !reviewed.data) throw new Error(reviewed.error || 'The widget has no preview yet. Please try again.');
      review(reviewed);
      if (template || imported) { setExample(undefined);setWords('');setReferences({}); setAuthor(reviewed.spec.kind==='snapshot'?'':imported ? 'From shared configuration' : 'From a template'); }
      if (imported) setTransfer(undefined);
    } catch (e) { if (!requestController.signal.aborted) setError((e as Error).message); }
    finally { setBusy(undefined); }
  }

  // Appearance and schedule never change the figures or words on screen.
  const edit = (patch: Partial<WidgetSpec>) => {
    if (!result) return;
    setUndo(result);
    setResult({...result,...('html' in patch && {layoutUnavailable:undefined}),spec:{...result.spec,...patch}});
  };
  function setScope(scope: string[]) {
    if (!spec) return;
    if (spec.kind === 'brief') edit({ projects: scope });
    else void preview({ ...spec, projects: scope });
  }
  function changeScope(id: string) {
    if (!spec) return;
    const selected = new Set(projects.map(p => p.id).filter(pid => !spec.projects.length || spec.projects.includes(pid)));
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    if (!selected.size) return;
    setScope(selected.size === projects.length && !spec.fixedProjects ? [] : [...selected]);
  }

  async function save(copy=false) {
    if (!canSave || !result) return;
    setBusy('save');
    setError('');
    try {
      const spec=copy?{...result.spec,id:crypto.randomUUID(),title:(result.spec.title.slice(0,73)+' · copy'),refreshMin:0,onChange:undefined}:result.spec;
      const out = await api.widgetSave(inPlace({...spec,designer:file || spec.activity ? undefined : choice}), result.data?.kind === 'brief' ? result.data.text : undefined, copy?null:original?.spec ?? null, result.receipt,currentJob.current,
        place ? destination : undefined, place && editing && !copy ? originalPage : undefined);
      currentJob.current=undefined;
      saved(out, copy || !editing, place ? destination : undefined);
      close();
    } catch (e) { setError((e as Error).message); setBusy(undefined); }
  }

  async function remove() {
    if (!original || busy) return;
    setBusy('remove');
    try {
      await api.widgetRemove(original.spec.id,original.spec);
      if (currentJob.current) await api.design(currentJob.current,'discard').catch(() => {});
      currentJob.current=undefined;
      libraryChanged();
      notify('Moved to Removed widgets. You can restore it from Ask for a widget.');
      close();
    } catch (e) { notify((e as Error).message); setBusy(undefined); }
  }

  const examples = EXAMPLES.map(example => ({
    icon: example.icon,
    text: place && 'local' in example ? example.local : example.prompt,
  }));
  const hasCustomDraft = !!words.trim() && !examples.some(example => words === example.text);
  const planRequest = place && !result && sourceReview(words);
  const suggestedActivity = place && !result && !planRequest && (parseGitLabIntent(words) ?? parseActivityIntent(words));
  function reviewActivity(next:WidgetResult) {
    setPlanning(false);
    review(next);setWords('');setError('');setChoosingSource(false);setActivity(undefined);setAuthor('');setReferences({});
  }
  const prompt = (
    <div className="wm-request">
      <label className="wm-caption" htmlFor={formId + '-ask'}>{result ? (spec?.connector ? 'Refine this task view' : 'Refine this widget') : 'What would you like to track?'}</label>
      <div className="wm-ask">
        <textarea ref={input} id={formId + '-ask'} className="field" rows={2} value={words} maxLength={400} disabled={!!busy}
          placeholder={result ? 'Describe a change to the preview…' : place ? 'Describe a chart, interactive view or summary for this project…' : 'Describe a chart, dashboard, HTML app, or brief…'}
          onChange={e => { setWords(e.target.value); setError(''); }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void draft(words);
            }
          }} />
        <button className={result && !refining ? 'btn' : 'btn primary'} disabled={!words.trim() || !!busy || preparing || briefChanged} onClick={() => draft(words)}>
          {busy === 'draft' && <Spinner />}{result ? 'Apply change' : planRequest ? 'Review sources' : suggestedActivity ? 'Review filters' : 'Create preview'}
        </button>
      </div>
      {suggestedActivity ? <p className="help">{suggestedActivity.service === 'gitlab'
        ? 'GitLab · Review the repository and date range for '+place?.name+'.'
        : (suggestedActivity.service === 'gmail' ? 'Gmail' : 'Slack')+' · Daily counts for '+place?.name+'. Review the filters before reading messages.'}</p> : <>
      <details className="wm-designer" onToggle={e => setModelOptions(e.currentTarget.open)}>
        <summary>Designer · {designer}</summary>
        <label>Provider <select aria-label="Widget designer provider" className="field" disabled={!!busy} value={choice?.provider ?? ''} onChange={e => setChoice(e.target.value ? {provider:e.target.value} : undefined)}>
          <option value="">Use my settings</option><option value="claude-cli">Claude Code</option><option value="codex-cli">Codex</option></select></label>
        {choice && <label>Model <select aria-label="Widget designer model" className="field" disabled={!!busy} value={choice.model ?? ''} onChange={e => setChoice({...choice,model:e.target.value || undefined})}>
          <option value="">Provider default</option>{(choice.provider === 'claude-cli' ? catalog?.claude.models : catalog?.codex.models)?.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select></label>}
        <p className="help">{planRequest ? 'The designer gets your request and the available connections. Records are read only on preview.' : 'Used for design changes and written briefs.'}</p>
      </details>
      {!planRequest && <WidgetReferences value={references} onChange={setReferences} disabled={!!busy} onProcessing={setPreparing} designer={designer}/>}
      </>}
      {result && words.trim() && !busy && <button className="btn ghost small" onClick={() => { setWords(''); setError(''); }}>Discard change</button>}
    </div>
  );

  return (
      <dialog ref={dialog} className={'modal widget-maker'+(result && !transfer && !choosingSource?' wm-editing':'')} aria-labelledby={formId + '-title'} tabIndex={-1}
        onCancel={e => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          if (locked) return;
          if (example!==undefined && !busy) {setExample(undefined);setError('');}
          else if ((transfer || choosingSource) && !busy) backToDraft();
          else void leave(busy === 'draft');
        }}
        onClick={e => {
          if (locked || e.target !== e.currentTarget) return;
          const box = e.currentTarget.getBoundingClientRect();
          if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) void leave(busy === 'draft');
        }}>
        <div className="modal-head">
          <h3 id={formId + '-title'}>{title}</h3>
          <ViewHelp tab={place ? 'widgets' : 'homeWidgets'} project={place?.name ?? 'Home'} />
          <button className="btn ghost small" disabled={locked} onClick={() => void leave(busy === 'draft')} aria-label="Close"><Icon name="close" size={16} /></button>
        </div>
        <div className="modal-body">
          {transfer === 'export' && original && <WidgetExport spec={original.spec} back={backToDraft} />}
          {transfer === 'import' && <div hidden={choosingSource}><WidgetImport metrics={metrics} projects={projects} place={place} busy={!!busy}
            back={backToDraft}
            prepare={(recipe, next) => {
              if (recipe.kind === 'connector') { setSourceRecipe(recipe); setChoosingSource(true); setError(''); }
              else void preview(next, false, true);
            }} /></div>}
          {choosingSource && place && toolMenu && <div className="wm-source">
            <div className="wm-source-heading"><h4>What would you like to see?</h4><button className="btn small ghost" onClick={backToDraft}>Back</button></div>
            <div className="ha-items">
              <button className="ha-item" onClick={()=>{setToolMenu(false);setPlanning('tools');}}>Describe a widget from your connected tools</button>
              <button className="ha-item" onClick={()=>{setToolMenu(false);setActivity({service:'gitlab',event:'created',days:7,compare:true});}}>GitLab merge requests</button>
              <button className="ha-item" onClick={()=>{setToolMenu(false);setActivity({service:'gmail',days:14});}}>Emails per day</button>
              <button className="ha-item" onClick={()=>{setToolMenu(false);setActivity({service:'slack',days:14});}}>Slack posts per day</button>
              <button className="ha-item" onClick={()=>setToolMenu(false)}>Task counts from a connected tool</button>
            </div>
            <details className="wm-options"><summary>Reuse an Inbox view</summary><SavedReads project={place.id}/></details>
          </div>}
          {choosingSource && place && (planning==='tools' || activity?.service==='tools') &&
            <ToolWidgetSetup place={place} ask={words} setWords={setWords} footer={sourceFooter} initial={activity?.service==='tools' ? activity : undefined}
              prior={spec} choice={choice} back={backToDraft} reviewed={reviewActivity} tasks={()=>setPlanning(false)}/>}
          {choosingSource && place && (planning==='connected' || activity?.service==='connected') &&
            <ConnectedWidgetSetup place={place} ask={words} footer={sourceFooter} initial={activity?.service==='connected' ? activity : undefined}
              prior={spec} choice={choice} back={backToDraft} reviewed={reviewActivity} tools={()=>setPlanning('tools')}/>}
          {choosingSource && place && !planning && activity && activity.service!=='connected' && activity.service!=='tools' && (activity.service==='gitlab'
            ? <GitLabWidgetSetup place={place} initial={activity} prior={spec} ask={words} back={backToDraft} reviewed={reviewActivity}/>
            : <ActivityWidgetSetup place={place} initial={activity} prior={spec} ask={words} back={backToDraft} reviewed={reviewActivity}/>)}
          {choosingSource && place && !planning && !activity && !toolMenu && <ConnectorWidgetSetup share={sourceRecipe} place={place} ask={words.trim() || spec?.ask || ''} prior={spec}
            back={backToDraft}
            reviewed={next => {
              review(next); if (!references.references?.length && !references.designNotes) setWords(''); setError(''); setChoosingSource(false); setTransfer(undefined); setSourceRecipe(undefined);
              if (!sourceRecipe && !references.references?.length && !references.designNotes && /\b(pie|donut|scatter|heatmap|chart|graph)\b/i.test(words)) void draft(words,next);
              const binding = next.spec.connector;
              setAuthor(binding ? (binding.mode === 'snapshot' ? 'Imported from ' : 'Read from ') + widgetSourceLabel(binding.tool).label : '');
            }} />}
          {!transfer && !choosingSource && !result && <>
            <CanvasExamples place={place?.name} selected={example} choose={n=>{setExample(n);setError('');}} disabled={!!busy||preparing||!!words.trim()||!!references.references?.length||!!references.designNotes} preview={s=>void preview(s,true)}/>
            {example===undefined && <>
            {prompt}
            <div className="transfer-actions wm-alternatives">
              {place && !planRequest && <button className="btn ghost small" disabled={!!busy} onClick={() => {
                const preset=parseGitLabIntent(words) ?? parseActivityIntent(words);
                setError('');setToolMenu(!words.trim());setActivity(preset);
                if (words.trim() && !preset && !asksForTool(words)) setPlanning('tools');
                setChoosingSource(true);
              }}><Icon name="plug" size={15} />Use a connected tool</button>}
              <FileSource preview={s=>void preview(s,true)} fail={setError} processing={setPreparing} disabled={!!busy||preparing||!!words.trim()}/>
              <button className="btn ghost small" disabled={!!busy||preparing} onClick={() => { setError(''); setTransfer('import'); }}><Icon name="document" size={15} />Import widget</button>
            </div>
            <details className="wm-options">
              <summary>Browse templates</summary>
              <div className="wm-suggestions" role="group" aria-label="Try an example">
                {examples.map(({icon, text}) => (
                  <button key={text} className="btn ghost small" disabled={!!busy || hasCustomDraft}
                    title={hasCustomDraft ? 'Clear your draft to use an example' : 'Edit this example before creating a preview'}
                    onClick={e => {
                      const templates = e.currentTarget.closest('details');
                      if (templates) templates.open = false;
                      setWords(text); setError(''); input.current?.focus();
                    }}>
                    <Icon name={icon} size={15} /> {text}
                  </button>
                ))}
              </div>
              <div className="ha-items">
                {place && <button className="ha-item" disabled={!!busy} onClick={() => {
                  const recipe = parseRecipe(JSON.stringify(branchDirectory), metrics);
                  void preview(localRecipeSpec(recipe, [], place.id, []), true);
                }}>
                  <span className="ha-name">{branchDirectory.title}</span><span className="muted">Search branches and compare commits ahead of the base. The total follows your search.</span>
                </button>}
                <button className="ha-item" disabled={!!busy} onClick={() => preview({kind:'query',title:'Monthly commit explorer',view:'table',
                  query:{source:'commits',groupBy:'month',measure:'count',months:6},html:MONTHLY_WORKSPACE,onChange:true},true)}>
                  <span className="ha-name">Monthly commit explorer</span><span className="muted">Select a month in the graph or filter the breakdown below it.</span>
                </button>
                <button className="ha-item" disabled={!!busy} onClick={() => preview({kind:'query',view:'table',title:'Waiting vs running agents',
                  query:{source:'threads',groupBy:'statusClass',measure:'count'},chart:EXAMPLE_CHART,onChange:true},true)}>
                  <span className="ha-name">Waiting vs running agents</span><span className="muted">A live pie comparing threads that need you with threads currently working.</span>
                </button>
                <button className="ha-item" disabled={!!busy} onClick={() => preview({kind:'query',title:'Thread activity',ask:'Expandable thread activity by phase',
                  query:{source:'threads',groupBy:'statusClass',measure:'count'},view:'table',html:THREAD_LAYOUT,refreshMin:5},true)}>
                  <span className="ha-name">Thread activity cards</span><span className="muted">Expand each phase to see its live thread count.</span>
                </button>
                <button className="ha-item" disabled={!!busy} onClick={()=>preview({kind:'data',metric:'waiting_on_you',title:'Review checklist',
                  ask:'Show my waiting questions in review order',view:'table',appearance:{start:'#008a83',end:'#5fcca3',opacity:95,glass:false,checklist:true}},true)}>
                  <span className="ha-name">Review checklist</span><span className="muted">Track what you’ve read in this view. Keep every decision open.</span>
                </button>
                <button className="ha-item" disabled={!!busy} onClick={()=>preview({kind:'query',title:'Branch readiness',view:'table',onChange:true,
                  query:{source:'branches',groupBy:'readiness',measure:'count'},appearance:{start:'#9959da',end:'#fa795d',opacity:95,glass:false,layout:'cards'}},true)}>
                  <span className="ha-name">Branch readiness</span><span className="muted">Separate missing checks from known blockers across local branches.</span>
                </button>
                <button className="ha-item" disabled={!!busy} onClick={()=>preview({kind:'query',title:'Open tickets by feature',view:'table',onChange:true,
                  query:{source:'tickets',groupBy:'feature',measure:'count',filters:[{field:'status',op:'neq',value:'done'},{field:'status',op:'neq',value:'dropped'}]},
                  appearance:{start:'#ce592d',end:'#f0ae50',opacity:95,glass:false,layout:'bars'}},true)}>
                  <span className="ha-name">Open tickets by feature</span><span className="muted">Compare remaining ticket counts across Plan features. Excludes completed and dropped work.</span>
                </button>
                {metrics.filter(m => !place || m.id !== 'project_status').map(m =>
                  <button key={m.id} className="ha-item" disabled={!!busy} onClick={() => preview({
                    kind: 'data', metric: m.id, title: m.label, ask: m.label, view: m.defaults.view,
                    days: m.defaults.days, groupBy: place && m.defaults.groupBy === 'project' ? 'none' : m.defaults.groupBy,
                  }, true)}><span className="ha-name">{m.label}</span><span className="muted">{m.what}</span></button>)}
              </div>
            </details>
            {!busy && library.length > 0 && <RemovedWidgets items={library} place={place?.id ?? ''} changed={id => {
              const reveal = id && !words.trim() && !currentJob.current;
              if (reveal) close();
              libraryChanged(reveal ? id : undefined);
            }} notify={notify}/>}
            </>}
          </>}
          {!transfer && !choosingSource && result && spec && <>
            <div className="wm-visual">
            <div className="wm-preview-heading">
              <span className="wm-caption">Preview <span className="muted wm-scope" title={scopeLabel}>· {scopeLabel}{updates && ' · ' + updates}</span></span>
              {author && <span className="muted">{author}</span>}
              {place && <label className="wm-destination">Show on
                <select className="field" value={destination} disabled={!!busy} onChange={e=>setDestination(e.target.value as ProjectWidgetPage)}>
                  {(Object.keys(projectWidgetPages) as ProjectWidgetPage[]).filter(p=>visiblePage(p,!!canUseRepo)===p)
                    .map(p=><option value={p} key={p}>{projectWidgetPages[p]}</option>)}
                </select>
              </label>}
            </div>
            <section ref={previewPane} tabIndex={-1} data-snapshot-root="" aria-label="Widget preview" style={surface(spec.appearance)} data-glass={spec.appearance?.glass} className={'wm-preview' + (busy === 'preview' || briefChanged ? ' busy' : '')}>
              <div className="home-sec"><span className="home-sec-title">{spec.title}</span>
                {result.data && (!spec.html || linkedLayout(spec)) && !busy && !briefChanged && <CopyImage title={spec.title} context={scopeLabel} />}
              </div>
              <div data-snapshot-content="">
                {briefChanged ? <p className="help">Update the preview to review the revised brief.</p> : <WidgetBody r={result} nav={NO_NAV} onPlotReady={setRenderedPlot}
                  onCanvasLayout={dirtyHtml||busy||preparing?undefined:html=>edit({html})} />}
                {result.note && <p className="wg-note muted">{result.note}</p>}
              </div>
            </section>
            </div>
            <div className="wm-change">
            {spec.activity ? <div className="wm-source-summary">
              <button className="btn small" disabled={!!busy} onClick={()=>{setError('');setActivity(spec.activity!.filter);setChoosingSource(true);}}>Edit filters</button>
              {!spec.activity.filter.compare && spec.activity.filter.service!=='connected' && spec.activity.filter.service!=='tools' && <div className="seg small" style={{justifySelf:'start'}} role="group" aria-label="Chart type">
                {(['bars','line'] as const).map(view=><button key={view} className={spec.view===view?'sel':''} aria-pressed={spec.view===view}
                  disabled={!!busy || (view==='line' && spec.activity?.filter.days===1)} onClick={()=>{
                    if (!result.data || result.data.kind!=='series') return;
                    setUndo(result);setResult({...result,spec:{...spec,view},data:{...result.data,chart:view}});
                  }}>{VIEW_LABEL[view]}</button>)}
              </div>}
            </div> : file?<div>
              <strong>Local snapshot</strong>
              <p className="help">The saved widget keeps these rows on this device. Import a new file to update them.</p>
              <FileSource prior={spec} preview={s=>void preview(s,true)} fail={setError} processing={setPreparing} disabled={!!busy||preparing}/>
            </div>:prompt}
            <div className="wa-line">
              {undo && <button className="btn small" disabled={!!busy} onClick={()=>{setResult(undo);setUndo(undefined);setError('');setAuthor('');}}>Undo edit</button>}
              {original && (undo || result !== original || choice !== original.spec.designer) && <button className="btn ghost small" disabled={!!busy} onClick={()=>{setResult(original);setUndo(undefined);setWords('');setError('');setChoice(original.spec.designer);setReviewedBrief(briefInputs(original.spec));setAuthor('');}}>Reset draft</button>}
            </div>
            {result.data && (!spec.activity || spec.activity.filter.service==='tools') && spec.kind!=='brief' && <CanvasEditor onDirty={setDirtyHtml} key={spec.id} data={result.data} spec={spec} disabled={!!busy||preparing} apply={html=>edit({html,appearance:spec.appearance?.layout?{...spec.appearance,layout:undefined}:spec.appearance})}/>}
            <WidgetAppearance spec={spec} data={result.data} disabled={!!busy} change={appearance=>edit({appearance})}/>
            {spec.connector && source ? <div className="wm-source-summary">
              <span title={spec.connector.tool.server + ' / ' + spec.connector.tool.tool}>
                <strong>{source.label}</strong> · {[source.via, source.action, hostNames[spec.connector.tool.provider], spec.connector.mode === 'snapshot' && 'Manual snapshot'].filter(Boolean).join(' · ')}
              </span>
              <span className="help">Scope · {[spec.connector.scopePath && 'Task field ' + spec.connector.scopePath, spec.connector.scopeArgPath && 'Tool input ' + spec.connector.scopeArgPath].filter(Boolean).join(' and ')} = {spec.connector.scopeValue}</span>
              <button className="btn small" onClick={() => { setError(''); setChoosingSource(true); }} disabled={!!busy}>{spec.connector.mode === 'snapshot' ? 'Import another result' : 'Edit task mapping'}</button>
            </div> : null}
            <details className="wm-options">
              <summary>Widget settings</summary>
              <div className="form-grid wm-form">
                <label htmlFor={formId + '-title-input'}>Title</label>
                <input id={formId + '-title-input'} className="field" value={spec.title} disabled={!!busy} maxLength={80} onChange={e => edit({ title: e.target.value })} />
                {views.length > 1 && <>
                  <span>Show as</span>
                  <div className="seg small" role="group" aria-label="Show as">
                    {views.map(v => <button key={v} className={spec.view === v ? 'sel' : ''} aria-pressed={spec.view === v} disabled={!!busy}
                      onClick={() => preview({ ...spec, view: v })}>{VIEW_LABEL[v]}</button>)}
                  </div>
                </>}
                {groups.length > 1 && spec.view !== 'stat' && <>
                  <span>Split</span>
                  <div className="seg small" role="group" aria-label="Split">
                    {groups.map(g => <button key={g} className={spec.groupBy === g ? 'sel' : ''} aria-pressed={spec.groupBy === g} disabled={!!busy}
                      onClick={() => preview({ ...spec, groupBy: g })}>{GROUP_LABEL[g]}</button>)}
                  </div>
                </>}
                {spec.query?.source === 'commits' && spec.query.months && <>
                  <label htmlFor={formId + '-months'}>Window</label>
                  <select id={formId + '-months'} className="field" value={spec.query.months} disabled={!!busy}
                    onChange={e => void preview({...spec,query:{...spec.query!,months:Number(e.target.value)}})}>
                    {[...new Set([1,3,6,12,24,36,spec.query.months])].sort((a,b) => a-b).map(m =>
                      <option key={m} value={m}>{m === 1 ? 'This month' : 'Last ' + m + ' months'}</option>)}
                  </select>
                </>}
                {(info?.windowed || spec.query?.source === 'landings' || (spec.query?.source === 'commits' && spec.query.days)) && <>
                  <label htmlFor={formId + '-window'}>Window</label>
                  <select id={formId + '-window'} className="field" value={spec.query?.days ?? spec.days ?? 7} disabled={!!busy}
                    onChange={e => { const days = Number(e.target.value); void preview(spec.query ? { ...spec, query: { ...spec.query, days } } : { ...spec, days }); }}>
                    {[...new Set([...WINDOWS, spec.query?.days ?? spec.days ?? 7])].sort((a, b) => a - b).map(d =>
                      <option key={d} value={d}>{d === 1 ? 'Today' : `Last ${d} days`}</option>)}
                  </select>
                </>}
                {spec.kind === 'brief' && <>
                  <label htmlFor={formId + '-prompt'}>Brief instructions</label>
                  <textarea id={formId + '-prompt'} className="field" rows={2} value={spec.prompt ?? ''} disabled={!!busy}
                    maxLength={600} onChange={e => edit({ prompt: e.target.value })} />
                </>}
                {!file && !place && (projects.length > 1 || missingScope) && <>
                  <span>Projects</span>
                  <div className="wm-projects" role="group" aria-label="Projects">
                    {missingScope && projects.length > 0 &&
                      <button className="btn small" disabled={!!busy} onClick={() => setScope([])}>Use all current projects</button>}
                    {projects.map(p => {
                      const on = !spec.projects.length || spec.projects.includes(p.id);
                      return <button key={p.id} className={'btn small' + (on ? ' sel' : '')} aria-pressed={on}
                        disabled={!!busy || (on && spec.projects.length === 1)} onClick={() => changeScope(p.id)}>{p.name}</button>;
                    })}
                  </div>
                </>}
                {place && <>
                  <span>Width</span>
                  <div className="seg small" role="group" aria-label="Width">
                    {WIDTHS.map(([cols, label]) => <button key={cols} className={width === cols ? 'sel' : ''} aria-pressed={width === cols}
                      disabled={!!busy} onClick={() => edit({ cols })}>{label}</button>)}
                  </div>
                </>}
                {spec.activity ? <><span>Updates</span><span>Only when you refresh</span></> : file?<><span>Updates</span><span>Import a new file</span></>:spec.connector?.mode === 'snapshot' ? <><span>Updates</span><span className="help">Import a new tool result to update this snapshot.</span></> : <><label htmlFor={formId + '-refresh'}>Refresh</label>
                <div>
                  <select id={formId + '-refresh'} className="field" value={spec.onChange ? 'live' : spec.refreshMin} disabled={!!busy} onChange={e => edit(e.target.value === 'live' ? {onChange:true} : {onChange:undefined,refreshMin:Number(e.target.value)})}>
                    {(spec.kind==='query' || spec.kind==='data') && <option value="live">When source data changes</option>}
                    {refresh.filter(m => m === 0 || (spec.kind === 'brief' ? m >= 60 : spec.kind === 'connector' ? m >= 15 : true)).map(m =>
                      <option key={m} value={m}>{refreshLabel(m)[0].toUpperCase() + refreshLabel(m).slice(1)}</option>)}
                  </select>
                  <div className="help">{spec.kind === 'connector' ? (spec.refreshMin ? 'Saving this schedule authorizes repeated reads of the selected tool while Nethos is running.' : 'Use Refresh on the widget to read the selected tool again.') : spec.kind === 'brief' ? 'Each refresh asks your connected model to write the brief.' : 'Refresh recalculates the widget from the current data.'}</div>
                </div></>}
              </div>
            </details>
            {original && <details className="wm-options wm-manage">
              <summary>Manage widget</summary>
              <div className="wa-line">
                {canCopy && <button className="btn small" title="Make an independent copy with manual refresh" disabled={!canSave} onClick={()=>void save(true)}>Save a copy</button>}
                {!file && !spec.activity && <button className="btn small" disabled={!!busy} onClick={() => { setError(''); setTransfer('export'); }}>Share saved widget</button>}
                {original.spec.previousAppearance!==undefined && <button className="btn small" disabled={!!busy} onClick={()=>edit({appearance:original.spec.previousAppearance??undefined})}>Previous appearance</button>}
                <button className="btn ghost small wm-remove" disabled={!!busy} onClick={remove}>{busy === 'remove' ? <Spinner /> : 'Remove from dashboard'}</button>
              </div>
            </details>}
            {spec.kind === 'brief' && (briefChanged || result.error || !result.data) &&
              <button className="btn small" disabled={!!busy || !spec.prompt?.trim()} onClick={() => preview(spec)}>Update brief preview</button>}
            {place && !file && !spec.activity && !spec.connector && error && <button className="btn small" disabled={!!busy} onClick={() => { setError(''); setChoosingSource(true); }}>Use a connected tool</button>}
            </div>
          </>}
          {busy && busy !== 'save' && busy !== 'remove' && <div className="wm-status" role="status"><Spinner />{busy === 'draft' ? (job?.state === 'checking' ? 'Checking the preview against your data…' : 'Designing with ' + (choice ? choice.provider === 'codex-cli' ? 'Codex' : 'Claude Code' : defaultDesigner) + '…') : 'Preparing the preview…'}</div>}
          {error && <p role="alert" className="wg-error">{error}</p>}
          {error && job?.choices && <div className="wm-examples" aria-label="Choose a field">{job.choices.map(s =>
            <button key={s} className="btn small" disabled={!!busy} onClick={() => {setWords(s);void draft(s);}}>{s}</button>)}</div>}
        </div>
        {sourceReviewOpen && <div className="modal-foot wm-source-actions" ref={setSourceFooter}/>}
        {!transfer && !sourceReviewOpen && (result || busy || choosingSource) && <div className="modal-foot">
          {result && !editing && !choosingSource && <button className="btn ghost" disabled={!!busy} onClick={() => {
            if (currentJob.current) void api.design(currentJob.current,'discard').catch(() => {});
            currentJob.current=undefined;setJob(undefined);
            setResult(undefined); setReferences({}); setUndo(undefined); setWords(''); setAuthor(''); setError(''); setReviewedBrief('');
          }}>Start over</button>}
          <span className="spacer" />
          {busy === 'draft' && <button className="btn" disabled={!job || job.id !== currentJob.current} onClick={() => void leave(true)}>Continue in background</button>}
          <button className="btn" onClick={() => void leave(false)} disabled={locked || (busy === 'draft' && job?.id !== currentJob.current)}>{choosingSource && !editing ? 'Close' : 'Cancel'}</button>
          {result && (!choosingSource || editing) && <button className={refining ? 'btn' : 'btn primary'} disabled={!canSave} onClick={()=>void save()}>
            {busy === 'save' && <Spinner />}{editing ? 'Save changes' : place ? 'Add to '+projectWidgetPages[destination] : 'Add to Home'}
          </button>}
        </div>}
      </dialog>
  );
}
