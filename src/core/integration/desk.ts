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
import { inspect, ChangedInputs, type Eligibility, type Inspection } from './eligibility';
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
  | 'verified'
  | 'stale'
  | 'stopped'
  | 'failed';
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
  changed?: (project: string) => void;
};
const running = (a: Attempt) => ['reviewing', 'combining', 'testing', 'challenging'].includes(a.stage);
const active = (a: Attempt) => running(a) || a.stage === 'watching';
const watchNote = (gate: Eligibility) =>
  gate.blockers[0] ??
  (gate.needsConfirmation.length
    ? 'Check the completion evidence for both goals.'
    : 'Ready for you to review the goals and select tests.');
const stale = 'The inputs changed. Review the latest revisions before starting again.';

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
          if (!active(row) && !['verified', 'recommended'].includes(row.stage)) continue;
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
  private set(row: Attempt, stage: Stage, note: string) {
    Object.assign(row, { stage, note, updated: Date.now() });
    this.save();
    this.inputs.changed?.(row.pair.project);
  }
  private async read(pair: ConflictPair) {
    return inspect(await this.inputs.snapshot(), pair, this.inputs.policy(pair.project));
  }
  private async current(row: Attempt, signal: AbortSignal) {
    signal.throwIfAborted();
    const result = await this.read(row.pair);
    signal.throwIfAborted();
    if (this.closed || Date.now() > row.expires || result.gate.guard !== row.guard) throw new ChangedInputs(stale);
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
      const now = Date.now(),
        watch = plan.mode === 'observe';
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
        note: watch ? watchNote(gate) : 'Checking both goals against the original threads.',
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
      if (active(item) && item.expires < Date.now())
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
      const { gate } = await this.read(row.pair);
      if (row.stage !== initial || this.closed) return;
      if (initial === 'watching') {
        if (Date.now() > row.expires)
          return this.stop(row, 'Watch expired. Select the current commits to resume.');
        if (gate.baseHead !== row.baseHead || gate.base !== row.base) return this.set(row, 'stale', stale);
        const note = watchNote(gate);
        if (note !== row.note) this.set(row, 'watching', note);
        return;
      }
      if (gate.guard !== row.guard) throw new ChangedInputs(stale);
      if (row.candidate) {
        const dir = realpathSync(row.candidate.path);
        if (path.dirname(dir) !== realpathSync(this.parent) || !(await intact(row.candidate)))
          throw new ChangedInputs(stale);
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
        this.set(row, 'stale', stale);
      }
    } finally {
      this.checking.delete(row.id);
    }
  }
  tick() {
    if (this.closed || this.unavailable) return;
    const seen = new Set<string>();
    for (const row of this.items) {
      if (seen.has(row.pair.project)) continue;
      seen.add(row.pair.project);
      // Never poll the repository indefinitely for a historical recommendation.
      // Manual rechecks and CI lookups always verify the exact pair afresh.
      if (
        row.stage === 'watching' ||
        (row.expires > Date.now() && ['verified', 'recommended'].includes(row.stage))
      )
        void this.recheck(row).catch(() => {
          this.unavailable = true;
        });
    }
  }
  close() {
    this.closed = true;
    for (const controller of this.controllers.values()) controller.abort();
  }
}
