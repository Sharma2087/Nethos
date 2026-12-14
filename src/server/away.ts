// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freshStatus } from '../core/status';
import type { Snapshot, Project } from '../core/types';

export const NOTICE = 'monitor-1';
interface PhoneLink {
  close():void;
  send(message:object):boolean;
}
export interface PhoneLauncher {
  installed():boolean;
  open(receive:(message:unknown)=>void, closed:()=>void):PhoneLink;
}
export type AwayRequest =
  | { action: 'connect'; notice: typeof NOTICE; code: string; managed?: boolean; projects: string[]; labels: boolean; alerts: boolean; minutes: number }
  | { action: 'approve' | 'stop'; id: string };
export interface AwayView {
  phase: 'off' | 'connecting' | 'pairing' | 'confirm' | 'live';
  message?: string;
  id?: string;
  pin?: string;
  match?: string;
  origin?: string;
  until?: number;
  projects?: string[];
  minutes?: number;
  labels?: boolean;
  alerts?: boolean;
  manualScans?: boolean;
  launcher?: boolean;
  managed?: boolean;
  qr?: string;
}
const tools = ['claude', 'codex', 'cursor'];
const actions = new Map([['approval', 'Approval requested'], ['sign-in', 'Sign-in needed'], ['plan', 'Plan ready']]);
const identity = (p: Project) => JSON.stringify([p.id, p.name, p.root, p.commonDir]);

/** Explicit wire projection. Never send a Session, paths, free text reasons, titles or the desktop digest. */
export function phoneSnapshot(s: Snapshot, ids: string[], labels: boolean, key: Buffer, now: number) {
  const projects = ids.map((id, i) => {
    const p = s.projects.find(p => p.id === id)!;
    return { name: labels ? p.name.slice(0, 96) : 'Project ' + (i + 1), waiting: 0, working: 0, unknown: 0 };
  });
  const unavailable = new Set<string>();
  const rows = [];
  for (const t of s.sessions) {
    const project = ids.indexOf(t.projectId ?? '');
    if (project < 0 || t.kind !== 'main' || t.closed || !tools.includes(t.tool)) continue;
    const v = t.status;
    const source = s.sources.find(r => r.tool === t.tool);
    if (source?.disabled) continue;
    if (!source?.ok || source.degraded?.some(d => d === 'turn' || d === 'live state')) unavailable.add(t.tool);
    if (unavailable.has(t.tool) || !v || !freshStatus(v,now) ||
        v.status === 'unknown' || v.seenAt > now + 5_000) {
      projects[project].unknown++;
      continue;
    }
    if (v.status !== 'working' && v.status !== 'needs-you') continue;
    const waiting = v.status === 'needs-you';
    projects[project][waiting ? 'waiting' : 'working']++;
    rows.push({
      project, tool: t.tool, waiting, since: v.since,
      label: waiting ? actions.get(v.reason) ?? 'Answer requested' : 'Working',
      ...(labels && t.branch ? {branch: t.branch.slice(0, 110)} : {}),
      confirmed: v.strength === 'confirmed',
      episode: createHmac('sha256', key).update(JSON.stringify([t.id, v.status, v.reason, v.since])).digest('hex').slice(0,24),
    });
  }
  rows.sort((a,b) => Number(b.waiting)-Number(a.waiting) || a.since-b.since);
  return { scanned: s.generatedAt, projects, unavailable:[...unavailable], rows: rows.slice(0, 100), more: Math.max(0, rows.length - 100) };
}

/**
 * Desktop is the client. Only the local settings window can create a short-lived grant.
 * The companion can report pairing progress or disconnect. It cannot request data or actions.
 */
export class AwayAccess {
  private view: AwayView = { phase:'off' };
  private connection?: PhoneLink;
  private timer?: ReturnType<typeof setInterval>;
  constructor(private current: () => Snapshot | undefined, private manual = () => false, private launcher?:PhoneLauncher) {}

  stop(message?: string) {
    clearInterval(this.timer);
    const old=this.connection;
    this.connection = undefined;
    this.view = { phase: 'off', message };
    old?.close();
  }
  status(): AwayView {
    if (this.view.until && Date.now() >= this.view.until) this.stop('Access expired. Start a new session to reconnect.');
    return {...this.view, ...(this.view.phase==='off' && this.launcher?.installed() ? {launcher:true} : {}), ...(this.manual() ? {manualScans:true} : {})};
  }
  change(input: AwayRequest): AwayView {
    const v = this.status();
    if (input?.action === 'stop' && v.id && input.id === v.id) {
      this.stop('Access ended. Your phone must pair again.');
    } else if (input?.action === 'approve' && v.phase === 'confirm' && v.id && input.id === v.id) {
      this.view = { ...v, phase: 'live', match: undefined, until: Date.now() + v.minutes! * 60_000 };
      if (!this.connection?.send({type:'grant', until:this.view.until, alerts:v.alerts}))
        this.stop('The companion disconnected before approval.');
    } else if (input?.action === 'connect' && v.phase === 'off') {
      this.start(input);
    } else throw Error('The remote session changed. Refresh its status.');
    return this.status();
  }
  private start(input: Extract<AwayRequest, {action:'connect'}>) {
    const {projects, minutes, alerts, labels} = input;
    const snap = this.current();
    if (!snap || input.notice !== NOTICE || typeof alerts !== 'boolean' || typeof labels !== 'boolean' ||
        ![15,60,240].includes(minutes) || !Array.isArray(projects) || !projects.length || projects.length > 8 ||
        projects.some(id => typeof id !== 'string' || !snap.projects.some(p => p.id === id)) ||
        new Set(projects).size !== projects.length) throw Error('Accept the notice and choose up to eight current projects.');
    const managed=input.managed===true;
    if (managed && !this.launcher?.installed()) throw Error('Install the matching optional companion first.');
    const scope = projects.map(id => identity(snap.projects.find(p => p.id === id)!));
    const key = randomBytes(32);
    const id = randomUUID();
    const end = () => { if (this.view.id===id) this.stop('Companion disconnected. Access ended.'); };
    const receive = (message:unknown) => {
      if (this.view.id!==id) return;
      if (!message || typeof message!=='object') return end();
      const msg=message as Record<string,unknown>;
      const v=this.status();
      if (managed && msg.type==='error' && typeof msg.message==='string' && msg.message.length<=200)
        return this.stop(msg.message);
      if (v.phase==='connecting' && msg.type==='pair' && msg.version===1 &&
          typeof msg.pin==='string' && /^\d{8}$/.test(msg.pin) &&
          typeof msg.origin==='string' && /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:8443$/.test(msg.origin)) {
        let until=Date.now()+300_000;
        let qr:string|undefined;
        if (managed) {
          if (typeof msg.qr!=='string' || !/^[01]{441,6561}$/.test(msg.qr) ||
              !Number.isInteger(Math.sqrt(msg.qr.length)) || typeof msg.until!=='number' ||
              !Number.isSafeInteger(msg.until) || msg.until<=Date.now()) return end();
          qr=msg.qr;
          until=Math.min(until,msg.until);
        }
        this.view={...v,phase:'pairing',pin:msg.pin,origin:msg.origin,qr,until};
      } else if (v.phase==='pairing' && msg.type==='confirm' && typeof msg.match==='string' && /^\d{6}$/.test(msg.match)) {
        this.view={...v,phase:'confirm',pin:undefined,qr:undefined,match:msg.match};
      } else end();
    };
    const link = managed ? this.launcher!.open(receive,end) : connectManual(input.code,receive,end);
    this.connection=link;
    this.view={id,phase:'connecting',managed,projects,minutes,alerts,labels,until:Date.now()+(managed?30_000:10_000)};
    this.timer = setInterval(() => {
      const v = this.status();
      if (v.phase !== 'live' || link !== this.connection) return;
      const next = this.current();
      if (!next || projects.some((id,i) => !next.projects.some(p => p.id === id && identity(p) === scope[i])))
        return this.stop('Project scope changed. Access ended.');
      try {
        const data = {...phoneSnapshot(next,projects,labels,key,Date.now()), manual: this.manual()};
        if (!link.send({type:'snapshot',data})) end();
      } catch { end(); }
    }, 5_000);
    this.timer.unref();
  }
}

function connectManual(input:string,receive:(message:unknown)=>void,end:()=>void):PhoneLink {
  const code = typeof input === 'string' && input.trim().replace(/-/g,'').toLowerCase();
  if (!code || !/^[a-f0-9]{16}$/.test(code)) throw Error('Enter the 16-character code from Nethos Remote.');
  const folder = join(tmpdir(), 'nr-' + code);
  const socketPath = join(folder, 'monitor.sock');
  const dir = lstatSync(folder, {throwIfNoEntry:false});
  if (!dir?.isDirectory() || dir.uid !== process.getuid?.() || (dir.mode & 0o077) ||
      !lstatSync(socketPath, {throwIfNoEntry:false})?.isSocket()) throw Error('Start the separate companion on this Mac and check its code.');
  const socket=createConnection(socketPath);
  socket.on('error',end).on('close',end).on('end',end);
  let buffer='';
  socket.setEncoding('utf8');
  socket.on('data',data=>{
    buffer+=data;
    if (buffer.length>1024) return end();
    if (!buffer.endsWith('\n')) return;
    try { receive(JSON.parse(buffer)); buffer=''; } catch { end(); }
  });
  return {
    close:()=>{socket.destroy();},
    send:message=>socket.write(JSON.stringify(message)+'\n') || socket.writableLength<=128_000
  };
}
