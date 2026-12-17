// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import type { Project, Session } from '../types';
import { freshStatus, statusWord, STATUS_LIMITS } from '../status';
import type { WorkView } from '../work';
import { forgeTargets, observeGitLab, type ForgeObservation } from './gitlab';
import { localHeads, rehearse, withPreview, type Rehearsal } from './git';
import { baseRevisions, migrationConcerns, migrationDiff, type MigrationDiff } from './migrations';
import { pool } from '../util';
import { inspectOrder, type Ordering } from './order';
import { completed, nextForRequest } from './progress';
import { GitLabReadError, type RequestLink } from './requests';

export interface LandingPolicy {
  base?: string;
  goal: string;
  production: string;
  order: string[];
  watch: boolean;
  waitForCI?: boolean;
  share?: boolean;
  forge: string;
  environment: string;
}
export const emptyPolicy: LandingPolicy = {
  goal: '',
  production: '',
  order: [],
  watch: false,
  share: false,
  forge: '',
  environment: '',
};
export interface LandingRow {
  branch: string;
  head?: string;
  landedRevision?: string;
  landed: boolean;
  rehearsal: Rehearsal;
  migrations: MigrationDiff;
  concerns: string[];
  after?: string[];
  threads: {
    id: string;
    tool: string;
    name: string;
    status: string;
    working: boolean;
    phase?: string;
    freshUntil?: number;
  }[];
}
export interface Observation {
  at: number;
  key: string;
  base: string;
  baseHead: string;
  production: string;
  productionHead?: string;
  productionDrift?: MigrationDiff;
  pendingPromotion?: MigrationDiff;
  promotion?: Rehearsal;
  rows: LandingRow[];
  forge?: ForgeObservation;
  ordering?: Ordering;
  next: string;
  nextUntil?: number;
  focusBranch?: string;
  facts: Record<string, string>;
}
export function validatePolicy(
  input: LandingPolicy,
  project: Project,
  refs: Map<string, string>,
  previous: LandingPolicy,
): LandingPolicy {
  if (
    !input ||
    typeof input.goal !== 'string' ||
    input.goal.length > 1000 ||
    typeof input.environment !== 'string' ||
    input.environment.length > 128 ||
    (input.waitForCI !== undefined && typeof input.waitForCI !== 'boolean') ||
    typeof input.production !== 'string' ||
    typeof input.watch !== 'boolean' ||
    (input.share !== undefined && typeof input.share !== 'boolean') ||
    typeof input.forge !== 'string' ||
    !Array.isArray(input.order) ||
    input.order.length > 16 ||
    new Set(input.order).size !== input.order.length
  )
    throw Error('Choose a goal and up to 16 distinct branches.');
  const { goal, production, order, watch, forge, environment } = input;
  if (input.base !== undefined && input.base !== project.baseBranch)
    throw Error('The integration base changed. Review the new target before saving.');
  if (production && production !== previous.production && !refs.has(production))
    throw Error('Production branch is missing.');
  if (
    order.some(
      (name) =>
        typeof name !== 'string' ||
        (!refs.has(name) && !previous.order.includes(name)) ||
        name === project.baseBranch ||
        name === production,
    )
  )
    throw Error('Choose local feature branches distinct from both targets.');
  if (forge && !forgeTargets(project).some((f) => f.key === forge))
    throw Error('Select an available GitLab project.');
  if (watch && !order.length) throw Error('Choose branches before enabling periodic checks.');
  return {
    base: project.baseBranch,
    goal: goal.trim(),
    production,
    order: [...order],
    watch,
    waitForCI: !!forge && input.waitForCI === true,
    share: input.share === true,
    forge,
    environment: environment.trim(),
  };
}

export const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export async function observeLanding(
  project: Project,
  sessions: Session[],
  policy: LandingPolicy,
  work?: WorkView,
  forgeRead = observeGitLab,
  links: RequestLink[] = [],
): Promise<Observation> {
  if ((policy.base && policy.base !== project.baseBranch) || policy.order.includes(project.baseBranch))
    throw Error('The integration base changed. Open Edit plan to confirm the target and branch order.');
  const startedAt = Date.now();
  const heads = await localHeads(project);
  const base = project.baseBranch;
  const baseHead = heads.get(base);
  if (!baseHead)
    throw Error('The selected integration base is missing. Choose its local branch in the project header.');
  const productionHead = heads.get(policy.production);
  const steps = policy.order.map((branch) => ({ branch, head: heads.get(branch) }));
  const target = forgeTargets(project).find((f) => f.key === policy.forge);
  const remote = async (): Promise<ForgeObservation | undefined> => {
    if (!policy.forge) return;
    if (!target) return { gates: [], issue: 'The authorized GitLab project is no longer configured.' };
    try {
      return await forgeRead(
        target.target,
        base,
        steps.map((s) => ({ ...s, previous: links.find((l) => l.branch === s.branch) })),
        policy.environment,
        policy.production,
      );
    } catch (error) {
      return { gates: [], issue: error instanceof GitLabReadError ? error.message : 'Check GitLab read access in Connected tools.' };
    }
  };
  const forge = await remote();
  const local = await withPreview(project, baseHead, async (read) => {
    // A squash commit can be on the base without its source tip being an
    // ancestor. Never replay the source patch when the recorded result is present.
    const inputs = await pool(steps, 3, async (step) => {
      const gate = forge?.gates.find((g) => g.branch === step.branch);
      const result = gate?.mergedSha;
      if (
        result &&
        !forge?.issue &&
        !gate?.issue &&
        forge?.targetHead === baseHead &&
        gate?.state === 'merged' &&
        (await read(['merge-base', '--is-ancestor', result, baseHead])).code === 0
      )
        return { ...step, head: result, landedRevision: result };
      return { ...step, landedRevision: undefined };
    });
    const rehearsals = await rehearse(read, baseHead, inputs);
    const changes = new Map<string, MigrationDiff>();
    const data = await pool(inputs, 3, (s) =>
      s.head
        ? migrationDiff(read, baseHead, s.head)
        : Promise.resolve({ files: [], incomplete: 'Branch reference is missing.' }),
    );
    steps.forEach((s, i) => changes.set(s.branch, data[i]));
    const prod =
      productionHead && productionHead !== baseHead
        ? await migrationDiff(read, baseHead, productionHead)
        : undefined;
    const pending =
      productionHead && productionHead !== baseHead
        ? await migrationDiff(read, productionHead, baseHead)
        : undefined;
    const promotion = productionHead
      ? (await rehearse(read, productionHead, [{ branch: base, head: baseHead }]))[0]
      : undefined;
    const baseline = await baseRevisions(read, baseHead, changes, project.commonDir);
    const rows: LandingRow[] = [];
    const known = work?.comparison?.branch === base && work.comparison.head === baseHead ? work.merge.ready : [];
    for (const [index, step] of steps.entries()) {
      const b = project.branches.find((item) => item.name === step.branch);
      const landedRevision = inputs[index].landedRevision;
      const landed =
        !!landedRevision ||
        (!!step.head && (await read(['merge-base', '--is-ancestor', step.head, baseHead])).code === 0);
      const concerns = migrationConcerns(step.branch, policy.order, changes, prod);
      for (const file of data[index].files) {
        if (!file.parents) continue;
        const indexOnBase = baseline.get(file.root);
        if (
          indexOnBase &&
          !indexOnBase.complete &&
          !concerns.includes('The base migration index is incomplete. Verify revision history before landing.')
        )
          concerns.push('The base migration index is incomplete. Verify revision history before landing.');
        if (file.version && indexOnBase?.ids.has(file.version)) {
          if (indexOnBase.ids.get(file.version) !== file.path)
            concerns.push(
              'Revision ' +
                file.version +
                ' already exists on ' +
                base +
                ' at ' +
                indexOnBase.ids.get(file.version) +
                '.',
            );
          continue;
        }
        for (const parent of file.parents) {
          const siblings = indexOnBase?.children.get(parent);
          if (siblings?.length)
            concerns.push(
              'Revision ' +
                parent +
                ' already has a child on ' +
                base +
                ' (' +
                siblings.join(', ') +
                '). Review the resulting migration heads.',
            );
          if (indexOnBase?.ids.has(parent)) continue;
          const supplied = [...changes.values()].some((diff) =>
            diff.files.some((m) => m.root === file.root && m.version === parent),
          );
          if (!supplied)
            concerns.push(
              (indexOnBase?.complete ? 'Missing migration parent ' : 'Unverified migration parent ') +
                parent +
                ' for ' +
                file.path +
                '.',
            );
        }
      }
      if (b?.dirty) concerns.push('Uncommitted work is outside this rehearsal.');
      const after = step.head && b?.head === step.head
        ? known.find((r) => r.branch === step.branch)?.after ?? [] : [];
      for (const dep of after) {
          const earlier = policy.order.indexOf(dep);
          if (earlier < 0 || earlier > index) concerns.push('Review the merge-order dependency on ' + dep + '.');
        }
      const threads = sessions
        .filter((s) => s.projectId === project.id && s.branch === step.branch && !s.closed && s.kind === 'main')
        .map((s) => {
          const phase = freshStatus(s.status, Date.now()) ? s.status?.status : 'unknown';
          const freshUntil =
            s.status && s.status.seenAt + (s.status.scanMs || STATUS_LIMITS.scanMs) * STATUS_LIMITS.missedScans;
          return {
            id: s.id,
            tool: s.tool,
            name: s.title,
            status: statusWord(s.status, Date.now()),
            phase,
            working: phase === 'working',
            freshUntil,
          };
        })
        .sort((a, b) => a.id.localeCompare(b.id));
      rows.push({
        ...step,
        landedRevision,
        landed,
        rehearsal: rehearsals[index],
        migrations: data[index],
        concerns,
        after,
        threads,
      });
    }
    const ordering = await inspectOrder(read, project.commonDir, baseHead, rows, forge);
    return { rows, ordering, productionDrift: prod, pendingPromotion: pending, promotion };
  });
  const current = await localHeads(project);
  for (const name of [base, policy.production, ...policy.order])
    if (heads.get(name) !== current.get(name))
      throw Error('A branch moved during the check. Refresh to inspect its new revision.');
  const pending = local.rows.filter((r) => !completed(r, forge, !!policy.waitForCI));
  const row = pending[0];
  const gate = forge?.gates.find((g) => g.branch === row?.branch);
  let nextUntil: number | undefined;
  let next =
    'All selected commits are on ' + base + '.' + (policy.production ? ' Review production promotion.' : '');
  if (!steps.length) next = 'Select branches to plan a landing.';
  else if (policy.production && !productionHead) next = 'Restore or replace the missing production branch.';
  else if (forge?.issue) next = forge.issue;
  else if (forge && forge.targetHead !== baseHead)
    next = 'Update the local ' + base + ' to match the GitLab target, then choose Check now.';
  else if (!row && policy.production) {
    if (forge && (forge.issue || forge.targetHead !== baseHead || forge.productionHead !== productionHead))
      next = 'Verify the local integration and production revisions against GitLab before promotion.';
    else if (local.promotion?.state === 'conflict')
      next = 'Resolve the conflict between ' + base + ' and ' + policy.production + ' before promotion.';
    else if (
      local.promotion?.state === 'included' &&
      forge?.deployment?.sha === productionHead &&
      forge?.deployment?.state === 'success'
    )
      next = 'GitLab recorded a successful deployment of the production branch revision.';
    else if (local.promotion?.state === 'included')
      next = 'The base is included in production. Verify its deployment and migration jobs.';
  } else if (row) {
    if (forge && (gate?.state === 'merged' || gate?.state === 'closed' || row.landed))
      next = nextForRequest(row, forge, gate);
    else if (!row.head) next = 'Restore or remove ' + row.branch + '.';
    else if (row.rehearsal.state === 'conflict')
      next = 'Resolve the conflict on ' + row.branch + ' in an integration checkout.';
    else if (row.rehearsal.state === 'unknown')
      next = 'Refresh the incomplete Git rehearsal for ' + row.branch + '.';
    else if (local.ordering.issue) next = local.ordering.issue;
    else if (local.ordering.proposal && local.ordering.proposal.order[local.rows.indexOf(row)] !== row.branch)
      next = 'Review the suggested order. ' + local.ordering.proposal.reason;
    else if (row.concerns.length) next = row.branch + ' · ' + row.concerns[0];
    else if (row.threads.some((t) => t.phase === 'needs-you' || t.working)) {
      const waiting = row.threads.filter((t) => t.phase === 'needs-you');
      const relevant = waiting.length ? waiting : row.threads.filter((t) => t.working);
      nextUntil = Math.max(...relevant.map((t) => t.freshUntil ?? 0));
      next = waiting.length
        ? 'Open the waiting thread on ' + row.branch + ' and review its question.'
        : 'Confirm the active work on ' + row.branch + ' is finished before landing.';
    } else if (forge) next = nextForRequest(row, forge, gate);
    else next = 'Test ' + row.branch + ' with ' + base + ' in a separate checkout before merging.';
  }
  const facts: Record<string, string> = Object.create(null);
  if (!work || work.comparison?.branch !== base || work.comparison.head !== baseHead)
    facts['Dependency suggestions'] = 'Unavailable';
  if (local.ordering.issue) facts['Order to review'] = local.ordering.issue;
  if (local.ordering.proposal) facts['Suggested order'] = JSON.stringify(local.ordering.proposal);
  if (local.ordering.conflicts.length) facts['Pair conflicts'] = JSON.stringify(local.ordering.conflicts);
  if (local.ordering.unchecked) facts['Unchecked pairs'] = String(local.ordering.unchecked);
  facts['Goal'] = policy.goal;
  facts['Order'] = policy.order.join(' → ');
  facts['Integration base'] = base + ' ' + baseHead;
  if (policy.production) facts['Production branch'] = policy.production + ' ' + (productionHead ?? 'missing');
  facts['GitLab project'] = policy.forge;
  if (forge) facts['After merge'] = policy.waitForCI ? 'Wait for base CI' : 'Confirm the merge';
  if (forge?.projectId) facts['Project ID'] = String(forge.projectId);
  facts['Environment'] = policy.environment;
  if (forge) facts['GitLab target'] = forge.targetHead ?? forge.issue ?? 'unavailable';
  if (forge && policy.production)
    facts['GitLab production'] = forge.productionHead ?? forge.productionIssue ?? 'unverified';
  if (forge)
    facts['GitLab train'] =
      forge.queue?.map((i) => '!' + i).join(' → ') || forge.queueIssue || 'No active entries';
  if (policy.environment)
    facts['Deployment'] = forge?.deployment
      ? [forge.deployment.id, forge.deployment.state, forge.deployment.sha].join(' ')
      : 'unverified';
  for (const r of local.rows) {
    if (r.rehearsal.tree) facts['Combined tree through ' + r.branch] = r.rehearsal.tree;
    const g = forge?.gates.find((g) => g.branch === r.branch);
    if (r.threads.length)
      facts['Threads on ' + r.branch] = r.threads
        .map((t) => t.tool + ' · ' + t.name + ' · ' + (t.phase ?? 'unknown'))
        .join('\n');
    facts['Branch ' + r.branch] = [
      r.head ?? 'missing',
      r.rehearsal.state,
      ...r.concerns,
      g?.request,
      g?.state,
      g?.draft ? 'draft' : '',
      g?.head,
      g?.mergedSha,
      r.landedRevision,
      g?.basePipeline?.id,
      g?.basePipeline?.state,
      g?.source,
      g?.mergeStatus,
      g?.train?.id,
      g?.train?.state,
      g?.train?.sha,
      g?.issue,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return {
    at: startedAt,
    nextUntil,
    base,
    baseHead,
    production: policy.production,
    productionHead,
    ...local,
    forge,
    next,
    focusBranch: row?.branch,
    facts,
    key: hash(facts),
  };
}
