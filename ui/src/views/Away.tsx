// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import {useCallback, useEffect, useRef, useState} from 'react';
import type {AwayRequest, AwayView} from '../../../src/server/away';
import {api, type ProjectSummary} from '../api';
import {Icon} from '../icons';
import './away.css';

export function useAway(open:boolean) {
  const [view,setView] = useState<AwayView>();
  const [error,setError] = useState('');
  const [pending,setPending] = useState(false);
  const seq = useRef(0);
  const update = useCallback(async (change?:AwayRequest) => {
    const token = ++seq.current;
    if (change) setPending(true);
    try {
      const result = await api.away(change);
      if (token === seq.current) { setView(result); setError(''); }
    } catch (e) {
      if (token === seq.current) setError((e as Error).message);
    } finally {
      if (change) setPending(false);
    }
  },[]);
  useEffect(() => {
    if (!pending) void update();
  },[open,update]);
  const phase = view?.phase;
  useEffect(() => {
    if (pending || !phase || phase === 'off') return;
    const timer = setInterval(()=>void update(),phase==='live'?5000:1200);
    return ()=>clearInterval(timer);
  },[pending,phase,update]);
  return {view,error,pending,update};
}

function PairingQR({bits}:{bits:string}) {
  const width=Math.sqrt(bits.length);
  const path=Array.from(bits,(bit,i)=>bit==='1'?`M${i%width},${Math.floor(i/width)}h1v1h-1z`:'').join('');
  return <svg className="away-qr" viewBox={`-4 -4 ${width+8} ${width+8}`} shapeRendering="crispEdges" role="img" aria-label="Scan to open Nethos Remote on your phone">
    <path d={path} fill="#101113"/>
  </svg>;
}

export function AwayDialog({state,projects,close}:{
  state:ReturnType<typeof useAway>; projects:ProjectSummary[]; close:()=>void
}) {
  const {view:v,error,pending,update} = state;
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected,select] = useState<string[]>([]);
  const [labels,setLabels] = useState(false);
  const [alerts,setAlerts] = useState(false);
  const [minutes,setMinutes] = useState(15);
  const [manual,setManual] = useState(false);
  const managed = !!v?.launcher && !manual;
  const [accepted,accept] = useState(false);
  const [code,setCode] = useState('');
  const [filter,setFilter] = useState('');
  const phase = v?.phase;
  useEffect(()=>{
    const opener = document.activeElement;
    const node = dialog.current!;
    node.showModal();
    return ()=>{node.close(); if (opener instanceof HTMLElement && opener.isConnected) opener.focus();};
  },[]);
  useEffect(()=>{
    if (phase && phase!=='off') { accept(false); setCode(''); }
    if (phase==='live') {
      setLabels(false); setAlerts(false); select([]); setFilter(''); setMinutes(15);
    }
  },[phase]);
  const filtered = projects.filter(p=>p.name.toLowerCase().includes(filter.toLowerCase()));
  const ready = accepted && (managed || /^[\da-f]{16}$/i.test(code.trim().replace(/-/g,''))) && selected.length>0;
  const names = v?.projects?.map(id=>projects.find(p=>p.id===id)?.name ?? 'Unavailable project');
  return <dialog className="modal settings-dialog away" ref={dialog} aria-labelledby="away-title"
    onCancel={e=>{ e.preventDefault(); if(!pending) close(); }}>
    <div className="modal-head">
      <Icon name="phone" size={18}/><h3 id="away-title">Away access</h3>
      <span className="away-tag">{phase==='live'?'Sharing · Read-only':'Experimental'}</span>
      <button className="btn small ghost" onClick={close} disabled={pending} aria-label="Close away access">✕</button>
    </div>
    <div className="modal-body">
      {!v && !error && <p role="status">Checking access…</p>}
      {v?.message && <p className="away-info" role="status">{v.message}</p>}
      {v?.manualScans && <p className="away-info"><b>Manual scans are on.</b> Your phone can only read the last scan. For updates while away, save an interval in Settings → Scanning before leaving.</p>}
      {phase === 'off' && <fieldset className="settings-form" disabled={pending}>
        <h4>Optional phone monitor</h4>
        <p>Desktop works on its own. To see which agents are waiting from your phone, set up Nethos Remote separately. Code, messages and agent controls stay on this Mac.</p>
        <details className="away-guide">
          <summary>{managed?'How phone pairing works':'Get the separate companion'}</summary>
          <ol>
            <li>Connect both devices to your private Tailscale network. Restrict access to your phone and keep this Mac awake.</li>
            {managed ? <>
              <li>Use the standalone Tailscale app with MagicDNS and HTTPS enabled. A certificate can list your Mac’s DNS name publicly.</li>
              <li>Scan the QR code and set up a passkey. Check that the six digits match before you start sharing.</li>
            </> : <>
              <li>Install the separate Nethos Remote package following its README. Run <code>npm start</code> there for instructions.</li>
              <li>Enter the companion code here. After connecting, start the private Serve command from Terminal.</li>
            </>}
          </ol>
          {v?.launcher && <button type="button" className="btn small" onClick={()=>{setManual(!manual);accept(false);setCode('');}}>{managed?'Use manual setup':'Use built-in setup'}</button>}
        </details>
        {!managed && <div className="away-fields">
          <label>Companion code<input className="field" autoComplete="off" spellCheck={false} placeholder="xxxx-xxxx-xxxx-xxxx" maxLength={22}
            value={code} onChange={e=>setCode(e.target.value)}/></label>
        </div>}
        <div className="away-caption"><b>Share projects</b><span>{selected.length} selected · Limit 8</span></div>
        {projects.length > 6 && <input className="field" type="search" aria-label="Find a project" placeholder="Find a project" value={filter} onChange={e=>setFilter(e.target.value)}/>}
        <div className="away-projects">
          {!filtered.length && <p>{projects.length?'No matching projects.':'Add a project before pairing.'}</p>}
          {filtered.map(p=><label key={p.id}>
            <input type="checkbox" checked={selected.includes(p.id)} disabled={!selected.includes(p.id)&&selected.length>=8}
              onChange={e=>select(e.target.checked?[...selected,p.id]:selected.filter(id=>id!==p.id))}/>
            <span>{p.name}{projects.some(x=>x.id!==p.id&&x.name===p.name)&&<small> · {p.root}</small>}</span>
          </label>)}
        </div>
        <label className="away-duration">Access after pairing
          <select className="field" value={minutes} onChange={e=>setMinutes(Number(e.target.value))}>
            <option value="15">15 minutes</option><option value="60">1 hour</option><option value="240">4 hours</option>
          </select>
        </label>
        <label><input type="checkbox" checked={labels} onChange={e=>setLabels(e.target.checked)}/>Include project and branch names on the phone</label>
        <label><input type="checkbox" checked={alerts} onChange={e=>setAlerts(e.target.checked)}/>Allow generic push alerts if enabled on the phone</label>
        {alerts && <p className="away-info">The push provider receives delivery metadata and the private site address. Alerts can appear on the lock screen.</p>}
        <div className="away-notice">
          <b>{managed?'Private connection via Tailscale':'Before you connect'}</b>
          <p>{managed?'Pairing starts the separate companion and Tailscale Serve on port 8443. Both stop when access ends. ':''}Remote has no independent security audit. Share only authorized work on trusted devices.</p>
          <label><input type="checkbox" checked={accepted} onChange={e=>accept(e.target.checked)}/>I understand and accept these conditions for this session.</label>
        </div>
      </fieldset>}
      {v && phase!=='off' && <div className="away-progress" role="status">
        {phase==='connecting' && <h4>{v.managed?'Checking Tailscale and preparing your QR code…':'Connecting to the companion…'}</h4>}
        {phase==='pairing' && <>
          <h4>Pair your phone</h4>
          <div className="away-scan">
            {v.qr && <PairingQR bits={v.qr}/>}
            <div>
              <p>{v.managed?'Scan with your phone’s camera.':'Start private Serve and scan the QR in Terminal.'} Check that the address matches.</p>
              <code>{v.origin}</code>
              {v.alerts && <p>For iPhone alerts, add the page to your Home Screen and open the icon before entering the code.</p>}
              <p>Enter this code on your phone, then tap <b>Check code</b> and <b>Create passkey</b>.</p>
              <output>{v.pin?.slice(0,4)} {v.pin?.slice(4)}</output>
            </div>
          </div>
          <p>Finish by {new Date(v.until!).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})}. No project data shared yet.</p>
        </>}
        {phase==='confirm' && <>
          <h4>Check the six digits on both screens</h4>
          <output>{v.match}</output>
          <p>Approve only if these digits match your phone. A passkey may sync. Access also requires the paired browser.</p>
        </>}
        {phase==='live' && <>
          <h4>Sharing with one paired browser</h4>
          <p>Read-only access ends at {new Date(v.until!).toLocaleTimeString()}. Unlock on your phone to view the latest status. Closing Settings leaves sharing on.</p>
        </>}
        <div className="away-notice">
          <b>{names?.map((name,i)=>v.labels ? name : 'Project '+(i+1)+' – '+name).join(' · ')}</b>
          <p>{v.labels?'Project and branch names included':'Names hidden'} · {v.alerts?'Phone alerts allowed':'No alerts'} · {v.minutes} min</p>
          <small>{v.managed?'The companion and private connection stop automatically.':'Stop the Serve command in Terminal when finished.'}</small>
        </div>
      </div>}
    </div>
    {error && <div role="alert" className="away-error">{error}</div>}
    <div className="modal-foot">
      {!v && error && <button className="btn" onClick={()=>void update()}>Retry</button>}
      {phase==='off' && <>
        <button className="btn ghost" onClick={close} disabled={pending}>Keep desktop only</button>
        <button className="btn primary" disabled={!ready||pending} onClick={()=>void update({action:'connect',notice:'monitor-1',managed,code:managed?'':code,minutes,labels,alerts,projects:selected})}>{managed?'Pair phone':'Connect companion'}</button>
      </>}
      {v?.id && <button className="btn" disabled={pending} onClick={()=>void update({action:'stop',id:v.id!})}>{phase==='live'?'Stop sharing':'Cancel pairing'}</button>}
      {phase==='confirm' && <button className="btn primary" disabled={pending} onClick={()=>void update({action:'approve',id:v!.id!})}>Codes match · Start sharing</button>}
      {phase==='live' && <button className="btn primary" onClick={close}>Done</button>}
    </div>
  </dialog>;
}
