// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { CopyImage } from './CopyImage';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FeatureView, TicketView } from '../api';
import { dependencyTopology, layoutDependencyMap } from '../dependencyMapLayout';
import { featureProgress } from '../featureProgress';
import { Icon } from '../icons';
import './dependency-map.css';

export interface GraphNode {
  id: string;
  label: string;
  keyLabel?: string;
  sub?: string;
  depends: string[];
  evidence?: Record<string, string[]>;
  unresolved?: string[];
  partial?: boolean;
  tone?: 'done' | 'active' | 'blocked' | 'plain';
  feature?: FeatureView;
}

const reason = { plan: 'Project plan', tracker: 'Tracker link', tickets: 'Ticket dependency', stacked: 'Git ancestry' };
export function featureNode(f: FeatureView, threadCount = 0): GraphNode {
  return {
    id: f.id, label: f.title, keyLabel: f.key, depends: f.dependsOn.map(e => e.id),
    evidence: Object.fromEntries(f.dependsOn.map(e => [e.id, e.evidence?.length ? e.evidence : [reason[e.why]]])),
    unresolved: f.unresolvedDependencies, partial: f.scopeComplete === false || f.dependencyLinksIncomplete, feature: f,
    sub: [f.hasStatus ? `${f.counts.remaining} ticket${f.counts.remaining === 1 ? '' : 's'} left` : 'Ticket status unknown', threadCount ? `${threadCount} thread${threadCount === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · '),
    tone: f.status === 'done' ? 'done' : f.status === 'active' ? 'active' : 'plain',
  };
}
export function ticketNodes(tickets: TicketView[], counted = tickets): GraphNode[] {
  const all = new Map(tickets.map(t => [t.id, t]));
  const included = new Set(counted.map(t => t.id));
  return counted.filter(t => !t.container && t.status !== 'done' && t.status !== 'dropped').map(t => {
    const deps = t.depends.filter(id => !['done', 'dropped'].includes(all.get(id)?.status ?? ''));
    return { id: t.id, keyLabel: t.id, label: t.title, sub: t.rawStatus || undefined, depends: deps, unresolved: deps.filter(id => !included.has(id) || all.get(id)?.container),
      tone: t.status === 'blocked' ? 'blocked' : t.status === 'active' || t.status === 'review' ? 'active' : 'plain' };
  });
}

export function TicketMap({ tickets, counted, label = 'Ticket dependencies', recommendation, scope }: { tickets: TicketView[]; counted?: TicketView[]; label?: string; recommendation?: string; scope?: string }) {
  const [open, setOpen] = useState(false);
  const nodes = useMemo(() => ticketNodes(tickets, counted), [tickets, counted]);
  if (!nodes.length) return null;
  return <details data-snapshot-omit="" className="dm-tickets" onToggle={e => setOpen(e.currentTarget.open)}><summary>{label} · {nodes.length} open</summary>
    {open && recommendation && <p>{recommendation}</p>}
    {open && <DepGraph nodes={nodes} kind="ticket" scope={scope} />}
  </details>;
}

export function DepGraph({ nodes, overviewIds, onClick, kind = 'feature', scope }: {
  nodes: GraphNode[]; overviewIds?: string[]; onClick?: (id: string) => void; kind?: 'feature' | 'ticket'; scope?: string;
}) {
  const [id, select] = useState<string>();
  const [lit, highlight] = useState<string>();
  const [reviewId, review] = useState<string>();
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const [scale, setScale] = useState<number | 'fit'>();
  const [width, setWidth] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const restore = useRef<string>();
  const offset = useRef({ left: 0, top: 0 });
  const moved = useRef(false);
  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);
  const overview = useMemo(() => overviewIds ? overviewIds.flatMap(key => byId.get(key) ?? []) : nodes, [nodes, overviewIds, byId]);
  const topology = useMemo(() => dependencyTopology(overview), [overview]);
  const map = useMemo(() => layoutDependencyMap(topology, width), [topology, width]);
  const cycles = topology.clusters.filter(c => c.cyclic);
  const cycleLabel = (index: number) => cycles.length === 1 ? 'Circular dependency' : `Circular group ${index + 1}`;
  const reviewGroup = cycles.find(c => c.id === reviewId);
  const loopPath = (ids: string[]) => ids.map(id => byId.get(id)!.label).join(' → ');
  const highlighted = lit && topology.owner.get(lit)?.id;
  const selected = id ? byId.get(id) : undefined;
  const marker = 'dep' + useId().replace(/:/g,'');
  const noun = kind === 'feature' ? 'features' : 'tickets';
  const mapTitle = kind === 'feature' ? 'Feature dependencies' : 'Ticket dependencies';
  const counts = `${overview.length} ${overview.length === 1 ? kind : noun} · ${topology.links.length} ${topology.links.length === 1 ? 'link' : 'links'}`;
  const fit = width ? Math.min(1, width / map.width) : 1;
  const zoom = scale === 'fit' ? fit : scale ?? Math.max(.85, fit);
  useLayoutEffect(() => {
    if (!reviewId || !reviewTitle.current) return;
    reviewTitle.current.focus({preventScroll:true});
    reviewTitle.current.scrollIntoView({block:'nearest'});
  }, [reviewId]);
  useLayoutEffect(() => {
    if (selected || !pane.current) return;
    const el = pane.current;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    if (moved.current) {
      el.querySelector<HTMLButtonElement>(`[data-node="${CSS.escape(restore.current ?? '')}"]`)?.focus({ preventScroll: true });
      el.scrollTo(offset.current.left, offset.current.top);
      moved.current = false;
    }
    return () => observer.disconnect();
  }, [selected?.id, !!overview.length]);
  useLayoutEffect(() => { if (selected && moved.current) heading.current?.focus({ preventScroll: true }); }, [selected?.id]);
  const focusNode = (node: GraphNode) => {
    if (pane.current) { restore.current = node.id; offset.current = { left: pane.current.scrollLeft, top: pane.current.scrollTop }; }
    moved.current = true; highlight(undefined); select(node.id);
  };
  if (!overview.length) return <div className="empty">No {noun} in this view.</div>;
  const selectedGroup = selected && topology.owner.get(selected.id);
  const parents = selected?.depends.flatMap(d => byId.get(d) ?? []) ?? [];
  const children = selected ? nodes.filter(n => n.depends.includes(selected.id)) : [];
  const unknown = selected ? [...new Set([...(selected.unresolved ?? []), ...selected.depends.filter(d => !byId.has(d))])] : [];
  const side = (title: string, list: GraphNode[], incoming: boolean) => <section className="dm-neighbors"><h5>{title} <span>{list.length}</span></h5>
    {list.length ? list.map(n => <div className="dm-neighbor" key={n.id}><button onClick={() => focusNode(n)}><span>{n.label}</span><Icon name="chevronRight" size={14} /></button>
      <small>{(incoming ? selected!.evidence?.[n.id] : n.evidence?.[selected!.id])?.join(' · ') ?? (incoming ? `${selected!.id} depends on ${n.id}` : `${n.id} depends on ${selected!.id}`)}</small></div>) : <p className="dm-empty">None recorded in scope</p>}
  </section>;
  return <section data-snapshot-root="" className="dep-map" aria-label={`${kind === 'feature' ? 'Feature' : 'Ticket'} dependency map`}
    onKeyDown={e => { if (selected && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); select(undefined); } }}>
    <header className="dm-bar">
      {selected ? <button className="dm-back" onClick={() => select(undefined)}><Icon name="chevronLeft" size={14} />All {noun}</button> : <strong>{overview.length} {overview.length === 1 ? kind : noun}<span> · {topology.links.length} {topology.links.length === 1 ? 'link' : 'links'}</span></strong>}
      <div className="snapshot-toolbar">
        <CopyImage key={selected?.id ?? marker} title={selected?.label ?? mapTitle} context={[scope, selected ? mapTitle : counts].filter(Boolean).join(' · ')} />
        {!selected && <div className="dm-zoom" role="group" aria-label="Map zoom">
          <button aria-label="Zoom out" disabled={zoom <= .5} onClick={() => setScale(Math.max(.5, zoom - .15))}>−</button>
          <button title="Fit map to available width" onClick={() => setScale('fit')}>Fit</button>
          <button aria-label="Zoom in" disabled={zoom >= 1.6} onClick={() => setScale(Math.min(1.6, zoom + .15))}>+</button>
        </div>}
      </div>
    </header>
    {selected ? <div data-snapshot-content="" className="dm-focus" key={selected.id}>
      <div className="dm-sides">{side('Depends on',parents,true)}<div className={`dm-focus-head${parents.length ? ' has-upstream' : ''}${children.length ? ' has-downstream' : ''}`}><div>{selected.keyLabel && <small>{selected.keyLabel}</small>}<h4 ref={heading} tabIndex={-1}>{selected.label}</h4><span>{selected.sub}</span></div>
        {onClick && <button data-snapshot-omit="" className="btn small" onClick={() => onClick(selected.id)}>Open feature</button>}
      </div>{side('Required by',children,false)}</div>
      {selectedGroup?.cyclic && <p className="dm-loop-note"><Icon name="refresh" size={14} />{cycleLabel(cycles.indexOf(selectedGroup))} · {selectedGroup.members.length === 1 ? 'This item depends on itself.' : `These ${selectedGroup.members.length} ${noun} depend on one another through a chain.`}</p>}
      {selectedGroup?.afterCycle && !selectedGroup.cyclic && <p className="dm-loop-note">This {kind} is downstream of a circular dependency.</p>}
      {(selected.partial || unknown.length > 0) && <p className="dm-caution">{selected.partial && 'The source returned partial data. '}{unknown.length > 0 && `Unresolved in this scope · ${unknown.join(', ')}`}</p>}
      {selected.feature && <TicketMap scope={[scope, selected.label].filter(Boolean).join(' · ')} tickets={selected.feature.tickets} counted={featureProgress(selected.feature).counted} />}
    </div> : <>
      <div ref={pane} className="dm-pane" role="region" tabIndex={0} aria-label="Dependency overview">
        <div className="dm-sized" style={{ width: map.width * zoom, height: map.height * zoom }}><div data-snapshot-content="" className="dm-canvas" style={{ width: map.width, height: map.height, transform: `scale(${zoom})` }}>
          {!(cycles.length && topology.clusters.length === 1) && map.headings.map(c => <span key={c.level} className="dm-column" style={{left:c.x}}>{cycles.length ? 'Dependency layer' : 'Stage'} {c.level}</span>)}
          <svg width={map.width} height={map.height} aria-hidden="true"><defs><marker id={marker} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L8 4L0 8z" fill="context-stroke" /></marker></defs>
            {map.edges.map(e => <path className={`dm-edge ${highlighted ? highlighted === e.from || highlighted === e.to ? 'lit' : 'dim' : ''}`} key={JSON.stringify([e.from,e.to])} d={e.path} markerEnd={`url(#${marker})`} />)}
          </svg>
          {cycles.map((group, i) => <div className="dm-loop-box" key={group.id} style={{ left:map.boxes.get(group.id)!.x, top:map.boxes.get(group.id)!.y, width:map.boxes.get(group.id)!.width, height:map.boxes.get(group.id)!.height }}>
            <div className="dm-loop-bar"><strong><Icon name="refresh" size={15} />{cycleLabel(i)}</strong>
              <button aria-label={`Review ${group.internal.length} links in ${cycleLabel(i).toLowerCase()}`} aria-expanded={reviewId === group.id} aria-controls={reviewId === group.id ? marker + '-links' : undefined}
                data-loop={group.id} onClick={() => review(reviewId === group.id ? undefined : group.id)}>{group.internal.length} {group.internal.length === 1 ? 'link' : 'links'} <Icon name="chevronDown" size={12} /></button>
            </div>
            <p className="dm-loop-example" title={loopPath(group.example)}><span>One loop</span> {loopPath(group.example)}</p>
          </div>)}
          {overview.map(n => { const p = map.cards.get(n.id)!; const downstream = topology.owner.get(n.id)!; return <button key={n.id} data-node={n.id} className={`dm-node ${n.tone ?? 'plain'}`} aria-label={`Explore ${n.label}`}
            style={{ left:p.x, top:p.y, width:p.width, height:p.height }} title={n.label} onClick={() => focusNode(n)} onMouseEnter={() => highlight(n.id)} onMouseLeave={() => highlight(undefined)} onFocus={() => highlight(n.id)} onBlur={() => highlight(undefined)}>
            <small>{n.keyLabel || kind}{downstream.afterCycle && !downstream.cyclic && <em>After loop</em>}<Icon name="chevronRight" size={13} /></small><strong>{n.label}</strong><span>{n.sub}{n.partial || n.unresolved?.length ? ' · Partial links' : ''}</span>
          </button>; })}
        </div></div>
      </div>
      {reviewGroup && <section data-snapshot-content="" id={marker + '-links'} className="dm-reviewed" aria-label="Circular dependency links">
        <header><h4 tabIndex={-1} ref={reviewTitle}>{cycleLabel(cycles.indexOf(reviewGroup))} · {reviewGroup.internal.length} {reviewGroup.internal.length === 1 ? 'link' : 'links'}</h4>
          <button data-snapshot-omit="" className="btn small ghost" onClick={() => {
            pane.current?.querySelector<HTMLButtonElement>(`[data-loop="${CSS.escape(reviewGroup.id)}"]`)?.focus();
            review(undefined);
          }}>Close links</button></header>
        <p className="dm-loop-trace">One loop · {loopPath(reviewGroup.example)}</p>
        <p>Each row shows the prerequisite first. Select either end to inspect its connections.</p>
        <div className="dm-link-rows">{reviewGroup.internal.map(link => {
          const from = byId.get(link.from)!, to = byId.get(link.to)!;
          return <div key={JSON.stringify([link.from,link.to])} className="dm-link-row">
            <button onClick={() => focusNode(from)}>{from.label}</button><span aria-label="is required by">→</span><button onClick={() => focusNode(to)}>{to.label}</button>
            {to.evidence?.[from.id]?.length ? <small>{to.evidence[from.id].join(' · ')}</small> : null}
          </div>;
        })}</div>
      </section>}
      <details className="dm-help"><summary>How links work</summary><p>Arrows run from a prerequisite to the work that depends on it. Stages order the links visible here. Features or tickets connected in both directions through a chain share a circular group. Arrows between groups summarize their direct links. Open a circular group’s link count to inspect each relationship inside it. “After loop” marks work downstream.</p>
        {kind === 'feature' && <p>Links come from the project plan, tracker relationships, open tickets that depend on work in another feature, and Git branch ancestry. Select a feature to see the evidence and explore its tickets.</p>}
        {kind === 'ticket' && <p>The map shows open tickets in this feature. Select a ticket to inspect its blockers, including references outside this view.</p>}
      </details>
    </>}
  </section>;
}
