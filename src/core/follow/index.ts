// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import type { Engine } from '../engine';
import type { Project } from '../types';
import { DATA_DIR } from '../settings';
import { readSecret, saveSecret } from '../keychain';
import { DAY, HOME, MINUTE } from '../util';
import { claudeBinary } from '../agent/cli';
import { checkSlack, testSlack } from './slack';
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
  // Done marks older than a month have nothing left to hide.
  for (const [id, at] of Object.entries(f.done)) if (at < Date.now() - 30 * DAY) delete f.done[id];
  // Whole or not at all: a crash mid-write leaves the previous file.
  const tmp = `${file(p)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(f, null, 2));
  renameSync(tmp, file(p));
}

/** Open: not marked done, or something new happened after you did. */
const open = (f: FollowFile) => f.items.filter((i) => !(f.done[i.id] >= i.at)).sort((a, b) => b.at - a.at);

export class Follower extends EventEmitter {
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
      if (this.runtime.read) {
        items = await this.runtime.read(p, src, since, (read(p).found ?? []).map((t) => t.name));
      } else if (src.kind === 'slack') {
        const { value } = await readSecret(SLACK.account, SLACK.env);
        if (!value) throw new Error('Paste a Slack user token first.');
        items = await checkSlack(src, value, since);
      } else {
        const deny = (read(p).found ?? []).map((t) => t.name);
        items = await checkWithClaude(p.root, p.name, src, since, deny, undefined, this.engine.settings?.agent?.checkModel);
      }
      status = { checkedAt: Date.now(), found: items.length };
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
      .filter((i) => !mine.has(i.id))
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
      done: f.items.length - items.length,
      ...metadata,
      servers: (f.servers ?? []).map((s) => (this.signingIn.has(`${p.id}:${s.name}`) ? { ...s, status: { state: 'signing-in', checkedAt: Date.now() } } : s)),
    };
  }

  async saveSource(projectId: string, patch: Partial<FollowSource>): Promise<FollowView> {
    const p = await this.project(projectId);
    const f = read(p);
    const at = f.sources.findIndex((s) => s.id === patch.id);
    const prev = at >= 0 ? f.sources[at] : undefined;
    const kind = patch.kind ?? prev?.kind;
    if (kind !== 'slack' && kind !== 'claude') throw new Error('Pick Slack or Claude Code.');
    const s: FollowSource = {
      id: prev?.id ?? crypto.randomBytes(5).toString('hex'),
      kind,
      label: String(patch.label ?? prev?.label ?? '').trim().slice(0, 60),
      enabled: patch.enabled ?? prev?.enabled ?? true,
      everyMin: Math.max(kind === 'claude' ? 5 : 2, Math.min(24 * 60, Math.round(Number(patch.everyMin ?? prev?.everyMin ?? (kind === 'claude' ? 30 : 10))))),
      lookbackDays: Math.max(1, Math.min(30, Math.round(Number(patch.lookbackDays ?? prev?.lookbackDays ?? 3)))),
    };
    if (kind === 'slack' && (patch.slackMode ?? prev?.slackMode) === 'mentions') {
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
    write(p, f);
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async checkNow(projectId: string, sourceId: string): Promise<FollowView> {
    const p = await this.project(projectId);
    if (!read(p).sources.some((source) => source.id === sourceId)) throw new Error('That source is no longer followed.');
    this.check(p, sourceId).catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    return this.view(projectId);
  }

  async markDone(projectId: string, itemIds: string[], done: boolean): Promise<FollowView> {
    const p = await this.project(projectId);
    const f = read(p);
    // An item shown here because it is about this project lives with the everywhere sources.
    const own = new Set(f.items.map((i) => i.id));
    const elsewhere = p.id === EVERYWHERE ? [] : itemIds.filter((id) => !own.has(id));
    for (const id of itemIds) {
      if (elsewhere.includes(id)) continue;
      if (done) f.done[id] = Date.now();
      else delete f.done[id];
    }
    write(p, f);
    if (elsewhere.length) {
      const all = read(EVERYWHERE_PROJECT);
      const known = new Set(all.items.map((i) => i.id));
      for (const id of elsewhere) {
        if (!known.has(id)) continue;
        if (done) all.done[id] = Date.now();
        else delete all.done[id];
      }
      write(EVERYWHERE_PROJECT, all);
      this.emit('changed', EVERYWHERE);
    }
    this.emit('changed', p.id);
    return this.view(projectId);
  }

  async saveSlackToken(projectId: string, token: string): Promise<FollowView> {
    const t = token.trim();
    if (t && !/^xox[pb]-/.test(t)) throw new Error('A Slack token starts with xoxp- (user) or xoxb- (bot).');
    if (t) await testSlack(t);
    if (!(await saveSecret(SLACK.account, t))) throw new Error('Couldn’t save to the Keychain.');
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
          sources: f.sources.filter((s) => s.enabled).length,
          errors: Object.values(f.status).filter((s) => s.error).length,
          list: f.sources.map((s) => ({ ...s, status: { ...(f.status[s.id] ?? {}), running: this.running.has(`${p.id}:${s.id}`) || undefined } })),
        };
      });
  }
}
