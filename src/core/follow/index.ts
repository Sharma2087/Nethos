// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import type { Engine } from '../engine';
import type { Project } from '../types';
import { DATA_DIR } from '../settings';
import { readSecret, removeSecret, saveSecret } from '../keychain';
import { DAY, HOME, MINUTE } from '../util';
import { claudeBinary } from '../agent/cli';
import { sharedBrief } from '../shared-context';
import { ReadingRoom, lookupItem, suggestionProvider } from './reader';
import type { InboxRequest, ItemRef } from './types';
import { jiraChoices, jiraHost, jiraAction, parseChange } from './jira';
import { connectedDetail, limitParts, readCatalog, lookupChannels, lookupWorkspaces, checkConnected, cleanScope } from './connected';
import type { ReadPreview } from './types';
import { directConversation, checkSlack, testSlack } from './slack';
import { checkWithClaude, findTools, looksReadOnly } from './claude';
import { addServer, removeServer, signIn, testServer, trusted } from './mcp';
import { projectTerms, relevance } from './relevance';
import { afterSourceRead, requestSourceRefresh } from './status';
import type { FollowFile, FollowItem, FollowSource, FollowView, FoundTool, McpServer, SourceStatus } from './types';

export type { FollowItem, FollowSource, FollowView, FoundTool, McpServer, McpStatus, SourceStatus } from './types';

/**
 * Sources that belong to no one project (Slack mentions, Jira assigned to you, Drive) live under
 * this stand-in: Claude Code runs in your home folder, where your user-wide MCP servers and
 * claude.ai connectors are, and MCP servers added here go in user scope (every project).
 */
export const EVERYWHERE = '~everywhere';
const EVERYWHERE_PROJECT = { id: EVERYWHERE, slug: '_everywhere', name: 'Everywhere', root: HOME } as unknown as Project;

/** Kept in data/follow/<slug>.json: the sources, the last items each found, and what you marked done. */
const file = (p: Project) => path.join(DATA_DIR, 'follow', `${p.slug}.json`);
const SLACK = { account: 'slack:user-token', env: ['SLACK_USER_TOKEN'] };

const empty = (): FollowFile => ({ version: 1, sources: [], items: [], done: {}, status: {} });

function read(p: Project): FollowFile {
  let text: string;
  try {
    text = readFileSync(file(p), 'utf8');
  } catch {
    return empty();
  }
  try {
    return { ...empty(), ...JSON.parse(text) };
  } catch {
    // Unreadable: set it aside rather than overwrite it with an empty one.
    renameSync(file(p), `${file(p)}.unreadable-${Date.now()}`);
    return empty();
  }
}

function write(p: Project, f: FollowFile): void {
  mkdirSync(path.dirname(file(p)), { recursive: true });
  // A sprint can contain work last updated months ago. Its timestamp is the
  // issue version the user dismissed, not the date they marked it done.
  const retained = new Set(f.items.map(item => item.id));
  const cutoff = Date.now() - 30 * DAY;
  const expired = Object.keys(f.done).filter(id => f.done[id] < cutoff && !retained.has(id));
  if (expired.length && p.id !== EVERYWHERE) {
    for (const item of read(EVERYWHERE_PROJECT).items) retained.add(item.id);
  }
  for (const id of expired) if (!retained.has(id)) delete f.done[id];
  // Whole or not at all: a crash mid-write leaves the previous file.
  const tmp = `${file(p)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(f, null, 2), { mode: 0o600 });
  renameSync(tmp, file(p));
}

/** Open: not marked done, or something new happened after you did. */
const visible = (f: FollowFile, i: FollowItem) => !f.muted?.includes(i.id) && !(f.done[i.id] >= i.at);
const isSlack = (s:FollowSource) => s.kind==='slack' || s.binding?.scope.service==='slack' || !!s.tools?.some(t=>/slack/i.test(t));
const open = (f: FollowFile) => f.items.filter(i => visible(f,i)).sort((a, b) => b.at - a.at);

export class Follower extends EventEmitter {
  private reader = new ReadingRoom();
  private previews = new Map<string, { project: string; root: string; before?: string; source: FollowSource; items: FollowItem[]; at: number; coverage?: string }>();
  private timer?: NodeJS.Timeout;
  private running = new Set<string>();
  private signingIn = new Set<string>();
  private ticking = false;
  private finding = new Map<string, Promise<FoundTool[]>>();

  constructor(private engine: Engine, private runtime: {
    read?: (project: Project, source: FollowSource, since: number, denied: string[]) => Promise<FollowItem[]>;
    metadata?: () => Promise<Pick<FollowView, 'slack' | 'claude' | 'trusted'>>;
  } = {}) {
    super();
  }

  start(): void {
    this.timer = setInterval(() => this.tick(), MINUTE);
    setTimeout(() => this.tick(), 20_000);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private async project(projectId: string): Promise<Project> {
    if (projectId === EVERYWHERE) return EVERYWHERE_PROJECT;
    const p = (await this.engine.current()).projects.find((x) => x.id === projectId);
    if (!p) throw new Error('Unknown project');
    return p;
  }

  /** Checks every source whose time has come, one at a time; a tick still running skips the next. */
  private async tick(): Promise<void> {
    const snap = this.engine.snapshot;
    if (!snap || this.ticking) return;
    this.ticking = true;
    try {
      for (const p of [EVERYWHERE_PROJECT, ...snap.projects]) {
        if (!existsSync(file(p))) continue;
        const f = read(p);
        for (const s of f.sources) {
          const last = f.status[s.id]?.checkedAt ?? 0;
          if (s.enabled && Date.now() - last >= s.everyMin * MINUTE) await this.check(p, s.id).catch(() => {});
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async check(p: Project, sourceId: string): Promise<void> {
    const key = `${p.id}:${sourceId}`;
    if (this.running.has(key)) return;
    this.running.add(key);
    this.emit('changed', p.id);
    const src = read(p).sources.find((s) => s.id === sourceId);
    let status: SourceStatus;
    let items: FollowItem[] | undefined;
    try {
      if (!src) return;
      const since = Date.now() - src.lookbackDays * DAY;
      const result = await this.readSource(p,src,since);
      items = result.items;
      status = { checkedAt: Date.now(), found: items.length, coverage:result.coverage };
    } catch (e) {
      status = { checkedAt: Date.now(), error: (e as Error).message.slice(0, 300) };
    } finally {
      this.running.delete(key);
    }
    // Re-read: you may have marked something done, or removed or changed the source, while it ran.
    const f = read(p);
    const now = f.sources.find((s) => s.id === sourceId);
    if (!now || JSON.stringify(now) !== JSON.stringify(src)) return void this.emit('changed', p.id);
    if (items) {
      // An item that comes back without a date keeps the time it had, so a done mark still holds.
      const before = new Map(f.items.filter((i) => i.sourceId === sourceId).map((i) => [i.id, i.at]));
      items = items.map((i) => (i.at ? i : { ...i, at: before.get(i.id) ?? Date.now() }));
      f.items = [...f.items.filter((i) => i.sourceId !== sourceId), ...items];
    }
    f.status[sourceId] = afterSourceRead(f.status[sourceId], status);
    write(p, f);
    this.emit('changed', p.id);
  }

  async catalog(id: string, refresh: boolean) {
    return readCatalog((await this.project(id)).root,refresh);
  }

  async jiraOptions(id:string, site:unknown, key:unknown) {
    const scope=cleanScope({service:'jira',site,key});
    if (scope.service!=='jira') throw new Error('Choose a Jira project.');
    return jiraHost((await this.project(id)).root,undefined,
      client=>jiraChoices(scope,client.call,client.supports('atlassian.executeRead','inputs')));
  }

  async issue(id:string, ref:ItemRef, request?:unknown) {
    const p=await this.project(id);
    const find=()=> {
      const file=read(p);
      const item=file.items.find(i=>i.id===ref.id && i.at===ref.at && i.jira && visible(file,i));
      const source=item && file.sources.find(s=>s.id===item.sourceId && s.kind==='codex');
      const status=source && file.status[source.id];
      if (!item || !source?.binding || status?.error || status?.refreshNeeded) throw new Error('Refresh this Jira view first.');
      return {item,source};
    };
    const saved=find();
    const {source,item}=saved;
    const {scope:stored,fingerprints}=source.binding!;
    const scope=cleanScope(stored);
    if (scope.service!=='jira') throw new Error('Choose a Jira issue.');
    const key=p.id+':'+source.id;
    if (this.running.has(key)) throw new Error('This source is busy. Try again after the update.');
    const change=request===undefined ? undefined : parseChange(request);
    if (change) this.running.add(key);
    try {
      const result=await jiraHost(p.root,fingerprints,client=>jiraAction(client,scope,item,change,
        ()=>JSON.stringify(find())===JSON.stringify(saved)));
      if (!change) return result;
    } finally {
      if (change) this.running.delete(key);
    }
    await this.check(p,source.id);
    const after=read(p);
    const updated=after.items.find(i=>i.id===item.id);
    if (after.status[source.id]?.error || (updated && (change.action==='assign' ?
        updated.jira?.unassigned : updated.jira?.points!==change.points)))
      throw new Error('Jira confirmed the update. Refresh this view after Jira finishes indexing.');
    return this.view(id);
  }

  async workspaces(id:string) {
    return lookupWorkspaces((await this.project(id)).root);
  }

  async channels(id: string, name: string, team:string) {
    return lookupChannels((await this.project(id)).root,name,team);
  }

  private async readSource(p: Project, src: FollowSource, since: number, preview = false): Promise<{items:FollowItem[]; coverage?:string; identity?:string}> {
    const deny = (read(p).found ?? []).map(t => t.name);
    if (this.runtime.read) return { items:await this.runtime.read(p,src,since,deny) };
    if (src.kind === 'codex') return checkConnected(p.root, preview ? src : structuredClone(src), since,preview);
    if (src.kind === 'slack') {
      const { value } = await readSecret(SLACK.account,SLACK.env);
      if (!value) throw new Error('Direct Slack access is missing. Edit this source to choose a connection.');
      return { items:await checkSlack(src,value,since) };
    }
    if (src.kind !== 'claude') throw new Error('Choose the source connection again.');
    return { items:await checkWithClaude(p.root,p.name,src,since,deny,undefined,this.engine.settings?.agent?.checkModel) };
  }

  /** What was read for everything and is about this project, by the project's own words. */
  private async related(p: Project, f: FollowFile): Promise<Pick<FollowView, 'related' | 'terms' | 'everywhere' | 'sharedSources' | 'matchRules'>> {
    if (p.id === EVERYWHERE) return { related: [], terms: [], everywhere: 0, sharedSources: [], matchRules: [] };
    const all = read(EVERYWHERE_PROJECT);
    // The plan's features, when it is already worked out; never worth a slow first read here.
    const work = await Promise.race([
      Promise.resolve()
        .then(() => this.engine.work(p.id))
        .catch(() => undefined),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 1500)),
    ]);
    const terms = projectTerms(p, work?.features ?? [], f.keywords);
    const mine = new Set(f.items.map((i) => i.id));
    const related = open(all)
      .filter((i) => !mine.has(i.id) && visible(f,i))
      .map((i) => ({ ...i, match: relevance(i, terms) ?? '' }))
      .filter((i) => i.match);
    const matchRules: NonNullable<FollowView['matchRules']> = [
      ...terms.names.map((value) => ({ kind: 'name' as const, value })), ...terms.keys.map((value) => ({ kind: 'ticket' as const, value })),
      ...terms.phrases.map((value) => ({ kind: 'phrase' as const, value })), ...terms.keywords.map((value) => ({ kind: 'keyword' as const, value })),
    ];
    return { related, terms: [...terms.names, ...terms.keys, ...terms.phrases], everywhere: all.sources.length, matchRules,
      sharedSources: all.sources.map((source) => ({ ...source, status: { ...all.status[source.id], running: this.running.has(`${EVERYWHERE}:${source.id}`) } })),
    };
  }

  async saveKeywords(projectId: string, words: string[]): Promise<FollowView> {
    const p = await this.project(projectId);
    const f = read(p);
    f.keywords = [...new Set(words.map((w) => String(w).trim().slice(0, 60)).filter((w) => w.length >= 2))].slice(0, 40);
    write(p, f);
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async view(projectId: string): Promise<FollowView> {
    const p = await this.project(projectId);
    const f = read(p);
    const items = open(f);
    const provider = suggestionProvider(this.engine.settings?.agent);
    let metadata = await this.runtime.metadata?.();
    if (!metadata) {
      const slack = await readSecret(SLACK.account, SLACK.env);
      const bin = claudeBinary();
      metadata = { slack: { saved: !!slack.value, from: slack.source }, claude: { available: !!bin, detail: bin ? undefined : 'Claude Code CLI not found. Set its path in Settings.' }, trusted: trusted(p.root) };
    }
    return {
      sources: f.sources.map((s) => ({ ...s, status: { ...f.status[s.id], running: this.running.has(`${p.id}:${s.id}`) } })),
      items,
      ...(await this.related(p, f)),
      keywords: f.keywords ?? [],
      done: f.items.filter(i => f.done[i.id] >= i.at).length,
      muted:f.muted ?? [],
      pins:f.pins ?? [],
      tracked:f.tracked ?? [],
      defaultSlack:f.sources.find(s=>s.id===f.defaultSlack && isSlack(s))?.id ?? f.sources.find(isSlack)?.id,
      suggestions:provider && {...provider,auto:f.autoDraftKey===provider.key,briefAvailable:p.id!==EVERYWHERE && !!sharedBrief(p)},
      hidden:[...f.items,...(p.id === EVERYWHERE ? [] : open(read(EVERYWHERE_PROJECT)))].filter(i => !visible(f,i)).map(i => ({...i,muted:!!f.muted?.includes(i.id)})),
      ...metadata,
      servers: (f.servers ?? []).map((s) => (this.signingIn.has(`${p.id}:${s.name}`) ? { ...s, status: { state: 'signing-in', checkedAt: Date.now() } } : s)),
    };
  }

  async preview(projectId: string, patch: Partial<FollowSource>): Promise<ReadPreview> {
    const p = await this.project(projectId);
    const file = read(p);
    const previous = file.sources.find(s => s.id === patch.id);
    if (patch.id && !previous) throw new Error('That source was removed. Open setup again.');
    const source = this.source(patch,previous);
    const at = Date.now();
    const result = await this.readSource(p,source,at-source.lookbackDays*DAY,true);
    const items = result.items.map(i => i.at ? i : {...i,at:file.items.find(old => old.id === i.id)?.at ?? at});
    const key = crypto.randomUUID();
    for (const [k,v] of this.previews) if (v.at < Date.now()-5*MINUTE) this.previews.delete(k);
    if (this.previews.size >= 12) this.previews.delete(this.previews.keys().next().value!);
    const ttl = at + 5 * MINUTE - Date.now();
    if (ttl <= 0) throw new Error('The read took too long. Preview this source again.');
    setTimeout(() => this.previews.delete(key), ttl).unref();
    this.previews.set(key,{project:projectId,root:p.root,before:JSON.stringify(previous),source,items,at,coverage:result.coverage});
    const jira=source.binding?.scope.service==='jira' ? source.binding.scope : undefined;
    return { key, ...(jira?.sprints && {sprints:jira.sprints}), sourceId:source.id, examples:jira ? items : items.slice(0,3), count:items.length, summary:[source.label, result.identity, jira?.allDates ? 'All dates' : source.lookbackDays+' days'].filter(Boolean).join(' · '), coverage:result.coverage };
  }

  async apply(projectId: string, key: string) {
    const p = await this.project(projectId);
    const preview = this.previews.get(key);
    if (!preview || preview.project !== projectId || preview.root !== p.root || preview.at < Date.now()-5*MINUTE) throw new Error('Preview this source again before saving.');
    this.previews.delete(key);
    const { source, items, at, coverage } = preview;
    const f = read(p);
    const idx = f.sources.findIndex(s => s.id === source.id);
    if (JSON.stringify(f.sources[idx]) !== preview.before || this.running.has(p.id+':'+source.id) || (f.status[source.id]?.checkedAt ?? 0) > at)
      throw new Error('The source changed during preview. Refresh and preview again.');
    if (idx < 0) f.sources.push(source);
    else f.sources[idx] = source;
    if (isSlack(source) && !f.defaultSlack) f.defaultSlack=source.id;
    if (!isSlack(source) && f.defaultSlack===source.id) delete f.defaultSlack;
    f.items = [...f.items.filter(i => i.sourceId !== source.id),...items];
    f.status[source.id] = { checkedAt:at,lastSuccessAt:at,found:items.length,coverage };
    write(p,f);
    this.emit('changed',p.id);
    return this.view(p.id);
  }

  private source(patch: Partial<FollowSource>, prev?: FollowSource): FollowSource {
    const kind = patch.kind ?? prev?.kind;
    if (kind !== 'slack' && kind !== 'claude' && kind !== 'codex') throw new Error('Choose a connection.');
    if (![patch.everyMin,patch.lookbackDays].every(x => x === undefined || Number.isFinite(x))) throw new Error('Choose a valid update interval and date range.');
    const s: FollowSource = {
      id: prev?.id ?? crypto.randomBytes(5).toString('hex'),
      kind,
      label: String(patch.label ?? prev?.label ?? '').trim().slice(0, 60),
      enabled: patch.enabled ?? prev?.enabled ?? true,
      everyMin: Math.max(kind === 'claude' ? 5 : 2, Math.min(24 * 60, Math.round(Number(patch.everyMin ?? prev?.everyMin ?? (kind === 'claude' ? 30 : 10))))),
      lookbackDays: Math.max(1, Math.min(30, Math.round(Number(patch.lookbackDays ?? prev?.lookbackDays ?? 3)))),
    };
    if (patch.manual === true) { s.manual = true; s.enabled = false; }
    if (kind === 'codex') {
      const scope = cleanScope(patch.binding?.scope);
      s.binding = {scope, fingerprints:{}};
      s.enabled = false;
      s.manual = true;
      if (scope.service === 'gmail') s.purpose = 'email';
      if (!s.label) s.label = scope.service === 'slack' ? 'Slack · '+(scope.name ? '#'+scope.name : scope.channel) : scope.service === 'gmail' ? 'Gmail' : 'Jira · '+scope.key;
    } else if (kind === 'slack' && (patch.slackMode ?? prev?.slackMode) === 'mentions') {
      // Anywhere in the workspace: threads that mention you, from Slack search.
      s.slackMode = 'mentions';
      if (!s.label) s.label = 'Slack mentions';
    } else if (kind === 'slack') {
      s.channels = (patch.channels ?? prev?.channels ?? []).map((c) => c.trim()).filter(Boolean).slice(0, 20);
      if (!s.channels.length) throw new Error('Add at least one channel.');
      if (!s.label) s.label = s.channels.map((c) => (c.startsWith('#') || /^[CG][A-Z0-9]{6,}$/.test(c) ? c : `#${c}`)).join(', ');
    } else {
      if ((patch.purpose ?? prev?.purpose) === 'email') s.purpose = 'email';
      s.watch = String(patch.watch ?? prev?.watch ?? '').trim().slice(0, 400);
      // Only tools that read can be allowed, whatever is sent.
      s.tools = (patch.tools ?? prev?.tools ?? []).filter((t) => /^mcp__[\w-]+__[\w-]+$/.test(t) && looksReadOnly(t)).slice(0, 40);
      if (!s.tools.length) throw new Error('Pick at least one read-only tool.');
      if (!s.label) s.label = s.watch.slice(0, 40) || 'Claude Code';
    }
    return s;
  }

  async saveSource(projectId: string, patch: Partial<FollowSource>): Promise<FollowView> {
    const p = await this.project(projectId);
    const f = read(p);
    const at = f.sources.findIndex(s => s.id === patch.id);
    const prev = at >= 0 ? f.sources[at] : undefined;
    if (patch.id && !prev) throw new Error('This source was removed. Open setup again.');
    if (patch.kind === 'codex' || prev?.kind === 'codex') throw new Error('Preview the Codex read before saving.');
    const s = this.source(patch,prev);
    if (prev) f.sources[at] = s;
    else f.sources.push(s);
    // Settings changed: the next tick reads it again.
    f.status[s.id] = requestSourceRefresh(f.status[s.id]);
    write(p, f);
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async removeSource(projectId: string, sourceId: string): Promise<FollowView> {
    const p = await this.project(projectId);
    const f = read(p);
    f.sources = f.sources.filter((s) => s.id !== sourceId);
    f.items = f.items.filter((i) => i.sourceId !== sourceId);
    delete f.status[sourceId];
    f.pins = f.pins?.filter(id => id !== sourceId);
    if (f.defaultSlack===sourceId) delete f.defaultSlack;
    f.tracked=f.tracked?.filter(id=>!id.startsWith(sourceId+':'));
    f.muted = f.muted?.filter(id => !id.startsWith(sourceId+':'));
    for (const id of Object.keys(f.done)) if (id.startsWith(sourceId+':')) delete f.done[id];
    write(p, f);
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async preferences(projectId:string, action:'track'|'primary'|'drafts', id:string, on:boolean, at?:number) {
    const p=await this.project(projectId);
    if (action==='track' && on) lookupItem(await this.view(p.id),{id,at:at!});
    const f=read(p);
    if (action==='drafts') {
      const key=suggestionProvider(this.engine.settings?.agent)?.key;
      if (on && (!key || key!==id)) throw new Error('Check the selected answer provider first.');
      f.autoDraftKey=on ? key : undefined;
    } else if (action==='primary') {
      if (!f.sources.some(s=>s.id===id && isSlack(s))) throw new Error('Select a Slack source in this project.');
      f.defaultSlack=id;
    } else {
      const tracked=new Set(f.tracked);
      if (on) tracked.add(id); else tracked.delete(id);
      if (tracked.size>200) throw new Error('Untrack an older item to follow more messages.');
      f.tracked=[...tracked];
    }
    write(p,f);
    this.emit('changed',p.id);
    return this.view(p.id);
  }

  async detail(projectId:string, ref:ItemRef, thread:boolean) {
    const p=await this.project(projectId);
    const {item,source,shared}=lookupItem(await this.view(p.id),ref);
    if (source.status.refreshNeeded || source.status.error) throw new Error('Refresh this source to read the latest conversation.');
    let detail;
    if (source.kind==='codex' && source.binding) {
      detail=await connectedDetail(shared ? EVERYWHERE_PROJECT.root : p.root,source,item,thread);
    } else if (source.kind==='slack') {
      const {value}=await readSecret(SLACK.account,SLACK.env);
      if (!value) throw new Error('Direct Slack is unavailable.');
      detail=limitParts(await directConversation(item,value));
    } else throw new Error('Only the saved excerpt is available. Open the original for more.');
    lookupItem(await this.view(p.id),ref);
    return this.reader.remember(p.id,ref,detail);
  }

  async assist(projectId:string, request:InboxRequest,signal?:AbortSignal) {
    const p=await this.project(projectId);
    const view=await this.view(p.id);
    return this.reader.suggest(p.id,view,this.engine.settings.agent,request,
      p.id!==EVERYWHERE && request.includeBrief ? sharedBrief(p) : undefined,undefined,signal);
  }

  async pin(projectId:string, sourceId:string, on:boolean) {
    const p = await this.project(projectId);
    const f = read(p);
    if (!f.sources.some(s => s.id===sourceId) && !read(EVERYWHERE_PROJECT).sources.some(s => s.id===sourceId))
      throw new Error('This view is no longer available.');
    const pins = new Set(f.pins);
    if (on) pins.add(sourceId); else pins.delete(sourceId);
    f.pins = [...pins];
    write(p,f);
    this.emit('changed',p.id);
    return this.view(p.id);
  }

  async checkNow(projectId: string, sourceId: string): Promise<FollowView> {
    const p = await this.project(projectId);
    if (!read(p).sources.some((source) => source.id === sourceId)) throw new Error('That source is no longer followed.');
    this.check(p, sourceId).catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    return this.view(projectId);
  }

  async markDone(projectId: string, itemIds: string[], done: boolean, mute = false): Promise<FollowView> {
    const p = await this.project(projectId);
    const f = read(p);
    // A project action on a shared thread belongs only to this project.
    const shared = itemIds.some(id=>!f.items.some(i=>i.id===id)) ? (await this.related(p,f)).related : [];
    // A source may have refreshed while we calculated the matching project terms.
    const latest = read(p);
    const known = new Map([...latest.items,...shared].map(i => [i.id,i]));
    const muted = new Set(latest.muted);
    for (const id of itemIds.slice(0,500)) {
      const item = known.get(id);
      if (!done) {
        delete latest.done[id];
        muted.delete(id);
      } else if (item && mute) muted.add(id);
      else if (item) latest.done[id] = item.at;
    }
    latest.muted = [...muted];
    if (done) latest.tracked=latest.tracked?.filter(id=>!itemIds.includes(id));
    write(p,latest);
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async saveSlackToken(projectId: string, token: string): Promise<FollowView> {
    const t = token.trim();
    if (!t) throw new Error('Enter a Slack token to replace the saved one.');
    if (!/^xox[pb]-/.test(t)) throw new Error('A Slack token starts with xoxp- (user) or xoxb- (bot).');
    await testSlack(t);
    if (!(await saveSecret(SLACK.account, t))) throw new Error('Couldn’t save to the Keychain.');
    return this.view(projectId);
  }

  async removeSlackToken(projectId: string): Promise<FollowView> {
    await this.project(projectId);
    if (!(await removeSecret(SLACK.account))) throw new Error('Couldn’t remove the Slack token from Keychain.');
    return this.view(projectId);
  }

  async findTools(projectId: string): Promise<FoundTool[]> {
    const p = await this.project(projectId);
    // Several clicks share one run.
    const running = this.finding.get(p.id);
    if (running) return running;
    const job = findTools(p.root).finally(() => this.finding.delete(p.id));
    this.finding.set(p.id, job);
    const found = await job;
    // Remembered so the tools that write can be denied by name on every check.
    const f = read(p);
    f.found = found;
    write(p, f);
    return found;
  }

  /** Adds (or replaces) an MCP server in Claude Code for this project; the secret goes to the Keychain. */
  async saveMcp(projectId: string, raw: Partial<McpServer> & { replacing?: string }, secret: string): Promise<FollowView> {
    const p = await this.project(projectId);
    const prev = read(p).servers ?? [];
    const replacing = raw.replacing ? prev.find((s) => s.name === raw.replacing) : undefined;
    if (raw.replacing && !replacing) throw new Error('That server wasn’t added from Nethos.');
    if (!replacing && prev.some((s) => s.name === raw.name)) throw new Error(`There is already a server named ${raw.name}.`);
    const s = await addServer(p.root, p.slug, raw, secret, replacing, p.id === EVERYWHERE ? 'user' : 'local');
    const status = await testServer(p.root, s.name).catch(() => undefined);
    const f = read(p);
    f.servers = [...(f.servers ?? []).filter((x) => x.name !== s.name && x.name !== replacing?.name), { ...s, status }];
    write(p, f);
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async removeMcp(projectId: string, name: string): Promise<FollowView> {
    const p = await this.project(projectId);
    const s = (read(p).servers ?? []).find((x) => x.name === name);
    if (!s) throw new Error('That server wasn’t added from Nethos; remove it with `claude mcp remove`.');
    await removeServer(p.root, p.slug, s, p.id === EVERYWHERE ? 'user' : 'local');
    const f = read(p);
    f.servers = (f.servers ?? []).filter((x) => x.name !== name);
    write(p, f);
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async testMcp(projectId: string, name: string): Promise<FollowView> {
    const p = await this.project(projectId);
    const status = await testServer(p.root, name);
    const f = read(p);
    f.servers = (f.servers ?? []).map((x) => (x.name === name ? { ...x, status } : x));
    write(p, f);
    return this.view(projectId);
  }

  /** Starts the browser sign-in and returns at once; the view says "signing in" until it ends. */
  async signInMcp(projectId: string, name: string): Promise<FollowView> {
    const p = await this.project(projectId);
    const key = `${p.id}:${name}`;
    if (!(read(p).servers ?? []).some((x) => x.name === name)) throw new Error('Unknown server.');
    if (!this.signingIn.has(key)) {
      this.signingIn.add(key);
      void signIn(p.root, name)
        .then(() => testServer(p.root, name))
        .catch((e: Error) => ({ state: 'failed' as const, detail: e.message, checkedAt: Date.now() }))
        .then((status) => {
          this.signingIn.delete(key);
          const f = read(p);
          f.servers = (f.servers ?? []).map((x) => (x.name === name ? { ...x, status } : x));
          write(p, f);
          this.emit('changed', p.id);
        });
    }
    return this.view(projectId);
  }

  /** Every project's open items and sources, for Home. */
  async everywhere(): Promise<{ projectId: string; items: FollowItem[]; sources: number; errors: number; list: (FollowSource & { status: SourceStatus })[] }[]> {
    const snap = await this.engine.current();
    return [EVERYWHERE_PROJECT, ...snap.projects]
      .filter((p) => existsSync(file(p)))
      .map((p) => {
        const f = read(p);
        return {
          projectId: p.id,
          items: open(f),
          sources: f.sources.filter((s) => s.enabled || s.manual).length,
          errors: Object.values(f.status).filter((s) => s.error).length,
          list: f.sources.map((s) => ({ ...s, status: { ...(f.status[s.id] ?? {}), running: this.running.has(`${p.id}:${s.id}`) || undefined } })),
        };
      });
  }
}
