// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LoopPolicy } from '../loops/preview';
import { readCombinedCI, resolutionSources } from '../record/resolution';
import type { Snapshot } from '../types';
import { git } from '../util';
import { BranchRevisionChanged, type ConflictPair } from '../record/conflict-review';
import { ReviewValidationError, type ReviewContext } from '../record/merge-review';
import {
  digest,
  inspect,
  ChangedInputs,
  type Eligibility,
  type Inspection,
  type WatchCache,
} from './eligibility';
import {
  assess,
  challenge,
  decision,
  parsePlan,
  testFile,
  type Challenge,
  type Consult,
  type IntegrationPlan,
  type TestReceipt,
} from './decision';
import {
  destinations,
  publicationKey,
  publishDraft,
  tested,
  type Publication,
  type DraftCommand,
  type PublishAction,
} from './publication';
import { automaticLimit, checked, construct, intact, type Candidate } from './candidate';
import { checkAssignments, verifyTests, type Runner } from './checks';

export type Stage =
  | 'watching'
  | 'reviewing'
  | 'combining'
  | 'testing'
  | 'challenging'
  | 'decision'
  | 'recommended'
  | 'prepared'
  | 'verified'
  | 'stale'
  | 'stopped'
  | 'failed';
export type WatchPermission = 'pinned' | 'follow' | 'prepare' | 'integrate';
type Rule = { initial: ConflictPair; owners: string; testBlobs: string[] };
const ownerKey = (gate: Eligibility) =>
  digest(
    [gate.owners.left, gate.owners.right].map((owners) =>
      owners.map((o) => JSON.stringify([o.tool, o.id])).sort(),
    ),
  );
const waitingForCommit =
  'Waiting for a new commit on either branch. Both branches need passing completion reports.';
export interface Attempt {
  id: string;
  pair: ConflictPair;
  plan: IntegrationPlan;
  base: string;
  baseHead: string;
  guard: string;
  stage: Stage;
  note: string;
  started: number;
  updated: number;
  expires: number;
  watch?: WatchPermission;
  continuous?: boolean;
  checkedAt?: number;
  scope?: string;
  rule?: Rule;
  comparison?: Pick<ReviewContext, 'git' | 'conflictCount' | 'checkedAt'>;
  ci?: Awaited<ReturnType<typeof readCombinedCI>>;
  receipts: TestReceipt[];
  candidate?: Candidate;
  publication?: Publication;
  challenge?: Challenge;
  summary?: {
    left: string;
    right: string;
    reason: string;
    checks: string[];
    files: { path: string; reason: string }[];
  };
}
export interface Preview {
  facts: ReviewContext;
  gate: Eligibility;
  manual?: string;
  suggestions: { left: string[]; right: string[] };
}
export interface Request {
  project: string;
  action: 'list' | 'inspect' | 'start' | 'stop' | 'recheck' | 'ci' | PublishAction | 'preview-draft';
  intent?: 'publish' | 'close-draft';
  approval?: string;
  remote?: string;
  source?: string;
  pair?: ConflictPair;
  plan?: IntegrationPlan;
  watch?: WatchPermission;
  continuous?: boolean;
  guard?: string;
  id?: string;
}
export interface DeskView {
  items: Attempt[];
  remotes: string[];
  sources: ReturnType<typeof resolutionSources>;
  preview?: Preview;
  approval?: { id: string; destination: Publication['destination']; intent: 'publish' | 'close-draft' };
}
type Inputs = {
  snapshot: () => Promise<Snapshot>;
  policy: (project: string) => LoopPolicy;
  ask: Consult;
  runner?: Runner;
  draftCommand?: DraftCommand;
  changed?: (project: string, message?: string) => void;
};
const readOnlyWatch = (row: Attempt) =>
  row.stage === 'watching' &&
  row.continuous === true &&
  row.plan.mode === 'observe' &&
  !row.rule &&
  (row.watch === 'follow' || row.watch === 'pinned') &&
  !!row.scope;
export const watchInterval = 3 * 60_000;
const running = (a: Attempt) => ['reviewing', 'combining', 'testing', 'challenging'].includes(a.stage);
const active = (a: Attempt) => running(a) || a.stage === 'watching';
const watchNote = (gate: Eligibility) =>
  gate.blockers[0] ??
  (gate.needsConfirmation.length
    ? 'Check the completion evidence for both goals.'
    : 'Ready for you to review the goals and select tests.');
const stale = 'The inputs changed. Review the latest revisions before starting again.';
const comparison = ({ git, conflictCount, checkedAt }: ReviewContext) => ({ git, conflictCount, checkedAt });
const prepareNote = 'Waiting for the next project scan to confirm both commits and prepare one local branch.';
const preparedNote =
  'Local branch prepared. Inspect the changes and run tests before merging. No tests or CI ran.';
const permissionScope = (project: Snapshot['projects'][number], revision: LoopPolicy['revision']) =>
  digest([project.id, project.commonDir, project.root, project.baseBranch, revision]);

export class IntegrationDesk {
  private items: Attempt[] = [];
  private controllers = new Map<string, AbortController>();
  private publishing = new Set<string>();
  private approvals = new Map<string, { key: string; nonce: string; expires: number }>();
  private checking = new Set<string>();
  private watchCache = new Map<string, WatchCache>();
  private pendingScan = false;
  private scanning?: Promise<void>;
  private readonly file: string;
  private readonly parent: string;
  private closed = false;
  private unavailable = false;
  constructor(
    private root: string,
    private inputs: Inputs,
  ) {
    this.file = path.join(root, 'history.json');
    this.parent = path.join(root, 'checkouts');
    if (existsSync(this.file)) {
      try {
        const records = JSON.parse(readFileSync(this.file, 'utf8'));
        if (!Array.isArray(records)) throw Error();
        this.items = records;
        let interrupted = false;
        for (const row of this.items) {
          if (!active(row) && !['verified', 'recommended', 'prepared'].includes(row.stage)) continue;
          if (readOnlyWatch(row)) {
            this.watchCache.set(row.id, {});
            continue;
          }
          interrupted = true;
          row.stage = active(row) ? 'stopped' : 'stale';
          row.note = 'Nethos restarted. Review the inputs before continuing.';
          row.updated = Date.now();
          delete row.ci;
        }
        if (interrupted) this.save();
      } catch {
        this.unavailable = true;
      }
    }
  }
  private save() {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const file = this.file + '.' + randomUUID();
    writeFileSync(file, JSON.stringify(this.items), { flag: 'wx', mode: 0o600 });
    renameSync(file, this.file);
  }
  private set(row: Attempt, stage: Stage, note: string, message?: string) {
    if (stage !== 'watching') this.watchCache.delete(row.id);
    Object.assign(row, { stage, note, updated: Date.now() });
    this.save();
    const attention = row.rule && (stage === 'decision' || stage === 'failed' || stage === 'stale');
    this.inputs.changed?.(
      row.pair.project,
      message ?? (attention ? 'Local integration needs review.' : undefined),
    );
  }
  private async read(pair: ConflictPair) {
    return inspect(await this.inputs.snapshot(), pair, this.inputs.policy(pair.project));
  }
  private async current(row: Attempt, signal: AbortSignal) {
    signal.throwIfAborted();
    const result = await this.read(row.pair);
    signal.throwIfAborted();
    if (this.closed || Date.now() >= row.expires || result.gate.blockers.length || result.gate.guard !== row.guard)
      throw new ChangedInputs(stale);
    return result;
  }
  /** A progress read must never start work or expire another integration. */
  recordedAttempts(project: string): readonly Attempt[] {
    return this.unavailable || this.closed ? [] : this.items.filter(a => a.pair.project === project);
  }

  async request(req: Request): Promise<DeskView> {
    if (this.unavailable || this.closed)
      throw Error('Integration history is unavailable. No new actions have been started.');
    const project = (await this.inputs.snapshot()).projects.find((p) => p.id === req.project);
    if (!project) throw Error('Select a current project.');
    const remotes = [...new Set(destinations(project).map((t) => t.remote))];
    const sources = () => resolutionSources(project).filter((s) => remotes.includes(s.remote));
    const items = () => this.items.filter((a) => a.pair.project === req.project);
    const row = items().find((a) => a.id === req.id);
    if (
      req.action === 'preview-draft' ||
      req.action === 'publish' ||
      req.action === 'close-draft' ||
      req.action === 'refresh-draft'
    ) {
      if (!row?.candidate || this.publishing.has(row.id))
        throw Error('Select a candidate and wait for any current request.');
      const action = req.action === 'preview-draft' ? req.intent : req.action;
      const target = destinations(project).find((d) => d.remote === req.remote);
      if (!target || !action || !['publish', 'close-draft', 'refresh-draft'].includes(action))
        throw Error('Select the GitHub or GitLab destination.');
      const key = publicationKey(row, target, action);
      const check = async () => {
        if (this.closed) throw Error('Reopen Nethos and review the candidate.');
        if (action !== 'publish') return;
        if (this.checking.has(row.id)) throw Error('Wait for the current check, then preview again.');
        await this.recheck(row);
        if (this.closed || !tested(row) || this.checking.has(row.id) || row.publication?.number)
          throw Error('Recheck both inputs and all four test results before publishing.');
      };
      this.publishing.add(row.id);
      try {
        if (req.action === 'preview-draft' && (action === 'publish' || action === 'close-draft')) {
          await check();
          if (
            action === 'close-draft' &&
            (row.publication?.state !== 'draft' || row.publication.destination.remote !== target.remote)
          )
            throw Error('Refresh the current draft before closing.');
          const nonce = randomUUID();
          this.approvals.set(row.id, { nonce, key, expires: Date.now() + 120000 });
          return { items: items(), remotes, sources: sources(), approval: { id: nonce, destination: target, intent: action } };
        }
        if (action !== 'refresh-draft') {
          const approval = this.approvals.get(row.id);
          this.approvals.delete(row.id);
          if (
            !approval ||
            approval.expires <= Date.now() ||
            approval.key !== key ||
            approval.nonce !== req.approval
          )
            throw Error('Preview the exact request and confirm it again.');
        }
        await check();
        await publishDraft(
          row,
          project,
          action,
          target,
          check,
          (publication) => {
            row.publication = publication;
            this.save();
            this.inputs.changed?.(project.id);
          },
          this.inputs.draftCommand,
        );
      } finally {
        this.publishing.delete(row.id);
      }
    } else if (req.action === 'stop' && row && active(row))
      this.stop(row, 'Stopped by you. No further steps will run.');
    else if (req.action === 'recheck' && row && !active(row)) await this.recheck(row);
    else if (
      req.action === 'ci' &&
      row?.stage === 'verified' &&
      row.candidate &&
      req.remote &&
      remotes.includes(req.remote)
    ) {
      const check = async () => {
        await this.recheck(row);
        if (row.stage !== 'verified' || this.checking.has(row.id))
          throw Error('Recheck the exact inputs before reading CI.');
      };
      await check();
      const ci = await readCombinedCI(project, req.remote, row.candidate.sha, req.source ?? '', row.candidate.branch);
      await check();
      if (!sources().some((s) => s.key === ci.source)) throw Error('The CI source changed. Refresh and check again.');
      row.ci = ci;
      this.save();
      this.inputs.changed?.(project.id);
    } else if (req.action === 'inspect' || req.action === 'start') {
      const p = req.pair;
      if (!p?.left || !p.right || p.project !== req.project)
        throw Error('Choose two branches in this project.');
      const pair: ConflictPair = {
        project: req.project,
        left: { branch: p.left.branch, head: p.left.head },
        right: { branch: p.right.branch, head: p.right.head },
        mergeFirst: p.mergeFirst,
      };
      const input = await this.read(pair);
      const { gate, facts } = input;
      if (req.action === 'inspect') {
        const files = (side: 'left' | 'right') =>
          facts.sources.flatMap((s) =>
            s.side === side && s.kind === 'patch' && s.path && testFile(s.path) && /^\+[^+]/m.test(s.text)
              ? [s.path]
              : [],
          );
        return {
          items: items(),
          remotes,
          sources: sources(),
          preview: {
            gate,
            facts,
            manual: automaticLimit(input),
            suggestions: { left: files('left'), right: files('right') },
          },
        };
      }
      if (!req.guard || req.guard !== gate.guard || this.closed) throw Error(stale);
      const plan = parsePlan(req.plan);
      const permission = req.watch ?? 'pinned';
      const deferred = permission === 'integrate' && plan.mode === 'auto';
      const watch = plan.mode === 'observe' || deferred;
      if (
        req.watch !== undefined &&
        !deferred &&
        (plan.mode !== 'observe' || !['pinned', 'follow', 'prepare'].includes(req.watch))
      )
        throw Error('Choose a valid watch permission.');
      if (permission === 'prepare') {
        if (facts.git !== 'clean' || facts.conflictCount || facts.files.length)
          throw Error('Only a clean Git comparison can prepare a branch in the background.');
        if (gate.blockers.length) throw Error(gate.blockers[0]);
        if (gate.needsConfirmation.length && !plan.confirmed)
          throw Error('Confirm that both objectives are complete at these exact commits.');
      }
      let rule: Rule | undefined;
      if (plan.mode === 'auto') {
        const limit = automaticLimit(input);
        if (limit) throw Error(limit);
        const testBlobs = await checkAssignments(input, plan);
        if (deferred) {
          // A manual confirmation belongs to exact commits and cannot authorize future work.
          plan.confirmed = false;
          rule = { initial: pair, owners: ownerKey(gate), testBlobs };
        }
      }
      if (this.closed || items().some(active) || this.controllers.has(req.project))
        throw Error('Finish or stop the current integration first.');
      if (plan.mode !== 'observe' && gate.blockers.length) throw Error(gate.blockers[0]);
      if (plan.mode === 'auto' && !deferred && gate.needsConfirmation.length && !plan.confirmed)
        throw Error('Confirm that both objectives are complete at these exact commits.');
      const continuous = req.continuous === true;
      if (continuous && (plan.mode !== 'observe' || !['follow', 'pinned'].includes(permission)))
        throw Error('Only a read-only watch can continue until stopped.');
      const now = Date.now();
      const attempt: Attempt = {
        id: randomUUID(),
        pair,
        plan,
        guard: gate.guard,
        base: gate.base,
        baseHead: gate.baseHead,
        started: now,
        updated: now,
        expires: continuous ? Number.MAX_SAFE_INTEGER : now + (watch ? 3600000 : 600000),
        ...(continuous && { continuous, checkedAt: now }),
        stage: watch ? 'watching' : 'reviewing',
        note: deferred
          ? waitingForCommit
          : permission === 'prepare'
            ? prepareNote
            : watch
              ? watchNote(gate)
              : 'Checking both goals against the original threads.',
        comparison: comparison(facts),
        ...(watch && {
          watch: permission,
          rule,
          scope: permissionScope(input.project, this.inputs.policy(req.project).revision),
        }),
        receipts: [],
      };
      // Retain every checkout reference. Bound older attempts without workspaces.
      let remaining = 19;
      this.items = [
        attempt,
        ...this.items.filter((a) => a.pair.project !== req.project || a.candidate || remaining-- > 0),
      ];
      try {
        this.save();
      } catch {
        this.items.shift();
        throw Error('Cannot save this run. Check storage first.');
      }
      this.inputs.changed?.(req.project);
      if (!watch) this.start(attempt, input);
      else if (permission !== 'prepare') this.watchCache.set(attempt.id, {});
    } else if (req.action !== 'list') throw Error('Reopen this integration.');
    for (const item of items())
      if (active(item) && item.expires <= Date.now())
        this.stop(item, 'Time limit reached. Review the inputs to continue.');
    return { items: items(), remotes, sources: sources() };
  }
  private stop(row: Attempt, note: string) {
    this.controllers.get(row.pair.project)?.abort();
    this.set(
      row,
      'stopped',
      note,
      row.stage === 'watching' && row.expires <= Date.now()
        ? 'Permission expired. No further actions will run.'
        : undefined,
    );
  }
  private start(row: Attempt, input: Inspection) {
    const id = row.pair.project,
      controller = new AbortController();
    this.controllers.set(id, controller);
    const timer = setTimeout(() => {
      if (running(row)) {
        try {
          this.stop(row, 'Time limit reached. Review the inputs to continue.');
        } catch {
          this.unavailable = true;
        }
      }
    }, row.expires - Date.now());
    timer.unref();
    void this.execute(row, input, controller.signal)
      .catch((error) => {
        if (controller.signal.aborted || !running(row)) return;
        if (error instanceof ChangedInputs || error instanceof BranchRevisionChanged)
          this.set(row, 'stale', stale);
        else if (error instanceof ReviewValidationError)
          this.set(row, 'decision', error.message + ' Inspect the evidence before retrying.');
        else if (row.stage === 'reviewing' || row.stage === 'challenging')
          this.set(
            row,
            'failed',
            'The reviewer did not return a verifiable assessment. Check provider availability and the evidence.',
          );
        else
          this.set(
            row,
            'decision',
            error instanceof Error && !('code' in error)
              ? error.message
              : 'Check the selected files and isolated runtime. Manual review is required.',
          );
      })
      .catch(() => {
        this.unavailable = true;
      })
      .finally(() => {
        clearTimeout(timer);
        this.controllers.delete(id);
      });
  }
  private async execute(row: Attempt, input: Inspection, signal: AbortSignal) {
    const { ask, runner } = this.inputs,
      { plan } = row;
    const refresh = async () => {
      await this.current(row, signal);
    };
    if (plan.mode === 'observe') {
      // A one-use grant cannot fall through to a provider, a conflict resolver or a test runner.
      if (row.watch !== 'prepare') throw new ChangedInputs(stale);
      const fresh = await this.current(row, signal);
      if (
        fresh.facts.git !== 'clean' ||
        fresh.facts.conflictCount ||
        fresh.facts.files.length ||
        fresh.gate.blockers.length ||
        (fresh.gate.needsConfirmation.length && !plan.confirmed)
      )
        throw new ChangedInputs(stale);
      const { candidate } = await construct(fresh, this.parent, row.id, signal);
      row.candidate = candidate;
      this.save();
      await refresh();
      return this.set(row, 'prepared', preparedNote, 'Local branch prepared. Review it before merging.');
    }
    // A background scan may have waited for evidence. Rebuild the packet
    // without the watch cache immediately before the first external call.
    if (row.rule) input = await this.current(row, signal);
    const advice = await assess(input, plan, ask, signal);
    await refresh();
    row.summary = {
      left: advice.left.text,
      right: advice.right.text,
      reason: advice.reasoning.text,
      checks: advice.checks,
      files: advice.files.map((f) => ({ path: f.path, reason: f.finding.text })),
    };
    const hold = decision(advice, input);
    if (hold) return this.set(row, 'decision', hold);
    if (plan.mode === 'recommend')
      return this.set(
        row,
        'recommended',
        'The reviewer sees a way to preserve both goals. No checkout or tests were started.',
      );
    this.set(row, 'combining', 'Building an isolated local branch with both commits.');
    const { candidate, diff } = await construct(input, this.parent, row.id, signal);
    row.candidate = candidate;
    this.save();
    await refresh();
    this.set(row, 'testing', 'Checking each regression on its source and the combined commit.');
    await verifyTests(
      input,
      this.parent,
      plan,
      candidate,
      signal,
      refresh,
      (r) => {
        row.receipts.push(r);
        this.save();
      },
      runner,
    );
    await refresh();
    this.set(row, 'challenging', 'A fresh review is looking for a counterexample to either goal.');
    const result = await challenge(input, plan, diff, row.receipts, ask, signal);
    await refresh();
    if (!(await intact(candidate))) throw new ChangedInputs(stale);
    signal.throwIfAborted();
    row.challenge = result;
    if (!result.pass) return this.set(row, 'decision', result.risk);
    // The test checkout remains a trial on any failure. Promote the same commit only.
    const branch = 'integration/nethos-' + row.id;
    await checked(candidate.path, 'branch', '-m', branch);
    candidate.branch = branch;
    await refresh();
    if (!(await intact(candidate))) throw new ChangedInputs(stale);
    signal.throwIfAborted();
    this.set(
      row,
      'verified',
      'Both regressions passed separately and together. Review the candidate and run CI before landing.',
      row.rule ? 'Local integration passed both regressions and independent review.' : undefined,
    );
  }
  private async onChange(row: Attempt, input: Inspection) {
    const { facts, gate, project } = input;
    const { pair } = facts;
    const rule = row.rule;
    if (!rule || row.plan.mode !== 'auto' || rule.owners !== ownerKey(gate)) throw new ChangedInputs(stale);
    const moved = pair.left.head !== row.pair.left.head || pair.right.head !== row.pair.right.head;
    const initial = pair.left.head === rule.initial.left.head && pair.right.head === rule.initial.right.head;
    if (initial && !moved) {
      const note = gate.blockers[0] ?? waitingForCommit;
      if (note !== row.note) this.set(row, 'watching', note);
      return;
    }
    if (moved) {
      for (const side of ['left', 'right'] as const) {
        if (row.pair[side].head === pair[side].head) continue;
        const result = await git(project.root, [
          '--no-replace-objects',
          'merge-base',
          '--is-ancestor',
          row.pair[side].head,
          pair[side].head,
        ]);
        if (result.code) throw new ChangedInputs(stale);
      }
      const blobs = await checkAssignments(input, row.plan);
      if (blobs.some((blob, i) => blob !== rule.testBlobs[i])) throw new ChangedInputs(stale);
    }
    if (row.stage !== 'watching' || this.closed) return;
    if (Date.now() >= row.expires) return this.stop(row, 'The rule expired before both branches were ready.');
    const changed = facts.git !== row.comparison?.git || facts.conflictCount !== row.comparison.conflictCount;
    row.pair = pair;
    row.comparison = comparison(facts);
    row.guard = gate.guard;
    const alert =
      changed && facts.git === 'conflict'
        ? 'Git found conflicts in ' + facts.conflictCount + (facts.conflictCount === 1 ? ' file.' : ' files.')
        : undefined;
    const hold =
      gate.blockers[0] ||
      (gate.needsConfirmation.length
        ? 'Waiting for passing completion reports on ' +
          gate.needsConfirmation.map((s) => pair[s].branch).join(' and ') +
          '.'
        : undefined);
    if (hold) {
      if (moved || changed || hold !== row.note) this.set(row, 'watching', hold, alert);
      return;
    }
    const manual = automaticLimit(input);
    if (manual) return this.set(row, 'decision', manual, 'The changed branches need manual review.');
    // Consume the rule before any provider, checkout or test work. Neither a
    // duplicate update nor a restart can resubmit a stopped or failed attempt.
    row.expires = Math.min(row.expires, Date.now() + 600000);
    this.set(
      row,
      'reviewing',
      'Checking the new commits against both goals.',
      alert ?? 'Reviewing new commits for local integration.',
    );
    this.start(row, input);
  }
  private async recheck(row: Attempt, background = false) {
    if (this.checking.has(row.id)) return;
    this.checking.add(row.id);
    const initial = row.stage;
    try {
      let pair = row.pair;
      const snap = await this.inputs.snapshot();
      if (row.stage !== initial || this.closed) return;
      // Historical results only need a snapshot check. Manual rechecks
      // and CI lookups always verify the exact pair afresh.
      if (background && initial !== 'watching' && row.expires <= Date.now()) {
        const project = snap.projects.find((p) => p.id === pair.project);
        if (
          !project ||
          project.baseBranch !== row.base ||
          project.branches.find((b) => b.name === row.base)?.head !== row.baseHead ||
          [pair.left, pair.right].some(
            (tip) => project.branches.find((b) => b.name === tip.branch)?.head !== tip.head,
          )
        )
          throw new ChangedInputs(stale);
        return;
      }
      if (initial === 'watching') {
        if (Date.now() >= row.expires)
          return this.stop(row, 'Watch expired. Select the current commits to resume.');
        // Tracking edits also emit "updated" with the existing snapshot. Only a scan
        // that started after consent can consume a one-time checkout permission.
        if ((row.watch === 'prepare' || row.rule) && !(snap.generatedAt > row.started)) return;
        const project = snap.projects.find((p) => p.id === row.pair.project);
        if (
          !project ||
          permissionScope(project, this.inputs.policy(project.id).revision) !== row.scope ||
          project.branches.find((b) => b.name === row.base)?.head !== row.baseHead
        )
          throw new ChangedInputs(stale);
        if (row.watch === 'follow' || row.watch === 'integrate') {
          const tip = (branch: string) => {
            const b = project.branches.find((b) => b.name === branch);
            if (!b?.head || b.detached || b.isBase || b.state === 'closed' || b.state === 'merged')
              throw new ChangedInputs(stale);
            return { branch, head: b.head };
          };
          pair = { ...pair, left: tip(pair.left.branch), right: tip(pair.right.branch) };
        }
      }
      const input = await inspect(snap, pair, this.inputs.policy(pair.project), this.watchCache.get(row.id));
      const { gate, facts } = input;
      if (row.stage !== initial || this.closed) return;
      // Historical results only need a snapshot check. Manual rechecks
      // and CI lookups always verify the exact pair afresh.
      if (background && initial !== 'watching' && row.expires <= Date.now()) {
        const project = snap.projects.find((p) => p.id === pair.project);
        if (
          !project ||
          project.baseBranch !== row.base ||
          project.branches.find((b) => b.name === row.base)?.head !== row.baseHead ||
          [pair.left, pair.right].some(
            (tip) => project.branches.find((b) => b.name === tip.branch)?.head !== tip.head,
          )
        )
          throw new ChangedInputs(stale);
        return;
      }
      if (initial === 'watching') {
        if (Date.now() >= row.expires)
          return this.stop(row, 'Watch expired. Select the current commits to resume.');
        if (
          gate.baseHead !== row.baseHead ||
          gate.base !== row.base ||
          permissionScope(input.project, this.inputs.policy(pair.project).revision) !== row.scope
        )
          throw new ChangedInputs(stale);
        if (row.watch === 'integrate') {
          row.checkedAt = Date.now();
          return await this.onChange(row, input);
        }
        if (row.watch === 'prepare') {
          if (gate.guard !== row.guard || gate.blockers.length || facts.git !== 'clean')
            throw new ChangedInputs(stale);
          row.comparison = comparison(facts);
          this.set(row, 'combining', 'Preparing one isolated local branch. No tests or model calls.');
          this.start(row, input);
          return;
        }
        const changed =
          facts.git !== row.comparison?.git || facts.conflictCount !== row.comparison.conflictCount;
        const moved = pair.left.head !== row.pair.left.head || pair.right.head !== row.pair.right.head;
        row.pair = pair;
        row.comparison = comparison(facts);
        row.guard = gate.guard;
        row.checkedAt = Date.now();
        const note = watchNote(gate);
        if (changed || moved || note !== row.note) {
          const message = changed
            ? facts.git === 'conflict'
              ? 'Git found conflicts on your watched branches.'
              : facts.git === 'clean'
                ? 'Git found no conflicts on your watched branches.'
                : 'Git comparison unavailable.'
            : note !== row.note
              ? gate.blockers.length
                ? 'Readiness changed. ' + note
                : 'Your watched branches are ready for review.'
              : moved
                ? 'New commits checked. ' + note
                : undefined;
          this.set(row, 'watching', note, message);
        }
        return;
      }
      if (gate.guard !== row.guard || gate.blockers.length) throw new ChangedInputs(stale);
      if (row.candidate) {
        const dir = realpathSync(row.candidate.path);
        if (path.dirname(dir) !== realpathSync(this.parent) || !(await intact(row.candidate)))
          throw new ChangedInputs(stale);
        if (row.stage === initial && !this.closed && initial === 'stale' && row.watch === 'prepare')
          return this.set(row, 'prepared', preparedNote);
      }
      if (
        row.stage === initial &&
        !this.closed &&
        initial === 'stale' &&
        row.challenge?.pass &&
        row.candidate?.branch === 'integration/nethos-' + row.id &&
        row.receipts.length === 4 &&
        row.receipts.every((r) => r.passed)
      )
        this.set(row, 'verified', 'Exact inputs rechecked. Local results only. CI still required.');
    } catch {
      if (row.stage === initial && !this.closed) {
        delete row.ci;
        this.set(
          row,
          'stale',
          stale,
          initial === 'watching' ? 'Branch watch stopped. Recheck the inputs.' : undefined,
        );
      }
    } finally {
      this.checking.delete(row.id);
    }
  }
  private refreshing = false;
  private scanDelayed = false;
  async heartbeat(refresh: () => Promise<unknown>, now = Date.now()) {
    if (this.closed || this.unavailable || this.refreshing) return;
    const due = this.items.filter(
      (row) =>
        row.stage === 'watching' &&
        (now >= row.expires ||
          now - (row.checkedAt ?? row.comparison?.checkedAt ?? row.started) >= watchInterval),
    );
    if (!due.length) return;
    this.refreshing = true;
    try {
      for (const row of due)
        if (row.expires <= now) this.stop(row, 'Permission expired. Review current commits to run again.');
      if (!due.some((row) => row.stage === 'watching')) return;
      // Refresh emits updated, which runs tick with the new snapshot. Join it if already running.
      await refresh();
      await (this.scanning ?? this.tick());
      this.scanDelayed = false;
    } catch {
      if (!this.scanDelayed && !this.closed)
        for (const row of due)
          if (row.stage === 'watching')
            this.inputs.changed?.(row.pair.project, 'Watch delayed. The local scan failed and will retry.');
      this.scanDelayed = true;
    } finally {
      this.refreshing = false;
    }
  }
  tick() {
    // Coalesce concurrent updates but never lose a newer scan arriving
    // while Git is still checking the previous pair.
    this.pendingScan = true;
    if (!this.scanning) {
      this.scanning = (async () => {
        try {
          while (this.pendingScan && !this.closed && !this.unavailable) {
            this.pendingScan = false;
            await this.checkLatest().catch(() => {
              this.unavailable = true;
            });
          }
        } finally {
          this.scanning = undefined;
        }
      })();
    }
    return this.scanning;
  }
  private async checkLatest() {
    const seen = new Set<string>();
    const pending: Promise<void>[] = [];
    for (const row of this.items) {
      if (seen.has(row.pair.project)) continue;
      seen.add(row.pair.project);
      if (row.stage === 'watching' || ['verified', 'recommended', 'prepared'].includes(row.stage))
        pending.push(this.recheck(row, true));
    }
    await Promise.all(pending);
  }
  close() {
    this.closed = true;
    this.watchCache.clear();
    for (const controller of this.controllers.values()) controller.abort();
  }
}
