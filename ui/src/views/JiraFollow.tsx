// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type FollowItem } from '../api';
import type { JiraChoice, JiraOptions, JiraScope, JiraAccess, JiraChange } from '../../../src/core/follow/types';
import './jira-follow.css';

type Filter = 'sprints' | 'epics';
export function JiraFilters({
  project,
  scope,
  change,
}: {
  project: string;
  scope: JiraScope;
  change: (next: JiraScope) => void;
}) {
  const [picker, pick] = useState<Filter>();
  const [options, set] = useState<JiraOptions>();
  const [query, search] = useState('');
  const [error, warn] = useState('');
  const [busy, loading] = useState(false);
  const seq = useRef(0);
  const reset = (site: string, key: string) => {
    seq.current++;
    set(undefined);
    loading(false);
    warn('');
    pick(undefined);
    search('');
    change({ service: 'jira', site, key, allDates: scope.allDates, currentSprint: scope.currentSprint });
  };
  const find = async (kind: Filter) => {
    pick(kind);
    search('');
    warn('');
    if (busy || options) return;
    const ticket = ++seq.current;
    loading(true);
    try {
      const data = await api.jiraOptions(project, scope.site, scope.key);
      if (ticket === seq.current) set(data);
    } catch (e) {
      if (ticket === seq.current) warn((e as Error).message);
    } finally {
      if (ticket === seq.current) loading(false);
    }
  };
  const ready = !!scope.site.trim() && !!scope.key.trim();
  function filter(kind: Filter) {
    const sprint = kind === 'sprints';
    const selected = scope[kind] ?? [];
    const selectedMode = scope[kind] !== undefined;
    const mode = selectedMode ? 'pick' : sprint && scope.currentSprint ? 'active' : 'all';
    return (
      <div className="tf">
        <label htmlFor={'jira-' + kind}>{sprint ? 'Sprints' : 'Epics'}</label>
        <div className="jira-select">
          <select
            className="field"
            id={'jira-' + kind}
            value={mode}
            onChange={(e) => {
              const value = e.target.value;
              change({
                ...scope,
                [kind]: value === 'pick' ? [] : undefined,
                ...(sprint && { currentSprint: value === 'active' }),
              });
              if (value === 'pick') void find(kind);
              else pick(undefined);
            }}
          >
            <option value="all">{sprint ? 'All sprints and backlog' : 'All issues'}</option>
            {sprint && <option value="active">Active sprints</option>}
            <option value="pick" disabled={!ready}>
              {selected.length
                ? selected.length === 1
                  ? selected[0].name
                  : selected.length + ' ' + kind + ' selected'
                : 'Choose ' + kind + '…'}
            </option>
          </select>
          {selectedMode && (
            <button
              type="button"
              className="btn small ghost"
              aria-label={(picker === kind ? 'Close ' : 'Edit ') + kind}
              aria-expanded={picker === kind}
              onClick={() => (picker === kind ? pick(undefined) : void find(kind))}
            >
              {picker === kind ? 'Close' : 'Edit'}
            </button>
          )}
        </div>
        {selected.length > 1 && (
          <span className="tf-help">{selected.map((c) => (sprint ? c.name : c.id)).join(' · ')}</span>
        )}
      </div>
    );
  }
  const selected = (picker && scope[picker]) || [];
  const epic = picker === 'epics';
  const id = query.trim().toUpperCase();
  const direct = (epic ? /^[A-Z][A-Z0-9_]{0,49}-[1-9]\d{0,14}$/ : /^[1-9]\d{0,14}$/).test(id);
  const choices = new Map([...selected, ...((picker && options?.[picker]) || [])].map((c) => [c.id, c]));
  if (direct && !choices.has(id)) choices.set(id, { id, name: epic ? id : 'Sprint ' + id });
  const matches = [...choices.values()].filter((c) => (c.id + ' ' + c.name).toUpperCase().includes(id));
  const toggle = (choice: JiraChoice, checked: boolean) => {
    if (!picker) return;
    change({ ...scope, [picker]: checked ? [...selected, choice] : selected.filter((c) => c.id !== choice.id) });
    if (direct) search('');
  };
  return (
    <>
      <label className="tf">
        Jira Cloud site
        <input
          className="field"
          value={scope.site}
          placeholder="team.atlassian.net"
          onChange={(e) => reset(e.target.value, scope.key)}
        />
      </label>
      <label className="tf">
        Project key
        <input
          className="field"
          value={scope.key}
          placeholder="HBR"
          onChange={(e) => reset(scope.site, e.target.value.toUpperCase())}
        />
      </label>
      {filter('sprints')}
      {filter('epics')}
      {picker && (
        <section className="tf full jira-picker" aria-label={'Choose ' + picker}>
          <input
            type="search"
            autoFocus
            aria-label={'Find ' + picker}
            className="field"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder={epic ? 'Find an epic or enter a key like HBR-42' : 'Find a sprint or enter its ID'}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                pick(undefined);
              }
            }}
          />
          <div className="jira-options">
            {matches.map((c) => {
              const checked = selected.some((v) => v.id === c.id);
              return (
                <label key={c.id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && selected.length >= (epic ? 25 : 8)}
                    onChange={(e) => toggle(c, e.target.checked)}
                  />
                  <span>
                    {epic && c.name !== c.id && <small>{c.id} &nbsp;</small>}
                    {c.name}
                  </span>
                  {!epic && (
                    <small>
                      {c.state && c.state + ' · '}#{c.id}
                    </small>
                  )}
                </label>
              );
            })}
          </div>
          {busy && (
            <span className="tf-help" role="status">
              Looking up {picker} in Jira…
            </span>
          )}
          {!busy && !matches.length && !error && (
            <span className="tf-help">
              No {picker} found. Enter {epic ? 'an epic key' : 'a sprint ID'}.
            </span>
          )}
          {!busy &&
            options?.notes
              .filter((n) => (epic ? /epic/i.test(n) : !/epic/i.test(n)))
              .map((n) => (
                <span key={n} className="tf-help">
                  {n}
                </span>
              ))}
          {error && (
            <span role="alert">
              {error}{' '}
              <button className="link" onClick={() => void find(picker)}>
                Retry
              </button>
            </span>
          )}
          <div className="jira-picker-end">
            <span>
              {selected.length} of {epic ? 25 : 8} selected
            </span>
            <button className="btn small" disabled={!selected.length} onClick={() => pick(undefined)}>
              Done
            </button>
          </div>
        </section>
      )}
    </>
  );
}

export function estimate(item: FollowItem) {
  const value = item.jira?.points;
  return value === undefined ? 'SP unavailable' : value === null ? 'No estimate' : value + ' SP';
}

export function IssueLine({ item }: { item: FollowItem }) {
  const epic = item.jira?.epic;
  return (
    <span className="jira-line">
      <span className="jira-key">{item.where}</span>
      <span className="jira-title">
        <b>{item.title}</b>
        {epic && (
          <small>
            {epic.id}
            {epic.id !== epic.name && ' · ' + epic.name}
          </small>
        )}
      </span>
      {item.snippet && <span className="jira-status">{item.snippet}</span>}
      <span className={'jira-points' + (item.jira?.points === null ? ' missing' : '')}>{estimate(item)}</span>
    </span>
  );
}

// Place a saved Jira view at its newest item. Keep ordinary messages in time order.
export function groupedRows<T extends FollowItem>(
  items: T[],
  render: (item: T) => ReactNode,
  label?: (item: T) => string | undefined,
  sprints?: (item: T) => JiraChoice[] | undefined,
) {
  const views = new Map<string, Map<string, T[]>>();
  for (const item of items) {
    if (!item.jira) continue;
    const groups = views.get(item.sourceId) ?? new Map<string, T[]>((sprints?.(item) ?? []).map((s) => [s.id, []]));
    const sprint = item.jira.sprint;
    const key = sprint?.id ?? (sprint === null ? 'none' : 'unknown');
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
    views.set(item.sourceId, groups);
  }
  return items.map((item) => {
    if (!item.jira) return render(item);
    const groups = views.get(item.sourceId);
    if (!groups) return null;
    views.delete(item.sourceId);
    return [...groups.entries()].map(([key, group]) => {
      const sprint = group.length ? group[0].jira?.sprint : sprints?.(item)?.find((c) => c.id === key);
      const missing = group.filter((i) => i.jira?.points === null).length;
      const title = label?.(item);
      return (
        <section className="jira-group" key={item.sourceId + ':' + key}>
          <h4>
            {title && <span>{title} / </span>}
            {sprint?.name ?? (sprint === null ? 'No sprint' : 'Issues')}
            <small>
              {group.length} {group.length === 1 ? 'issue' : 'issues'}
              {missing > 0 && ' · ' + missing + ' unestimated'}
            </small>
          </h4>
          {group.map(render)}
        </section>
      );
    });
  });
}

export function JiraControls({
  project,
  item,
  update,
}: {
  project: string;
  item: FollowItem;
  update: (action: 'jira-update', body: Record<string, unknown>, notice: string) => Promise<void>;
}) {
  const [access, allow] = useState<JiraAccess>();
  const [points, enter] = useState('');
  const [choosing, choose] = useState<'points' | 'assign'>();
  const [pending, set] = useState(false);
  const [error, warn] = useState('');
  useEffect(() => {
    let current = true;
    api.jiraAccess(project, item.id, item.at).then(
      (data) => {
        if (current) allow(data);
      },
      (e) => {
        if (current) warn((e as Error).message);
      },
    );
    return () => {
      current = false;
    };
  }, [project, item.id, item.at]);
  const confirm = async (change: JiraChange) => {
    if (pending) return;
    set(true);
    try {
      await update(
        'jira-update',
        { id: item.id, at: item.at, confirmed: true, change },
        item.where + ' updated in Jira',
      );
      choose(undefined);
    } finally {
      set(false);
    }
  };
  const value = Number(points);
  return (
    <div className="jira-actions">
      {!choosing && (
        <>
          {!access && !error && <small role="status">Checking Jira permissions…</small>}
          {access?.points && (
            <button className="btn small" onClick={() => choose('points')}>
              Add points
            </button>
          )}
          {access?.assign && (
            <button className="btn small" onClick={() => choose('assign')}>
              Assign to me
            </button>
          )}
        </>
      )}
      {error && <small role="status">{error}</small>}
      {choosing && (
        <>
          <span>
            {choosing === 'assign' ? 'Assign ' + item.where + ' to yourself in Jira?' : item.where + ' · Story points'}
          </span>
          {choosing === 'points' && (
            <input
              autoFocus
              type="number"
              className="field"
              min={0}
              max={10000}
              step="any"
              aria-label="Story points"
              disabled={pending}
              value={points}
              onChange={(e) => enter(e.target.value)}
            />
          )}
          <button
            className="btn small primary"
            disabled={
              pending ||
              (choosing === 'points' && (!points.trim() || !Number.isFinite(value) || value < 0 || value > 10000))
            }
            onClick={() =>
              void confirm(choosing === 'assign' ? { action: 'assign' } : { action: 'points', points: value })
            }
          >
            {pending ? 'Updating…' : choosing === 'assign' ? 'Assign in Jira' : 'Save in Jira'}
          </button>
          <button className="btn small ghost" disabled={pending} onClick={() => choose(undefined)}>
            Cancel
          </button>
        </>
      )}
    </div>
  );
}
