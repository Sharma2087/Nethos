// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ModelPicker } from '../ModelPicker';
import type { AskPick } from '../askChoices';
import { AskProgress } from '../AskProgress';
import { Markdown } from '../markdown';
import { Progress, ToolTag } from '../bits';
import { HARBOR_THREADS, SAMPLE_THREAD_IDS, finishSampleTurn, sampleWorkflow } from '../sampleWorkflow';
import { WorkflowMap } from './WorkflowMap';
import { BriefingDialog, MeetingNoteDialog } from './WorkflowDialogs';
import { meetingNoteDrafts, pinMeetingNotes } from '../../../src/core/loops/meeting-notes';
import type { MeetingNoteDraft, LoopReference } from '../../../src/core/loops/preview';
import type { AskMode, AskPhase } from '../projectChat';
import { sampleAnswer, sampleDelivery, SAMPLE_MODEL_CATALOG, SAMPLE_PROJECTS, SAMPLE_THREADS, sampleReceipt, sampleRelease, sampleSprint, type SampleReceipt, type SampleSource } from '../sampleWorkspace';
import '../ask-workspace.css';
import { Icon } from '../icons';
import { JiraIssues } from './JiraIssues';
import { IssueContent } from './JiraIssueInfo';
import { ViewHelp } from './ViewHelp';
import './SampleWorkspace.css';

const STEPS = [
  { id: 'home', title: 'Home', next: 'Open waiting question' },
  { id: 'coordinate', title: 'Threads', next: 'See the workflow' },
  { id: 'workflow', title: 'Workflow', next: 'Check the sprint' },
  { id: 'plan', title: 'Plan', next: 'Ask about the blocker' },
  { id: 'ask', title: 'Ask', next: '' },
] as const;
type Step = typeof STEPS[number]['id'];
type Destination = 'map' | 'tracker' | 'workflow';
const INITIAL_DRAFT = 'Yes. Keep the original error format unless the request includes the API v2 header. Test both cases.';
type SampleRun = { id: number; phase: AskPhase; pending: boolean; startedAt: number; lastActivityAt: number; status?: string; answer: string; ms?: number };

/** Offline fixture state. Copy briefing is an explicit clipboard action. */
export function SampleWorkspace({ close, finish, initialStep = 'home', initialThread = 'compat' }: {
  close: () => void;
  finish?: (target: Destination) => void;
  initialStep?: Step;
  initialThread?: typeof HARBOR_THREADS[number]['id'];
}) {
  // Only “Review in Ask” carries a pinned question. Ordinary navigation opens project Ask.
  const [{step, review}, setRoute] = useState<{step: Step; review?: SampleReviewContext}>({step:initialStep});
  const setStep = (step: Step) => setRoute({step});
  const [resetCount, setResetCount] = useState(0);
  const [harborOnly, setHarborOnly] = useState(true);
  const [workflow, setWorkflow] = useState(() => sampleWorkflow(Date.now()));
  const [noteEditor, setNoteEditor] = useState<MeetingNoteDraft | null>();
  const [briefThread, setBriefThread] = useState<string>();
  const [briefCopied, setBriefCopied] = useState(false);
  const [threadId, setThreadId] = useState<string>(initialThread);
  const [drafts, setDrafts] = useState<Record<string, string>>({ compat: INITIAL_DRAFT });
  const [receipts, setReceipts] = useState<Record<string, SampleReceipt | undefined>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [sprint, setSprint] = useState(true);
  const [source, setSource] = useState<SampleSource>('jira');
  const [showOptions, setShowOptions] = useState(false);
  const [mode, setMode] = useState<AskMode>('deep');
  const [pick, setPick] = useState<AskPick>({ model: '', effort: '' });
  const [run, setRun] = useState<SampleRun>();
  const sequence = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nextAction = useRef<HTMLButtonElement>(null);
  const receiptText = useRef<HTMLDivElement>(null);
  const followReply = useRef(false);
  const release = useMemo(() => sampleRelease(source), [source]);
  const stepIndex = STEPS.findIndex(item => item.id === step);
  const current = STEPS[stepIndex];
  const threadChoices = harborOnly ? HARBOR_THREADS : SAMPLE_THREADS;
  const thread = threadChoices.find((item) => item.id === threadId) ?? threadChoices[0];
  const testsFinished = workflow.rows.some(row => row.id === 'contract' && row.state === 'finished');
  const draft = drafts[thread.id] ?? '';
  const receipt = receipts[thread.id];
  const delivery = sampleDelivery(receipts.compat);
  const workflowPreview = useMemo(() => {
    const status = sampleDelivery(receipts.compat);
    if (!status) return workflow;
    return { ...workflow, rows: workflow.rows.map(row => row.id !== 'compat' ? row : {
      ...row, ...status, state: 'watching' as const, question: undefined,
    }) };
  }, [workflow, receipts.compat]);
  useLayoutEffect(() => {
    // Native modality keeps the real workspace inert and lets nested help
    // and workflow dialogs handle their own Escape and focus restoration.
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);
  useEffect(() => {
    heading.current?.focus({preventScroll:true});
    dialog.current?.querySelector('.sample-body')?.scrollTo(0,0);
  }, [step, review, resetCount]);
  useLayoutEffect(() => {
    if (!followReply.current) return;
    followReply.current = false;
    (nextAction.current ?? receiptText.current)?.focus();
  }, [receipt]);
  useEffect(() => {
    if (!run?.pending) return;
    const id = run.id;
    const update = (patch: Partial<SampleRun>) => setRun((current) => current?.id === id && current.pending ? { ...current, ...patch, lastActivityAt: performance.now() } : current);
    const timers = [
      setTimeout(() => update({ phase: 'waiting', status: 'Waiting for the scripted sample response' }), 250),
      setTimeout(() => update({ phase: 'reading', status: 'Reading Harbor · compatibility question and API v2 tickets' }), 650),
      setTimeout(() => update({ phase: 'writing', status: undefined, answer: '**HARBOR-8** is holding up the API v2 rollout.' }), 1050),
      setTimeout(() => update({ phase: 'complete', pending: false, status: undefined, answer: sampleAnswer(receipts.compat), ms: performance.now() - run.startedAt }), 1700),
    ];
    return () => timers.forEach(clearTimeout);
  }, [run?.id, run?.pending]);
  const openThread = (id: string, fromWorkflow = false) => {
    setHarborOnly(fromWorkflow);
    setThreadId(id);
    setStep('coordinate');
  };
  const act = (action: 'queue' | 'check-in' | 'cancel') => {
    followReply.current = true;
    setReceipts(previous => ({...previous, [thread.id]:sampleReceipt(previous[thread.id], action)}));
    setRun(undefined);
  };
  const reset = () => {
    setResetCount(count => count + 1);
    setStep(initialStep);
    setWorkflow(sampleWorkflow(Date.now()));
    setNoteEditor(undefined);
    setBriefThread(undefined);
    setBriefCopied(false);
    setHarborOnly(true);
    setThreadId(initialThread);
    setDrafts({ compat: INITIAL_DRAFT });
    setReceipts({});
    setOpened({});
    setSource('jira');
    setSprint(true);
    setShowOptions(false);
    setMode('deep');
    setPick({ model: '', effort: '' });
    setRun(undefined);
  };
  const saveNote = async (value: MeetingNoteDraft | null) => {
    const previous = workflow.policy.references;
    const drafts = meetingNoteDrafts(previous);
    const next = noteEditor?.id
      ? drafts.flatMap(note => note.id === noteEditor.id ? (value ? [value] : []) : [note])
      : [...drafts, ...(value ? [value] : [])];
    const references = pinMeetingNotes(next, previous, Date.now(), () => 'meeting:' + crypto.randomUUID());
    setWorkflow({ ...workflow, policy: { ...workflow.policy, revision: workflow.policy.revision + 1, references } });
  };
  const reviewDecision = (id: string) => {
    const row = workflow.rows.find(item => item.id === id);
    if (!row?.question) return;
    setRoute({ step:'ask', review:{ id, title: row.title, question: row.question,
      revision: workflow.policy.revision, notes: workflow.policy.references } });
  };
  const continueSample = () => {
    if (step === 'workflow') {
      // “Check the sprint” always opens the Jira sprint, even after a release comparison.
      setSource('jira');
      setSprint(true);
    }
    setStep(STEPS[stepIndex + 1].id);
  };
  const finishTour = (target: Destination) => { close(); finish?.(target); };
  const ask = () => { if (run?.pending) return; setShowOptions(false); const now = performance.now(); setRun({ id: ++sequence.current, phase: 'preparing', pending: true, startedAt: now, lastActivityAt: now, answer: '' }); };

  return <dialog className="sample-overlay" ref={dialog} aria-labelledby="sample-title"
    onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); close(); } }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="sample-workspace">
      <header className="sample-header">
        <h2 id="sample-title">Sample workspace</h2>
        <span className="muted">Fictional projects · Offline</span>
        <div className="sample-header-actions"><button className="btn small ghost" onClick={reset}>Reset sample</button><button className="btn small" onClick={close}>{finish ? 'Exit sample' : 'Back to tour'}</button></div>
      </header>
      <nav className="sample-steps" aria-label="Sample tour">{STEPS.map(item =>
        <button key={item.id} aria-current={step === item.id ? 'step' : undefined} onClick={() => setStep(item.id)}>{item.title}</button>)}
        <ViewHelp key={step+String(sprint)+source} project={step==='coordinate' ? thread.project : 'Harbor'}
          tab={step==='coordinate' ? 'chats' : step==='workflow' ? 'coord' : step}
          selected={step==='workflow' ? 'loop' : step==='plan' && source==='jira' && sprint ? 'sprint' : undefined}/>
      </nav>
      <div className="sample-body" key={resetCount}>
        <h3 className="sample-reader-status" ref={heading} tabIndex={-1}>{current.title}</h3>
        {step === 'home' && <>
          <section className="sample-priority">
            <div><ToolTag tool="codex"/> Harbor <code>HARBOR-8</code></div>
            <h3>{delivery?.label ?? HARBOR_THREADS[0].question}</h3>
            <p>{delivery?.reason ?? (testsFinished ? 'Claude’s tests passed. Codex still needs your decision on the error format.' : 'Codex needs your decision before the API v2 rollout. Claude is checking the older clients.')}</p>
            <button className="btn primary" onClick={() => openThread('compat',true)}>{delivery ? 'View Codex thread' : 'Open waiting question'} <Icon name="chevronRight" size={16}/></button>
          </section>
          <div className="sample-projects"><h3>Other projects</h3>
            {SAMPLE_PROJECTS.slice(1).map((project,index) => <button className="sample-project" key={project.id} onClick={()=>openThread(SAMPLE_THREADS[index+1].id)}>
              <ToolTag tool={project.tool.toLowerCase()}/><strong>{project.name}</strong><span>{project.need}</span><Icon name="chevronRight" size={16}/>
            </button>)}
          </div>
        </>}
        {step === 'coordinate' && <div className="sample-coordinate">
          <div className="sample-thread-list" role="group" aria-label="Fictional threads">{threadChoices.map((item) => <button key={item.id} className={`sample-thread-choice${item.id === thread.id ? ' sel' : ''}`} aria-pressed={item.id === thread.id} onClick={() => setThreadId(item.id)}><ToolTag tool={item.tool.toLowerCase()}/>{!harborOnly && <strong>{item.project}</strong>}<span>{item.title}</span></button>)}</div>
          <section className="card sample-recipient"><h3>{thread.title}</h3><div className="sample-identity">
            <ToolTag tool={thread.tool.toLowerCase()}/>{thread.project} · {thread.ticket} <code>{thread.branch}</code>
            <details><summary>Checkout</summary><code>{thread.checkout}</code></details>
          </div><p className="sample-question">{thread.id === 'contract' && testsFinished ? 'The legacy client contract tests passed. The branch still needs its review check.' : thread.question}</p>
            {thread.action === 'review' ? <div className="sample-evidence"><strong>Review evidence</strong><p><code>tests/retry.test.ts</code> appears in both <code>migration/retry-tests</code> and <code>review/retry-tests</code>. Compare the assertions. Editing the same file alone doesn’t prove a conflict.</p><button className="btn small" onClick={() => setOpened((previous) => ({ ...previous, [thread.id]: true }))}>Simulate opening the review</button>{opened[thread.id] && <p role="status">Sample review opened. No repository was opened.</p>}</div> : <>
              {thread.action === 'queue' && <label className="sample-message-label">Your sample message<textarea className="field" rows={3} maxLength={2000} value={draft} disabled={receipt === 'queued' || receipt === 'returned'} onChange={(event) => setDrafts((previous) => ({ ...previous, [thread.id]: event.target.value }))} /></label>}
              <div className="sample-message-actions">
                {thread.action !== 'queue'
                  ? <button className="btn primary" onClick={() => setOpened((previous) => ({ ...previous, [thread.id]: true }))}>Open sample checkout</button>
                  : receipt === 'queued' ? <>
                    <button ref={nextAction} className="btn primary" onClick={() => act('check-in')}>Simulate check-in</button>
                    <button className="btn ghost" onClick={() => act('cancel')}>Cancel sample queue</button>
                  </> : receipt !== 'returned' && <button ref={nextAction} className="btn primary" disabled={!draft.trim() || draft.split('\n').length > 40} onClick={() => act('queue')}>Queue sample answer</button>}
              </div>
              <div ref={receiptText} tabIndex={-1} className="sample-receipt" role="status">
                {receipt === 'queued' ? 'Queued. Simulate a check-in to see Codex pick up the reply.'
                  : receipt === 'returned' ? 'Returned at check-in. Codex picked up the sample reply. Open Plan to see what still blocks the rollout.'
                  : receipt === 'canceled' ? 'Sample queue canceled. Your draft is kept.'
                  : opened[thread.id] ? 'Sample checkout selected. In a real project, find the conversation by title in '+thread.tool+'.'
                  : thread.action === 'queue' ? 'Edit the draft and try the queue. No real message will be sent.' : ''}
              </div>
            </>}
          </section>
        </div>}
        {step === 'workflow' && <section className="sample-workflow" aria-label="Harbor project loop">
          <WorkflowMap view={workflowPreview} threadIds={SAMPLE_THREAD_IDS} openThread={id => openThread(id, true)}
            reviewInAsk={reviewDecision} onAddNote={() => setNoteEditor(null)}
            copyBriefing={id => { setBriefCopied(false); setBriefThread(id); }}
            onEditNote={id => setNoteEditor(meetingNoteDrafts(workflow.policy.references).find(note => note.id === id))} />
          <span className="sample-reader-status" role="status">{testsFinished && 'Claude finished the contract tests.'}</span>
          {briefCopied && <p className="muted small" role="status">Sample briefing copied.</p>}
        </section>}
        {step === 'plan' && <section className="sample-plan">
          <div className="sample-source-choices" role="group" aria-label="Sample tracker view">{(['jira', 'linear', 'docs'] as SampleSource[]).map((value) => <button className={`btn${source === value ? ' primary' : ''}`} key={value} aria-pressed={source === value} onClick={() => { setSource(value);setSprint(true); }}>{value === 'jira' ? 'Jira' : value === 'linear' ? 'Linear' : 'Repository docs'}</button>)}</div>
          {source==='jira' && <button className="link-quiet sample-switch" onClick={()=>setSprint(!sprint)}>{sprint?'See full release':'Back to sprint'}</button>}
          {source==='jira' && sprint ? <HarborSprint openQuestion={()=>openThread('compat',true)}/> : <>
          <div className="card"><div className="sample-scope-path"><span className="tag">{source === 'jira' ? 'HARBOR + PLAT' : source === 'linear' ? 'API + Platform teams' : 'docs/releases/API_v2.md'}</span><strong>{source === 'docs' ? 'API v2 ledger → ticket rows' : source === 'jira' ? 'Customer onboarding → API v2 epic → stories and tasks' : 'Customer onboarding → API v2 project → issues'}</strong></div>{source === 'linear' && <p className="muted">This one project also belongs to <b>Platform readiness</b>. Initiative membership does not add a second copy of its issues.</p>}{source === 'docs' && <details><summary>Linked design document</summary><p className="muted"><code>docs/design/api-v2.md</code> · Preserve the legacy error envelope for existing clients and negotiate API v2 using the compatibility header. This is fictional document content.</p></details>}<div className="sample-plan-totals"><div><strong>{release.population.counts.done} of {release.population.counts.total}</strong><span>unique items complete</span><Progress done={release.population.counts.done} total={release.population.counts.total} /></div><div><strong>{release.population.counts.remaining}</strong><span>items remaining</span></div><div><strong>No release date</strong><span>Platform has only one completion in the sample history.</span></div></div><p className="muted">API and Platform have separate estimate scales. Their point totals are not combined, and one team’s pace is not borrowed for another.</p></div>
          <div className="sample-table-wrap"><table className="table"><thead><tr><th>Item</th><th>Work</th><th>Team</th><th>Status</th></tr></thead><tbody>{release.feature.tickets.map((ticket) => <tr key={ticket.canonicalId}><td><code>{source === 'linear' ? ticket.id.replace('HARBOR', 'API') : ticket.id}</code></td><td>{ticket.title}</td><td>{ticket.capacityGroup?.endsWith('platform') ? 'Platform' : 'API'}</td><td><span className={`tag${ticket.status === 'done' ? ' ok' : ticket.status === 'blocked' ? ' warn' : ''}`}>{ticket.rawStatus}</span></td></tr>)}</tbody></table></div></>}
        </section>}
        {step === 'ask' && review && <SampleReview key={review.id} review={review}
          back={() => openThread(review.id, true)} projectAsk={() => setStep('ask')} />}
        {step === 'ask' && !review && <section className="sample-ask card">
          <div className="sample-ask-heading">
            <span>Harbor · Scripted answer</span>
            <button className="btn small ghost" aria-expanded={showOptions} onClick={() => setShowOptions(!showOptions)}>
              Model options <Icon name={showOptions ? 'chevronDown' : 'chevronRight'} size={14}/>
            </button>
          </div>
          {showOptions && <>
          <div className="sample-ask-modes"><span className="muted small">Sample controls only. No model receives this question.</span><div className="seg small ask-mode" role="group" aria-label="Sample answer mode"><button className={mode === 'quick' ? 'sel' : ''} disabled={run?.pending} aria-pressed={mode === 'quick'} onClick={() => setMode('quick')}>Quick</button><button className={mode === 'deep' ? 'sel' : ''} disabled={run?.pending} aria-pressed={mode === 'deep'} onClick={() => setMode('deep')}>Deep</button></div></div>
          <div className={`sample-ask-settings ask-settings ${mode}`}><label className="ask-provider-field"><span className="lbl">Provider</span><select className="field" disabled value="sample-codex"><option value="sample-codex">Codex · simulated</option></select></label>{mode === 'deep' ? <ModelPicker showContext contextWindow={pick.contextWindow} catalog={SAMPLE_MODEL_CATALOG} model={pick.model} effort={pick.effort} keep={{ model: 'Default sample model', modelId: 'sample-model', effort: 'Default' }} disabled={run?.pending} onChange={(model, effort, contextWindow) => setPick({ model, effort, contextWindow })} /> : <span className="muted ask-mode-note">Digest only · scripted sample</span>}</div>
          </>}
          <h3>What’s blocking API v2, and where should I respond?</h3>
          {run && <div className="sample-answer">
            {run.phase !== 'complete' && <AskProgress phase={run.phase} pending={run.pending} status={run.status}
              startedAt={run.startedAt} lastActivityAt={run.lastActivityAt} ms={run.ms} />}
            <div role="status">{run.answer && <Markdown text={run.answer} />}</div>
          </div>}
          <div className="sample-message-actions">
            {run?.phase === 'complete' && <>
              <button className="btn primary" onClick={() => openThread('compat',true)}>
                {delivery ? 'View Codex thread' : 'Open compatibility question'}
              </button>
              <button className="btn ghost" onClick={() => { setSource('jira'); setSprint(false); setStep('plan'); }}>See release scope</button>
            </>}
            {run?.pending
              ? <button className="btn" onClick={() => setRun(current => current && {...current, pending:false,
                phase:'stopped', status:undefined, ms:performance.now()-current.startedAt})}>Stop sample answer</button>
              : <button className={run?.phase === 'complete' ? 'btn small ghost' : 'btn primary'} onClick={ask}>
                {run ? 'Replay sample answer' : 'Ask the sample'}
              </button>}
          </div>
        </section>}
      </div>
      {noteEditor !== undefined && <MeetingNoteDialog initial={noteEditor ?? undefined} save={saveNote} close={() => setNoteEditor(undefined)} />}
      {briefThread && <BriefingDialog project={{ id: workflow.policy.project, name: 'Harbor' }} view={workflowPreview} thread={briefThread}
        stale={false} close={() => setBriefThread(undefined)} copied={() => setBriefCopied(true)} />}
      {step!=='home' && (finish || step==='workflow') && <footer className="sample-footer">
        {finish && <span className="muted">{stepIndex + 1} of {STEPS.length}</span>}
        {step === 'workflow' && <button className="btn small" disabled={testsFinished} onClick={() => setWorkflow(view => finishSampleTurn(view, Date.now()))}>{testsFinished ? 'Claude’s turn finished' : 'Simulate Claude’s turn ending'}</button>}
        {finish && <>
        <span className="spacer" />
        {step === 'workflow' && <button className="btn small ghost" onClick={() => finishTour('workflow')}>Set up my project loop</button>}
        <button className="btn ghost" onClick={() => setStep(STEPS[stepIndex - 1].id)}>Back</button>
        {stepIndex < STEPS.length - 1
          ? <button className="btn" onClick={continueSample}>{step==='coordinate' && thread.project!=='Harbor'?'See Harbor workflow':current.next}</button>
          : <><button className="btn" onClick={() => finishTour('map')}>Map your folders</button><button className="btn" onClick={() => finishTour('tracker')}>Connect a tracker</button></>}
        </>}
      </footer>}
    </div>
  </dialog>;
}


type SampleReviewContext = { id: string; title: string; question: string; revision: number; notes: LoopReference[] };

function SampleReview({ review, back, projectAsk }: { review: SampleReviewContext; back: () => void; projectAsk: () => void }) {
  const [answered, setAnswered] = useState(false);
  return <section className="sample-ask card">
    <div className="sample-ask-modes"><div><span className="muted small">Codex · Project workflow review · v{review.revision}</span><h3>{review.title}</h3></div>
      <div className="sample-message-actions"><button className="btn small" onClick={back}>Back to thread</button><button className="btn small ghost" onClick={projectAsk}>Project Ask</button></div>
    </div>
    <p className="sample-question">{review.question}</p>
    <button className="btn primary" aria-expanded={answered} onClick={() => setAnswered(!answered)}>{answered ? 'Hide sample answer' : 'Ask what the team recorded'}</button>
    {answered && <div className="sample-answer" role="status">
      <p>{review.notes.length ? 'Compare the pending question with the notes pinned to this workflow revision.' : 'This workflow revision has no meeting notes. Confirm the client contract before replying.'}</p>
      {review.notes.map(note => <blockquote key={note.id}><strong>{note.label} · {note.revision}</strong><p>{note.detail}</p></blockquote>)}
      <small className="muted">Scripted review · Your reply belongs in the thread.</small>
    </div>}
  </section>;
}

const descriptions: Record<string,string> = {
  'HARBOR-6':'Count requests from older clients before the rollout.',
  'HARBOR-7':'Roll out API v2 after the compatibility test passes for both response formats.',
  'HARBOR-8':'Older clients fail to parse the new error format. Keep the previous format unless the request includes the API v2 header.',
};

function HarborSprint({openQuestion}:{openQuestion:()=>void}) {
  const {items,counts,estimates}=useMemo(sampleSprint,[]);
  return <section className="jsprint sample-sprint" aria-label="Harbor sample sprint">
    <div className="jsprint-title"><div className="muted">Harbor · Jira sample</div><h3>API v2 rollout</h3></div>
    <p>Keep older clients working while new clients switch to API v2.</p>
    <div className="jsprint-stats"><strong>{counts.done} of {counts.total} issues done</strong>
      <span>{estimates.done} of {estimates.total} points</span>
    </div>
    <JiraIssues items={items} groups={[]} stale={false} showSprints={false}
      renderSample={key=><>
        <IssueContent data={{key,description:descriptions[key],comments:key==='HARBOR-8'
          ? [{author:'Rae',body:'The legacy client test covers the old format. Please confirm the rule with Codex before rollout.'}] : []}}/>
        {key==='HARBOR-8' && <button className="ji-link" type="button" onClick={openQuestion}>
          Open Codex question <Icon name="chevronRight" size={14}/>
        </button>}
      </>}/>
  </section>;
}
