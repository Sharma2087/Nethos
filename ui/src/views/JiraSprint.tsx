// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useState } from 'react';
import type { FeatureView, TrackerStatus } from '../api';
import { JiraIssues } from './JiraIssues';
import type { IssueReader } from './JiraIssueInfo';
import { ago } from '../format';
import { populationOf } from '../../../src/core/work/population';
import type { JiraSprint } from '../../../src/core/work/trackers/types';

const date = (at: number) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function sprintSource(trackers: TrackerStatus[]) {
  return trackers.find(t => t.enabled && t.id === 'jira' && String(t.config.periods || '').trim());
}

// A sprint is a selection across epics. Only use Jira's own tickets here,
// even if a document also mentions the same keys.
export function JiraSprintView({ source, features, refresh, syncing, failed, setup, openFeature, openBranch, projectId, readIssue }: IssueReader & {
  openBranch: (branch: string) => void;
  source: TrackerStatus;
  features: FeatureView[];
  refresh: () => void;
  syncing: boolean;
  failed: boolean;
  setup: () => void;
  openFeature: (id: string) => void;
}) {
  const [selected, select] = useState('');
  const jira = features.filter(f => f.tracker === 'jira');
  const all = populationOf(jira);
  const sprints = new Map<string, JiraSprint>();
  const current = source.config.periods === 'current';
  const pinned = new Set(String(source.config.periods).split(/[,\s]+/).filter(Boolean));
  for (const {ticket} of all.items) {
    for (const s of ticket.jiraSprints ?? []) sprints.set(s.id, s);
  }
  // A roll-over must not keep a selection from a previous sprint.
  const identified = all.items.length > 0 && all.items.every(i => i.ticket.jiraSprints?.length);
  const filter = identified && sprints.size > 1 && sprints.has(selected) ? selected : '';
  const sprint = filter ? sprints.get(filter) :
    identified && sprints.size === 1 && (current || pinned.size === 1) ? [...sprints.values()][0] : undefined;
  const scope = filter ? populationOf(jira.map(f => ({
    ...f, tickets: f.tickets.filter(t => t.jiraSprints?.some(s => s.id === filter)),
  }))) : all;
  const { estimates, counts, items } = scope;
  const stale = failed || !!source.error || source.complete === false || scope.conflicts ||
    jira.some(f => f.scopeComplete === false) || items.some(i => !i.statusKnown || !i.ticket.jiraStatusCategory);
  const fetched = source.lastCompleteAt ?? (!stale ? source.fetchedAt : undefined);
  const heading = sprint?.name || (current ? 'Active sprints' : 'Pinned sprints');
  const board = current ? source.config.jiraBoard ? 'Board #' + source.config.jiraBoard : 'Following active sprints' : 'Pinned to ' + [...pinned].map(s => '#' + s).join(', ');
  const showPoints = estimates.complete && estimates.known > 0 && items.every(i =>
    i.ticket.status === 'dropped' || i.ticket.estimateField?.unit === 'points');
  const total = counts.total - counts.dropped;
  return <section className="jsprint" aria-label="Jira sprint">
    <div className="jsprint-head">
      <div className="jsprint-title">
        <div className="muted">Jira · {source.config.projects} · {board}
          {fetched && <> · {stale ? 'Last complete read ' : 'Updated '}<time dateTime={new Date(fetched).toISOString()}
            title={new Date(fetched).toLocaleString()}>{Date.now() - fetched < 60_000 ? 'just now' : ago(fetched) + ' ago'}</time></>}
        </div>
        <h3>{heading}</h3>
      </div>
      {identified && sprints.size > 1 && <select className="field" aria-label="View sprint" value={filter} onChange={e => select(e.target.value)}>
        <option value="">All selected sprints</option>
        {[...sprints.values()].map(s => <option key={s.id} value={s.id}>{s.name} · #{s.id}</option>)}
      </select>}
      <div className="jsprint-actions">
        <button className="btn small ghost" type="button" onClick={setup}>Edit scope</button>
        <button className="btn small" type="button" disabled={syncing} onClick={refresh}>{syncing ? 'Refreshing…' : 'Refresh'}</button>
      </div>
    </div>
    {sprint?.goal && (sprint.goal.length > 190
      ? <details><summary>Sprint goal</summary><p>{sprint.goal}</p></details> : <p>{sprint.goal}</p>)}
    {stale ? <p role="status" className="warn-text">Sprint data is incomplete. Refresh Jira to verify progress.</p> :
      !items.length ? <p role="status">No Jira issues matched this scope. {current ? 'Nethos will check again automatically.' : 'Check the sprint filters.'}</p> :
      <div className="jsprint-stats">
        {total > 0 && <strong>{counts.done} of {total} issues done</strong>}
        {showPoints && <span>{estimates.done} of {estimates.total} points</span>}
        {counts.dropped > 0 && <span>{counts.dropped} excluded from progress</span>}
        {sprint?.state === 'closed' && <span>Closed</span>}
        {sprint?.state === 'future' && <span>Upcoming</span>}
        {sprint?.endAt && <span>{sprint.state === 'closed' ? 'Planned end ' : 'Ends '}{date(sprint.endAt)}</span>}
      </div>}
    {items.length > 0 && <JiraIssues key={JSON.stringify([filter,[...sprints.keys()].sort(),stale])}
      items={items} groups={jira} stale={!!stale} showSprints={sprints.size > 1 && !filter}
      projectId={projectId} readIssue={readIssue} openFeature={openFeature} openBranch={openBranch}/>}
  </section>;
}
