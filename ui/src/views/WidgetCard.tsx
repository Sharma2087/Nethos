// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import type { WidgetResult } from '../api';
import { surface as widgetSurface } from './WidgetAppearance';
import { Icon } from '../icons';
import { WidgetBody, WidgetHead, type WidgetNav, refreshLabel } from './Widget';
import './widget-workspace.css';
import { WidgetStudio } from './WidgetStudio';

interface Props {
  home?: boolean;
  r: WidgetResult;
  scope: string;
  nav: WidgetNav;
  asTable?: boolean;
  refreshing?: boolean;
  onReveal?: () => void;
  toggleTable: () => void;
  refresh: () => void;
  edit: () => void;
  importUpdate?: () => void;
  notify: (text: string) => void;
}

/** Promote the live card to the top layer. Keeping its DOM preserves chart brushes and controls. */
export function WidgetCard({r,scope,nav,onReveal,home,...actions}: Props) {
  const surface = useRef<HTMLDialogElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!onReveal) return;
    surface.current?.scrollIntoView({block:'center'});
    toggle.current?.focus({preventScroll:true});
    onReveal();
  },[onReveal]);
  const [expanded,setExpanded] = useState(false);
  const [chat,setChat]=useState(false);
  const chatButton=useRef<HTMLButtonElement>(null);
  const native = useRef(false);
  const entering = useRef<Promise<void>>();
  const [displayMode,setDisplayMode] = useState(false);
  function leaveDisplay() {
    if (!native.current) return;
    native.current=false;
    const owner=page.current;
    void Promise.resolve(entering.current).then(() => {
      if (owner && document.fullscreenElement === owner) return document.exitFullscreen();
    }).catch(() => {});
  }

  function back() {
    const node = surface.current;
    if (!node?.matches(':modal')) return;
    leaveDisplay();
    node.close();
    node.show();
    setChat(false);
    setExpanded(false);
    toggle.current?.focus({preventScroll:true});
  }
  function expand() {
    const node = surface.current;
    if (!node) return;
    node.close();
    node.showModal();
    setExpanded(true);
    toggle.current?.focus({preventScroll:true});
  }
  useEffect(() => {
    const changed = () => { setDisplayMode(!!document.fullscreenElement); if (!document.fullscreenElement && native.current) back(); };
    document.addEventListener('fullscreenchange',changed);
    return () => {
      document.removeEventListener('fullscreenchange',changed);
      leaveDisplay();
    };
  },[]);
  const compact = home && !expanded;
  const source = r.spec.connector?.tool.tool ?? r.spec.query?.source ?? (r.spec.kind === 'brief' ? 'Project digest' : undefined);
  return <dialog open ref={surface} className="widget-surface" aria-label={r.spec.title} role={expanded ? 'dialog' : 'region'}
    onCancel={e => { e.preventDefault(); if (chat) {setChat(false);chatButton.current?.focus();} else back(); }} data-snapshot-root="">
    <div ref={page} className="widget-page"><div className="home-sec widget-toolbar">
      <div className="widget-heading">
        <span className="home-sec-title">{r.spec.title}</span>
        {expanded && <small className="muted">{[scope,source,r.spec.kind==='snapshot'||r.spec.connector?.mode === 'snapshot' ? 'Imported snapshot' : r.spec.onChange?'On source change':refreshLabel(r.spec.refreshMin)].filter(Boolean).join(' · ')}</small>}
      </div>
      <WidgetHead {...actions} compact={compact} r={r} scope={scope} edit={() => {leaveDisplay(); actions.edit();}}
        importUpdate={actions.importUpdate && (() => {back(); actions.importUpdate!();})}/>
      {expanded && r.spec.kind!=='snapshot' && !r.spec.activity && <button ref={chatButton} className={'btn small widget-chat-toggle '+(chat?'':'tonal')} aria-expanded={chat}
        onClick={()=>setChat(v=>!v)}><Icon name="message"/> Chat</button>}
      {expanded && document.fullscreenEnabled && !displayMode && !document.fullscreenElement && <button className="btn small ghost widget-display" title="Use the whole display" onClick={async () => {
        try { native.current=true; entering.current=page.current!.requestFullscreen(); await entering.current; }
        catch { native.current=false; actions.notify('Full screen is unavailable on this display. The widget fills the app window.'); }
      }}><Icon name="monitor" size={15}/> Full screen</button>}
      <button ref={toggle} type="button" className="btn small widget-expand" aria-label={expanded ? 'Back to dashboard' : 'Expand '+r.spec.title}
        title={expanded ? 'Back to dashboard (Esc)' : 'Expand widget'} aria-expanded={expanded} onClick={expanded ? back : expand}>
        <Icon name={expanded ? 'chevronLeft' : 'expand'} size={15}/>{expanded && 'Back to dashboard'}
      </button>
    </div>
    <div className="widget-stage">
    <div className="widget-content" style={widgetSurface(r.spec.appearance)} data-glass={r.spec.appearance?.glass} data-snapshot-content="">
      {compact && r.spec.metric==='project_status' && !r.spec.html && !r.error && r.data?.kind==='table' && r.data.rows.length ?
        <div className="home-projects">
          {r.data.rows.map((row,i)=>{
            const target = String(row._project);
            return <div className="home-project" key={target+i}>
              <button className="home-project-name" onClick={()=>nav.project(target)}>{row.project}</button>
              {Number(row.waiting)>0 && <button onClick={()=>nav.project(target,'chats')}>{row.waiting} waiting</button>}
              {Number(row.working)>0 && <button onClick={()=>nav.project(target,'chats')}>{row.working} working</button>}
              {Number(row.ready)>0 && <button onClick={()=>nav.project(target,'merge')}>{row.ready} ready</button>}
              {Number(row.stalled)>0 && <button onClick={()=>nav.project(target,'health')}>{row.stalled} stalled</button>}
              {row.ci && row.ci!=='—' && <button onClick={()=>nav.project(target,'health')}>CI {row.ci}</button>}
              {![row.waiting,row.working,row.ready,row.stalled].some(v=>Number(v)>0) && <span>{row.status}</span>}
              <button aria-label={'Open '+row.project} onClick={()=>nav.project(target)}><Icon name="chevronRight" size={14}/></button>
            </div>;
          })}
        </div> : <WidgetBody r={r} nav={{project:(...args) => { back(); nav.project(...args); },thread:id => {back(); nav.thread(id);}}} asTable={actions.asTable}/>}
      {r.note && (r.spec.kind === 'query' || r.spec.activity || r.data?.kind !== 'stat') && (compact && !r.error && !r.running && r.spec.kind!=='connector' && !r.spec.activity ? <details className="home-data-note"><summary>About this data</summary>{r.note}</details> : <div className="wg-note muted">{r.note}</div>)}
    </div>
    {expanded && r.spec.kind!=='snapshot' && !r.spec.activity && <WidgetStudio key={JSON.stringify(r.spec)} r={r} visible={chat} open={()=>setChat(true)} close={()=>{setChat(false);chatButton.current?.focus();}}
      applied={()=>{if (actions.asTable) actions.toggleTable();actions.notify('Widget saved. Open Versions to undo.');}}/>}
    </div></div>
  </dialog>;
}
