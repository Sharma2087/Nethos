// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';
import { ModelPicker } from '../ModelPicker';
import type { AskPick } from '../askChoices';
import { AskProgress } from '../AskProgress';
import { Markdown } from '../markdown';
import { Progress } from '../bits';
import { HARBOR_THREADS, SAMPLE_THREAD_IDS, finishSampleTurn, sampleWorkflow } from '../sampleWorkflow';
import { WorkflowMap } from './WorkflowMap';
import { BriefingDialog, MeetingNoteDialog } from './WorkflowDialogs';
import { meetingNoteDrafts, pinMeetingNotes } from '../../../src/core/loops/meeting-notes';
import type { MeetingNoteDraft, LoopReference } from '../../../src/core/loops/preview';
import type { AskMode, AskPhase } from '../projectChat';
import { SAMPLE_ANSWER, SAMPLE_MODEL_CATALOG, SAMPLE_PROJECTS, SAMPLE_THREADS, sampleReceipt, sampleRelease, type SampleReceipt, type SampleSource } from '../sampleWorkspace';
import '../ask-workspace.css';
import './SampleWorkspace.css';

const STEPS = [
  { id: 'home', title: 'Home', intro: 'Start with the decision that is holding up work, then follow it to the exact thread.', next: 'Open waiting question' },
  { id: 'coordinate', title: 'Coordinate', intro: 'Check the provider, ticket and checkout before leaving a message. Try a simulated check-in.', next: 'See the workflow' },
  { id: 'workflow', title: 'Workflow', intro: 'Select a thread or meeting note to inspect the decision behind the work.', next: 'Review release scope' },
  { id: 'plan', title: 'Plan', intro: 'Compare the same release in Jira, Linear or a Markdown ledger. Each ticket counts once.', next: 'Ask about the blocker' },
  { id: 'ask', title: 'Ask', intro: 'Ask connects the question to the ticket and checkout. This answer is scripted and works offline.', next: '' },
] as const;
type Step = typeof STEPS[number]['id'];
type Destination = 'map' | 'tracker' | 'workflow';
const INITIAL_DRAFT = 'Keep the legacy error envelope for existing clients. Require the compatibility header only for API v2, and add a contract test for both paths.';
type SampleRun = { id: number; phase: AskPhase; pending: boolean; startedAt: number; lastActivityAt: number; status?: string; answer: string; ms?: number };

/** Offline fixture state. Copy briefing is an explicit clipboard action. */
export function SampleWorkspace({ close, finish, initialStep = 'home' }: { close: () => void; finish?: (target: Destination) => void; initialStep?: Step }) {
  const [step, setStep] = useState<Step>(initialStep);
  const [harborOnly, setHarborOnly] = useState(false);
  const [workflow, setWorkflow] = useState(() => sampleWorkflow(Date.now()));
  const [noteEditor, setNoteEditor] = useState<MeetingNoteDraft | null>();
  const [briefThread, setBriefThread] = useState<string>();
  const [briefCopied, setBriefCopied] = useState(false);
  const [review, setReview] = useState<SampleReviewContext>();
  const [threadId, setThreadId] = useState<string>('compat');
  const [drafts, setDrafts] = useState<Record<string, string>>({ compat: INITIAL_DRAFT });
  const [receipts, setReceipts] = useState<Record<string, SampleReceipt | undefined>>({});
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [source, setSource] = useState<SampleSource>('jira');
  const [mode, setMode] = useState<AskMode>('deep');
  const [pick, setPick] = useState<AskPick>({ model: '', effort: '' });
  const [question, setQuestion] = useState('What is blocking API v2, and where should I respond?');
  const [run, setRun] = useState<SampleRun>();
  const sequence = useRef(0);
  const dialog = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef(close); closeRef.current = close;
  const release = useMemo(() => sampleRelease(source), [source]);
  const stepIndex = STEPS.findIndex(item => item.id === step);
  const current = STEPS[stepIndex];
  const threadChoices = harborOnly ? HARBOR_THREADS : SAMPLE_THREADS;
  const thread = threadChoices.find((item) => item.id === threadId) ?? threadChoices[0];
  const testsFinished = workflow.rows.some(row => row.id === 'contract' && row.state === 'finished');
  const draft = drafts[thread.id] ?? '';
  const receipt = receipts[thread.id];
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); }
      if (event.key !== 'Tab') return;
      const nodes = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), textarea:not(:disabled), input:not(:disabled), summary, [tabindex="0"]') ?? [])].filter((node) => node.getClientRects().length);
      const first = nodes[0], last = nodes[nodes.length - 1];
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current || document.activeElement === heading.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.current?.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  useEffect(() => { heading.current?.focus(); }, [step]);
  useEffect(() => {
    if (!run?.pending) return;
    const id = run.id;
    const update = (patch: Partial<SampleRun>) => setRun((current) => current?.id === id && current.pending ? { ...current, ...patch, lastActivityAt: performance.now() } : current);
    const timers = [
      setTimeout(() => update({ phase: 'waiting', status: 'Waiting for the scripted sample response' }), 250),
      setTimeout(() => update({ phase: 'reading', status: 'Reading Harbor · compatibility question and API v2 tickets' }), 650),
      setTimeout(() => update({ phase: 'writing', status: undefined, answer: 'Harbor is waiting on the compatibility decision in **HARBOR-8**.' }), 1050),
      setTimeout(() => update({ phase: 'complete', pending: false, status: undefined, answer: SAMPLE_ANSWER, ms: performance.now() - run.startedAt }), 1700),
    ];
    return () => timers.forEach(clearTimeout);
  }, [run?.id, run?.pending]);
  const openThread = (id: string, fromWorkflow = false) => {
    setHarborOnly(fromWorkflow);
    setThreadId(id);
    setStep('coordinate');
  };
  const act = (action: 'queue' | 'check-in' | 'cancel') => setReceipts((previous) => ({ ...previous, [thread.id]: sampleReceipt(previous[thread.id], action) }));
  const reset = () => { setStep('home'); setWorkflow(sampleWorkflow(Date.now())); setNoteEditor(undefined); setBriefThread(undefined); setBriefCopied(false); setReview(undefined); setHarborOnly(false); setThreadId('compat'); setDrafts({ compat: INITIAL_DRAFT }); setReceipts({}); setOpened({}); setSource('jira'); setMode('deep'); setPick({ model: '', effort: '' }); setQuestion('What is blocking API v2, and where should I respond?'); setRun(undefined); };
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
    setReview({ id, title: row.title, question: row.question, revision: workflow.policy.revision, notes: workflow.policy.references });

    setStep('ask');
  };
  const finishTour = (target: Destination) => { close(); finish?.(target); };
  const ask = () => { if (!question.trim() || run?.pending) return; const now = performance.now(); setRun({ id: ++sequence.current, phase: 'preparing', pending: true, startedAt: now, lastActivityAt: now, answer: '' }); };

  return <div className="sample-overlay" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <div className="sample-workspace" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="sample-title">
      <header className={`sample-header${step === 'workflow' ? ' sample-header-workflow' : ''}`}>
        <div><span className="tag info">Sample workspace</span><h2 id="sample-title">{step === 'workflow' ? 'Harbor · API v2' : 'See a day across your agents'}</h2>
          {step !== 'workflow' && <p className="muted">Fictional projects. Explore without connecting an account or running an agent.</p>}
        </div>
        <div className="sample-header-actions"><button className="btn small ghost" onClick={reset}>Reset sample</button><button className="btn small" onClick={close}>Exit sample</button></div>
      </header>
      <nav className="sample-steps" aria-label="Sample tour">{STEPS.map((item, index) => <button key={item.id} className={`btn${step === item.id ? ' primary' : ' ghost'}`} aria-current={step === item.id ? 'step' : undefined} onClick={() => setStep(item.id)}><span className="muted">{index + 1}</span> {item.title}</button>)}</nav>
      <div className="sample-body">
        <div className={`sample-step-intro${step === 'workflow' ? ' sample-intro-workflow' : ''}`}><h3 ref={heading} tabIndex={-1}>{current.title}</h3><p className="muted">{step === 'ask' && review ? 'Read the question alongside the meeting notes pinned to its workflow.' : current.intro}</p></div>
        {step === 'home' && <>
          <section className="sample-priority card"><span className="tag warn">Needs you first</span><h3>Harbor · confirm the API v2 compatibility contract</h3><p>A Codex migration is waiting on <b>HARBOR-8</b> in <code>feature/api-compat</code>. Answering lets the rollout continue.</p><button className="btn primary" onClick={() => openThread('compat')}>Open waiting question</button></section>
          <div className="sample-projects">{SAMPLE_PROJECTS.map((project, index) => <button className="card sample-project" key={project.id} onClick={() => openThread(SAMPLE_THREADS[index].id)}><span className="tag">{project.tool}</span><h3>{project.name}</h3><p>{project.description}</p><strong>{project.count}</strong><p className="muted">{project.need}</p></button>)}</div>
        </>}
        {step === 'coordinate' && <div className="sample-coordinate">
          <div className="sample-thread-list" role="group" aria-label="Fictional threads">{threadChoices.map((item) => <button key={item.id} className={`sample-thread-choice${item.id === thread.id ? ' sel' : ''}`} aria-pressed={item.id === thread.id} onClick={() => setThreadId(item.id)}><span className="tag">{item.tool}</span><strong>{item.project}</strong><span>{item.title}</span></button>)}</div>
          <section className="card sample-recipient"><h3>{thread.title}</h3><dl className="sample-identity"><div><dt>Provider / project</dt><dd>{thread.tool} · {thread.project}</dd></div><div><dt>Thread</dt><dd>{thread.id}</dd></div><div><dt>Ticket / branch</dt><dd>{thread.ticket} · <code>{thread.branch}</code></dd></div><div><dt>Checkout</dt><dd><code>{thread.checkout}</code></dd></div></dl><p className="sample-question">{thread.id === 'contract' && testsFinished ? 'The legacy client contract tests passed. The branch still needs its review check.' : thread.question}</p>
            {thread.action === 'review' ? <div className="sample-evidence"><strong>Review evidence</strong><p><code>tests/retry.test.ts</code> appears in both <code>migration/retry-tests</code> and <code>review/retry-tests</code>. The sample does not claim a merge conflict; it asks you to inspect the same-file changes.</p><button className="btn small" onClick={() => setOpened((previous) => ({ ...previous, [thread.id]: true }))}>Simulate opening the review</button>{opened[thread.id] && <p role="status">Sample review opened. No repository was opened.</p>}</div> : <>
              {thread.action === 'queue' && <label className="sample-message-label">Your sample message<textarea className="field" rows={3} maxLength={2000} value={draft} disabled={receipt === 'queued' || receipt === 'returned'} onChange={(event) => setDrafts((previous) => ({ ...previous, [thread.id]: event.target.value }))} /></label>}
              <div className="sample-message-actions">{thread.action === 'queue' ? <><button className="btn primary" disabled={!draft.trim() || draft.split('\n').length > 40 || receipt === 'queued' || receipt === 'returned'} onClick={() => act('queue')}>Queue sample answer</button>{receipt === 'queued' && <><button className="btn" onClick={() => act('check-in')}>Simulate check-in</button><button className="btn ghost" onClick={() => act('cancel')}>Cancel sample queue</button></>}</> : <button className="btn primary" onClick={() => setOpened((previous) => ({ ...previous, [thread.id]: true }))}>Open sample checkout</button>}</div>
              <div className="sample-receipt" role="status">{receipt === 'queued' ? 'Queued in this sample. It is waiting for a simulated check-in.' : receipt === 'returned' ? 'Returned at check-in. The tool response included the message; this is not an agent acknowledgement.' : receipt === 'canceled' ? 'Sample queue canceled. Your draft is kept.' : opened[thread.id] ? 'Sample checkout selected. In Cursor, choose the conversation by title.' : 'No real message will be queued, sent or opened.'}</div>
              {thread.action === 'queue' && <p className="muted small">In your workspace, the agent receives queued messages when it checks in with Nethos.</p>}
            </>}
          </section>
        </div>}
        {step === 'workflow' && <section className="sample-workflow" aria-label="Harbor project loop">
          <WorkflowMap view={workflow} threadIds={SAMPLE_THREAD_IDS} openThread={id => openThread(id, true)}
            reviewInAsk={reviewDecision} onAddNote={() => setNoteEditor(null)}
            copyBriefing={id => { setBriefCopied(false); setBriefThread(id); }}
            onEditNote={id => setNoteEditor(meetingNoteDrafts(workflow.policy.references).find(note => note.id === id))} />
          <span className="sample-reader-status" role="status">{testsFinished && 'Claude finished the contract tests. Codex still needs the compatibility decision.'}</span>
          {briefCopied && <p className="muted small" role="status">Sample briefing copied.</p>}
        </section>}
        {step === 'plan' && <section className="sample-plan">
          <div className="sample-source-choices" role="group" aria-label="Sample tracker view">{(['jira', 'linear', 'docs'] as SampleSource[]).map((value) => <button className={`btn${source === value ? ' primary' : ''}`} key={value} aria-pressed={source === value} onClick={() => setSource(value)}>{value === 'jira' ? 'Jira' : value === 'linear' ? 'Linear' : 'Repository docs'}</button>)}</div>
          <div className="card"><div className="sample-scope-path"><span className="tag">{source === 'jira' ? 'HARBOR + PLAT' : source === 'linear' ? 'API + Platform teams' : 'docs/releases/API_v2.md'}</span><strong>{source === 'docs' ? 'API v2 ledger → ticket rows' : source === 'jira' ? 'Customer onboarding → API v2 epic → stories and tasks' : 'Customer onboarding → API v2 project → issues'}</strong></div>{source === 'linear' && <p className="muted">This one project also belongs to <b>Platform readiness</b>. Initiative membership does not add a second copy of its issues.</p>}{source === 'docs' && <details><summary>Linked design document</summary><p className="muted"><code>docs/design/api-v2.md</code> · Preserve the legacy error envelope for existing clients and negotiate API v2 using the compatibility header. This is fictional document content.</p></details>}<div className="sample-plan-totals"><div><strong>{release.population.counts.done} of {release.population.counts.total}</strong><span>unique items complete</span><Progress done={7} total={12} /></div><div><strong>{release.population.counts.remaining}</strong><span>items remaining</span></div><div><strong>No release date</strong><span>Platform has only one completion in the sample history.</span></div></div><p className="muted">API and Platform have separate estimate scales. Their point totals are not combined, and one team’s pace is not borrowed for another.</p></div>
          <div className="sample-table-wrap"><table className="table"><thead><tr><th>Item</th><th>Work</th><th>Team</th><th>Status</th></tr></thead><tbody>{release.feature.tickets.map((ticket) => <tr key={ticket.canonicalId}><td><code>{source === 'linear' ? ticket.id.replace('HARBOR', 'API') : ticket.id}</code></td><td>{ticket.title}</td><td>{ticket.capacityGroup?.endsWith('platform') ? 'Platform' : 'API'}</td><td><span className={`tag${ticket.status === 'done' ? ' ok' : ticket.status === 'blocked' ? ' warn' : ''}`}>{ticket.status}</span></td></tr>)}</tbody></table></div>
        </section>}
        {step === 'ask' && review && <SampleReview key={review.id} review={review}
          back={() => openThread(review.id, true)} projectAsk={() => setReview(undefined)} />}
        {step === 'ask' && !review && <section className="sample-ask card">
          <div className="sample-ask-modes"><strong>Ask about Harbor</strong><div className="seg small ask-mode" role="group" aria-label="Sample answer mode"><button className={mode === 'quick' ? 'sel' : ''} disabled={run?.pending} aria-pressed={mode === 'quick'} onClick={() => setMode('quick')}>Quick</button><button className={mode === 'deep' ? 'sel' : ''} disabled={run?.pending} aria-pressed={mode === 'deep'} onClick={() => setMode('deep')}>Deep</button></div></div>
          <label className="sample-message-label">Sample question<textarea className="field" value={question} rows={2} onChange={(event) => setQuestion(event.target.value)} /></label>
          <div className={`sample-ask-settings ask-settings ${mode}`}><label className="ask-provider-field"><span className="lbl">Provider</span><select className="field" disabled value="sample-codex"><option value="sample-codex">Codex · simulated</option></select></label>{mode === 'deep' ? <ModelPicker showContext contextWindow={pick.contextWindow} catalog={SAMPLE_MODEL_CATALOG} model={pick.model} effort={pick.effort} keep={{ model: 'Default sample model', modelId: 'sample-model', effort: 'Default' }} disabled={run?.pending} onChange={(model, effort, contextWindow) => setPick({ model, effort, contextWindow })} /> : <span className="muted ask-mode-note">Digest only · scripted sample</span>}</div>
          <div className="sample-message-actions">{run?.pending ? <button className="btn" onClick={() => setRun((current) => current ? { ...current, pending: false, phase: 'stopped', status: undefined, ms: performance.now() - current.startedAt } : current)}>Stop sample answer</button> : <button className="btn primary" disabled={!question.trim()} onClick={ask}>{run ? 'Replay sample answer' : 'Ask the sample'}</button>}<span className="muted small">Scripted response · no model call or cost</span></div>
          {run && <div className="sample-answer"><AskProgress phase={run.phase} pending={run.pending} status={run.status} startedAt={run.startedAt} lastActivityAt={run.lastActivityAt} ms={run.ms} />{run.answer && <Markdown text={run.answer} />}{run.phase === 'complete' && <div className="sample-message-actions"><button className="btn small" onClick={() => openThread('compat')}>Open compatibility question</button><button className="btn small ghost" onClick={() => setStep('plan')}>See release scope</button></div>}</div>}
        </section>}
      </div>
      {noteEditor !== undefined && <MeetingNoteDialog initial={noteEditor ?? undefined} save={saveNote} close={() => setNoteEditor(undefined)} />}
      {briefThread && <BriefingDialog project={{ id: workflow.policy.project, name: 'Harbor' }} view={workflow} thread={briefThread}
        stale={false} close={() => setBriefThread(undefined)} copied={() => setBriefCopied(true)} />}
      <footer className="sample-footer">
        <span className="muted">{stepIndex + 1} of {STEPS.length} · Fictional workspace</span>
        {step === 'workflow' && <button className="btn small" disabled={testsFinished} onClick={() => setWorkflow(view => finishSampleTurn(view, Date.now()))}>{testsFinished ? 'Claude’s turn finished' : 'Simulate Claude’s turn ending'}</button>}
        <span className="spacer" />
        {step === 'workflow' && finish && <button className="btn small ghost" onClick={() => finishTour('workflow')}>Open a project loop</button>}
        <button className="btn ghost" disabled={stepIndex === 0} onClick={() => setStep(STEPS[stepIndex - 1].id)}>Back</button>
        {stepIndex < STEPS.length - 1
          ? <button className="btn primary" onClick={() => step === 'home' ? openThread('compat') : setStep(STEPS[stepIndex + 1].id)}>{current.next}</button>
          : <><button className="btn" onClick={() => finishTour('map')}>Map your folders</button><button className="btn primary" onClick={() => finishTour('tracker')}>Connect a tracker</button></>}
      </footer>
    </div>
  </div>;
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
