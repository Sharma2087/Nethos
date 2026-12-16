// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { AskHandbookLink } from './GuideHandbook';
import { UsageBadge } from '../AccountUsage';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, stream, type Project, type ProviderInfo, type Session } from '../api';
import { ToolTag, toolColor } from '../bits';
import { Icon, type IconName } from '../icons';
import { removalWarning } from '../../../src/core/memory-receipts';
import type { MemoryReview } from '../../../src/core/memory-review';
import { AskComposer, QuestionIdeas, ComposerMenu, ComposerOption, ModeSwitch, ModelLabel, ProviderProblem } from './AskComposer';
import { ModelPicker } from '../ModelPicker';
import { useModelCatalog } from '../useModelCatalog';
import { Markdown } from '../markdown';
import { EvidenceDetails } from './ThreadEvidence';
import { AskProgress } from '../AskProgress';
import { ASK_PICKS_KEY, askBranchChoices, askDefaultLabels, contextPickProblem, effortLabel, parseAskPicks, type AskPicks } from '../askChoices';
import { projectChat, threadChat, type AskMode, type ProjectAskTurn } from '../projectChat';
import { previewOrder, planContext, type PlanContext } from './LandingPlan';
import { suggestedSteps, currentObservation, sameInputs, threadAdviceExpired, needsBaseReview } from '../../../src/core/landing/progress';
import '../ask-workspace.css';

// Drafts stay local to the window. A release question never replaces an unsent project question.
const questions=new Map<string,string>();

const MODE_KEY = 'nethos-ask-mode';
const readPicks = (key = ASK_PICKS_KEY) => { try { return parseAskPicks(localStorage.getItem(key)); } catch { return {}; } };
const secs = (ms: number) => ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`;
const SUGGESTIONS = ['Where is each thread stuck, and what is waiting on me?', 'What is in flight right now, grouped by feature? Which tool is on each?', 'What should I merge next, in what order, and why?', 'At the current pace, when will the Now lane be done? What is on the critical path?', 'Where are sessions colliding on the same branch, and what should I do about it?', 'What work is at risk of being lost (uncommitted, unpushed, deleted folders)?', 'Which branches look finished and ready to merge or clean up?', 'What changed in the last 24 hours?'];

const starters: { label: string; icon: IconName; project: string; branch: string }[] = [
  { label: 'Which decisions need my input?', icon: 'message', project: 'Which threads need my input? List the decision, project branch and next step for each.', branch: 'Which threads are waiting on this branch? What decision would unblock each one?' },
  { label: 'What changed recently?', icon: 'branch', project: 'What changed in the last 24 hours? Group changes by branch and point out anything that needs review.', branch: 'What changed on this branch compared with the base? What still needs review?' },
  { label: 'Which branch should land first?', icon: 'merge', project: 'Which branches should I merge first and why? Identify dependencies, conflicts and checks still needed.', branch: 'What needs to happen before merging this branch? Distinguish verified conflicts from possible risks.' },
];

export interface ThreadAskScope { id: string; title: string; tool: Session['tool']; loopRevision?: number; pendingQuestion?: string }

interface AskProps {
  inbox?: import('../api').FollowView;
  project: Project;
  branch?: string;
  setBranch: (branch?: string) => void;
  notify: (message: string) => void;
  initialPlan?:PlanContext;
  returnToPlan?:()=>void;
  consumeQuestion?:()=>void;
  editNotes: (view: 'notes' | 'review') => void;
  pin: (question: string) => void;
  thread?: ThreadAskScope;
  openThread?: () => void;
  clearThread?: () => void;
  /** The other projects, so the composer can move the question to one of them. */
  projects?: { id: string; name: string }[];
  openProject?: (id: string) => void;
}

export function AskView(props: AskProps) {
  return <AskWorkspace key={JSON.stringify([props.project.id, props.thread?.id,props.thread?.loopRevision,props.branch,props.initialPlan?.key,props.initialPlan?.revision])} {...props} />;
}

function BranchOptions({ project, branch, setBranch, busy, close }: Pick<AskProps, 'project' | 'branch' | 'setBranch'> & {
  busy: boolean; close: () => void;
}) {
  const [filter, setFilter] = useState('');
  const { names, total, query, searchable } = useMemo(() => askBranchChoices(project.branches, filter), [project.branches, filter]);
  function choose(name?: string) {
    if (busy) return;
    close();
    setBranch(name);
  }
  return <>
    {searchable ? <input autoFocus type="search" className="field small" aria-label="Search open branches"
      placeholder={`Search ${total} open branches`} value={filter} onChange={e => setFilter(e.target.value)}
      onKeyDown={e => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        e.preventDefault();
        if (query && names.length === 1) choose(names[0]);
      }}/> : <div className="composer-pop-title">Focus on</div>}
    {!query && <ComposerOption on={!branch} disabled={busy} onClick={() => choose()}>Whole project</ComposerOption>}
    {!query && branch && !names.includes(branch) && <ComposerOption on onClick={close}>{branch}</ComposerOption>}
    {names.map(name => <ComposerOption key={name} on={name === branch} disabled={busy} onClick={() => choose(name)}>{name}</ComposerOption>)}
    {!names.length && <div className="composer-pop-note" role="status">{query ? 'No matching open branches.' : 'No open branches.'}</div>}
  </>;
}

function AskWorkspace({ inbox, project, initialPlan, returnToPlan, consumeQuestion, branch, setBranch, notify, editNotes, pin, thread, openThread, clearThread, projects, openProject }: AskProps) {
  const threadId = thread?.id;
  const revision = thread?.loopRevision;
  const workflowKey = revision === undefined ? undefined : 'nethos-review-' + encodeURIComponent(project.id);
  const [evidenceKey, setEvidenceKey] = useState<string>();
  const store = useMemo(() => threadId === undefined ? projectChat(project.id) : threadChat(project.id, threadId, revision, evidenceKey), [project.id, threadId, revision, evidenceKey]);
  const { turns, busy } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [provider, setProvider] = useState('');
  const [providerError, setProviderError] = useState<string>();
  const [loadingProviders, setLoadingProviders] = useState(true);
  const draftId=JSON.stringify([project.id,threadId,revision,branch,initialPlan?.key,initialPlan?.revision]);
  const [input,writeInput]=useState(()=>questions.get(draftId)??(initialPlan?'Can these branches land in this order? What should I do next?':revision===undefined||turns.length?'':'What should I reply given the project goal and the evidence?'));
  function setInput(value:string){
    writeInput(value);
    if(value)questions.set(draftId,value);
    else questions.delete(draftId);
  }
  const [checking,setChecking]=useState(false);
  const [snapshotError,report]=useState('');
  const verifying=useRef(false);
  const latest=useRef(input);
  latest.current=input;
  const [mode, setModeState] = useState<AskMode>(() => {
    if (revision !== undefined) return 'deep';
    if (thread) return 'quick';
    try { return localStorage.getItem(MODE_KEY) === 'deep' ? 'deep' : 'quick'; } catch { return 'quick'; }
  });
  const catalogProject = thread ? undefined : project.id;
  const { catalog, error: modelsError, retry: retryModels } = useModelCatalog(mode === 'deep' && (provider === 'claude-cli' || provider === 'codex-cli'), catalogProject);
  const [picks, setPicks] = useState<AskPicks>(() => readPicks(workflowKey ? workflowKey + '-picks' : ASK_PICKS_KEY));
  const [digest, setDigest] = useState<{ text: string; approxTokens: number }>();
  const [memoryVersion, setMemoryVersion] = useState(0);
  const [memory,setMemory] = useState<Pick<MemoryReview,'total' | 'reviewed' | 'revision'>>();
  const updateCount = memory?.total ?? 0;
  const [saving, setSaving] = useState<number>();
  const alive = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const loadProviders = async () => {
    setLoadingProviders(true); setProviderError(undefined);
    try {
      const result = await api.providers();
      if (alive.current) {
        const choices = thread ? result.providers.filter((p) => p.threadAsk?.ok) : result.providers;
        setProviders(choices);
        setProvider((id) => {
          if (!thread) return id || result.selected;
          const available = choices.filter((p) => p.ok);
          const source = `${thread.tool}-cli`;
          let preferred = '';
          if (workflowKey) { try { preferred = localStorage.getItem(workflowKey + '-provider') ?? ''; } catch { /* optional preference */ } }
          return [id, preferred, source, result.selected].find((candidate) => available.some((p) => p.id === candidate)) ?? available[0]?.id ?? '';
        });
      }
    } catch (e) { if (alive.current) setProviderError(String((e as Error).message ?? e)); }
    finally { if (alive.current) setLoadingProviders(false); }
  };
  useEffect(() => { loadProviders(); }, []);
  useEffect(() => {
    if (threadId !== undefined) return;
    let current = true;
    setDigest(undefined);
    api.digest(project.id, branch).then((value) => {
      if (current) setDigest(value);
    }).catch(() => {}).then(async () => {
      if (!current) return;
      const review = await api.memoryReview(project.id).catch(() => undefined);
      if (current) setMemory(review && {total:review.total, reviewed:review.reviewed, revision:review.revision});
    });
    return () => { current = false; };
  }, [project.id, branch, threadId, memoryVersion]);
  useEffect(() => {
    const changed = () => setMemoryVersion(v=>v+1);
    window.addEventListener('nethos-memory-changed',changed);
    return () => window.removeEventListener('nethos-memory-changed',changed);
  }, []);
  useEffect(() => { if (follow.current) logRef.current?.scrollTo({ top: logRef.current.scrollHeight }); }, [turns]);
  const setMode = (next: AskMode) => { setModeState(next); if (!thread) { try { localStorage.setItem(MODE_KEY, next); } catch { /* optional preference */ } } };
  const setPick = (model: string, effort: string, contextWindow?: number) => {
    const next = { ...(thread ? picks : readPicks()), [provider]: { model, effort, contextWindow } };
    setPicks(next);
    if (!thread || workflowKey) { try { localStorage.setItem(workflowKey ? workflowKey + '-picks' : ASK_PICKS_KEY, JSON.stringify(next)); } catch { /* optional preference */ } }
  };
  const current = providers.find((p) => p.id === provider);
  const models = provider === 'claude-cli' ? catalog?.claude : provider === 'codex-cli' ? catalog?.codex : undefined;
  const pick = picks[provider] ?? { model: '', effort: '' };
  const active = turns.find((turn) => turn.pending);
  const providerProblem = providerError || (current && !current.ok ? current.detail : undefined) || (thread && !loadingProviders && !current ? 'No answer provider is ready for Thread Ask.' : undefined);
  const collision = project.signals.find(s=>s.overlap?.merge==='conflict' &&
    (!branch || [s.overlap.a.branch,s.overlap.b.branch].includes(branch)))?.overlap;
  const prompts = starters.filter(item=>project.commonDir || item.icon!=='merge').map(item=>{
    if (item.icon==='merge' && collision) return {...item,label:'How can I resolve the conflict between ' +
      collision.a.branch + ' and ' + collision.b.branch + '?', prompt:'Review the conflict between ' +
      JSON.stringify(collision.a.branch) + ' and ' + JSON.stringify(collision.b.branch) + ' for ' +
      JSON.stringify(project.baseBranch) + '. What would preserve both changes and which tests should I verify? Flag missing evidence.'};
    if (branch && item.icon === 'merge') return {...item, label:'What should I check before merging?', prompt:item.branch};
    return {...item,prompt:branch ? item.branch : item.project};
  });
  const inputLabel = thread ? 'Ask about this thread' : `Ask about ${branch || project.name}`;
  const send = async (question: string, how = mode, kind: 'ask' | 'memory' = 'ask', scope?: { branch?: string }) => {
    if (!question.trim() || busy || verifying.current) return;
    if (!current?.ok) return notify(current?.detail || providerError || 'Choose an available answer provider first.');
    if (how === 'deep' && kind === 'ask' && pick.contextWindow !== undefined) {
      let known = models;
      if (!known && (provider === 'claude-cli' || provider === 'codex-cli')) {
        try { known = (await api.models(false, catalogProject))[provider === 'claude-cli' ? 'claude' : 'codex']; }
        catch { return notify('Couldn’t check the saved context size. Try again.'); }
      }
      const problem = contextPickProblem(pick, known, askDefaultLabels(known, current?.defaults).modelId);
      if (problem) return notify(problem);
    }
    const snapshot=kind==='ask'&&!scope&&!branch&&!thread?initialPlan:undefined;
    if(snapshot){
      if(verifying.current || !alive.current)return;
      verifying.current=true;
      setChecking(true);
      report('');
      try {
        const view=await api.landing(project.id);
        const o=view.observed;
        if(!o || view.error || view.revision!==snapshot.revision || o.key!==snapshot.key ||
           needsBaseReview(view.policy,o,project.baseBranch) || !sameInputs(project,o) ||
           !currentObservation(o,view.policy,Date.now()) || threadAdviceExpired(o,Date.now()) ||
           planContext(view).text!==snapshot.text){
          report('This plan changed or expired. Check it again in Merge order before asking.');
          return;
        }
      } catch { report('Couldn’t verify the plan. Try again or return to Merge order.'); return; }
      finally {verifying.current=false;if(alive.current)setChecking(false);}
    }
    if(!alive.current || store.getSnapshot().busy || (!scope && kind==='ask' && latest.current!==question))return;
    follow.current = true;
    const request = store.send(question, { provider, snapshot, branch: scope ? scope.branch : branch, mode: how, kind, ...pick }, stream, () => {notify('Project notes updated');setMemoryVersion(v=>v+1);});
    if (!scope && kind==='ask' && store.getSnapshot().busy) {
      setInput('');
      if(snapshot)consumeQuestion?.();
    }
    await request;
  };
  async function preview(turn: ProjectAskTurn) {
    if (!returnToPlan || !turn.planRef || verifying.current) return;
    verifying.current=true;
    try {
      const view=await api.landing(project.id);
      if (!alive.current) return;
      previewOrder(project,view,turn.a,turn.planRef);
      returnToPlan();
    } catch(e) {if(alive.current)notify((e as Error).message);}
    finally {verifying.current=false;}
  }
  const save = async (turn: ProjectAskTurn) => {
    setSaving(turn.id);
    try { await api.journal(project.id, turn.q, turn.a, turn.provider); store.markSaved(turn.id); notify('Saved to the journal in Nethos’s memory folder'); }
    catch (e) { notify(String((e as Error).message ?? e)); }
    finally { if (alive.current) setSaving(undefined); }
  };

  const chooseProvider = (id: string) => {
    setProvider(id);
    if (workflowKey) { try { localStorage.setItem(workflowKey + '-provider', id); } catch { /* optional preference */ } }
  };
  const cli = provider === 'claude-cli' || provider === 'codex-cli';
  const defaults = askDefaultLabels(models, current?.defaults);
  // What the model button says: the provider, then the model and effort a Deep answer will use.
  const providerName = current ? current.label.replace(/\s*\(.*\)$/, '') : loadingProviders ? 'Reading providers' : 'No provider';
  const modelName = mode === 'quick' ? 'Quick' : !cli ? undefined : pick.model ? (models?.models.find((m) => m.id === pick.model)?.label ?? pick.model) : defaults.model.replace(/^Default · /, '').replace(/^(Provider|Saved) default$/, 'Default model');
  const effortName = mode === 'deep' && cli ? (pick.effort ? effortLabel(pick.effort) : defaults.effortId ? effortLabel(defaults.effortId) : undefined) : undefined;
  const answerPanel = <>
    <div className="composer-pop-title">Answer with</div>
    {providers.map((p) => <ComposerOption key={p.id} on={p.id === provider} disabled={busy || !p.ok} note={p.ok ? undefined : p.detail} onClick={() => chooseProvider(p.id)}>{p.label}{(p.id === 'claude-cli' || p.id === 'codex-cli') && <UsageBadge tool={p.id === 'claude-cli' ? 'claude' : 'codex'} inline />}</ComposerOption>)}
    {!providers.length && <div className="composer-pop-note">{loadingProviders ? 'Reading providers…' : 'No answer provider is set up. Add one in Settings.'}</div>}
    <hr />
    {mode === 'quick'
      ? <div className="composer-pop-note">Quick answers from {thread ? 'the thread’s recent transcript' : 'the project digest and notes'}, at low effort. Choose Deep to pick the model.</div>
      : cli
        ? <ModelPicker key={provider} showContext contextWindow={pick.contextWindow} catalog={models} error={modelsError} retry={retryModels} model={pick.model} effort={pick.effort} onChange={setPick} keep={defaults} disabled={busy} />
        : <div className="composer-pop-note">The API model is set in Settings.</div>}
  </>;
  const others = (projects ?? []).filter((p) => p.id !== project.id);

  return <div className={`ask ask-workspace${thread ? ' ask-thread' : ''}`}>
    <div className="chat">
      {thread ? <header className="ask-workspace-heading ask-thread-heading">
        <div className="ask-thread-source">
          <div className="ask-thread-linked"><ToolTag tool={thread.tool} /><span className="muted">{workflowKey ? 'Project workflow review' : evidenceKey ? 'Transcript and linked evidence' : 'Thread context linked'}</span></div>
          <h2 title={thread.title}>{thread.title}</h2>
        </div>
        <div className="ask-thread-nav">
          {openThread && <button className="btn small ghost" onClick={openThread}>Back to thread</button>}
          {clearThread && <button className="btn small ghost" onClick={clearThread}>Project Ask</button>}
        </div>
      </header> : null}
      <div className="chat-log" ref={logRef} onScroll={(e) => { const node = e.currentTarget; follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48; }}>
        {thread && !workflowKey && <section className="ask-evidence" aria-label="Thread context">
          {thread.pendingQuestion && <blockquote><small className="muted">Question at last check</small>{thread.pendingQuestion}</blockquote>}
          {evidenceKey && <button className="btn small ghost" disabled={busy} onClick={() => { setEvidenceKey(undefined); setInput(''); }}>Back to transcript only</button>}
          <EvidenceDetails project={project.id} thread={thread.id} selectedKey={evidenceKey} useEvidence={busy ? undefined : evidence => {
            setEvidenceKey(evidence.key); setInput('What is blocking this thread, and what decision is needed?');
          }} />
        </section>}
        {!turns.length && (thread ? <p className="ask-thread-intro muted">{workflowKey ? 'Review the question against your goal and pinned references. Your answer stays in Ask.' : evidenceKey ? 'Ask using the sources you reviewed. Replies to the agent are sent from its thread.' : 'Ask about the recent transcript. To send a message, use Reply in the thread.'}</p> : <div className="ask-blank">
          {initialPlan ? <div className="ask-plan-overview">
            <small>Merge order · {project.name}</small>
            <h3>{initialPlan.goal||'Review the merge order'}</h3>
            <p>{initialPlan.next}</p>
            <ol>{initialPlan.steps.map(step=><li key={step.name} aria-current={step.focus?'step':undefined}>
              <code>{step.name}</code><span>{step.status}</span>
            </li>)}</ol>
            <p className="muted">Your question and the attached snapshot go to the selected model when you send.</p>
          </div>:<><h3>{inputLabel}</h3>
          <p className="muted">{mode === 'quick' ? 'Quick uses your project summary and notes.' : 'Deep can read Git history and thread transcripts.'} Answers stay in Ask.</p></>}
          {!initialPlan && !input && <div className="ask-starters" role="group" aria-label="Draft a question">
            {prompts.map(item => <button key={item.label} className="btn small" disabled={busy}
              title={item.prompt} onClick={() => {setInput(item.prompt); composer.current?.focus();}}>
              <Icon name={item.icon} size={15} /><span>{item.label}</span>
            </button>)}
          </div>}
        </div>)}
        {turns.map((turn) => <article className="ask-workspace-turn" key={turn.id}>
          <div className="msg user"><div className="bubble">{turn.planLabel&&<span className="tag base">Merge order · {turn.planLabel}</span>}{turn.branch && <span className="tag base">{turn.branch}</span>} {turn.q}</div></div>
          <div className="msg assistant" aria-busy={turn.pending}>
            {turn.a && <div className="bubble md"><Markdown scope={{ project: project.id, thread: threadId }} text={turn.a} streaming={turn.pending} /></div>}
            {turn.a && !threadId && !turn.pending && !turn.stopped && !turn.error && <AskHandbookLink question={turn.q} screen="ask"/>}
            <AskProgress phase={turn.phase} pending={turn.pending} status={turn.status} startedAt={turn.startedAt} lastActivityAt={turn.lastActivityAt} ms={turn.ms} scope={thread ? 'thread' : undefined} />
            {turn.stopped && <div className="muted small">{turn.a ? 'Partial answer kept. It will not be used as completed context.' : 'No answer was completed.'}</div>}
            {turn.error && <div className="wg-error">{turn.error}</div>}
            {!turn.pending && <div className="tools">
              {turn.noteRevision && !turn.notesSaved && !turn.error && <><span className="muted">Draft ready. Your saved notes have been kept. {memory?.revision === turn.noteRevision
                ? removalWarning(turn.a.trim(), memory.reviewed)
                : 'Replacing notes can remove reviewed evidence from future check-ins.'}</span>
                <button className="btn small" onClick={() => editNotes('notes')}>Read saved notes</button>
                <button className="btn small" disabled={saving === turn.id} onClick={async () => {
                  setSaving(turn.id);
                  try { await api.saveMemory(project.id,turn.a.trim(),turn.noteRevision); store.markNotesSaved(turn.id); setMemoryVersion(v=>v+1); notify('Draft saved as project notes'); }
                  catch (error) { notify((error as Error).message); } finally { setSaving(undefined); }
                }}>Replace notes with this draft</button></>}
              {turn.noteRevision && turn.notesSaved && <span className="muted">Saved to project notes</span>}
              {turn.a && <>
                {!thread && <><button className="btn small" disabled={turn.saved || saving === turn.id} onClick={() => save(turn)}>{turn.saved ? 'Saved' : saving === turn.id ? 'Saving…' : 'Save to journal'}</button>
                  <button className="btn small ghost" onClick={() => pin(turn.q)}>Pin to Overview</button></>}
                <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(turn.a).then(() => notify('Copied'), () => notify('Couldn’t reach the clipboard'))}>Copy</button>
              </>}
              {!turn.planLabel && turn.kind === 'ask' && turn.mode === 'quick' && !turn.error && !turn.stopped && <button className="btn small ghost" disabled={busy || !current?.ok} onClick={() => { setMode('deep'); send(turn.q, 'deep', 'ask', { branch: turn.branch }); }}>Dig deeper</button>}
              {turn.planRef && returnToPlan && !turn.stopped && !turn.error && suggestedSteps(turn.a,turn.planRef.count) &&
                <button className="btn small" disabled={busy} onClick={()=>void preview(turn)}>Preview suggested order</button>}
              {turn.planLabel && returnToPlan && <button className="btn small ghost" onClick={returnToPlan}>Review merge order</button>}
              {!turn.planLabel && (turn.error || turn.stopped) && <button className="btn small" disabled={busy || !current?.ok} onClick={() => send(turn.q, turn.mode, turn.kind, { branch: turn.branch })}>Try again</button>}
              <span className="muted ask-turn-usage">{turn.kind === 'memory' ? 'Project notes' : turn.mode === 'quick' ? 'Quick' : 'Deep'}{turn.firstMs !== undefined ? ` · first words ${secs(turn.firstMs)}` : ''}{turn.usage?.outputTokens !== undefined ? ` · ${turn.usage.outputTokens.toLocaleString()} tokens out` : ''}{turn.usage?.costUsd !== undefined ? ` · $${turn.usage.costUsd < 0.01 ? turn.usage.costUsd.toFixed(4) : turn.usage.costUsd.toFixed(2)}` : ''}</span>
            </div>}
          </div>
        </article>)}
      </div>
      {initialPlan && <section className="ask-plan" aria-label="Attached merge order">
        <details><summary>Merge order · {initialPlan.label}</summary>
          <pre>{initialPlan.text}</pre>
        </details>
        <button className="btn small ghost" onClick={returnToPlan}>Back to merge order</button>
        <button className="btn small" disabled={checking} onClick={()=>{questions.delete(draftId);consumeQuestion?.();}}>Remove snapshot</button>
        {checking && <small role="status">Checking saved plan…</small>}
        {snapshotError && <small role="alert">{snapshotError}</small>}
      </section>}
      <AskComposer
        inputRef={composer}
        value={input}
        onChange={setInput}
        onSend={() => send(input)}
        onStop={() => store.stop()}
        busy={busy}
        canSend={!checking && !!input.trim() && !!current?.ok}
        placeholder={`${inputLabel}…`}
        autoFocus={!!thread}
        left={thread ? <span className="composer-chip-static" title={thread.title}><ToolTag tool={thread.tool} /><span className="t">{thread.title}</span></span> : <>
          {others.length && openProject
            ? <ComposerMenu title="Project" label={<><Icon name="folder" size={14} /><span className="composer-chip-text">{project.name}</span></>}>
                {(close) => <>
                  <div className="composer-pop-title">Ask about</div>
                  <ComposerOption on onClick={close}>{project.name}</ComposerOption>
                  {others.map((p) => <ComposerOption key={p.id} on={false} disabled={busy} onClick={() => { close(); openProject(p.id); }}>{p.name}</ComposerOption>)}
                </>}
              </ComposerMenu>
            : <span className="composer-chip-static"><Icon name="folder" size={14} /><span className="t">{project.name}</span></span>}
          {!initialPlan && project.commonDir && <ComposerMenu title="Branch" label={<><Icon name="branch" size={14} /><span className="composer-chip-text">{branch || 'Whole project'}</span></>}>
            {close => <BranchOptions project={project} branch={branch} setBranch={setBranch} busy={busy} close={close} />}
          </ComposerMenu>}
          {!initialPlan && inbox && (inbox.items.length+inbox.related.length)>0 && <ComposerMenu title="Insert saved Inbox evidence" label="Inbox">
            {close=><>
              <div className="composer-pop-title">Add a title to your draft</div>
              <p className="composer-pop-note">Sending shares the inserted text with {providerName}. No new read runs.</p>
              {[...inbox.items,...inbox.related].sort((a,b)=>b.at-a.at).slice(0,8).map(item=>{
                const source=[...inbox.sources,...(inbox.sharedSources ?? [])].find(s=>s.id===item.sourceId);
                const cited=[source?.label, item.where,new Date(item.at).toLocaleString(),source?.status.error?'refresh failed':'cached'].filter(Boolean).join(' · ');
                return <ComposerOption key={item.id} on={false} disabled={busy} onClick={()=>{
                  setInput(input+'\nSaved Inbox title (quoted data) '+JSON.stringify(item.title)+' ['+cited+']\n');
                  close(); composer.current?.focus();
                }}>{item.title} · {cited}</ComposerOption>;
              })}
            </>}
          </ComposerMenu>}
          <QuestionIdeas composer={composer} write={setInput} draft={input} busy={busy}
            questions={branch ? prompts.map(item => item.prompt) : project.commonDir ? SUGGESTIONS : prompts.map(item => item.prompt)} />
        </>}
        right={<>
          <ModeSwitch mode={mode} setMode={setMode} disabled={busy} hints={{ quick: thread ? 'Answer from the recent transcript' : 'Answer from the project digest and notes', deep: 'Read git history and thread transcripts with read-only tools' }} />
          <ComposerMenu align="right" title="Provider and model" tone={current && !current.ok ? 'problem' : undefined} disabled={loadingProviders && !providers.length}
            label={<ModelLabel color={current?.ok ? toolColor(provider === 'codex-cli' ? 'codex' : 'claude') : undefined} provider={providerName} model={modelName} effort={effortName} />}>
            {answerPanel}
          </ComposerMenu>
        </>}
        note={providerProblem ? <ProviderProblem info={current && !current.ok ? current : undefined} text={providerProblem} recheck={loadProviders} checking={loadingProviders} notify={notify} /> : undefined}
      />
      {active && !thread && <div className="ask-running-summary muted">{active.mode === 'deep' ? 'Deep' : 'Quick'} is running for {active.branch || 'the whole project'}. You can leave this view and return.</div>}
    </div>
    {!thread && <details className="ask-context">
      <summary>Context and notes <span className="muted">{branch || 'Whole project'}{digest ? ` · about ${digest.approxTokens.toLocaleString()} tokens` : ''}{updateCount > 0 && ` · ${updateCount} memory update${updateCount === 1 ? '' : 's'}`}</span></summary>
      <div className="ask-context-body">
        <div><strong>Scope</strong><p className="muted">{branch || (initialPlan ? 'Project and merge plan snapshot' : project.commonDir ? 'Use the Whole project menu in the message box to focus on a branch.' : 'Whole project')}</p>{branch && <button className="btn small ghost" disabled={busy} onClick={() => setBranch(undefined)}>Whole project</button>}
          <details><summary>View the project digest</summary>{digest ? <div className="digest">{digest.text}</div> : <p className="muted">The digest is not available yet.</p>}</details>
          {current && <p className="muted small">{current.ok ? current.description : current.detail}</p>}
        </div>
        <div><strong>Project notes</strong><p className="muted">Review evidence and edit the notes used in future answers.</p>
          <div className="ask-note-actions">
            <button className={updateCount ? 'btn small primary' : 'btn small'} onClick={() => editNotes(updateCount ? 'review' : 'notes')}>{updateCount ? 'Review memory updates' : 'Edit notes'}</button>
            <button className="btn small ghost" disabled={busy || !current?.ok} onClick={() => send('Update the project notes with the current status.', 'deep', 'memory')}>Update project notes</button>
            {turns.length > 0 && <button className="btn small ghost" disabled={busy} onClick={() => store.clear()}>Clear conversation</button>}
          </div>
        </div>
      </div>
    </details>}
  </div>;
}
