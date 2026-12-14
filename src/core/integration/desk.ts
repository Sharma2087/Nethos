// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { LoopPolicy } from '../loops/preview';
import { readCombinedCI, resolutionRemotes } from '../record/resolution';
import type { Snapshot } from '../types';
import { BranchRevisionChanged, type ConflictPair } from '../record/conflict-review';
import { ReviewValidationError, type ReviewContext } from '../record/merge-review';
import { digest, inspect, ChangedInputs, type Eligibility, type Inspection } from './eligibility';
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
import { automaticLimit, construct, intact, type Candidate } from './candidate';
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
export type WatchPermission = 'pinned' | 'follow' | 'prepare';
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
  scope?: string;
  comparison?: Pick<ReviewContext, 'git' | 'conflictCount' | 'checkedAt'>;
  ci?: Awaited<ReturnType<typeof readCombinedCI>>;
  receipts: TestReceipt[];
  candidate?: Candidate;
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
  action: 'list' | 'inspect' | 'start' | 'stop' | 'recheck' | 'ci';
  remote?: string;
  pair?: ConflictPair;
  plan?: IntegrationPlan;
  watch?: WatchPermission;
  guard?: string;
  id?: string;
}
export interface DeskView {
  items: Attempt[];
  remotes: string[];
  preview?: Preview;
}
type Inputs = {
  snapshot: () => Promise<Snapshot>;
  policy: (project: string) => LoopPolicy;
  ask: Consult;
  runner?: Runner;
  changed?: (project: string, message?: string) => void;
};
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
const preparedNote = 'Local branch prepared. Inspect the changes and run tests before merging. No tests or CI ran.';
const permissionScope = (project: Snapshot['projects'][number], revision: LoopPolicy['revision']) =>
  digest([project.id, project.commonDir, project.root, project.baseBranch, revision]);

export class IntegrationDesk {
  private items: Attempt[] = [];
  private controllers = new Map<string, AbortController>();
  private checking = new Set<string>();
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
    Object.assign(row, { stage, note, updated: Date.now() });
    this.save();
    this.inputs.changed?.(row.pair.project, message);
  }
  private async read(pair: ConflictPair) {
    return inspect(await this.inputs.snapshot(), pair, this.inputs.policy(pair.project));
  }
  private async current(row: Attempt, signal: AbortSignal) {
    signal.throwIfAborted();
    const result = await this.read(row.pair);
    signal.throwIfAborted();
    if (this.closed || Date.now() >= row.expires || result.gate.guard !== row.guard) throw new ChangedInputs(stale);
    return result;
  }
  async request(req: Request): Promise<DeskView> {
    if (this.unavailable || this.closed)
      throw Error('Integration history is unavailable. No new actions have been started.');
    const project = (await this.inputs.snapshot()).projects.find((p) => p.id === req.project);
    if (!project) throw Error('Select a current project.');
    const remotes = resolutionRemotes(project).map((r) => r.target.remote);
    const items = () => this.items.filter((a) => a.pair.project === req.project);
    const row = items().find((a) => a.id === req.id);
    if (req.action === 'stop' && row && active(row)) this.stop(row, 'Stopped by you. No further steps will run.');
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
      const ci = await readCombinedCI(project, req.remote, row.candidate.sha);
      await check();
      row.ci = ci;
      this.save();
    } else if (req.action === 'inspect' || req.action === 'start') {
      const p = req.pair;
      if (!p?.left || !p.right || p.project !== req.project) throw Error('Choose two branches in this project.');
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
      const watch = plan.mode === 'observe';
      const permission = req.watch ?? 'pinned';
      if (req.watch !== undefined && (!watch || !['pinned', 'follow', 'prepare'].includes(req.watch)))
        throw Error('Choose a valid watch permission.');
      if (permission === 'prepare') {
        if (facts.git !== 'clean' || facts.conflictCount || facts.files.length)
          throw Error('Only a clean Git comparison can prepare a branch in the background.');
        if (gate.blockers.length) throw Error(gate.blockers[0]);
        if (gate.needsConfirmation.length && !plan.confirmed)
          throw Error('Confirm that both objectives are complete at these exact commits.');
      }
      if (plan.mode === 'auto') {
        const limit = automaticLimit(input);
        if (limit) throw Error(limit);
        await checkAssignments(input, plan);
      }
      if (this.closed || items().some(active) || this.controllers.has(req.project))
        throw Error('Finish or stop the current integration first.');
      if (plan.mode !== 'observe' && gate.blockers.length) throw Error(gate.blockers[0]);
      if (plan.mode === 'auto' && gate.needsConfirmation.length && !plan.confirmed)
        throw Error('Confirm that both objectives are complete at these exact commits.');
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
        expires: now + (watch ? 3600000 : 600000),
        stage: watch ? 'watching' : 'reviewing',
        note: permission === 'prepare' ? prepareNote : watch ? watchNote(gate) : 'Checking both goals against the original threads.',
        ...(watch && {
          watch: permission,
          comparison: comparison(facts),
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
    } else if (req.action !== 'list') throw Error('Reopen this integration.');
    for (const item of items())
      if (active(item) && item.expires <= Date.now())
        this.stop(item, 'Time limit reached. Review the inputs to continue.');
    return { items: items(), remotes };
  }
  private stop(row: Attempt, note: string) {
    this.controllers.get(row.pair.project)?.abort();
    this.set(row, 'stopped', note);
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
      if (fresh.facts.git !== 'clean' || fresh.facts.conflictCount || fresh.facts.files.length ||
          fresh.gate.blockers.length || (fresh.gate.needsConfirmation.length && !plan.confirmed))
        throw new ChangedInputs(stale);
      const { candidate } = await construct(fresh, this.parent, row.id, signal);
      row.candidate = candidate;
      this.save();
      await refresh();
      return this.set(row, 'prepared', preparedNote, 'Local branch prepared. Review it before merging.');
    }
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
    this.set(
      row,
      'verified',
      'Both tests passed on their own branch and together. Review the candidate and run CI before landing.',
    );
  }
  private async recheck(row: Attempt) {
    if (this.checking.has(row.id)) return;
    this.checking.add(row.id);
    const initial = row.stage;
    try {
      let pair = row.pair;
      const snap = await this.inputs.snapshot();
      if (row.stage !== initial || this.closed) return;
      if (initial === 'watching') {
        if (Date.now() >= row.expires) return this.stop(row, 'Watch expired. Select the current commits to resume.');
        // Tracking edits also emit "updated" with the existing snapshot. Only a scan
        // that started after consent can consume a one-time checkout permission.
        if (row.watch === 'prepare' && !(snap.generatedAt > row.started)) return;
        const project = snap.projects.find(p => p.id === row.pair.project);
        if (!project || permissionScope(project, this.inputs.policy(project.id).revision) !== row.scope ||
            project.branches.find(b => b.name === row.base)?.head !== row.baseHead)
          throw new ChangedInputs(stale);
        if (row.watch === 'follow') {
          const tip = (branch: string) => {
            const b = project.branches.find(b => b.name === branch);
            if (!b?.head || b.detached || b.isBase || b.state === 'closed' || b.state === 'merged')
              throw new ChangedInputs(stale);
            return { branch, head: b.head };
          };
          pair = { ...pair, left: tip(pair.left.branch), right: tip(pair.right.branch) };
        }
      }
      const input = await inspect(snap, pair, this.inputs.policy(pair.project));
      const { gate, facts } = input;
      if (row.stage !== initial || this.closed) return;
      if (initial === 'watching') {
        if (Date.now() >= row.expires)
          return this.stop(row, 'Watch expired. Select the current commits to resume.');
        if (gate.baseHead !== row.baseHead || gate.base !== row.base ||
            permissionScope(input.project, this.inputs.policy(pair.project).revision) !== row.scope)
          throw new ChangedInputs(stale);
        if (row.watch === 'prepare') {
          if (gate.guard !== row.guard || gate.blockers.length || facts.git !== 'clean')
            throw new ChangedInputs(stale);
          row.comparison = comparison(facts);
          this.set(row, 'combining', 'Preparing one isolated local branch. No tests or model calls.');
          this.start(row, input);
          return;
        }
        const changed = facts.git !== row.comparison?.git || facts.conflictCount !== row.comparison.conflictCount;
        const moved = pair.left.head !== row.pair.left.head || pair.right.head !== row.pair.right.head;
        row.pair = pair;
        row.comparison = comparison(facts);
        row.guard = gate.guard;
        const note = watchNote(gate);
        if (changed || moved || note !== row.note) {
          const message = changed
            ? facts.git === 'conflict' ? 'Git found conflicts on your watched branches.'
              : facts.git === 'clean' ? 'Git found no conflicts on your watched branches.' : 'Git comparison unavailable.'
            : note !== row.note && !gate.blockers.length ? 'Your watched branches are ready for review.' : undefined;
          this.set(row, 'watching', note, message);
        }
        return;
      }
      if (gate.guard !== row.guard) throw new ChangedInputs(stale);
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
        row.candidate &&
        row.receipts.length === 4 &&
        row.receipts.every((r) => r.passed)
      )
        this.set(row, 'verified', 'Exact inputs rechecked. Local results only. CI still required.');
    } catch {
      if (row.stage === initial && !this.closed) {
        delete row.ci;
        this.set(row, 'stale', stale, initial === 'watching' ? 'Branch watch stopped. Recheck the inputs.' : undefined);
      }
    } finally {
      this.checking.delete(row.id);
    }
  }
  async tick() {
    if (this.closed || this.unavailable) return;
    const seen = new Set<string>();
    const pending: Promise<void>[] = [];
    for (const row of this.items) {
      if (seen.has(row.pair.project)) continue;
      seen.add(row.pair.project);
      // Never poll the repository indefinitely for a historical recommendation.
      // Manual rechecks and CI lookups always verify the exact pair afresh.
      if (
        row.stage === 'watching' ||
        (row.expires > Date.now() && ['verified', 'recommended', 'prepared'].includes(row.stage))
      )
        pending.push(this.recheck(row).catch(() => {
          this.unavailable = true;
        }));
    }
    await Promise.all(pending);
  }
  close() {
    this.closed = true;
    for (const controller of this.controllers.values()) controller.abort();
  }
}
