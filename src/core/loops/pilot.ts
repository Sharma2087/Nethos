// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { scopeChoices, type Enrollment, type LoopPolicy } from './preview';

export type PilotStatus = 'answered' | 'needs-you' | 'watching' | 'ready' | 'repair' | 'unconfirmed';
type CheckProof = { head: string; verifier: string; resultRef: string };
export interface PilotEvent {
  at: number;
  thread: string;
  title: string;
  detail: string;
  status: PilotStatus;
  proof?: CheckProof;
}
export interface PilotObservation {
  project: string;
  enrollment: Enrollment;
  turn: string;
  fresh: boolean;
  conflict: boolean;
  humanHasControl: boolean;
  owner: 'provider' | 'nethos' | 'unknown';
  head: string;
  evidence:
    | { kind: 'product-choice'; request: string; question: string; options: string[]; pending: boolean }
    | { kind: 'permission' | 'secret' | 'native-goal' | 'stopped' }
    | ({ kind: 'check'; request: string; criterion: string; result: 'pass' | 'fail'; trusted: boolean } & CheckProof);
}
export type PilotAction = { kind: 'answer' | 'repair'; request: string; value: string };
export type PilotReceipt = { status: 'accepted' | 'superseded' | 'uncertain'; key: string };
/** Constructed by the provider adapter when the original owned turn emits an attributable terminal event. */
export interface PilotTerminalReceipt {
  tool: string;
  thread: string;
  cwd: string;
  turn: string;
  request: string;
  kind: PilotAction['kind'];
  status: 'completed' | 'failed' | 'interrupted';
}
export interface PilotAdapter {
  /** Asserted only by a trusted adapter after proving recipient identity and compare-and-submit. */
  readonly verified: boolean;
  current(): PilotObservation | undefined;
  submitIfCurrent(expected: PilotObservation, action: PilotAction, key: string): PilotReceipt | Promise<PilotReceipt>;
}
type Run = {
  id: string;
  project: string;
  revision: number;
  until: number;
  state: 'armed' | 'paused' | 'expired';
  owner: string;
  verifier: string | null;
};
type Attempt = { key: string; state: 'reserved' | 'uncertain' | 'accepted' | 'finished' | 'superseded'; kind: PilotAction['kind']; thread: string };
const literal = (value: string) => "CAST(X'" + Buffer.from(value).toString('hex') + "' AS TEXT)";
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identity = (t: Enrollment) => [t.tool, t.id, t.cwd, t.branch, t.feature];
const activeStates = "('reserved','uncertain','accepted')";
const settledAcceptance =
  "CASE WHEN EXISTS(SELECT 1 FROM terminal_receipts WHERE terminal_receipts.key=attempts.key) THEN 'finished' ELSE 'accepted' END";

function evaluate(
  policy: LoopPolicy,
  o: PilotObservation,
  verifier: string | null,
): { status: PilotStatus; detail: string; action?: PilotAction; proof?: CheckProof } {
  const hold = (detail: string) => ({ status: 'needs-you' as const, detail });
  const t = o.enrollment,
    saved = policy.threads.find((s) => s.id === t.id);
  if (!saved || policy.project !== o.project || !o.turn || !t.cwd || hash(identity(t)) !== hash(identity(saved)))
    return hold('Thread or checkout differs from the approved scope.');
  if (o.fresh !== true || o.conflict !== false || o.humanHasControl !== false || !['provider', 'nethos'].includes(o.owner))
    return hold('A fresh, exclusively owned request is required.');
  const e = o.evidence;
  switch (e.kind) {
    case 'native-goal':
      return { status: 'watching', detail: 'The provider owns the next turn.' };
    case 'stopped':
      return hold('The worker stopped. An engineer decides whether to resume it.');
    case 'permission':
      return hold('Review the permission in the provider.');
    case 'secret':
      return hold('This request needs private input from an engineer.');
    case 'check': {
      if (e.trusted !== true || !['pass', 'fail'].includes(e.result) || !o.head || e.head !== o.head || e.criterion !== policy.check || !e.request)
        return hold('The recorded check does not verify the selected criterion at the current revision.');
      if (!verifier || e.verifier !== verifier) return hold('The verifier differs from the version approved for this run.');
      if (typeof e.resultRef !== 'string' || !e.resultRef.trim() || e.resultRef.length > 512)
        return hold('The check result has no usable evidence reference.');
      const proof = { head: e.head, verifier, resultRef: e.resultRef };
      if (e.result === 'pass') return { status: 'ready', detail: 'The approved check passed at ' + e.head.slice(0, 12) + '.', proof };
      if (o.owner !== 'nethos') return { status: 'watching', detail: 'The check failed. The provider owns continuation.', proof };
      return {
        status: 'repair',
        detail: 'Request one repair of the failed check.',
        action: { kind: 'repair', request: e.request, value: e.criterion },
        proof,
      };
    }
    case 'product-choice': {
      if (e.pending !== true || !e.request || !Array.isArray(e.options)) return hold('The provider question is no longer pending.');
      const scopes = new Set(scopeChoices([t]).map((s) => s.key));
      const matching = policy.rules.filter((r) => r.question === e.question && (!r.scope || scopes.has(r.scope)));
      const scoped = matching.filter((r) => r.scope);
      const answers = new Set((scoped.length ? scoped : matching).map((r) => r.answer));
      if (answers.size !== 1) return hold(answers.size ? 'The approved rules disagree.' : 'No approved rule matches this question.');
      const [answer] = answers;
      if (e.options.filter((v) => v === answer).length !== 1) return hold('The approved answer does not identify one offered choice.');
      return { status: 'answered', detail: 'The approved answer matches one choice.', action: { kind: 'answer', request: e.request, value: answer } };
    }
  }
}

/** Real adapters are admitted individually after their scratch release checks. */
export class PilotStore {
  private readonly owner = randomUUID();
  private readonly db: string;
  private readonly initialized: Promise<void>;
  private paused = new Set<string>();
  constructor(
    directory: string,
    private readonly policy: (project: string) => LoopPolicy,
    private readonly now: () => number = Date.now,
    private readonly receiptTimeoutMs = 20_000,
  ) {
    if (!Number.isSafeInteger(receiptTimeoutMs) || receiptTimeoutMs < 1) throw new Error('Set a positive receipt timeout.');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = path.join(directory, 'pilot.sqlite');
    this.initialized = this.sql(
      `
      CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY,project TEXT NOT NULL,revision INTEGER NOT NULL,until INTEGER NOT NULL,state TEXT NOT NULL,owner TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS run_verifiers (run TEXT PRIMARY KEY, digest TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS terminal_receipts (key TEXT PRIMARY KEY, status TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS one_arm ON runs(project) WHERE state='armed';
      CREATE TABLE IF NOT EXISTS attempts (key TEXT PRIMARY KEY,run TEXT NOT NULL,project TEXT NOT NULL,thread TEXT NOT NULL,cwd TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL);
      CREATE UNIQUE INDEX IF NOT EXISTS one_checkout ON attempts(cwd) WHERE state IN ('reserved','uncertain');
      CREATE UNIQUE INDEX IF NOT EXISTS one_project ON attempts(project) WHERE state IN ('reserved','uncertain');
      CREATE UNIQUE INDEX IF NOT EXISTS per_thread_budget ON attempts(run,thread,kind) WHERE state != 'superseded';
    `,
    ).then(() => chmodSync(this.db, 0o600));
  }
  private sql<T>(sql: string): Promise<T[]> {
    return new Promise((resolve, reject) => {
      const child = execFile(
        'sqlite3',
        ['-batch', '-bail', '-json', '-cmd', '.timeout 1500', this.db],
        { encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024 },
        (err, out) => {
          if (err) return reject(err);
          try {
            resolve(out.trim() ? JSON.parse(out) : []);
          } catch (error) {
            reject(error);
          }
        },
      );
      child.stdin?.on('error', reject);
      child.stdin?.end(sql);
    });
  }
  private async active(project: string): Promise<Run | undefined> {
    await this.initialized;
    const runs = await this.sql<Run>(`UPDATE runs SET state='expired' WHERE state='armed' AND until<=${this.now()};
      SELECT runs.*, run_verifiers.digest AS verifier FROM runs LEFT JOIN run_verifiers ON run_verifiers.run=runs.id WHERE project=${literal(project)} AND state='armed';`);
    return runs[0];
  }
  /** Derived from independently approved verifier contents, before any worker result is observed. */
  async arm(project: string, until: number, verifier?: string): Promise<string> {
    await this.initialized;
    const p = this.policy(project),
      now = this.now();
    if (verifier !== undefined && !/^sha256:[a-f0-9]{64}$/.test(verifier)) throw new Error('Use the fingerprint of the approved verifier.');
    if (
      !p.preview ||
      !Number.isSafeInteger(p.revision) ||
      p.revision <= 0 ||
      p.project !== project ||
      !p.threads.length ||
      !p.goal.trim() ||
      !p.check.trim() ||
      !Number.isSafeInteger(until) ||
      until <= now ||
      (p.until !== undefined && until > p.until)
    )
      throw new Error('Select a current workflow, its threads and a future end time.');
    const id = randomUUID();
    const inserted = await this.sql<{ id: string }>(`BEGIN IMMEDIATE;
      UPDATE runs SET state='expired' WHERE state='armed' AND until<=${now};
      INSERT OR IGNORE INTO runs SELECT ${literal(id)},${literal(project)},${p.revision},${until},'armed',${literal(this.owner)}
        WHERE (SELECT count(*) FROM runs WHERE state='armed') < 2
        AND NOT EXISTS(SELECT 1 FROM attempts WHERE project=${literal(project)} AND state IN ${activeStates});
      ${verifier ? `INSERT INTO run_verifiers SELECT id,${literal(verifier)} FROM runs WHERE id=${literal(id)};` : ''}
      COMMIT; SELECT id FROM runs WHERE id=${literal(id)};`);
    if (!inserted.length) throw new Error('Another run is active or delivery still needs reconciliation.');
    return id;
  }
  async pause(project: string, run: string) {
    this.paused.add(JSON.stringify([project, run]));
    await this.initialized;
    await this.sql(`UPDATE runs SET state='paused' WHERE project=${literal(project)} AND id=${literal(run)} AND state='armed';`);
  }
  /** Startup takes no provider action. Call after the previous scheduler exits. */
  async recover(project: string) {
    await this.initialized;
    await this.sql(`BEGIN IMMEDIATE;
      UPDATE runs SET state='paused' WHERE project=${literal(project)} AND state='armed';
      UPDATE attempts SET state='uncertain' WHERE project=${literal(project)} AND state='reserved';
      COMMIT;`);
  }
  async attempts(project: string, run: string) {
    await this.initialized;
    return this.sql<Attempt>(`SELECT key,state,kind,thread FROM attempts WHERE project=${literal(project)} AND run=${literal(run)} ORDER BY rowid;`);
  }
  /** Acceptance may resume the worker. Keep its checkout reserved until the original turn also ends. */
  async reconcile(project: string, receipt: PilotReceipt) {
    if (!['accepted', 'superseded'].includes(receipt.status)) return;
    await this.initialized;
    await this.sql(
      `UPDATE attempts SET state=${receipt.status === 'accepted' ? settledAcceptance : "'superseded'"} WHERE project=${literal(project)} AND key=${literal(receipt.key)} AND state='uncertain';`,
    );
  }
  async confirmTerminal(project: string, receipt: PilotTerminalReceipt) {
    if (!['completed', 'failed', 'interrupted'].includes(receipt.status)) return;
    await this.initialized;
    const key = literal(hash([receipt.tool, receipt.thread, receipt.turn, receipt.kind, receipt.request]));
    await this.sql(`BEGIN IMMEDIATE;
      INSERT OR IGNORE INTO terminal_receipts SELECT key,${literal(receipt.status)} FROM attempts
        WHERE key=${key} AND project=${literal(project)} AND thread=${literal(receipt.thread)} AND cwd=${literal(receipt.cwd)} AND state IN ${activeStates};
      UPDATE attempts SET state='finished' WHERE key=${key} AND project=${literal(project)} AND state='accepted'
        AND EXISTS(SELECT 1 FROM terminal_receipts WHERE key=${key});
      COMMIT;`);
  }
  async observe(project: string, run: string, adapter: PilotAdapter): Promise<PilotEvent> {
    const armed = await this.active(project),
      policy = this.policy(project);
    const o = structuredClone(adapter.current());
    const enrolled = o?.project === project ? policy.threads.find((t) => t.id === o.enrollment.id && t.tool === o.enrollment.tool) : undefined;
    const event = (status: PilotStatus, detail: string, proof?: CheckProof): PilotEvent => ({
      at: this.now(),
      thread: enrolled?.id ?? '',
      title: enrolled?.title ?? 'Project loop',
      status,
      detail,
      ...(proof && { proof }),
    });
    const applicable = (p: LoopPolicy) =>
      !!armed &&
      armed.id === run &&
      armed.owner === this.owner &&
      armed.revision === p.revision &&
      p.project === project &&
      p.preview &&
      armed.until > this.now() &&
      (p.until === undefined || p.until > this.now()) &&
      !this.paused.has(JSON.stringify([project, run]));
    if (!applicable(policy)) return event('needs-you', 'The run is paused, expired or its workflow changed.');
    if (!o || !adapter.verified) return event('needs-you', 'A verified provider connection is required.');
    const { action, status, detail, proof } = evaluate(policy, o, armed?.verifier ?? null);
    if (!action) return event(status, detail, proof);
    const key = hash([o.enrollment.tool, o.enrollment.id, o.turn, action.kind, action.request]);
    const reserved = await this.sql<{ key: string }>(`BEGIN IMMEDIATE;
      INSERT OR IGNORE INTO attempts SELECT ${literal(key)},id,project,${literal(o.enrollment.id)},${literal(o.enrollment.cwd)},${literal(action.kind)},'reserved' FROM runs
      WHERE id=${literal(run)} AND state='armed' AND owner=${literal(this.owner)} AND until>${this.now()}
        AND NOT EXISTS(SELECT 1 FROM attempts WHERE state IN ${activeStates} AND (project=${literal(project)} OR cwd=${literal(o.enrollment.cwd)}));
      SELECT key FROM attempts WHERE key=${literal(key)} AND changes()=1;
      COMMIT;`);
    if (!reserved.length) {
      const [previous] = await this.sql<Attempt>(`SELECT key,state,kind,thread FROM attempts WHERE key=${literal(key)};`);
      if (previous?.state === 'uncertain') return event('unconfirmed', 'Delivery remains unconfirmed. Reconciliation is required.');
      if (previous?.state === 'accepted' || previous?.state === 'finished')
        return action.kind === 'repair'
          ? event('needs-you', 'The failed check has already received its repair pass.')
          : event('watching', 'The provider already accepted this answer.');
      if (!previous) {
        const [worker] = await this.sql<{ state: Attempt['state'] }>(
          `SELECT state FROM attempts WHERE (project=${literal(project)} OR cwd=${literal(o.enrollment.cwd)}) AND state IN ${activeStates} LIMIT 1;`,
        );
        if (worker?.state === 'accepted') return event('needs-you', 'A worker owns this project or checkout until its turn ends.');
        if (worker?.state === 'uncertain') return event('unconfirmed', 'A previous delivery in this project or checkout needs reconciliation.');
      }
      return event('needs-you', 'Another attempt, a resolved request or this run’s action limit prevents another submission.');
    }
    const finish = (state: Attempt['state']) =>
      this.sql(
        `UPDATE attempts SET state=${state === 'accepted' ? settledAcceptance : literal(state)} WHERE key=${literal(key)} AND state IN ('reserved','uncertain');`,
      );
    try {
      const latest = await this.active(project);
      const current = adapter.current();
      if (latest?.id !== run || !applicable(this.policy(project)) || !adapter.verified || !current || hash(o) !== hash(current)) {
        await finish('superseded');
        return event('needs-you', 'The request, workflow or run changed before delivery.');
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<PilotReceipt>((resolve) => {
        timer = setTimeout(() => resolve({ key, status: 'uncertain' }), Math.min(this.receiptTimeoutMs, latest.until - this.now()));
      });
      let receipt: PilotReceipt;
      try {
        receipt = await Promise.race([adapter.submitIfCurrent(current, action, key), deadline]);
      } finally {
        clearTimeout(timer);
      }
      if (receipt.key !== key || !['accepted', 'superseded'].includes(receipt.status)) {
        await finish('uncertain');
        return event('unconfirmed', 'Delivery is unconfirmed. The action will not be repeated.');
      }
      await finish(receipt.status);
      return receipt.status === 'accepted'
        ? event(
            status,
            action.kind === 'repair' ? 'The worker accepted one repair pass for the failing check.' : 'The provider accepted “' + action.value + '”.',
            proof,
          )
        : event('needs-you', 'The provider reported that the request was no longer current.');
    } catch {
      await finish('uncertain');
      return event('unconfirmed', 'Connection interrupted. Reconcile the original attempt before further delivery.');
    }
  }
}
