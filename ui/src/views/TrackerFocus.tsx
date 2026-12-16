// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import type { TrackerSetupOptions, TrackerStatus } from '../api';
import { Spinner } from '../bits';
import type { ScopeOption as Option } from '../../../src/core/work/trackers/action-types';

/** Keep parents and children together, including when a provider returns a child first.
 * Missing parents and cycles must never make a selectable ticket disappear. */
function groupedChoices(options: Option[]) {
  const ids = new Set(options.map(o => o.id));
  const children = new Map<string, Option[]>();
  for (const option of options) {
    if (!option.parent || !ids.has(option.parent)) continue;
    const siblings = children.get(option.parent) ?? [];
    siblings.push(option);
    children.set(option.parent, siblings);
  }
  const visited = new Set<string>();
  const ordered: (Option & {depth: number})[] = [];
  function add(option: Option, depth: number) {
    if (visited.has(option.id)) return;
    visited.add(option.id);
    ordered.push({ ...option, depth });
    if (depth < 6) for (const child of children.get(option.id) ?? []) add(child, depth + 1);
  }
  for (const row of options) if (!row.parent || !ids.has(row.parent)) add(row, 0);
  for (const row of options) add(row, 0);
  return ordered;
}

export function ScopeChoices({ label, values, selected, toggle, disabled }: {
  label: string; values: Option[]; selected: string[]; toggle: (id: string) => void; disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [limit, setLimit] = useState(80);
  const known = new Set(values.map(v => v.id));
  const saved = selected.filter(id => !known.has(id)).map(id => ({ id, label: id + ' · Outside this list' }));
  const rows = groupedChoices([...saved, ...values]);
  const filtering = selectedOnly && !!selected.length;
  const term = query.trim().toLowerCase();
  const matches = rows.filter(item => filtering ? selected.includes(item.id) : (item.label + ' ' + item.id).toLowerCase().includes(term));
  return <fieldset className="tw-choices">
    <legend>{label}{!!selected.length && <span className="tw-count"> · {selected.length} selected</span>}</legend>
    {(rows.length > 8 || !!query || filtering) && <section className="tw-choice-tools">
      {!filtering && <input className="field" type="search" aria-label={`Filter ${label.toLowerCase()}`} placeholder="Filter by name or ID…" value={query} onChange={e => { setQuery(e.target.value); setLimit(80); }} />}
      {!!selected.length && <button type="button" className="btn small ghost" onClick={() => { setSelectedOnly(!filtering); setQuery(''); setLimit(80); }}>{filtering ? 'Show all' : 'View selected'}</button>}
    </section>}
    <div>{matches.slice(0, limit).map(item => <label key={item.id} className="check"
      style={item.depth && !filtering && !term ? { marginInlineStart: item.depth * 12, borderInlineStart: '1px solid var(--line-strong)', paddingInlineStart: 8 } : undefined}>
      <input type="checkbox" checked={selected.includes(item.id)} disabled={disabled} onChange={() => { if (filtering && selected.length === 1) setSelectedOnly(false); toggle(item.id); }} />
      <span>{item.label}</span>
    </label>)}</div>
    {!matches.length && <span className="muted">{query ? 'No matches. Clear the search to see all choices.' : 'No visible choices.'}</span>}
    {matches.length > limit && <button type="button" className="btn small ghost" onClick={() => setLimit(n => n + 80)}>Show more · {limit} of {matches.length}</button>}
  </fieldset>;
}

function files(raw: string) {
  if (!raw) return [];
  try {
    const paths = JSON.parse(raw);
    if (Array.isArray(paths) && paths.every(p => typeof p === 'string')) return paths as string[];
  } catch { /* The server reports invalid saved settings during preview. */ }
  return [];
}
const list = (raw: string) => (raw || '').split(/[\s,]+/).filter(Boolean);
const count = (n: number, word: string) => n ? n + ' ' + word + (n === 1 ? '' : 's') : '';

function sprintSummary(periods: string[]) {
  if (!periods.length) return 'All sprints and backlog';
  if (periods.length === 1 && periods[0] === 'current') return 'Following active sprints';
  if (periods.length > 3) return count(periods.length, 'pinned sprint');
  return 'Pinned to ' + periods.map(id => '#' + id).join(', ');
}

export function scopeSummary({ id, config }: Pick<TrackerStatus, 'id' | 'config'>) {
  const jira = id === 'jira';
  if (id === 'docs' || id === 'tasks') return count(files(String(config.ledgerFiles || '')).length, 'selected file');
  if (!jira && id !== 'linear') return '';
  const iterations = list(String(config.periods || '').toLowerCase());
  const roots = list(String(config.featureKeys || ''));
  return [
    jira ? String(config.projects || '') : [String(config.teams || ''), count(String(config.projects || '').split(/[,\n]/).filter(Boolean).length, 'project'), config.initiatives && 'Initiative filter'].filter(Boolean).join(' · '),
    jira && config.jiraBoard && 'Board #' + config.jiraBoard,
    roots.length > 3 ? count(roots.length, 'feature') : roots.join(', '),
    jira ? (config.projects || iterations.length ? sprintSummary(iterations) : '') :
      iterations[0] === 'current' ? 'Following current cycles' : count(iterations.length, 'pinned cycle'),
    count(list(String(config.issueKeys || '')).length, config.issueMode === 'exclude' ? 'excluded issue' : 'selected issue'),
    config.releaseVersions && 'Release filter', config.jql && 'JQL filter',
  ].filter(Boolean).join(' · ');
}

export function FocusEditor({ id, draft, discovery, change, busy, load }: {
  id: string; draft: Record<string, string>; discovery?: TrackerSetupOptions;
  change: (key: string, value: string) => void; busy?: string; load: () => void;
}) {
  const docs = id === 'docs' || id === 'tasks', jira = id === 'jira';
  const focus = discovery?.focus;
  const selected = files(draft.ledgerFiles);
  const roots = list(draft.featureKeys?.toUpperCase());
  const issues = list(draft.issueKeys?.toUpperCase());
  const periods = list(draft.periods?.toLowerCase());
  const current = periods.includes('current');
  const exclusion = draft.issueMode === 'exclude';
  const scope = (key: string, label: string, values: Option[] | undefined, chosen: string[]) => {
    if (!chosen.length && !values?.length) return null;
    return <ScopeChoices key={key} label={label} disabled={!!busy} values={values ?? chosen.map(id => ({ id, label: id }))} selected={chosen}
      toggle={item => {
        const next = chosen.includes(item) ? chosen.filter(value => value !== item) : [...chosen, item];
        change(key, key === 'ledgerFiles' && next.length ? JSON.stringify(next) : next.join(', '));
      }} />;
  };
  const canLoad = jira ? !!draft.site?.trim() && !!draft.projects?.trim()
    : docs || !!(draft.projects?.trim() || draft.teams?.trim() || draft.initiatives?.trim());
  const button = docs ? 'Browse Markdown files' : jira ? 'Browse epics, sprints & issues' : 'Browse cycles & issues';
  const title = docs ? 'Planning documents' : jira ? 'Sprint scope' : 'Narrow tracked work';
  return <section className="tw-focus" aria-label={title}>
    <div className="tw-actions">
      <strong>{title}</strong>
      <button type="button" className="btn small" disabled={!!busy || !canLoad} onClick={load}>
        {busy === 'browse' ? <><Spinner /> Reading choices</> : focus ? 'Refresh choices' : button}
      </button>
    </div>
    {!docs && <label className="check tw-current">
      <input type="checkbox" checked={current} disabled={!!busy} onChange={e => change('periods', e.target.checked ? 'current' : '')}/>
      <span>Follow {jira ? 'active sprints' : 'current cycles'} on refresh{!current && !!periods.length && (jira ? ' (replaces pinned sprints)' : ' (replaces pinned cycles)')}</span>
    </label>}
    {jira ? <span className="muted" role="status">{current
      ? 'Follows each new sprint automatically. Other filters still apply.'
      : periods.length ? sprintSummary(periods) + '. These IDs stay fixed when a sprint ends.'
      : 'All sprints and backlog. Browse to pin a specific sprint or narrow by epic.'}</span>
    : <span className="muted">{id === 'tasks' ? 'Choose committed Markdown files to include short lists. Automatic matching looks for at least three tasks.' : docs ? selected.length
      ? 'Only the selected files count. Check tickets and linked design documents in the preview.'
      : 'Nethos finds Markdown ticket tables and headings on the base branch. Select files to limit the search.'
      : !canLoad ? 'Choose a project, team or initiative to browse its issues.'
      : 'Empty groups include all work. Selected groups apply together.'}</span>}
    <div className="tw-focus-grid">
      {docs && scope('ledgerFiles', 'Markdown files', focus?.files, selected)}
      {!docs && !current && scope('periods', jira ? 'Active and future sprints' : 'Cycles with issues', focus?.periods, periods)}
      {jira && scope('featureKeys', 'Epics and higher-level work', focus?.features, roots)}
      {!docs && (!!focus?.issues?.length || !!issues.length) && <div className="tw-issue-selection">
        <label className="tf">
          <span className="tf-label">Individual issues</span>
          <select className="field" value={draft.issueMode || 'include'} disabled={!!busy} onChange={event => change('issueMode', event.target.value)}>
            <option value="include">Only these issues</option>
            <option value="exclude">All except these issues</option>
          </select>
        </label>
        {scope('issueKeys', exclusion ? 'Leave out' : 'Include', focus?.issues, issues)}
      </div>}
    </div>
    {jira && focus && !focus.features?.length && <span className="muted">No visible epics or higher-level work. Check work types in Advanced mapping.</span>}
    {docs && focus && !focus.files?.length && <span className="muted">No Markdown files found on the base branch.</span>}
    {!docs && focus && !current && !focus.periods?.length && <span className="muted">No {jira ? 'active or future sprints' : 'cycles with visible issues'} found.</span>}
    {!docs && focus && !focus.issues?.length && <span className="muted">No issues found for this selection.</span>}
    {jira && roots.length > 0 && <span className="muted">Includes descendants of selected features. Unparented work is excluded.</span>}

  </section>;
}
