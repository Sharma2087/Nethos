// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Phase } from '../coord/types';
import type { RecordPacket, RecordReport } from './schema';
import type { PipelineReview } from './pipeline';
import { judgeReady } from './ready';

/**
 * The review packet: for one branch, what its agent says beside what is true whoever says so,
 * and the places the two disagree. Assembled from facts, with no model anywhere in it.
 */

export interface MismatchInput {
  report?: RecordReport;
  /** The branch's latest main thread. */
  phase?: Phase;
  dirty: number;
  head?: string;
  /** Commits on the branch after the report's head; undefined when that cannot be counted. */
  movedBy?: number;
  ci?: { verdict: string; newFailures: string[]; hasRun?: boolean };
}

/** Where the claim and the evidence disagree, one sentence each. */
export function mismatches(i: MismatchInput): string[] {
  const out: string[] = [];
  const passed = i.head && i.report?.head === i.head ? i.report.checks.filter(c => c.result === 'pass') : [];
  if (passed.length && i.ci?.verdict === 'failing' && i.ci.newFailures.length) {
    out.push(`The agent reported ${passed.length} passing check${passed.length === 1 ? '' : 's'}. CI found ${i.ci.newFailures.length} new failure${i.ci.newFailures.length === 1 ? '' : 's'} on this commit.`);
  }
  if (i.phase === 'finished' && i.dirty > 0) out.push(`The thread finished with ${i.dirty} uncommitted file${i.dirty === 1 ? '' : 's'}.`);
  if (i.report?.head && i.head && i.report.head !== i.head) {
    out.push(i.movedBy ? `The branch has ${i.movedBy} commit${i.movedBy === 1 ? '' : 's'} made after the report was filed.` : 'The branch moved after the report was filed.');
  }
  return out;
}

/** A recheck changes only pipeline evidence. Discard responses for a superseded review. */
export function withPipeline(packet: RecordPacket, result: PipelineReview & Pick<RecordPacket,'branch'|'head'|'base'|'baseHead'>): RecordPacket {
  const {branch,head,base,baseHead,evidence,says} = packet;
  if (!head || result.head !== head || result.branch !== branch || result.base !== base || result.baseHead !== baseHead ||
      result.check?.id !== 'ci' || !result.ci) return packet;
  const checks = evidence.readiness.checks.map(c => c.id === 'ci' ? result.check : c);
  const report = says.report?.branch === branch && says.report.head === head ? says.report : undefined;
  const compare = (ci: typeof evidence.ci) => mismatches({head, report, dirty:0, ci});
  const previous = compare(evidence.ci);
  return {...packet, evidence:{...evidence, ci:result.ci, readiness:judgeReady(branch,head,checks)},
    mismatches:[...compare(result.ci), ...packet.mismatches.filter(m => !previous.includes(m))]};
}

const day = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ');
const MARK = { pass: 'yes', fail: 'NO', unknown: 'not checked' } as const;

/** The packet as Markdown, for the terminal and for copying into a review. */
export function packetMarkdown(p: RecordPacket, project: string): string {
  const out: string[] = [`# Review packet: ${p.branch}`, '', `${project} · into ${p.base}${p.head ? ` · ${p.head.slice(0, 9)}` : ''}`, '', `**${p.evidence.readiness.summary}**`, ''];

  out.push('## What the agent says', '');
  const r = p.says.report;
  if (r) {
    out.push(`Report filed ${day(r.at)}${r.tool ? ` by the ${r.tool} thread` : ''}${p.says.thread ? ` "${p.says.thread.title}"` : ''}:`, '', `> ${r.summary}`, '');
    for (const c of r.checks) out.push(`- \`${c.command}\`: ${c.result}${c.detail ? ` (${c.detail})` : ''}`);
    if (r.checks.length) out.push('');
  } else out.push(p.says.thread ? `The ${p.says.thread.tool} thread "${p.says.thread.title}" filed no report.` : 'No agent thread is on this branch.', '');
  if (p.says.lastMessage) out.push('Its last message:', '', ...p.says.lastMessage.split('\n').map((l) => `> ${l}`), '');

  out.push('## What is independently true', '');
  for (const c of p.evidence.readiness.checks) out.push(`- ${c.id}: ${MARK[c.state]} (${c.reason})`);
  const e = p.evidence;
  if (e.size) out.push(`- size: ${e.size.files} file${e.size.files === 1 ? '' : 's'}, +${e.size.insertions} −${e.size.deletions}`);
  out.push(`- commits: ${e.commits.count}${e.behind ? `, ${e.behind} behind ${p.base}` : ''}`);
  if (e.ci?.sources && e.ci.sources.length > 1) {
    for (const s of e.ci.sources) out.push(`  - ${s.label} · ${s.detail}${s.url ? ' ' + s.url : ''}`);
  } else if (e.ci?.url) out.push(`- CI: ${e.ci.verdict} ${e.ci.url}`);
  for (const f of e.ci?.newFailures.slice(0, 8) ?? []) out.push(`  - new failure: ${f}`);
  if (e.ci?.docker) out.push(`- Loop Docker command · ${e.ci.docker.outcome === 'passed' ? 'exited successfully' : 'needs attention'} · ${day(e.ci.docker.at)} UTC`);
  out.push('');
  if (e.commits.newest.length) out.push('Newest commits:', '', ...e.commits.newest.map((c) => `- ${c.sha.slice(0, 9)} ${c.subject}`), '');
  if (e.overlaps.length) {
    out.push('Also being changed by:', '');
    for (const o of e.overlaps.slice(0, 8)) out.push(`- ${o.b.branch}${o.b.tools.length ? ` (${o.b.tools.join(', ')})` : ''}: ${o.severity}, ${o.fileCount} shared file${o.fileCount === 1 ? '' : 's'}${o.merge === 'conflict' ? `, conflicts in ${o.conflictFiles.slice(0, 3).join(', ')}` : ''}`);
    if (e.overlaps.length > 8) out.push(`Showing 8 of ${e.overlaps.length} recorded overlaps in this packet.`);
    out.push('');
  }
  if (e.uncheckedPeers) out.push(`Comparison limit reached. Active branches still to compare: ${e.uncheckedPeers}.`, '');

  if (p.mismatches.length) out.push('## Where they disagree', '', ...p.mismatches.map((m) => `- ${m}`), '');
  if (p.open.length) out.push('## Still open', '', ...p.open.map((q) => `- ${q}`), '');
  if (p.decisions.length) {
    out.push('## Decisions on this branch', '');
    for (const d of p.decisions) out.push(`- ${day(d.at)}${d.source === 'agent' ? ' (agent note)' : ''}: ${d.question ? `${d.question} → ` : ''}${d.text}`);
    out.push('');
  }
  return out.join('\n').trimEnd() + '\n';
}
