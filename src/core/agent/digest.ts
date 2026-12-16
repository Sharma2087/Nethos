// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { sharedBrief } from '../shared-context';
import { landingBrief } from '../landing/memory';
import { recalledDecisions, noteExcerpt } from './recall';
import { projectCounts, statusWord } from '../status';
import type { Branch, Project, Session, Snapshot } from '../types';
import { clip, tildify } from '../util';
import { forgottenBranches } from '../memory';
import { STATE_LABEL, isOpen } from '../lifecycle';
import type { WorkView } from '../work';
import type { BaseHealth } from '../health';
import type { Decision } from '../coord/types';

export function ago(ms: number, now = Date.now()): string {
  const d = Math.max(0, now - ms);
  if (d < 60_000) return 'just now';
  if (d < 3_600_000) return `${Math.round(d / 60_000)}m ago`;
  if (d < 86_400_000) return `${Math.round(d / 3_600_000)}h ago`;
  return `${Math.round(d / 86_400_000)}d ago`;
}

function branchLine(b: Branch, p: Project): string {
  const bits: string[] = [];
  if (b.isBase) bits.push('BASE');
  if (b.detached) bits.push(`detached checkout${b.near ? `, near ${b.near}` : ''}`);
  if (!b.isBase && b.ahead !== undefined) bits.push(`+${b.ahead}/-${b.behind} vs ${p.baseBranch}`);
  const dirty = b.worktrees
    .map((w) => p.worktrees.find((x) => x.path === w)?.status)
    .reduce((n, s) => n + (s ? s.staged + s.unstaged + s.untracked : 0), 0);
  if (dirty) bits.push(`${dirty} uncommitted`);
  if (b.worktrees.length) bits.push(`${b.worktrees.length} checkout${b.worktrees.length > 1 ? 's' : ''}`);
  bits.push(`${b.isBase ? b.activity : b.state === 'ready' && b.evidence?.verdict !== 'ready' ? 'in progress' : STATE_LABEL[b.state].toLowerCase()}, ${ago(b.lastActivityAt)}`);
  return `- ${b.name} [${bits.join(' · ')}]`;
}

function sessionLine(s: Session): string {
  const state = s.status ? statusWord(s.status, Date.now()) : 'Unknown';
  const last =
    s.lastPrompt && s.lastPrompt !== s.title
      ? ` — last ask: "${clip(s.lastPrompt, 140)}"`
      : s.note
        ? ` — recent activity: ${clip(s.note, 140)}`
        : '';
  return `    · ${s.tool} "${clip(s.title, 90)}" (${state}, ${ago(s.updatedAt)}) id=${s.id}${last}`;
}

/**
 * A compact, plain-text picture of one project for an LLM. It is sized to stay
 * in the low thousands of tokens so questions are cheap; the agent can ask for
 * more through tools or by reading git directly.
 */
export function buildDigest(
  snap: Snapshot,
  project: Project,
  opts: { includeLanding?:boolean; includeShared?:boolean; question?: string; focusBranch?: string; maxBranches?: number; maxSessionsPerBranch?: number; notes?: string; work?: WorkView; health?: BaseHealth; decisions?: Decision[] } = {},
): string {
  const maxBranches = opts.maxBranches ?? 35;
  const perBranch = opts.maxSessionsPerBranch ?? 4;
  const byId = new Map(snap.sessions.map((s) => [s.id, s]));
  const mains = project.sessionIds.map((id) => byId.get(id)!).filter((s) => s && s.kind === 'main');
  const counts = projectCounts(mains.filter(s => !s.closed).map(s => s.status), Date.now());
  const count = (pred: (s: Session) => boolean) => mains.filter(pred).length;
  const tools = new Map<string, number>();
  for (const s of mains) if (s.activity === 'live' || s.activity === 'active') tools.set(s.tool, (tools.get(s.tool) ?? 0) + 1);

  const lines: string[] = [];
  const landing = opts.includeLanding && landingBrief(project,undefined,Date.now(),opts.focusBranch);
  lines.push(`# Work digest for ${project.name} (${tildify(project.root)})`);
  if (landing) lines.push(landing);
  // Only project-scoped Ask opts into the same briefing as a named check-in.
  const shared = opts.includeShared && sharedBrief(project);
  if (shared) lines.push(shared);
  const base = project.commonDir ? `Base branch: ${project.baseBranch}.` : 'No git repository: threads only, no branches.';
  lines.push(`Generated ${new Date(snap.generatedAt).toLocaleString()}. ${base} Window: last ${snap.windowDays} days.`);
  lines.push(
    `Sessions: ${counts.working} working, ${counts.needsYou} need you, ${count((s) => s.activity === 'live')} open, ${count((s) => s.activity === 'active')} more active in 24h, ${count((s) => s.activity === 'recent')} in the past week. ` +
      `Active by tool: ${[...tools].map(([t, n]) => `${t} ${n}`).join(', ') || 'none'}.`,
  );
  lines.push('Session activity: open = tool has it open now; active = touched in 24h; recent = 7 days; idle = older.');
  if (project.commonDir) lines.push('Branch states: working = a thread is mid-turn; in progress = moving; ready to merge = passed the merge-readiness checks; stalled = unmerged and idle for days. Merged branches and anything closed in Nethos are left out.');

  const h = opts.health;
  if (h) {
    lines.push('', `## Base branch health: ${h.verdict.toUpperCase()}`, `${h.summary}.`);
    if (h.head) lines.push(`Local head ${h.head.sha.slice(0, 9)} "${clip(h.head.subject, 100)}" ${ago(h.head.at)}.`);
    const history = h.history;
    if (history) lines.push(history.issue || `Saved Git history on ${history.ref}, 10 calendar days: ${history.entries.length} ${history.kind === 'gitlab' ? 'target-specific MR merge records' : 'first-parent merge commits'}. This does not verify live request status.`);
    const off = h.sync.filter((x) => x.ahead || x.behind).map((x) => `${x.remote}: ${x.ahead} unpushed, ${x.behind} unpulled`);
    if (off.length) lines.push(`Sync: ${off.join('; ')}.`);
    if (h.reverts.length) lines.push(`Local revert messages in 14 days: ${h.reverts.map((r) => `"${clip(r.subject, 80)}"`).join('; ')}.`);
  }

  const w = opts.work;
  const squash = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  // A project with no tickets anywhere has no plan to describe.
  if (w && w.features.length) {
    const v = w.velocity;
    const partial = !!w.progress?.incomplete;
    if (partial) lines.push('', 'Tracker refresh incomplete. These are partial records. Withhold totals and forecasts.');
    else lines.push(
      '',
      '## Velocity (from tracked tickets and commits)',
      `Tickets done: ${v.done7} in 7 days (${v.sp7} SP), ${v.done30} in 30 days (${v.sp30} SP).` +
        ` Left in Now+Next: ${v.remaining.tickets} tickets / ${v.remaining.sp} SP; Monte Carlo forecast ${v.forecast ? `${v.forecast.p50}–${v.forecast.p85} days (50%–85%)` : 'unavailable'}.` +
        ` Throughput samples, tickets/day over the last 28 days: ${v.samples.join(',')}.`,
    );
    const planned = w.features.filter((f) => f.lane === 'now' || f.lane === 'next');
    const sources = w.trackers.filter((t) => t.enabled).map((t) => `${t.label}: ${t.features} features${t.error ? ` (last sync failed: ${clip(t.error, 80)})` : ''}`);
    lines.push('', `## Features in Now and Next (${planned.length} of ${w.features.length}; from ${sources.join(', ') || 'no tracker'})`);
    for (const f of planned.slice(0, 20)) {
      const deps = f.dependsOn.map((d) => w.features.find((x) => x.id === d.id)?.key ?? d.id);
      lines.push(
        `- ${f.key} "${f.title}"${f.area && !squash(f.title).includes(squash(f.area)) ? ` in ${f.area}` : ''}${f.tracker !== 'docs' && f.tracker !== 'plan' ? ` (${f.tracker})` : ''} [${f.lane}, ${f.wave ? `wave ${f.wave}` : 'order unassigned'}] ${f.counts.done}/${f.counts.total - f.counts.dropped} done, ${f.counts.remaining} left (${f.sp.remaining} SP)` +
          `${!partial && f.forecast ? `, forecast ${f.forecast.p50}–${f.forecast.p85}d` : ''}${deps.length ? `, after ${deps.join(', ')}` : ''}` +
          `${f.branches.length ? `; branches: ${f.branches.slice(0, 4).join(', ')}${f.branches.length > 4 ? ` +${f.branches.length - 4}` : ''}` : ''}` +
          `${f.criticalPath.length > 1 ? `; critical path ${f.criticalPath.slice(0, 6).join('>')}` : ''}${f.resume?.active ? `; active: ${clip(f.resume.active, 100)}` : ''}`,
      );
    }
    if (w.merge.ready.length) {
      lines.push('', '## Suggested merge order (ready branches)');
      w.merge.ready.slice(0, 10).forEach((m, i) => lines.push(`${i + 1}. ${m.branch} (+${m.ahead}/-${m.behind}, ${m.files} files)${m.reasons.length ? ` — ${m.reasons.join('; ')}` : ''}`));
    }
    if (w.unplanned.length) lines.push('', `Open branches with no feature: ${w.unplanned.slice(0, 15).join(', ')}${w.unplanned.length > 15 ? ` +${w.unplanned.length - 15}` : ''}`);
  }

  const branches = project.branches.filter((b) => b.isBase || isOpen(b) || b.name === opts.focusBranch);
  const ordered = opts.focusBranch
    ? [...branches.filter((b) => b.name === opts.focusBranch), ...branches.filter((b) => b.name !== opts.focusBranch)]
    : branches;

  if (project.commonDir) lines.push('', `## Open branches (${Math.min(ordered.length, maxBranches)} of ${ordered.length}, most recent first)`);
  for (const b of ordered.slice(0, maxBranches)) {
    lines.push(branchLine(b, project));
    const ss = b.sessionIds
      .map((id) => byId.get(id)!)
      .filter((s) => s && s.kind === 'main' && !s.closed)
      .sort((x, y) => y.updatedAt - x.updatedAt);
    const limit = b.name === opts.focusBranch ? 12 : perBranch;
    for (const s of ss.slice(0, limit)) lines.push(sessionLine(s));
    if (ss.length > limit) lines.push(`    · …and ${ss.length - limit} older sessions`);
  }

  // Threads on no branch here: all of them without a repository, else those in the project's other folders.
  const onBranch = new Set(project.branches.flatMap((b) => b.sessionIds));
  const loose = mains.filter((s) => !onBranch.has(s.id) && !s.closed && s.activity !== 'idle').sort((x, y) => y.updatedAt - x.updatedAt);
  if (loose.length) {
    lines.push('', `## Threads on no branch (${Math.min(loose.length, maxBranches)} of ${loose.length}, most recent first)`);
    for (const s of loose.slice(0, maxBranches)) lines.push(`${sessionLine(s)} in ${tildify(s.cwd)}${s.meta?.cwdMissing ? ' (folder deleted)' : ''}`);
  }

  if (project.signals.length) {
    lines.push('', `## Drift signals (${project.signals.length})`);
    for (const s of project.signals.slice(0, 25)) lines.push(`- [${s.severity}] ${s.title}. ${s.detail}`);
  }

  const gone = forgottenBranches(project.name, new Set(project.branches.map((b) => b.name)), 10);
  if (gone.length) {
    lines.push('', '## Branches seen before that are no longer active or present');
    for (const g of gone) lines.push(`- ${g.branch} (${g.tools.join(', ')}; last ${ago(g.lastActive)}): ${g.titles.slice(0, 3).join(' / ')}`);
  }

  if (opts.decisions?.length) {
    // Newest last; the full log is decisions.md in Nethos's data folder.
    const recent = recalledDecisions(opts.decisions,opts.question,opts.focusBranch);
    lines.push('', `## Decisions: questions agents asked and the answers they got (${recent.length} of ${opts.decisions.length}, newest last)`);
    for (const d of recent) {
      const where = [d.tool, d.branch, d.head && `at ${d.head.slice(0, 9)}`, d.feature && `feature ${d.feature.title}`].filter(Boolean).join(', ');
      lines.push(`- ${new Date(d.at).toLocaleString()} "${clip(d.thread, 70)}" (${where})`, `  Q: ${clip(d.question, 220)}`, `  A: ${clip(d.answer, 220)}`);
    }
  }

  if (opts.notes?.trim()) {
    const notes = noteExcerpt(opts.notes,opts.question);
    lines.push('', '## Saved project notes (Nethos memory)', notes);
  }
  return lines.join('\n');
}
