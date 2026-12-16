// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import type { PilotRehearsal } from '../../../src/core/loops/pilot-rehearsal';
import { BRANCH_CHECK, decideLoop, emptyLoop, enroll } from '../../../src/core/loops/preview';
import type { Branch, Project, SourceHealth } from '../../../src/core/types';
import type { ThreadView } from '../../../src/core/coord/types';
import { ToolTag } from '../bits';

const question = 'Which header should the beta accept?';
const answer = 'Keep the old header.';
const fixtures = [
  ['claude', 'Preserve header compatibility', 'headers'],
  ['codex', 'Replay the compatibility fixtures', 'fixtures'],
  ['cursor', 'Update the migration guide', 'guide'],
] as const;

export function loopExample(step: number) {
  const threads: ThreadView[] = fixtures.map(([tool, title, branch]) => ({
    id: tool + ':example',
    tool,
    title,
    branch,
    cwd: '/example/Harbor/' + branch,
    live: false,
    phase: tool === 'claude' ? 'asked' : tool === 'cursor' ? 'quiet' : step === 0 ? 'working' : 'finished',
    question: tool === 'claude' ? { text: question, options: [answer, 'Drop it.'] } : undefined,
    since: 1,
    updatedAt: 1,
    waitsOn: [],
    send: { ok: false, why: 'Sample' },
  }));
  const branches = threads.map(
    (t) =>
      ({
        name: t.branch,
        head: 'ab1243c917ef',
        sessionIds: [t.id],
        worktrees: [t.cwd],
        evidence: t.tool === 'codex' && step === 2 ? { verdict: 'ready', summary: 'Fixture replay passed' } : undefined,
      }) as Branch,
  );
  const project = { id: 'sample-harbor', sessionIds: threads.map((t) => t.id), branches } as Project;
  const policy = {
    ...emptyLoop(project.id),
    preview: true,
    goal: 'Keep the beta compatible.',
    check: BRANCH_CHECK,
    rules: [{ question, answer }],
    threads: threads.map((t) => enroll(project, t)),
  };
  return decideLoop(
    policy,
    project,
    threads,
    threads.map((t) => ({ tool: t.tool, ok: true }) as SourceHealth),
  );
}

const eventLabel = {
  answered: 'Answer accepted',
  'needs-you': 'Needs a decision',
  watching: 'Watching',
  ready: 'Verified',
  repair: 'Repair requested',
  unconfirmed: 'Delivery unconfirmed',
} as const;

const clockTime = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function LoopExample({ rehearse, explore }: { explore?: () => void; rehearse: () => Promise<PilotRehearsal> }) {
  const [step, setStep] = useState(0);
  const [run, setRun] = useState<PilotRehearsal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const runRehearsal = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      setRun(await rehearse());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const rows = loopExample(step);
  const outcomes = new Map(run?.events.map((e) => [e.thread, e]));
  const unresolved = [...outcomes.values()].filter((e) => e.status === 'needs-you' || e.status === 'unconfirmed');
  return (
    <details className="loop-disclosure loop-example">
      <summary>Try a sample workflow</summary>
      <div className="card loop-sample-panel">
        <div className="loop-heading">
          <div>
            <h4>Harbor</h4>
            <p className="muted small">Simulate a night of work on a fictional beta release.</p>
            {explore && <button type="button" className="link-quiet" onClick={explore}>Explore the sample project</button>}
          </div>
          {!run && (
            <button className="btn small" disabled={busy} onClick={() => void runRehearsal()}>
              {busy ? 'Running rehearsal…' : 'Run rehearsal'}
            </button>
          )}
        </div>
        {error && (
          <p className="loop-error" role="alert">
            {error}
          </p>
        )}
        {run && (
          <div className="loop-rehearsal-report">
            <h5>Rehearsal results</h5>
            <p className="small" role="status">
              {run.summary.answered} {run.summary.answered === 1 ? 'answer' : 'answers'} accepted · {run.summary.repairs}{' '}
              {run.summary.repairs === 1 ? 'repair' : 'repairs'} requested · {run.summary.ready} ready for review
            </p>
            <details className="loop-disclosure">
              <summary>
                {run.summary.needsYou} awaiting a decision · {run.summary.unconfirmed} unconfirmed
              </summary>
              <ul className="loop-exceptions">
                {unresolved.map((e) => (
                  <li key={e.thread}>
                    <b>{e.title}</b>
                    <p>{e.detail}</p>
                  </li>
                ))}
              </ul>
            </details>
            <details className="loop-disclosure">
              <summary>
                Rehearsal timeline · {clockTime(run.startedAt)} – {clockTime(run.endedAt)}
              </summary>
              <ol className="loop-timeline">
                {run.events.map((e, i) => (
                  <li key={i}>
                    <time dateTime={new Date(e.at).toISOString()}>{clockTime(e.at)}</time>
                    <div>
                      <b>{e.title}</b>
                      <small>{eventLabel[e.status]}</small>
                      <p>{e.detail}</p>
                      {e.proof && (
                        <details className="loop-check-proof">
                          <summary>Check evidence</summary>
                          <dl>
                            <dt>Commit</dt>
                            <dd>{e.proof.head}</dd>
                            <dt>Verifier</dt>
                            <dd>{e.proof.verifier}</dd>
                            <dt>Result</dt>
                            <dd>{e.proof.resultRef}</dd>
                          </dl>
                        </details>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </details>
          </div>
        )}
        <details className="loop-disclosure">
          <summary>Walk through a branch check</summary>
          <div className="loop-step-list">
            {rows.map((row) => (
              <div className="loop-row" key={row.id}>
                <ToolTag tool={row.tool} />
                <div>
                  <b>{row.title}</b>
                  <div className="muted small">
                    {row.label} · {row.candidate ?? (row.tool === 'cursor' ? 'Open in Cursor to reply' : row.reason)}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <button className="btn small" onClick={() => setStep((step + 1) % 3)}>
            {['Finish sample turn', 'Verify sample checks', 'Replay walkthrough'][step]}
          </button>
        </details>
      </div>
    </details>
  );
}
