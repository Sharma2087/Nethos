// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useMemo, useState } from 'react';
import { canUpdateScope, sameEnrollmentScope, scopeChoices, type Enrollment, type LoopDraft } from '../../../src/core/loops/preview';
import type { Project, SourceHealth } from '../api';
import { ToolTag } from '../bits';

export function WorkflowThreadsEditor({ project, sources, saved, observed, draft, update, featureNames, retained }: {
  project: Project;
  sources: SourceHealth[];
  saved: Enrollment[];
  observed: Map<string, Enrollment>;
  featureNames: Map<string, string>;
  draft: LoopDraft;
  update: (patch: Partial<LoopDraft>) => void;
  retained: boolean;
}) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const choices = useMemo(() => {
    const all = new Map(observed);
    for (const prior of saved) all.set(prior.id, prior);
    return [...all.values()];
  }, [observed, saved]);
  const selected = new Set(draft.ids);
  const groups = useMemo(() => {
    const result = new Map<string, { label: string; ids: Set<string> }>();
    for (const t of observed.values()) {
      for (const scope of scopeChoices([t])) {
        const label = scope.key === JSON.stringify(['feature', t.feature]) ? 'Feature · ' + (featureNames.get(t.feature) ?? t.feature) : 'Checkout · ' + scope.label;
        const group = result.get(scope.key) ?? { label, ids: new Set() };
        group.ids.add(t.id);
        result.set(scope.key, group);
      }
    }
    return [...result.entries()].sort(([, a], [, b]) => a.label.localeCompare(b.label));
  }, [observed, featureNames]);
  const groupIds = groups.find(([key]) => key === group)?.[1].ids;
  const term = query.trim().toLowerCase();
  const visible = choices.filter(t => {
    const current = observed.get(t.id) ?? t;
    return (!group || groupIds?.has(t.id)) && [t.id, current.title, t.tool, current.branch, current.cwd, current.feature, featureNames.get(current.feature)]
      .some(s => s?.toLowerCase().includes(term));
  });
  const additions = visible.filter(t => !selected.has(t.id));
  const edits = draft.scopeUpdates ?? [];
  const sectionTitle = (t: Enrollment) => [t.branch || 'No verified branch', t.cwd || 'Unknown checkout', featureNames.get(t.feature) ?? t.feature].filter(Boolean).join(' · ');
  const changed = choices.filter(t => selected.has(t.id) && observed.has(t.id) && !sameEnrollmentScope(t, observed.get(t.id)!));
  const names = new Map<string, number>();
  const nameKey = (t: Enrollment) => JSON.stringify([t.tool, observed.get(t.id)?.title ?? t.title, (observed.get(t.id) ?? t).branch]);
  for (const t of choices) names.set(nameKey(t), (names.get(nameKey(t)) ?? 0) + 1);
  function add(items: Enrollment[]) {
    const newSelections = items.filter(t => !saved.some(prior => prior.id === t.id));
    update({ ids: [...draft.ids, ...items.map(t => t.id)], newSelections: [...(draft.newSelections ?? []), ...newSelections] });
  }
  function remove(id: string) {
    update({ ids: draft.ids.filter(item => item !== id), scopeUpdates: edits.filter(e => e.id !== id), newSelections: draft.newSelections?.filter(t => t.id !== id) });
  }
  return <section className="loop-thread-picker" aria-label="Workflow threads">
    <div id="loop-thread-heading" tabIndex={-1}><b>Threads</b> <span className="muted small" role="status">{draft.ids.length} selected</span></div>
    {(groups.length > 0 || group || choices.length > 8 || query) && <div className="loop-thread-filters">
      {(groups.length > 0 || group) && <label className="small">Show threads
        <select className="field" value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">All project threads</option>
          {group && !groupIds && <option value={group}>Group outside current scan</option>}
          {groups.map(([key, { label, ids }]) => <option key={key} value={key}>{label} ({ids.size})</option>)}
        </select></label>}
      {(choices.length > 8 || query) && <label className="small">Find a thread<input type="search" className="field" value={query} onChange={e => setQuery(e.target.value)} /></label>}
    </div>}
    <div className="loop-options">
      {visible.map(t => <label key={t.id}><input type="checkbox" checked={selected.has(t.id)} disabled={!selected.has(t.id) && draft.ids.length >= 64} onChange={e => e.target.checked ? add([t]) : remove(t.id)} />
        <ToolTag tool={t.tool} /><span>{observed.get(t.id)?.title ?? t.title}
          {(observed.get(t.id) ?? t).branch && <small> · {(observed.get(t.id) ?? t).branch}</small>}{(names.get(nameKey(t)) ?? 0) > 1 && <small> · {t.id}</small>}
          {!observed.has(t.id) && <small> · Outside current scan</small>}
        </span></label>)}
      {!visible.length && <span className="muted small">{choices.length ? 'No matching threads.' : 'Threads appear after a project session is observed.'}</span>}
    </div>
    {group && additions.length > 0 && <div><button type="button" className="btn small" disabled={selected.size + additions.length > 64}
      onClick={() => {
        add(additions);
        document.getElementById('loop-thread-heading')?.focus({preventScroll:true});
      }}>Select {additions.length} more in this group</button>
      {selected.size + additions.length > 64 && <small> A workflow can include 64 threads. Choose individual threads above.</small>}</div>}
    {changed.map(prior => {
      const current = observed.get(prior.id)!;
      const pending = edits.find(e => e.id === prior.id);
      const matches = pending && sameEnrollmentScope(pending, current);
      return <div className="loop-scope-change" key={prior.id} tabIndex={-1} id={'loop-scope-' + prior.id}>
        <div className="loop-actions"><ToolTag tool={prior.tool} /><strong>{prior.title} · Scope changed</strong>
          {(names.get(nameKey(prior)) ?? 0) > 1 && <small>{prior.id}</small>}</div>
        <dl><dt>Saved</dt><dd>{sectionTitle(prior)}</dd><dt>Observed</dt><dd>{sectionTitle(current)}</dd></dl>
        {canUpdateScope(project, prior, current, sources) && !retained
          ? <button className="btn small" type="button" onClick={() => update({ scopeUpdates: [...edits.filter(e => e.id !== prior.id), ...(matches ? [] : [current])] })}>
              {matches ? 'Undo scope update' : 'Use observed scope'}</button>
          : <span className="muted small">A complete scan with a verified scope is needed to update this thread.</span>}
      </div>;
    })}
  </section>;
}
