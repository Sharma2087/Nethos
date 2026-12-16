// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useMemo, useRef, useState } from 'react';
import type { FeatureView } from '../api';
import { Icon } from '../icons';
import { branchTicketIds } from '../../../src/core/work/ledger';
import type { PopulationItem } from '../../../src/core/work/population';
import type { TrackerTicket } from '../../../src/core/work/trackers/types';
import { JiraIssueInfo, type IssueReader } from './JiraIssueInfo';
import type { ReactNode } from 'react';
import { estimateLabel, issueKind, issueFilters, issueStages, matchesIssue, relations, sprintRows, type SprintRow, type IssueStage } from './jira-issues';

const unique = (values: (string | undefined)[]) =>
  [...new Set(values.filter((s): s is string => !!s))].sort((a,b)=>a.localeCompare(b));
const summarize = (issues: TrackerTicket[]) => issues.length > 1 ? issues.length + ' issues' : issues[0].id;
const pageSize = 6;

function Links({label, tickets, go}: {label:string; tickets:TrackerTicket[]; go:(key:string)=>void}) {
  if (!tickets.length) return null;
  const links = tickets.map(t => <button type="button" className="ji-related" key={t.id} onClick={()=>go(t.id)}>
    <span><code>{t.id}</code> {t.title}</span>
    <span>{t.rawStatus} <Icon name="chevronRight" size={14}/></span>
  </button>);
  if (tickets.length > 3) return <details><summary>{label} ({tickets.length})</summary>{links}</details>;
  return <div className="ji-chain"><strong>{label}</strong>{links}</div>;
}

type Destination = (IssueReader & {
  openFeature:(id:string)=>void; openBranch:(branch:string)=>void;
}) | {
  renderSample:(key:string)=>ReactNode;
};

export function JiraIssues({items, groups, stale, showSprints, ...destination}: Destination & {
  items:PopulationItem[]; groups: FeatureView[]; stale:boolean; showSprints:boolean;
}) {
  const [stage, setStage] = useState<IssueStage>('all');
  const [filters, setFilters] = useState(issueFilters);
  const [panel, showPanel] = useState(false);
  const [expanded, expand] = useState('');
  const [related, follow] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const focus = useRef<HTMLButtonElement>(null);
  const rows = useMemo(()=>sprintRows(items, stale),[items, stale]);
  const byGroup = new Map(groups.map(g=>[g.id, g]));
  const incomplete = groups.some(g=>g.dependencyLinksIncomplete);
  const kinds = unique(rows.map(r=>r.ticket.type));
  const owners = unique(rows.map(r=>r.ticket.assignee));
  const statuses = unique(rows.map(r=>r.ticket.rawStatus));
  const customWorkflow = statuses.length > new Set(rows.map(r=>r.stage)).size;
  const matching = rows.filter(row=>matchesIssue(row, filters));
  const shown = matching.filter(row=>stage==='all' || row.stage === stage);
  const active = Object.values(filters).filter(Boolean).length;
  const linked = related && expanded && shown.some(r=>r.ticket.id===expanded) && rows.find(r=>r.ticket.id===related);
  const visible = linked ? [linked] : shown.slice(0,limit);
  const pages = shown.length - visible.length;
  const reset = () => { setLimit(pageSize); expand(''); follow(''); };
  const clear = () => { setFilters(issueFilters); setStage('all'); reset(); };
  const change = (key:keyof typeof filters,value:string) => { setFilters({...filters,[key]:value}); reset(); };
  // Visiting the other end of a dependency preserves the filters and original issue.
  const moving = useRef(false);
  function go(id:string) { moving.current=true; follow(id === expanded ? '' : id); }
  useEffect(()=>{
    if (!moving.current) return;
    moving.current=false;
    focus.current?.focus({preventScroll:true});
    focus.current?.scrollIntoView({block:'nearest'});
  },[related]);

  function issue(row:SprintRow) {
    const {ticket:t, blocks, waits, outside, flagged} = row;
    const feature = byGroup.get(row.group);
    const open = !!linked || expanded === t.id;
    const kind = issueKind(t.type);
    const estimate = estimateLabel(t);
    const branches = open ? feature?.branches?.filter(name=>branchTicketIds(name).includes(t.id)) : undefined;
    const risk = blocks.length ? 'Blocks ' + summarize(blocks) : waits.length ? 'Blocked by ' + summarize(waits) :
      flagged ? 'Flagged in Jira' : outside.length ? 'Dependency outside view' : '';
    const dependencies = open && <>
      <Links label="Blocked by" tickets={waits} go={go}/>
      <Links label="Blocks" tickets={blocks} go={go}/>
      {!!outside.length && <div className="muted">Outside this view · status unknown · {outside.join(', ')}</div>}
    </>;
    return <li key={row.ticket.id} className={open ? 'ji-open' : undefined}>
      <button type="button" className="ji-row" aria-expanded={open} ref={open ? focus : null}
        onClick={()=>linked ? go('') : expand(open ? '' : t.id)}>
        <span className={'ji-kind ji-' + kind} role="img" title={t.type} aria-label={t.type || 'Issue'}><Icon name={kind}/></span>
        <span className="ji-main">
          <span className="ji-title"><code>{t.id}</code> {t.title}</span>
          <span className="ji-meta">
            <span className={row.stage==='done' ? 'ji-done' : undefined}>{t.rawStatus || 'Status unavailable'}</span>
            {open && t.type && <span>{t.type}</span>}
            {risk && !open && <span className="ji-risk">{risk}</span>}
            {t.assignee && <span>{t.assignee}</span>}
            {showSprints && t.jiraSprints?.map(s=><span key={s.id}>{s.name}</span>)}
          </span>
        </span>
        {estimate && <span className="ji-estimate" title={t.estimateField?.label}>{estimate}</span>}
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14}/>
      </button>
      {open && ('renderSample' in destination ? <div className="ji-detail" role="region" aria-label={t.id + ' details'}>
        {dependencies}
        {destination.renderSample(t.id)}
      </div> : <JiraIssueInfo key={JSON.stringify([destination.projectId,t.url,t.updatedAt])} ticket={t}
        projectId={destination.projectId} readIssue={destination.readIssue}
        actions={feature && <button className="ji-link" type="button" title={feature.title} onClick={()=>destination.openFeature(feature.id)}>
          {feature.key.endsWith('-OTHER') ? 'View group' : 'View ' + feature.key} <Icon name="chevronRight" size={14}/>
        </button>}>
        <div className="ji-context">
          {!estimate && <span>No estimate available</span>}
          {flagged && <span className="ji-risk">Flagged in Jira</span>}
          {feature && !feature.key.endsWith('-OTHER') && <span>{feature.key} · {feature.title}</span>}
        </div>
        {dependencies}
        {!!branches?.length && <div className="ji-chain"><strong>Branches mentioning {t.id}</strong>
          {branches.map(name=><button className="ji-link" key={name} type="button" onClick={()=>destination.openBranch(name)}>
            <Icon name="branch" size={14}/><code>{name}</code>
          </button>)}
        </div>}
      </JiraIssueInfo>)}
    </li>;
  }

  return <div className="ji-list">
    {linked ? <button type="button" className="ji-back ji-link" onClick={()=>go('')}>
      <Icon name="chevronLeft" size={14}/> Back to {expanded}
    </button> : <>
      <div className="ji-toolbar">
        <div role="group" aria-label="Issue status" className="ji-stages">
          {(Object.keys(issueStages) as IssueStage[]).map(key=>{
            if(key==='dropped' && stage!==key && !rows.some(r=>r.stage==='dropped')) return null;
            const count = key==='all' ? matching.length : matching.filter(r=>r.stage===key).length;
            return <button type="button" aria-pressed={key===stage} key={key} onClick={()=>{setStage(key);reset();}}>
              {issueStages[key]}{!stale && <span>{count}</span>}
            </button>;
          })}
        </div>
        <button type="button" className="ji-toggle" aria-expanded={panel} aria-label="Filter issues" onClick={()=>showPanel(!panel)}>
          <Icon name="sliders" size={16}/><span>Filters</span>{active ? ' (' + active + ')' : ''}
        </button>
      </div>
      {panel && <div className="ji-fields">
        <input className="field" type="search" aria-label="Search issues" placeholder="Find an issue…" value={filters.query} onChange={e=>change('query',e.target.value)}/>
        {!stale && <select className="field" aria-label="Dependencies and flags" value={filters.relation} onChange={e=>change('relation',e.target.value)}>
          <option value="">Dependencies &amp; flags</option>
          {Object.entries(relations).map(([k,v])=><option key={k} value={k}>{v}</option>)}
        </select>}
        {(customWorkflow || filters.status) && <select className="field" aria-label="Jira workflow status" value={filters.status} onChange={e=>{setStage('all');change('status',e.target.value);}}>
          <option value="">All workflow statuses</option>{unique([...statuses,filters.status]).map(s=><option key={s}>{s}</option>)}
        </select>}
        {(kinds.length>1 || filters.kind) && <select className="field" aria-label="Issue type" value={filters.kind} onChange={e=>change('kind',e.target.value)}>
          <option value="">All types</option>{unique([...kinds,filters.kind]).map(s=><option key={s}>{s}</option>)}
        </select>}
        {(owners.length || filters.owner) ? <select className="field" aria-label="Assignee" value={filters.owner} onChange={e=>change('owner',e.target.value)}>
          <option value="">All assignees</option>{unique([...owners,filters.owner]).map(s=><option key={s}>{s}</option>)}
        </select> : null}
      </div>}
      {!!active && <div className="ji-summary">
        <span role="status">{shown.length} of {rows.length} shown</span>
        {!panel && <span>{[filters.query,filters.kind,filters.owner,filters.status,relations[filters.relation]].filter(Boolean).join(' · ')}</span>}
        <button className="ji-link" type="button" onClick={clear}>Clear filters</button>
      </div>}
      {incomplete && (panel || filters.relation || expanded) && <p className="muted">Jira did not return all dependency links.</p>}
      {!shown.length && <p role="status">No matching issues. {!active && <button className="ji-link" type="button" onClick={clear}>Show all issues</button>}</p>}
    </>}
    <ul>{visible.map(issue)}</ul>
    {!linked && pages > 0 && <button type="button" className="ji-more ji-link" onClick={()=>setLimit(limit+20)}>
      Show {Math.min(pages,20)} more <Icon name="chevronDown" size={14}/>
    </button>}
  </div>;
}
