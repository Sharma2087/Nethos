// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { AskHandbookLink } from './GuideHandbook';
import { UsageBadge } from '../AccountUsage';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, stream, type ProviderInfo } from '../api';
import { acrossChat, type AcrossMode, type AcrossTurn } from '../acrossChat';
import { ModelPicker } from '../ModelPicker';
import { useModelCatalog } from '../useModelCatalog';
import { AskProgress } from '../AskProgress';
import { ASK_PICKS_KEY, askDefaultLabels, contextPickProblem, effortLabel, parseAskPicks, type AskPick, type AskPicks } from '../askChoices';
import { Spinner, toolColor } from '../bits';
import { AskComposer, QuestionIdeas, ComposerMenu, ComposerOption, ModeSwitch, ModelLabel, ProviderProblem } from './AskComposer';
import { Icon } from '../icons';
import { homeAnswerSections, quotedThreads } from '../homeAnswer';
import { Markdown } from '../markdown';

const MODE_KEY = 'nethos-askall-mode';
const PICKS_KEY = ASK_PICKS_KEY;
const TRY = ['What needs me first today?', 'Where are things stuck?', 'What can land right now?', 'What changed since yesterday?'];
const DEEP_TRY = ['What did each project ship this week, from the commits?', 'Is anything uncommitted or unpushed anywhere?', 'Which open branches change the same files?', 'Where is each waiting thread stuck, in its own words?'];
type Setup = { providers: ProviderInfo[]; selected: string };
const secs = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`);
const readPicks = (): AskPicks => {
  try {
    return parseAskPicks(localStorage.getItem(PICKS_KEY));
  } catch { return {}; }
};

/** Quick reads the portfolio digest; Deep can inspect code/history in the selected projects. */
// Keep the question scoped to the user's selection while switching screens.
let homeDraft: {question:string; scope?:string[]} | undefined;
export function AskAll({ pin, notify, projects, openThread }: { openThread: (id: string) => void; pin: (question: string) => void; notify: (m: string) => void; projects: { id: string; name: string }[] }) {
  const { turns, busy } = useSyncExternalStore(acrossChat.subscribe, acrossChat.getSnapshot, acrossChat.getSnapshot);
  const composer = useRef<HTMLTextAreaElement>(null);
  const [q, setQ] = useState(()=>homeDraft?.question??'');
  const [mode, setModeState] = useState<AcrossMode>(() => {
    try { return localStorage.getItem(MODE_KEY) === 'deep' ? 'deep' : 'quick'; } catch { return 'quick'; }
  });
  const [scope, setScope] = useState<string[] | undefined>(() => homeDraft?homeDraft.scope:[...turns].reverse().find((t) => t.mode === 'deep')?.projects?.slice());
  useEffect(()=>{homeDraft=q?{question:q,scope}:undefined;},[q,scope]);
  const [setup, setSetup] = useState<Setup>();
  const [setupError, setSetupError] = useState<string>();
  const [provider, setProvider] = useState('');
  const [picks, setPicks] = useState<AskPicks>(readPicks);
  const [saving, setSaving] = useState<number>();
  const loading = useRef<Promise<Setup>>();
  const alive = useRef(true);
  const submitting = useRef<object>();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const setMode = (next: AcrossMode) => {
    setModeState(next);
    try { localStorage.setItem(MODE_KEY, next); } catch { /* remembering the choice is optional */ }
  };
  const details = (fresh = false) => {
    if (fresh) loading.current = undefined;
    if (!loading.current) {
      setSetupError(undefined);
      loading.current = api.providers().then((next) => {
        if (alive.current) { setSetup(next); setProvider((id) => id || next.selected); setPicks(readPicks()); }
        return next;
      }, (e) => {
        loading.current = undefined;
        if (alive.current) setSetupError(String((e as Error).message ?? e));
        throw e;
      });
    }
    return loading.current;
  };
  useEffect(() => { details().catch(() => {}); }, [mode]);

  const known = new Set(projects.map((p) => p.id));
  const selected = scope?.filter((id) => known.has(id));
  const emptyScope = mode === 'deep' && selected !== undefined && !selected.length;
  const current = setup?.providers.find((p) => p.id === provider);
  const { catalog, error: modelsError, retry: retryModels } = useModelCatalog(mode === 'deep' && (provider === 'claude-cli' || provider === 'codex-cli'));
  const models = provider === 'claude-cli' ? catalog?.claude : provider === 'codex-cli' ? catalog?.codex : undefined;
  const pick = picks[provider] ?? { model: '', effort: '' };
  const setPick = (model: string, effort: string, contextWindow?: number) => {
    const next = { ...readPicks(), [provider]: { model, effort, contextWindow } };
    setPicks(next);
    try { localStorage.setItem(PICKS_KEY, JSON.stringify(next)); } catch { /* remembering the choice is optional */ }
  };
  const send = async (question: string, how = mode) => {
    if (!question.trim() || busy || submitting.current) return;
    if (how === 'deep' && selected !== undefined && !selected.length) return notify('Select at least one project, or choose All projects.');
    const submission = {};
    submitting.current = submission;
    try {
      let chosen: string | undefined;
      let picked: AskPick = { model: '', effort: '' };
      if (how !== 'deep') {
        // Quick answers with the provider shown on the button. If the list cannot be read, the app's default answers.
        const available = await details().catch(() => undefined);
        chosen = provider || available?.selected;
        const info = available?.providers.find((p) => p.id === chosen);
        if (info && !info.ok) return notify(info.detail ?? 'This answer provider is not ready.');
      } else {
        setMode('deep');
        const available = await details();
        chosen = provider || available.selected;
        const info = available.providers.find((p) => p.id === chosen);
        if (!info?.ok || info.acrossDeep?.ok === false) return notify(info?.acrossDeep?.detail ?? info?.detail ?? 'No answer provider is available.');
        picked = picks[chosen] ?? readPicks()[chosen] ?? picked;
        if (picked.contextWindow !== undefined) {
          const availableModels = catalog ?? await api.models();
          const known = chosen === 'claude-cli' ? availableModels.claude : chosen === 'codex-cli' ? availableModels.codex : undefined;
          const problem = contextPickProblem(picked, known, askDefaultLabels(known, info.defaults).modelId);
          if (problem) return notify(problem);
        }
      }
      setQ('');
      const request = acrossChat.send(question, { mode: how, projects: how === 'deep' ? selected : undefined, provider: chosen, ...picked }, stream);
      if (submitting.current === submission) submitting.current = undefined;
      await request;
      // A failed answer is often a sign-in that lapsed since the providers were last read.
      if (alive.current && acrossChat.getSnapshot().turns.at(-1)?.error) details(true).catch(() => {});
    } catch (e) {
      notify(String((e as Error).message ?? e));
    } finally { if (submitting.current === submission) submitting.current = undefined; }
  };
  const save = async (turn: AcrossTurn) => {
    setSaving(turn.id);
    try {
      await api.journal('~everywhere', turn.q, turn.a, turn.provider ?? '');
      acrossChat.markSaved(turn.id);
      notify('Saved to the journal in Nethos’s memory folder');
    } catch (e) { notify(String((e as Error).message ?? e)); }
    finally { if (alive.current) setSaving(undefined); }
  };
  const providerProblem = current && !current.ok ? current.detail : mode === 'deep' && current?.acrossDeep?.ok === false ? current.acrossDeep.detail : undefined;
  const disabled = busy || emptyScope || !!providerProblem || (mode === 'deep' && !setup);
  const cli = provider === 'claude-cli' || provider === 'codex-cli';
  const defaults = askDefaultLabels(mode === 'deep' ? models : undefined, current?.defaults);
  // The panel behind the model button. Providers are read when it first opens, or when Deep is chosen.
  const providerPanel = !setup
    ? (setupError ? <div className="composer-pop-note">{setupError}</div> : <div className="composer-pop-note"><Spinner /> Reading answer providers…</div>)
    : <>
      <div className="composer-pop-title">Answer with</div>
      {setup.providers.map((p) => <ComposerOption key={p.id} on={p.id === provider} disabled={busy || !p.ok || (mode === 'deep' && p.acrossDeep?.ok === false)} note={p.ok ? (mode === 'deep' && p.acrossDeep?.ok === false ? p.acrossDeep.detail : undefined) : p.detail} onClick={() => setProvider(p.id)}>{p.label}{(p.id === 'claude-cli' || p.id === 'codex-cli') && <UsageBadge tool={p.id === 'claude-cli' ? 'claude' : 'codex'} inline />}</ComposerOption>)}
      <hr />
      {mode === 'quick'
        ? <div className="composer-pop-note">Quick answers from the portfolio digest, at low effort. Choose Deep to pick the model.</div>
        : cli
          ? <ModelPicker key={provider} showContext contextWindow={pick.contextWindow} catalog={models} error={modelsError} retry={retryModels} model={pick.model} effort={pick.effort} onChange={setPick} keep={askDefaultLabels(models, current?.defaults)} disabled={busy} />
          : <div className="composer-pop-note">The API model is set in Settings.</div>}
      {mode === 'deep' && <div className="composer-pop-note">{provider === 'anthropic-api' ? 'Reads project facts, prepared git history and selected thread excerpts; this provider cannot open code files.' : 'Reads code, prepared git history and selected thread excerpts in the chosen projects, with read-only tools.'}</div>}
    </>;

  const latest = turns.at(-1);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { if (log.current) log.current.scrollTop = 0; }, [latest?.id]);
  function renderTurn(turn: AcrossTurn) {
    const { answer, context } = homeAnswerSections(turn.a);
    const threadLink = (ref: string) => {
      const target = turn.sources?.find(s => s.ref === ref);
      return target ? { title: `${target.project} · ${target.title}`, open: () => openThread(target.threadId) } : undefined;
    };
    const body = (text: string) => <>
      <Markdown text={text} streaming={turn.pending} threadLink={threadLink} />
      {!turn.pending && quotedThreads(text, turn.sources).map(source =>
        <button key={source.ref} className="home-thread-link" onClick={() => openThread(source.threadId)}>Open thread · {source.title}</button>)}
    </>;
    return <article key={turn.id} className="home-chat-turn" aria-label={turn.q}>
      <div className="home-chat-question">{turn.q}</div>
      <div className="home-chat-answer">
        <div className="home-chat-byline">{setup?.providers.find(p => p.id === turn.provider)?.label.replace(/\s*\(.*\)$/, '') ?? 'Nethos'}<span>· {turn.mode === 'deep' ? 'Deep' : 'Quick'}</span></div>
        {turn.mode === 'deep' && <div className="askall-scope small muted">{turn.projects === undefined ? 'Up to eight recently active projects' : turn.projects.map(id => projects.find(p => p.id === id)?.name ?? id).join(', ')}</div>}
        {answer && body(answer)}
        {context && <details className="home-chat-context"><summary>More project context</summary>{body(context)}</details>}
        {turn.a && !turn.pending && !turn.stopped && !turn.error && <AskHandbookLink question={turn.q} screen="home"/>}
        {(turn.pending || turn.stopped || turn.error) && <AskProgress phase={turn.phase} pending={turn.pending} status={turn.status} startedAt={turn.startedAt} lastActivityAt={turn.lastActivityAt} ms={turn.ms} />}
        {turn.stopped && <span className="muted small">{turn.a ? 'Partial answer kept.' : 'No answer was completed.'}</span>}
        {turn.error && <div className="wg-error">{turn.error}</div>}
        {!turn.pending && turn.a && <div className="home-chat-tools">
          {turn.mode === 'quick' && !turn.error && !turn.stopped && <button className="btn small ghost" disabled={busy} onClick={() => send(turn.q, 'deep')}>Dig deeper</button>}
          <details className="home-chat-actions"><summary>Actions</summary>
            <div className="home-chat-menu" onClick={e => e.currentTarget.closest('details')?.removeAttribute('open')}>
              <button onClick={() => { pin(turn.q); }}>Pin to Home</button>
              <button onClick={() => { navigator.clipboard.writeText(turn.a).then(() => notify('Copied'), () => notify('Couldn’t reach the clipboard')); }}>Copy answer</button>
              <button disabled={turn.saved || saving === turn.id} onClick={() => { save(turn); }}>{turn.saved ? 'Saved to journal' : 'Save to journal'}</button>
            </div>
          </details>
          <details className="home-chat-metrics"><summary>Answer details</summary><span>{turn.ms !== undefined ? secs(turn.ms) : 'Timing unavailable'}{turn.firstMs !== undefined && ` · first words in ${secs(turn.firstMs)}`}{turn.usage?.outputTokens !== undefined && ` · ${turn.usage.outputTokens.toLocaleString()} tokens out`}{turn.usage?.costUsd !== undefined && ` · $${turn.usage.costUsd.toFixed(turn.usage.costUsd < 0.01 ? 4 : 2)}`}</span></details>
        </div>}
      </div>
    </article>;
  }

  return (
    <div className={`askall${latest ? ' open' : ''}`}>
      {latest && <section className="home-chat" aria-label="Home conversation">
        <header className="home-chat-header"><strong>Home conversation</strong><button className="btn small ghost" disabled={busy} onClick={() => acrossChat.clear()}>Clear chat</button></header>
        {turns.length > 1 && <details className="home-chat-history" key={latest.id}><summary>Earlier messages · {turns.length - 1} {turns.length === 2 ? 'exchange' : 'exchanges'}</summary>{turns.slice(0, -1).map(renderTurn)}</details>}
        <div ref={log} className="home-chat-latest">{renderTurn(latest)}</div>
      </section>}
      <AskComposer
        inputRef={composer}
        value={q}
        onChange={setQ}
        onSend={() => send(q)}
        onStop={() => acrossChat.stop()}
        busy={busy}
        canSend={!!q.trim() && !disabled}
        placeholder={latest ? 'Ask a follow-up…' : 'Ask across all your projects…'}
        rows={1}
        left={<>
          <ComposerMenu drop="down" title="Projects to read" tone={emptyScope ? 'problem' : undefined}
            label={<><Icon name="folder" size={14} /><span className="composer-chip-text">{mode === 'quick' || scope === undefined ? 'All projects' : `${selected?.length ?? 0} project${selected?.length === 1 ? '' : 's'}`}</span></>}>
            {mode === 'quick' ? <div className="composer-pop-note">Quick answers from one digest of every project. Choose Deep to pick which projects to read.</div> : <>
              <div className="composer-pop-title">Read</div>
              <ComposerOption on={scope === undefined} disabled={busy} note="Up to the eight most recently active" onClick={() => setScope(undefined)}>All projects</ComposerOption>
              <hr />
              {projects.map((project) => <ComposerOption key={project.id} role="checkbox" on={scope !== undefined && !!selected?.includes(project.id)} disabled={busy}
                onClick={() => setScope((prev) => prev === undefined ? [project.id] : prev.includes(project.id) ? prev.filter((id) => id !== project.id) : [...prev, project.id])}>{project.name}</ComposerOption>)}
            </>}
          </ComposerMenu>
          <QuestionIdeas composer={composer} write={setQ} draft={q} busy={busy} drop="down"
            questions={mode === 'deep' ? DEEP_TRY : TRY} />
        </>}
        right={<>
          <ModeSwitch mode={mode} setMode={setMode} disabled={busy} hints={{ quick: 'Answer from the portfolio digest', deep: 'Read code, git history and selected thread excerpts' }} />
          <ComposerMenu drop="down" align="right" title="Provider and model" onOpen={() => { details(true).catch(() => {}); }} tone={providerProblem ? 'problem' : undefined}
            label={<ModelLabel color={current?.ok ? toolColor(provider === 'codex-cli' ? 'codex' : 'claude') : undefined}
              provider={current ? current.label.replace(/\s*\(.*\)$/, '') : mode === 'deep' && !setupError ? 'Reading providers' : 'Default provider'}
              model={mode === 'quick' ? undefined : !cli ? undefined : pick.model ? (models?.models.find((m) => m.id === pick.model)?.label ?? pick.model) : defaults.model.replace(/^Default · /, '').replace(/^(Provider|Saved) default$/, 'Default model')}
              effort={mode === 'deep' && cli ? (pick.effort ? effortLabel(pick.effort) : defaults.effortId ? effortLabel(defaults.effortId) : undefined) : undefined} />}>
            {providerPanel}
          </ComposerMenu>
        </>}
        note={emptyScope ? 'Select at least one project, or choose All projects.' : providerProblem ? <ProviderProblem info={current && !current.ok ? current : undefined} text={providerProblem} recheck={() => { details(true).catch(() => {}); }} notify={notify} /> : mode === 'deep' && setupError ? <span>{setupError} <button className="link-quiet" onClick={() => details().catch(() => {})}>Try again</button></span> : undefined}
      />
    </div>
  );
}
