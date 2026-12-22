// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Engine } from '../engine';
import { healthRoutes, type Access } from '../health/routes';
import type { Project } from '../types';
import { forgeTargets, observeGitLab } from './gitlab';
import { createCheckout, localHeads } from './git';
import { needsBaseReview, reviewFacts, withManualFinding } from './progress';
import { discoverRequests, recheckLocalMatches, type Discovery, type RequestLink } from './requests';
import { changedSource, sameSource, withGitLabSource } from './source';
import { recordCheck, type CombinedCheck, type CheckDraft } from './combined';
import { landingFile } from './memory';
import { emptyPolicy, hash, observeLanding, validatePolicy, type LandingPolicy, type Observation } from './plan';

interface Review {
  at: number;
  note: string;
  key: string;
  facts: Record<string, string>;
}
interface Checkout {
  path: string;
  conflict?: string;
  key: string;
  inputs?: string;
}
interface Saved {
  source?: Access;
  links?: { forge: string; base: string; requests: RequestLink[] };
  checks?: CombinedCheck[];
  revision: number;
  policy: LandingPolicy;
  observed?: Observation;
  review?: Review;
  checkout?: Checkout;
  error?: string;
}
export interface LandingView extends Saved {
  sources?: Record<string, Access>;
  /** Replacing a token changes the reader even when the source is still Direct. */
  sourceVersion?: number;
  discovery?: Discovery;
  targets: string[];
  changes: string[];
}
export type LandingAction =
  | { action: 'save'; revision: number; policy: LandingPolicy; sourceId?: string }
  | { action: 'discover'; revision: number; forge: string; base: string; sourceId?: string }
  | { action: 'refresh'; revision: number }
  | { action: 'combined'; revision: number; key: string; draft: CheckDraft }
  | { action: 'review'; revision: number; key: string; note: string }
  | { action: 'checkout'; revision: number; key: string };

function selectedSource(project: Project, forge: string, sourceId?: string) {
  const target = forgeTargets(project).find(t => t.key === forge)?.target;
  if (!target) throw Error('Choose a configured GitLab project.');
  const route = healthRoutes.route(project, target);
  if (route.via === 'local') throw Error('Use local branches or connect GitLab in Connected tools.');
  if (route.id !== (sourceId ?? 'direct')) throw Error(changedSource);
  return { target, route };
}

export class LandingPlans {
  private readonly busy = new Set<string>();
  private readonly attempted = new Map<string, number>();
  private closed = false;
  constructor(
    private dir: string,
    private engine: Pick<Engine, 'current' | 'observedWork'>,
    private forgeRead?: typeof observeGitLab,
  ) {}
  stop() {
    this.closed = true;
  }
  private file(id: string) {
    return landingFile(this.dir, id);
  }
  private read(id: string): Saved {
    const file = this.file(id);
    if (!existsSync(file)) return { revision: 0, policy: { ...emptyPolicy, order: [] } };
    return JSON.parse(readFileSync(file, 'utf8')) as Saved;
  }
  private write(id: string, state: Saved) {
    const file = this.file(id);
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
    renameSync(temp, file);
  }
  private async scope(id: string) {
    const snap = await this.engine.current();
    const project = snap.projects.find((p) => p.id === id);
    if (!project?.commonDir) throw Error('Choose a project with a local Git repository.');
    return { project, sessions: snap.sessions };
  }
  async view(id: string): Promise<LandingView> {
    const { project } = await this.scope(id);
    const state = this.read(id);
    const sources = Object.fromEntries(forgeTargets(project).map(t => [t.key, healthRoutes.route(project, t.target)]));
    if (state.policy.forge && (!sources[state.policy.forge] || !sameSource(state.source, sources[state.policy.forge])))
      state.error = changedSource;
    if (state.policy.forge && sources[state.policy.forge]?.implicit)
      state.error = 'Choose a GitLab source in Edit plan to resume remote checks.';
    const older = state.review?.facts;
    const current = state.observed && reviewFacts(state.observed, state.checks ?? []);
    const changes =
      older && current
        ? [...new Set([...Object.keys(older), ...Object.keys(current)])].filter((k) => older[k] !== current[k])
        : [];
    if (state.observed) state.observed = withManualFinding(state.observed, state.checks ?? []);
    const recent = forgeTargets(project).flatMap(({key,target}) => {
      const list = healthRoutes.requestSnapshot(project,target,sources[key]);
      return list && list.forge === key && list.base === project.baseBranch ? [list] : [];
    });
    // A saved list proves the remote read only. Recheck local tips before enabling Add.
    let discovery: Discovery | undefined;
    const list = recent.find(r=>r.forge===state.policy.forge) ?? (recent.length===1 ? recent[0] : undefined);
    const version = healthRoutes.version(project);
    if (list) {
      const heads = await localHeads(project).catch(()=>new Map<string,string>());
      if (version !== healthRoutes.version(project)) return this.view(id);
      discovery = recheckLocalMatches(list,heads);
    }
    return { ...state, targets: Object.keys(sources), sources, sourceVersion:version, changes, discovery };
  }
  async act(id: string, action: LandingAction): Promise<LandingView> {
    if (this.busy.has(id)) throw Error('A landing check is running. Try again when it finishes.');
    this.busy.add(id);
    try {
      const { project, sessions } = await this.scope(id);
      const state = this.read(id);
      if (state.revision !== action.revision)
        throw Error('The plan changed in another window. Reload it before continuing.');
      if (action.action === 'discover') {
        const { target, route } = selectedSource(project, action.forge, action.sourceId);
        const version = healthRoutes.version(project);
        if (!action.base || action.base !== project.baseBranch)
          throw Error('Choose a configured GitLab project and the current integration base.');
        const heads = await localHeads(project);
        healthRoutes.clearRequests(project, target);
        const discovery = await withGitLabSource(project, target, route, get =>
          discoverRequests(target, action.base, heads, get));
        const view = await this.view(id);
        if (view.sourceVersion !== version || !view.sources?.[action.forge] || !sameSource(route, view.sources[action.forge])) throw Error(changedSource);
        healthRoutes.recordRequests(project, target, route, discovery);
        return { ...view, discovery };
      }
      if (action.action === 'save') {
        if (action.policy?.base === undefined && needsBaseReview(state.policy, state.observed, project.baseBranch))
          throw Error('Confirm the new integration base in Edit plan.');
        state.policy = validatePolicy(action.policy, project, await localHeads(project), state.policy);
        const source = state.policy.forge ? selectedSource(project, state.policy.forge, action.sourceId).route : undefined;
        if (source?.via === 'claude' && state.policy.watch)
          throw Error('Claude checks run on request. Turn off periodic checks to save.');
        if (source ? !sameSource(state.source, source) : state.source) {
          delete state.links;
          delete state.review;
        }
        state.source = source;
        if (state.links?.forge !== state.policy.forge || state.links?.base !== project.baseBranch)
          delete state.links;
        else if (state.links)
          state.links.requests = state.links.requests.filter((l) => state.policy.order.includes(l.branch));
        state.revision++;
        delete state.error;
        delete state.observed;
        this.write(id, state);
      } else if (['review', 'checkout', 'refresh', 'combined'].includes(action.action)) {
        if (needsBaseReview(state.policy, state.observed, project.baseBranch))
          throw Error('The integration base changed. Confirm the target in Edit plan.');
        const selected = state.policy.forge ? selectedSource(project, state.policy.forge, state.source?.id) : undefined;
        if (selected && !sameSource(state.source, selected.route)) throw Error(changedSource);
        let observed: Observation;
        this.attempted.set(id, Date.now());
        const tracked =
          state.links?.base === project.baseBranch && state.links.forge === state.policy.forge
            ? state.links.requests
            : [];
        try {
          observed = await observeLanding(
            project,
            sessions,
            state.policy,
            await this.engine.observedWork(id, false),
            this.forgeRead ?? ((target, base, steps, environment, production) => {
              if (!selected) throw Error(changedSource);
              return withGitLabSource(project, target, selected.route, get =>
                observeGitLab(target, base, steps, environment, production, get));
            }),
            tracked,
          );
        } catch (error) {
          state.error = (error as Error).message;
          this.write(id, state);
          throw error;
        }
        if (this.closed) throw Error('The server closed during the check.');
        if (selected && !sameSource(selected.route, healthRoutes.route(project, selected.target))) throw Error(changedSource);
        const projectId = observed.forge?.projectId;
        if (projectId && !observed.forge?.issue) {
          const links = new Map(tracked.map((l) => [l.branch, l]));
          for (const gate of observed.forge?.gates ?? []) {
            const local = observed.rows.find((r) => r.branch === gate.branch)?.head;
            if (gate.request && gate.head && !gate.issue)
              links.set(gate.branch, { projectId, branch: gate.branch, request: gate.request, head: gate.head });
            else if (local && local !== links.get(gate.branch)?.head) links.delete(gate.branch);
          }
          state.links = { forge: state.policy.forge, base: observed.base, requests: [...links.values()] };
        }
        state.observed = observed;
        delete state.error;
        this.write(id, state);
        if (action.action !== 'refresh') {
          if (action.key !== observed.key)
            throw Error('The evidence changed. Reload and review the current plan.');
          if (!observed.rows.length) throw Error('Select branches first.');
          if (action.action === 'combined') {
            const check = recordCheck(observed, action.draft, Date.now());
            state.checks = [check, ...(state.checks ?? [])].slice(0, 32);
            state.revision++;
          } else if (action.action === 'review') {
            if (typeof action.note !== 'string' || !action.note.trim() || action.note.length > 1200)
              throw Error('Write a review note of up to 1,200 characters.');
            state.review = {
              at: Date.now(),
              note: action.note.trim(),
              facts: reviewFacts(observed, state.checks ?? []),
              key: observed.key,
            };
            state.revision++;
          } else if (action.action === 'checkout') {
            if (
              observed.rows.some((row) => !row.head && !row.landedRevision) ||
              (observed.production && !observed.productionHead)
            )
              throw Error('Restore the missing branch before creating a checkout.');
            const steps = observed.rows.map((row) => ({
              branch: row.branch,
              head: row.landedRevision ?? row.head!,
            }));
            const inputs = hash([observed.base, observed.baseHead, steps]);
            if (
              !state.checkout ||
              !existsSync(state.checkout.path) ||
              (state.checkout.inputs !== inputs && state.checkout.key !== observed.key)
            )
              state.checkout = {
                ...(await createCheckout(project, path.join(this.dir, 'checkouts'), observed.baseHead, steps)),
                key: observed.key,
                inputs,
              };
            else state.checkout = { ...state.checkout, key: observed.key, inputs };
          }
          this.write(id, state);
        }
      } else throw Error('Unknown landing action.');
      return await this.view(id);
    } finally {
      this.busy.delete(id);
    }
  }
  async tick() {
    if (this.closed || !existsSync(path.join(this.dir, 'projects'))) return;
    for (const p of (await this.engine.current()).projects) {
      if (this.closed) return;
      const state = this.read(p.id);
      if (
        needsBaseReview(state.policy, state.observed, p.baseBranch) ||
        !state.policy.watch ||
        (state.policy.forge && forgeTargets(p).some(t => t.key === state.policy.forge && healthRoutes.route(p, t.target).implicit)) ||
        state.source?.via === 'claude' ||
        !state.policy.order.length ||
        this.busy.has(p.id)
      )
        continue;
      if (Date.now() - Math.max(state.observed?.at ?? 0, this.attempted.get(p.id) ?? 0) < 5 * 60_000) continue;
      try {
        await this.act(p.id, { action: 'refresh', revision: state.revision });
      } catch {
        /* The previous reading and the latest failure are visible together. */
      }
    }
  }
}
