// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BRANCH_CHECK, REVIEW_LIMIT, canUpdateScope, sameEnrollmentScope, enroll, loopReferences, scopeChoices, type Enrollment, type LoopDraft, type LoopPolicy, type LoopView, type MeetingNoteDraft } from '../../../src/core/loops/preview';
import { api, subscribe, type Project, type ThreadView, type WorkView } from '../api';
import { WorkflowSetup } from './WorkflowSetup';
import { WorkflowThreadsEditor } from './WorkflowThreadsEditor';
import { LoopReview, type ReviewLoopReply, type PrepareLoopHandoff } from './LoopReview';
import { LoopConnections } from './LoopConnections';
import { LoopDecisionReviews } from './LoopDecisionReviews';
import { LoopCheck } from './LoopCheck';
import { LoopExample } from './LoopExample';
import { WorkflowMap } from './WorkflowMap';
import { Icon } from '../icons';
import { ToolTag } from '../bits';
import { BriefingDialog, MeetingNoteDialog, PreviewWindowDialog } from './WorkflowDialogs';
import { workflowBriefing } from '../workflowBriefing';
import { acceptWorkflowResponse, verifiedEvidenceBranch } from '../workflowEvidence';
import { meetingNoteDrafts } from '../../../src/core/loops/meeting-notes';
import './project-loop.css';
import { RunLoop } from './RunLoop';

function draftOf(p: LoopPolicy): LoopDraft {
  return {
    revision: p.revision,
    newSelections: [],
    goal: p.goal,
    check: p.check,
    preview: p.preview,
    reviewer:p.reviewer ?? null,
    keepAwake: p.keepAwake,
    until: p.until,
    rules: [...p.rules],
    scopes: [...p.scopes],
    ids: p.threads.map((t) => t.id),
    referenceIds: p.references.filter(r => !r.note).map(r => r.id),
    meetingNotes: meetingNoteDrafts(p.references),
  };
}
interface Props {
  guidedSetup?:()=>void;
  project: Project;
  threads: ThreadView[];
  sources: import('../api').SourceHealth[];
  work?: WorkView;
  openBranch: (name: string) => void;
  exploreWorkflow: () => void;
  notify: (text: string) => void;
  openThread: (id: string) => void;
  openProject: (id: string) => void;
  reviewReply: ReviewLoopReply;
  reviewInAsk: (id: string, revision: number) => Promise<void>;
  prepareHandoff: PrepareLoopHandoff;
}
export function ProjectLoop({ guidedSetup, project, threads, sources, work, openThread, openProject, reviewReply, reviewInAsk, prepareHandoff, exploreWorkflow, notify, openBranch }: Props) {
  const [view, setView] = useState<Awaited<ReturnType<typeof api.projectLoop>>>();
  const [others, setOthers] = useState<Awaited<ReturnType<typeof api.activeLoops>>>([]);
  const [draft, setDraft] = useState<LoopDraft>();
  const [expanded, setExpanded] = useState(false);
  const [guided,guide]=useState(false);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [online, setOnline] = useState(false);
  const [syncingFeed, setSyncingFeed] = useState(false);
  const [noteDialog, setNoteDialog] = useState<{ revision: number; index: number; initial?: MeetingNoteDraft; question?:string; reviewKey?:string }>();
  const [startRevision, setStartRevision] = useState<number>();
  const [briefing, setBriefing] = useState<{ view: LoopView; id: string }>();
  useEffect(()=>{
    if (!guidedSetup || !view) return;
    setExpanded(true);
    if (!view.policy.preview && !draft) {
      setDraft(draftOf(view.policy));
      guide(true);
    }
    guidedSetup();
  },[guidedSetup,view,draft]);
  const focusScope = useRef<string>();
  useEffect(() => {
    if (!draft || !focusScope.current) return;
    const target = document.getElementById('loop-scope-' + focusScope.current);
    (target ?? document.getElementById('loop-thread-heading'))?.focus();
    focusScope.current = undefined;
  }, [draft]);
  const serial = useRef(0);
  const mounted = useRef(false);
  const reload = useCallback(async () => {
    if (!mounted.current) return;
    const request = ++serial.current;
    try {
      const next = await api.projectLoop(project.id);
      if (request === serial.current) {
        setView(current => acceptWorkflowResponse(current, next, 'read'));
        setSyncingFeed(false);
        setLoadError('');
      }
    } catch (e) {
      if (request === serial.current) setLoadError((e as Error).message);
    }
  }, [project.id]);
  useEffect(() => {
    mounted.current = true;
    void reload();
    let alive = true;
    let latest = 0;
    const portfolio = async () => {
      const current = ++latest;
      try {
        const active = await api.activeLoops();
        if (alive && current === latest) setOthers(active.filter((p) => p.id !== project.id));
      } catch {
        if (alive && current === latest) setOthers([]);
      }
    };
    void portfolio();
    const off = subscribe(
      (e) => {
        if (e.type === 'loop') {
          if (e.project === project.id) void reload();
          else void portfolio();
        }
      },
      () => { void portfolio(); },
      connected => {
        setOnline(connected);
        if (connected) {
          setSyncingFeed(true);
          void reload();
        }
      },
    );
    const sync = () => {
      if (document.visibilityState === 'visible') {
        void reload();
        void portfolio();
      }
    };
    document.addEventListener('visibilitychange', sync);
    return () => {
      alive = false;
      mounted.current = false;
      ++serial.current;
      off();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [project.id, reload]);
  useEffect(() => {
    if (!view?.policy.preview || !view.policy.until) return;
    const end = view.policy.until;
    const expire = () => {
      if (end <= Date.now()) void reload();
      else timer = setTimeout(expire, Math.min(end - Date.now() + 50, 86_400_000));
    };
    let timer: ReturnType<typeof setTimeout>;
    expire();
    return () => clearTimeout(timer);
  }, [view?.policy.until, view?.policy.preview, reload]);
  const projectSessions = useMemo(() => new Set(project.sessionIds), [project.sessionIds]);
  const editing = !!draft;
  const [memoryRefs,setMemoryRefs] = useState<Awaited<ReturnType<typeof api.loopMemoryReferences>>>([]);
  const [referenceFilter,filterReferences] = useState('');
  const [allMemory,showAllMemory] = useState(false);
  const [memoryError,setMemoryError] = useState('');
  useEffect(() => {
    let active = true;
    filterReferences(''); showAllMemory(false);
    setMemoryRefs([]); setMemoryError('');
    if (editing) void api.loopMemoryReferences(project.id)
      .then(refs => { if (active) setMemoryRefs(refs); })
      .catch(() => { if (active) setMemoryError('Reviewed project evidence could not be loaded. Reopen setup to retry.'); });
    return () => { active = false; };
  },[editing,project.id]);
  const refs = useMemo(() => [...memoryRefs,...(editing && work ? loopReferences(project,work) : [])], [editing, project, work, memoryRefs]);
  const catalog = [...new Map([...refs,...(view?.policy.references ?? []).filter(r=>!r.note)].map(r=>[r.id,r])).values()];
  const matching = catalog.filter(r=>draft?.referenceIds.includes(r.id) ||
    [r.label,r.detail,r.source].join(' ').toLowerCase().includes(referenceFilter.trim().toLowerCase()));
  const extras = matching.filter(r => r.id.startsWith('memory:') && !draft?.referenceIds.includes(r.id));
  const compact = !referenceFilter.trim() && extras.length > 5;
  const visible = compact && !allMemory ? matching.filter(r => !extras.includes(r) || extras.indexOf(r) < 5) : matching;
  const observed = useMemo(() => new Map((editing ? threads : []).filter(t => projectSessions.has(t.id)).map(t => [t.id, enroll(project, t)])), [editing, threads, projectSessions, project]);
  const featureNames = useMemo(() => {
    const names = new Map(threads.filter(t => t.feature).map(t => [t.feature!.id, t.feature!.title]));
    for (const f of work?.features ?? []) names.set(f.id, f.title);
    const counts = new Map<string, number>();
    for (const title of names.values()) counts.set(title, (counts.get(title) ?? 0) + 1);
    for (const [id, title] of names) if (counts.get(title)! > 1) names.set(id, title + ' · ' + id);
    return names;
  }, [threads, work]);
  const commitDraft = async (next: LoopDraft) => {
    const saved = await api.saveProjectLoop(project.id, next);
    if (!mounted.current) throw new Error('This project workflow was closed.');
    setView(current => acceptWorkflowResponse(current, saved, 'save'));
    // A scan or another window's save can arrive before this response.
    void reload();
    return saved;
  };
  const save = async (next: LoopDraft, keepDraft = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const saved = await commitDraft(next);
      if (keepDraft) setDraft((d) => (d && d.revision === next.revision ? { ...d, revision: saved.policy.revision, preview: false } : d));
      else setDraft(undefined);
    } catch (e) {
      setError((e as Error).message);
      void reload();
    } finally {
      setBusy(false);
    }
  };
  const update = (patch: Partial<LoopDraft>) => setDraft((d) => d && { ...d, ...patch });
  const stale = !!draft && draft.revision !== view?.policy.revision;
  const canStart = !!(view && !view.policy.preview && view.policy.goal && view.policy.check && view.policy.threads.length);
  const retained = !online || syncingFeed || !!loadError;
  const editNote = (index = -1, question?:string, reviewKey?:string) => {
    if (!view) return;
    const notes = draft?.meetingNotes ?? meetingNoteDrafts(view.policy.references);
    if (index < 0 && notes.length >= 8) { notify('This workflow already has eight pinned meeting notes.'); return; }
    setNoteDialog({revision: draft?.revision ?? view.policy.revision, index, initial: notes[index],question,reviewKey});
  };
  const savedNotes = view ? meetingNoteDrafts(view.policy.references) : [];
  const originalNote = noteDialog?.initial;
  const latestNote = originalNote?.id ? savedNotes.find(note => note.id === originalNote.id) : undefined;
  const noteChanged = !!(!draft && originalNote?.id && noteDialog?.revision !== view?.policy.revision &&
    (!latestNote || originalNote.title !== latestNote.title || originalNote.text !== latestNote.text));
  const saveNote = async (value: MeetingNoteDraft | null) => {
    if (!noteDialog || !view || noteChanged) throw new Error('Review the latest meeting note before saving.');
    if (noteDialog.reviewKey && (retained || !view.decisionKeys?.includes(noteDialog.reviewKey)))
      throw new Error('The review changed. Open the current decision before pinning an answer.');
    const notes = [...(draft?.meetingNotes ?? savedNotes)];
    const index = draft ? noteDialog.index : notes.findIndex(note => note.id === originalNote?.id);
    if (index >= 0) notes.splice(index, 1, ...(value ? [value] : []));
    else if (value) notes.push(value);
    if (draft) { update({meetingNotes: notes}); return; }
    try {
      await commitDraft({...draftOf(view.policy), meetingNotes: notes, answerReviewKey:noteDialog.reviewKey});
      notify(value ? 'Meeting note pinned to this workflow.' : 'Meeting note removed.');
    } catch (err) {
      void reload();
      throw err;
    }
  };
  const savedById = new Map(view?.policy.threads.map(t => [t.id, t]));
  const editsById = new Map(draft?.scopeUpdates?.map(t => [t.id, t]));
  const enrolled = (draft?.ids ?? []).flatMap(id => editsById.get(id) ?? savedById.get(id) ?? observed.get(id) ?? []);
  const availableScopes = scopeChoices(enrolled);
  const invalidRuleScope = draft?.rules.some(rule => rule.scope && !availableScopes.some(scope => scope.key === rule.scope));
  const invalidGoalScope = draft?.scopes.some(goal => !availableScopes.some(scope => scope.key === goal.key));
  const outdatedUpdate = (update: Enrollment) => {
    const current = observed.get(update.id), prior = savedById.get(update.id);
    return !current || !prior || !sameEnrollmentScope(current, update) || !canUpdateScope(project, prior, current, sources);
  };
  const invalidUpdate = draft?.scopeUpdates?.some(outdatedUpdate);
  const changedSelections = draft?.newSelections?.filter(t => {
    const current = observed.get(t.id);
    return !current || !sameEnrollmentScope(t, current);
  }) ?? [];
  const invalidScope = invalidRuleScope || invalidGoalScope || invalidUpdate || changedSelections.length > 0;
  const threadIds = useMemo(() => new Set(threads.filter((t) => projectSessions.has(t.id)).map((t) => t.id)), [threads, projectSessions]);
  const selectedCount = view?.policy.threads.length ?? 0;
  const branchCount = new Set(view?.policy.threads.map(t => t.branch).filter(Boolean)).size;
  return (
    <div className="project-loop">
      {!editing && <RunLoop project={project.id} openThread={openThread}/>}
      <header className="loop-heading" data-preview={!!view?.policy.preview} data-collapsed={!editing && !expanded}>
        <div className="loop-heading-summary">
          <div className="loop-heading-title">
            <h3>{editing ? 'Define the workflow' :
              <button type="button" className="loop-toggle" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
                <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={15}/>Workflow preview
              </button>}
            </h3>
            {(editing || expanded || !!view?.policy.revision || !view) && <span className="loop-mode" data-mode={view?.policy.preview && !retained ? 'preview' : 'off'} role="status">
              {!view ? loadError ? 'Status unavailable' : 'Loading…'
                : retained ? 'Waiting for updates'
                : !view.policy.preview ? 'Off'
                : view.policy.until
                  ? 'Running until ' + new Date(view.policy.until).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
                  : 'Observing selected threads'}
            </span>}
            {view?.policy.preview && view.policy.keepAwake && <span className="loop-power-state" role="status"><Icon name="monitor" size={13}/>
              {retained ? 'Wake status unconfirmed' : view.power === 'active' ? 'Keeping Mac awake' : view.power === 'desktop-required' ? 'Keep-awake requires desktop' : 'Wake protection unavailable'}
            </span>}
          </div>
          {view && !editing && !expanded && <p className="loop-preview-summary" title={view.policy.goal}>
            {view.policy.revision ? selectedCount + (selectedCount === 1 ? ' thread' : ' threads') + ' · ' + view.policy.goal
              : 'Check dependencies and branch conflicts without sending replies.'}
          </p>}
          {view && !editing && expanded && <p className="loop-explain">{view.policy.revision
            ? view.policy.preview
              ? view.manualScans ? 'Rescan to check selected threads for questions and changes.' : 'Nethos checks the selected threads on each scan while the app is open.'
              : 'Start a preview to watch these threads for questions and changes.'
            : 'Map dependencies and review branch conflicts together. Preview sends no replies.'}</p>}
          {view && !editing && expanded && (selectedCount
            ? <details className="loop-scope-count"><summary>{selectedCount} selected thread{selectedCount === 1 ? '' : 's'}{branchCount > 0 && ' · ' + branchCount + ' branch' + (branchCount === 1 ? '' : 'es')}</summary>
                <ul aria-label="Saved workflow scope">{view.policy.threads.map(t => <li key={t.id}>
                  <ToolTag tool={t.tool} /><div>{threadIds.has(t.id)
                    ? <button className="link-quiet" onClick={() => openThread(t.id)}>{t.title}</button> : <span>{t.title}</span>}
                    <small>{t.branch || 'Branch unrecorded'}{!threadIds.has(t.id) && ' · Outside current scan'}</small></div>
                </li>)}</ul>
              </details>
            : null)}
        </div>
        <div className="loop-actions">
          {view?.policy.preview && (
            <button className="btn small" disabled={busy} onClick={() => void save({ ...draftOf(view.policy), preview: false }, editing)}>
              Pause preview
            </button>
          )}
          {!editing && expanded && view && canStart && <button className="btn small" disabled={busy || retained}
            onClick={() => setStartRevision(view.policy.revision)}>Start preview…</button>}
          {!editing && expanded && view && !view.policy.preview && <button type="button" className="btn small" onClick={()=>{
            guide(true);setDraft(draftOf(view.policy));setError('');
          }}>Set up with me</button>}
          {!editing && expanded && view && (
            <button
              className="btn small"
              onClick={() => {
                setError('');
                guide(false);setDraft(draftOf(view.policy));
              }}
            >
              {view.policy.revision ? 'Edit workflow' : 'Set up workflow manually'}
            </button>
          )}
        </div>
      </header>
      {error && (
        <p role="alert" className="loop-error">
          {error}
        </p>
      )}
      {loadError && (
        <div role="alert" className="loop-error">
          {loadError}{' '}
          <button className="link-quiet" onClick={() => void reload()}>
            Reload
          </button>
        </div>
      )}

      {draft && view ? (
        <form
          className="card loop-editor"
          onSubmit={(e) => {
            e.preventDefault();
            if (guided || stale || retained || invalidScope || !draft.goal.trim() || !draft.check.trim() || !draft.ids.length) return;
            if (view.policy.preview) void save({ ...draft, preview: true });
            else setStartRevision(draft.revision);
          }}
        >
          <fieldset disabled={busy}>
            {guided && <WorkflowSetup project={project} draft={draft} apply={fields=>{update(fields);guide(false);}} skip={()=>guide(false)}/>}
            <label>
              Project goal
              <textarea
                className="field"
                rows={2}
                maxLength={4000}
                value={draft.goal}
                onChange={(e) => update({ goal: e.target.value })}
                placeholder="What should these threads accomplish?"
              />
            </label>
            <label>
              Ready for review when
              <textarea
                className="field"
                rows={2}
                maxLength={2000}
                value={draft.check}
                onChange={(e) => update({ check: e.target.value })}
                placeholder="Which check proves the work is ready?"
              />
            </label>
            <button type="button" className="link-quiet small" onClick={() => update({ check: BRANCH_CHECK })}>
              Use recorded branch checks
            </button>
            <WorkflowThreadsEditor project={project} sources={sources} saved={view.policy.threads} observed={observed}
              draft={draft} update={update} featureNames={featureNames} retained={retained} />
            <label>Decision reviewer
              <select aria-label="Decision reviewer" className="field" value={draft.reviewer??''} onChange={e=>update({reviewer:e.target.value==='claude-cli'?'claude-cli':e.target.value==='codex-cli'?'codex-cli':null})}>
                <option value="">Off</option><option value="claude-cli">Claude Code</option><option value="codex-cli">Codex</option>
              </select>
              <small>{draft.reviewer ? <>During preview, this provider receives the goal, pinned notes, selected thread excerpts and relevant committed diffs. Up to {REVIEW_LIMIT} reviews per preview. You choose what to send to a thread.</> : 'Observe only. Choose a provider to suggest answers and review branch conflicts.'}</small>
            </label>
            <details>
              <summary>References and scope</summary>
              <div className="loop-options">
                {memoryError && <span className="muted small" role="status">{memoryError}</span>}
                {catalog.length>6 && <input aria-label="Find a reference" className="field" placeholder="Find a decision, ticket or document…" value={referenceFilter} onChange={e=>filterReferences(e.target.value)}/>}
                {catalog.length>0 && !matching.length && <small>No references match.</small>}
                {visible.map((r) => (
                  <label key={r.id}>
                    <input
                      type="checkbox"
                      checked={draft.referenceIds.includes(r.id)}
                      onChange={(e) => {
                        const others = draft.referenceIds.filter(id => id !== r.id &&
                          !(r.id.startsWith('memory:shared:') && id.startsWith('memory:shared:')));
                        update({ referenceIds: e.target.checked ? [...others, r.id] : others });
                      }}
                    />
                    <span>
                      {r.label}
                      <small>
                        {' '}
                        {r.id.startsWith('memory:shared:') && <strong>{memoryRefs.some(ref=>ref.id===r.id) ? 'Snapshot · ' : 'Earlier snapshot · '}{new Date(r.revision).toLocaleString()} · Choose one version. Changes won’t update this copy. </strong>}
                        {r.id.startsWith('memory:') ? r.detail : '· ' + r.source + ' · ' + r.revision}
                      </small>
                    </span>
                  </label>
                ))}
                {compact && <button type="button" className="link-quiet" onClick={() => showAllMemory(!allMemory)}>
                  {allMemory ? 'Show fewer memories' : 'Show '+(extras.length-5)+' more memories'}
                </button>}
                {!refs.length && !view.policy.references.some(r => !r.note) && (
                  <span className="muted small">Reviewed project evidence, tracker items and linked documents appear here.</span>
                )}
              </div>
              {availableScopes.length > 0 && (
                <label>
                  Feature or checkout goal
                  <select
                    className="field"
                    value=""
                    onChange={(e) => {
                      const pick = availableScopes.find((s) => s.key === e.target.value);
                      if (pick) update({ scopes: [...draft.scopes, pick] });
                    }}
                  >
                    <option value="">Add a narrower goal…</option>
                    {availableScopes
                      .filter((s) => !draft.scopes.some((v) => v.key === s.key))
                      .map((s) => (
                        <option key={s.key} value={s.key}>
                          {s.label}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {draft.scopes.map((s) => (
                <div key={s.key}>
                  <label>
                    {s.label}
                    <input
                      className="field"
                      value={s.goal}
                      maxLength={2000}
                      onChange={(e) => update({ scopes: draft.scopes.map((v) => (v.key === s.key ? { ...v, goal: e.target.value } : v)) })}
                    />
                  </label>
                  <button type="button" className="link-quiet" onClick={() => update({ scopes: draft.scopes.filter((v) => v.key !== s.key) })}>
                    Remove scope
                  </button>
                </div>
              ))}
            </details>
            <details>
              <summary>Meeting notes{draft.meetingNotes?.length ? ' · ' + draft.meetingNotes.length : ''}</summary>
              {draft.meetingNotes?.map((note, index) => <div key={note.id ?? index} className="workflow-draft-note">
                <span>{note.title}</span><button type="button" className="link-quiet" onClick={() => editNote(index)}>Edit note</button>
              </div>)}
              <button type="button" className="btn small" disabled={(draft.meetingNotes?.length ?? 0) >= 8} onClick={() => editNote()}>Add meeting note</button>
            </details>
            <details>
              <summary>Answer rules{draft.rules.length ? ' · ' + draft.rules.length : ''}</summary>
              <p className="small muted">Enter an exact question and the answer to suggest when it recurs. Preview leaves the reply for you to review.</p>
              {draft.rules.map((r, i) => (
                <div className="loop-rule" key={i}>
                  {(availableScopes.length > 0 || r.scope) && (
                    <label>
                      Apply rule to
                      <select
                        className="field"
                        value={r.scope ?? ''}
                        onChange={(e) => update({ rules: draft.rules.map((v, j) => (j === i ? { ...v, scope: e.target.value || undefined } : v)) })}
                      >
                        <option value="">Project</option>
                        {r.scope && !availableScopes.some((s) => s.key === r.scope) && <option value={r.scope}>Scope no longer selected</option>}
                        {availableScopes.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {(['question', 'answer'] as const).map((k) => (
                    <label key={k}>
                      {k === 'question' ? 'Exact question' : 'Approved answer'}
                      <input
                        className="field"
                        value={r[k]}
                        maxLength={k === 'question' ? 1000 : 2000}
                        onChange={(e) => update({ rules: draft.rules.map((v, j) => (j === i ? { ...v, [k]: e.target.value } : v)) })}
                      />
                    </label>
                  ))}
                  <button type="button" className="link-quiet" onClick={() => update({ rules: draft.rules.filter((_, j) => j !== i) })}>
                    Remove rule
                  </button>
                </div>
              ))}
              <button type="button" className="btn small" onClick={() => update({ rules: [...draft.rules, { question: '', answer: '' }] })}>
                Add answer rule
              </button>
            </details>
            {view.policy.preview && (<label>
                Preview end time (optional)
                <input
                  className="field"
                  type="datetime-local"
                  value={draft.until ? new Date(draft.until - new Date(draft.until).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : ''}
                  onChange={(e) => update({ until: e.target.value ? new Date(e.target.value).getTime() : undefined })}
                />
              </label>)}
            {view.policy.preview && view.power !== 'desktop-required' && <label className="loop-awake-option">
              <input type="checkbox" checked={!!draft.keepAwake} onChange={e=>update({keepAwake:e.target.checked})}/>Keep this Mac awake during preview
            </label>}
            {changedSelections.length > 0 && <div role="alert">Selected threads changed since you chose them. {changedSelections.map(t => <button type="button" className="btn small" key={t.id}
              onClick={() => update({ids: draft.ids.filter(id => id !== t.id), newSelections: draft.newSelections?.filter(item => item.id !== t.id)})}>Remove {t.title} from selection</button>)}</div>}
            {invalidUpdate && <div role="alert">A reviewed thread scope changed again. <button type="button" className="link-quiet" onClick={() => update({scopeUpdates: draft.scopeUpdates?.filter(item => !outdatedUpdate(item))})}>Discard outdated scope updates</button></div>}
            {invalidGoalScope && <span role="alert">A narrower goal belongs to a scope you removed. Open References and scope to remove the goal or reselect its thread.</span>}
            {invalidRuleScope && <span role="alert">An answer rule belongs to a checkout or feature you removed. Open Answer rules and choose its scope or remove the rule.</span>}
            {stale && <span role="alert">Another window changed this workflow. Cancel and reopen the editor to use the latest revision.</span>}
            <div className="loop-actions loop-save-actions">
              {!guided && (!draft.goal.trim() || !draft.check.trim() || !draft.ids.length) && <small className="muted">To preview, {!draft.goal.trim() ? 'enter a project goal' : !draft.check.trim() ? 'add a completion check' : 'select at least one thread'}.</small>}
              <button className="btn primary" disabled={guided || stale || retained || invalidScope || !draft.goal.trim() || !draft.check.trim() || !draft.ids.length}>
                {busy ? 'Saving…' : view.policy.preview ? 'Save changes' : 'Start preview…'}
              </button>
              {!view.policy.preview && <button type="button" className="btn" disabled={guided || stale || invalidScope || (retained && !!draft.scopeUpdates?.length)} onClick={() => void save({ ...draft, preview: false })}>
                Save without starting
              </button>}
              <button type="button" className="link-quiet" onClick={() => {guide(false); setDraft(undefined);}}>
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      ) : (
        view && expanded && (
          <>
            <LoopDecisionReviews view={view} stale={retained} openThread={openThread} openBranch={openBranch}
              pinAnswer={(question,key)=>editNote(-1,question,key)} reload={()=>void reload()}/>
            {view.policy.revision ? <WorkflowMap projectName={project.name} key={view.policy.project} view={view} threadIds={threadIds}
              openThread={openThread} reviewReply={reviewReply} reviewInAsk={reviewInAsk} stale={retained}
              reviewScope={id => { focusScope.current = id; setError(''); setDraft(draftOf(view.policy)); }}
              onAddNote={() => editNote()} onEditNote={id => editNote(meetingNoteDrafts(view.policy.references).findIndex(note => note.id === id))}
              openEvidence={(id, head) => {
                const branch = verifiedEvidenceBranch(project, threads, view, id, head);
                if (branch) openBranch(branch);
                else { notify('Branch evidence changed. Check the latest project observation.'); void reload(); }
              }}
              copyBriefing={id => setBriefing({view, id})} /> : null}
            {view.history.length > 0 && (
              <details className="workflow-run-details"><summary>{view.policy.preview ? 'Run review and history' : 'Saved review and history'}</summary>
              <LoopReview
                view={view}
                stale={retained}
                threadIds={threadIds}
                openThread={openThread}
                reviewReply={reviewReply}
                reviewInAsk={reviewInAsk}
                prepareHandoff={prepareHandoff}
              /></details>
            )}
          </>
        )
      )}
      {startRevision !== undefined && view && <PreviewWindowDialog reviewer={draft?draft.reviewer:view.policy.reviewer} canKeepAwake={!!view.power && view.power !== 'desktop-required'} manualScans={view.manualScans} close={() => setStartRevision(undefined)}
        start={async (until,keepAwake) => {
          if (retained || view.policy.revision !== startRevision) throw new Error('The workflow changed or lost its connection. Reopen the preview.');
          try { await commitDraft({...(draft ?? draftOf(view.policy)), preview: true, until, keepAwake}); setDraft(undefined); }
          catch (err) { void reload(); throw err; }
        }} />}
      {noteDialog && <MeetingNoteDialog initial={noteDialog.initial} question={noteDialog.question} inDraft={editing} save={saveNote}
        conflict={noteChanged && view ? {latest: latestNote, accept: () => setNoteDialog({
          revision: view.policy.revision, index: latestNote ? savedNotes.indexOf(latestNote) : -1, initial: latestNote
        })} : undefined} close={() => setNoteDialog(undefined)} />}
      {briefing && view && <BriefingDialog project={project} view={briefing.view} thread={briefing.id}
        stale={retained || !threadIds.has(briefing.id) || workflowBriefing(project, view, briefing.id) !== workflowBriefing(project, briefing.view, briefing.id)}
        close={() => setBriefing(undefined)} copied={() => notify('Briefing copied. Paste it into the intended conversation.')} />}
      {!editing && expanded && (
        <details className="loop-extras">
          <summary>Examples and tools</summary>
          <section className="loop-tools" aria-label="Loop tools">
            <LoopExample explore={exploreWorkflow} rehearse={() => api.rehearseLoop(project.id)} />
            <LoopConnections project={project.id} />
            {view?.scratchCheck && <LoopCheck project={project.id} />}
          </section>
        </details>
      )}
      {!editing && expanded && others.length > 0 && (
        <details>
          <summary>Other project previews · {others.length}</summary>
          {others.map((p) => (
            <div key={p.id} className="loop-row">
              <button className="link-title" onClick={() => openProject(p.id)}>
                {p.name}
              </button>
              <span className="muted small">
                {p.needs} awaiting input · {p.threads} selected
              </span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
