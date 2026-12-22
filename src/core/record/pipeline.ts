// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { BranchCi } from '../health/branches';
import type { CiTarget } from '../health/ci';
import type { RunLog } from '../loops/run-types';
import { ciCheck } from './ready';
import type { PipelineAgent, PipelineEvidence, ReadyCheck } from './schema';
import { connectionLabels } from '../repository-choice';

const unavailable = {
  unsupported: 'No GitLab or GitHub remote found.',
  local: 'Local only is on. Nethos won’t contact the repository.',
  choose: 'Check the repository connection to see runs for this commit.',
  agent: 'No check yet for this commit.',
  limited: 'This connection has no pipeline tool. Choose a source that can read pipelines.',
  access: 'Nethos needs read access to verify this commit.',
  unpublished: 'No matching remote commit in local Git. Check the push and fetch the branch again.',
  changed: 'The connection changed. Check again.',
  unavailable: 'Couldn’t read the pipeline. Check the connection and try again.',
  limit: 'Open this branch to check its pipeline.',
};
type Input = ({ target?: CiTarget; skip: keyof typeof unavailable } | { target: CiTarget; row: BranchCi })
  & { agent?: PipelineAgent };
export interface PipelineReview { check: ReadyCheck; ci: PipelineEvidence }

function runLink(target: CiTarget, value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && url.host === target.host &&
      url.pathname.startsWith('/' + target.project + '/')) return url.href;
  } catch { /* An unusable link does not invalidate the result. */ }
}

function describe(row: BranchCi) {
  if (!row.pushed) return unavailable.unpublished;
  if (row.error) return row.error;
  if (row.stale) return 'Only an older run was found. This commit is unverified.';
  switch (row.verdict) {
    case 'passing': return 'Checks passed on this commit.';
    case 'running': return 'Checks are still running.';
    case 'none': return 'No run found for this commit.';
    case 'unknown': return 'The run has no conclusive result.';
    case 'failing':
      if (row.comparisonIssue) return 'Run failed. ' + row.comparisonIssue;
      if (row.newHere.length) return row.newHere.length + ' new failing ' +
        (row.newHere.length === 1 ? row.unit.slice(0,-1) : row.unit) + '.';
      return ciCheck([row]).state === 'pass' ? 'Run failed with the same failures as the base. No new failures.' :
        'Run failed. Couldn’t compare failures with the base.';
  }
}

/** One snapshot drives the readiness verdict, the visible rows and the copied review. */
export function pipelineReview(head: string | undefined, inputs: Input[]): PipelineReview {
  const rows: BranchCi[] = [];
  const sources: NonNullable<PipelineEvidence['sources']> = [];
  for (const input of inputs) {
    const t = input.target;
    const provider = t?.provider === 'github' ? 'GitHub Actions' : t?.provider === 'gitlab' ? 'GitLab' : '';
    const agent = input.agent;
    const label = agent ? provider + ' via ' + connectionLabels[agent.via] + (agent.pushOnly ? ' · Push runs' : '') : provider;
    const address = t && t.host + '/' + t.project;
    if ('skip' in input) {
      sources.push({ label, address, detail: unavailable[input.skip], agent,
        implicit: input.skip === 'choose',
        setup: ['local','access','limited','unavailable','choose'].includes(input.skip) });
      continue;
    }
    const row = input.row;
    if (!head || row.sha !== head || row.address !== address) {
      sources.push({ label, address, detail: unavailable.changed });
      continue;
    }
    rows.push(row);
    const url = !row.stale && row.pushed && !row.error ? runLink(input.target, row.url) : undefined;
    sources.push({ label, address, detail: describe(row), url, setup: !!row.error, agent });
  }
  const check = ciCheck(rows);
  if (rows.length !== sources.length && check.state !== 'fail') check.state = 'unknown';
  const current = rows.filter(r => r.pushed && !r.error && !r.stale);
  const failed = current.filter(r => r.verdict === 'failing');
  let verdict: BranchCi['verdict'] = 'unknown';
  if (failed.length) verdict = 'failing';
  else if (current.some(r => r.verdict === 'running')) verdict = 'running';
  else if (check.state === 'pass') verdict = 'passing';
  else if (current.length === sources.length && current.length && current.every(r => r.verdict === 'none')) verdict = 'none';
  if (sources.length === 1) {
    const source = sources[0];
    check.reason = (source.label || 'Automated checks') + ' · ' + source.detail;
  } else if (check.state === 'unknown') check.reason = 'Some pipeline results are unverified';
  return { check, ci: { verdict, sources, pushed: rows.some(r => r.pushed),
    url: sources.length === 1 ? sources[0].url : undefined, newFailures: failed.flatMap(r => r.newHere) } };
}

/** Use only structured receipts, never a transcript, command string or free-form event title. */
export function lastDockerCheck(runs: RunLog[], project: string, branch: string, head?: string): PipelineEvidence['docker'] {
  if (!head || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(head)) return;
  let last: PipelineEvidence['docker'];
  for (const run of runs) {
    const members = new Set(run.members.filter(m => m.project === project && m.branch === branch).map(m => m.id));
    if (!members.size) continue;
    for (const e of run.events) {
      if (!e.thread || !members.has(e.thread) || e.head !== head || !Number.isFinite(e.at) || (last && last.at >= e.at)) continue;
      const outcome = e.kind === 'test' ? 'passed' : e.kind === 'owner' && e.docker === 'attention' ? 'attention' : undefined;
      if (outcome && run.members.filter(m => m.id === e.thread).length === 1) last = { at: e.at, outcome };
    }
  }
  return last;
}
