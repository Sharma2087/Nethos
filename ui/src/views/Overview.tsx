// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { DesignJob } from '../../../src/core/widgets/drafts';
import { workingAt } from '../format';
import { StatusChip } from '../StatusChip';
import { createContext, useContext, useState } from 'react';
import { branchShows, type ViewModel, type BranchRow, type Filters } from '../model';
import type { BaseHealth, Branch, FeatureView, Session, WorkView } from '../api';
import type { Landed } from '../../../src/core/landed';
import { AheadBehind, BranchName, StateBadge, ToolTag, toolColor, toolLabel } from '../bits';
import { Icon } from '../icons';
import { OPEN_STATES, SHOWS, ago, dateIn, isReady, tildify } from '../format';
import { VerdictPill } from './Health';
import { InboxSummary } from './InboxSummary';
import { ProjectWidgets } from './ProjectWidgets';
import { BranchComparison } from './BranchComparison';
import { scopeSummary } from './TrackerFocus';
import { HealthPill, SlowestNote, forecastText, slowestFeature } from './Plan';

const LANE_LIMIT = 8;

/** Opens a thread's drawer from wherever a thread is named on this page. */
const OpenThread = createContext<(id: string) => void>(() => {});

/** A thread's title as a link to its drawer; it doesn't trigger the card it sits in. */
function ThreadLink({ s, className = 't' }: { s: Session; className?: string }) {
  const openThread = useContext(OpenThread);
  return (
    <button
      className={`${className} link-title`}
      title={`${s.lastPrompt ?? s.title} · open the thread`}
      onClick={(e) => {
        e.stopPropagation();
        openThread(s.id);
      }}
    >
      {s.title}
    </button>
  );
}

/** Threads on no branch of the project's repository, by the project folder they are in ('' for folders since deleted). */
interface Loose {
  folder: string;
  mine: Session[];
}

function looseThreads(v: ViewModel, tool: string): Loose[] {
  const branches = new Set(v.project.branches.map((b) => b.name));
  const folders = [...(v.project.folders ?? [v.project.root])].sort((a, b) => b.length - a.length);
  const by = new Map<string, Session[]>();
  for (const s of v.visible) {
    if (s.tool !== tool || (s.branch && branches.has(s.branch))) continue;
    const folder = s.meta?.cwdMissing ? '' : (folders.find((f) => s.cwd === f || s.cwd.startsWith(f + '/')) ?? s.cwd);
    by.set(folder, [...(by.get(folder) ?? []), s]);
  }
  return [...by].map(([folder, mine]) => ({ folder, mine })).sort((a, b) => b.mine[0].updatedAt - a.mine[0].updatedAt);
}

/**
 * The branches one thread made along the way, under that thread: a Claude thread starts on its
 * own claude/… branch and often goes on to cut feature/…, fix/… and integrate/… branches from it.
 */
interface FamilyMember {
  b: Branch;
  /** Not merged, merged into base, or never given a commit of its own (or closed in Nethos). */
  kind: 'open' | 'merged' | 'empty' | 'closed';
  depth: number;
}

interface Family {
  owner: Session;
  /** Other threads of the same tool on these branches. */
  others: Session[];
  open: FamilyMember[];
  done: FamilyMember[];
  /** Branches it made that are no longer in this repository (deleted, or made in another one). */
  gone: number;
}

function memberKind(b: Branch, owner: Session): FamilyMember['kind'] {
  if (b.state === 'closed') return 'closed';
  if (b.state !== 'merged') return 'open';
  // Nothing base lacks: merged, unless nothing was ever committed to it (git says so, or its last commit is older than the thread).
  return b.noCommits || (b.exists && (b.lastCommitAt ?? 0) < (owner.createdAt ?? 0)) ? 'empty' : 'merged';
}

function threadFamilies(v: ViewModel, tool: string, filters: Filters): { families: Family[]; taken: Set<string> } {
  const branchOf = new Map(v.project.branches.map((b) => [b.name, b]));
  const shown = new Set(v.visible.map((s) => s.id));
  const taken = new Set<string>();
  const families: Family[] = [];
  // A thread whose own branch is merged still shows while a branch it made is open. A search only
  // shows the threads it matches.
  const threads = v.project.sessionIds
    .map((id) => v.byId.get(id))
    .filter((s): s is Session => !!s && s.tool === tool && s.kind === 'main' && !!s.branches && (shown.has(s.id) || (!filters.q && !s.closed)))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  // Newest thread first: a branch two threads touched belongs to the one working on it now.
  for (const s of threads) {
    const names = s.branches!.filter((n) => !taken.has(n) && branchOf.has(n) && !branchOf.get(n)!.isBase);
    const all = names.map((n) => ({
      b: branchOf.get(n)!,
      kind: memberKind(branchOf.get(n)!, s),
      depth: 0,
    }));
    // A family is two or more branches with work on them; the empty one a thread starts on doesn't count.
    if (all.filter((m) => m.kind !== 'empty').length < 2) continue;
    // Lanes are for work still going: a family whose branches are all merged is in the recap instead.
    if (!all.some((m) => m.kind === 'open' && branchShows(m.b, filters.show))) continue;
    names.forEach((n) => taken.add(n));
    const from = s.branchFrom ?? {};
    // Indent each open branch under the nearest open branch it came from.
    const open = all.filter((m) => m.kind === 'open');
    const openNames = new Set(open.map((m) => m.b.name));
    const parentOf = (n: string) => {
      let p = from[n];
      for (let i = 0; p && i < 16 && !openNames.has(p); i++) p = from[p];
      return p && openNames.has(p) && p !== n ? p : undefined;
    };
    const kids = new Map<string | undefined, FamilyMember[]>();
    for (const m of open) kids.set(parentOf(m.b.name), [...(kids.get(parentOf(m.b.name)) ?? []), m]);
    const tree: FamilyMember[] = [];
    const walk = (p: string | undefined, depth: number) => {
      for (const m of kids.get(p) ?? []) {
        if (tree.includes(m)) continue;
        tree.push({ ...m, depth: Math.min(depth, 3) });
        walk(m.b.name, depth + 1);
      }
    };
    walk(undefined, 0);
    for (const m of open) if (!tree.some((t) => t.b === m.b)) tree.push(m);
    families.push({
      owner: s,
      others: [],
      open: tree,
      done: all.filter((m) => m.kind !== 'open'),
      gone: s.branches!.filter((n) => !branchOf.has(n)).length,
    });
  }
  const owners = new Set(families.map((f) => f.owner.id));
  for (const f of families) {
    const mine = new Set([...f.open, ...f.done].map((m) => m.b.name));
    f.others = v.visible.filter((s) => s.tool === tool && !owners.has(s.id) && !!s.branch && mine.has(s.branch));
  }
  return { families, taken };
}

const DONE_LABEL = {
  merged: 'merged',
  empty: 'no commits',
  closed: 'closed',
} as const;

function FamilyCard({ f, v, tool, open }: { f: Family; v: ViewModel; tool: string; open: (b: string) => void }) {
  const [showDone, setShowDone] = useState(false);
  const base = v.project.baseBranch;
  const merged = f.done.filter((m) => m.kind === 'merged').length;
  const empty = f.done.filter((m) => m.kind === 'empty').length;
  const closed = f.done.filter((m) => m.kind === 'closed').length;
  const total = f.open.length + f.done.length;
  const threads = [f.owner, ...f.others];
  const here = f.owner.branch;
  const others = [
    ...new Set(
      [...f.open, ...f.done]
        .flatMap((m) => m.b.sessionIds.map((id) => v.byId.get(id)))
        .filter((s): s is Session => !!s && s.tool !== tool && s.kind === 'main')
        .map((s) => s.tool),
    ),
  ];
  const dirty = f.open.reduce((n, m) => n + (m.b.dirty || 0), 0);
  const row = (m: FamilyMember) => (
    <div
      key={m.b.name}
      className={`fam-row ${m.kind}${m.b.name === here && workingAt(f.owner.status, Date.now()) ? ' on' : ''}`}
      style={m.depth ? { paddingLeft: 6 + (m.depth - 1) * 11 } : undefined}
      onClick={(e) => {
        e.stopPropagation();
        open(m.b.name);
      }}
      title={m.b.name === here ? `${m.b.name} · the thread is on this branch now` : m.b.name}
    >
      {m.depth > 0 && <span className="elbow" />}
      <span className="mark" />
      <BranchName name={m.b.name} />
      <span className="fam-meta">
        {m.kind === 'open' ? (
          <>
            {m.b.dirty > 0 && <span className="tag">{m.b.dirty} uncommitted</span>}
            {(m.b.state === 'ready' || m.b.state === 'stalled') && <StateBadge workingSeenAt={m.b.workingSeenAt} state={m.b.state} evidence={m.b.evidence} />}
            <AheadBehind b={m.b} base={base} />
          </>
        ) : (
          <span className="muted">{!m.b.exists ? 'deleted' : DONE_LABEL[m.kind as keyof typeof DONE_LABEL]}</span>
        )}
      </span>
    </div>
  );
  return (
    <div className="fam" onClick={() => open(here && [...f.open, ...f.done].some((m) => m.b.name === here) ? here : (f.open[0] ?? f.done[0]).b.name)}>
      <div className="fam-top">
        <StatusChip status={f.owner.status} />
        <ThreadLink s={f.owner} />
        <span className="muted num">{ago(f.owner.updatedAt)}</span>
      </div>
      <div className="fam-sum">
        <Icon name="branch" size={13} className="muted" />
        <span className={`tag ${f.open.length ? 'open' : ''}`}>{f.open.length} not merged</span>
        <span className={`tag ${merged ? 'merged' : ''}`}>
          {merged} merged into {base}
        </span>
      </div>
      <div className="fam-bar" aria-hidden="true">
        {f.open.length > 0 && <span className="open" style={{ flex: f.open.length / total }} />}
        {merged > 0 && <span className="merged" style={{ flex: merged / total }} />}
        {empty + closed > 0 && <span className="empty" style={{ flex: (empty + closed) / total }} />}
      </div>
      <div className="fam-rows">
        {f.open.map(row)}
        {f.done.length > 0 && (
          <>
            <button
              className={`fam-fold${showDone ? ' open' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setShowDone(!showDone);
              }}
              aria-expanded={showDone}
            >
              <Icon name="chevronRight" size={12} />
              <span>
                {f.done.length} done: {[merged && `${merged} merged`, empty && `${empty} with no commits`, closed && `${closed} closed`].filter(Boolean).join(', ')}
                {f.gone > 0 && <span className="muted"> · {f.gone} more no longer in this repo</span>}
              </span>
            </button>
            {showDone && f.done.map(row)}
          </>
        )}
        {f.done.length === 0 && f.gone > 0 && <div className="fam-fold muted">{f.gone} more no longer in this repo</div>}
      </div>
      {(f.others.length > 0 || others.length > 0 || dirty > 0) && (
        <div className="also">
          {f.others.length > 0 && (
            <span className="tag" title={f.others.map((s) => s.title).join('\n')}>
              +{f.others.length} other thread{f.others.length > 1 ? 's' : ''}
            </span>
          )}
          {others.map((t) => (
            <span key={t} className="tag warn" title="Another tool is also working on these branches">
              also {toolLabel(t)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** One row of the merged recap: a branch that landed on base (or that you closed). */
interface RecapRow {
  branch: string;
  at: number;
  how: Landed['how'] | 'closed';
  subject?: string;
  deleted?: boolean;
  b?: Branch;
  thread?: Session;
}

const HOW: Record<RecapRow['how'], { label: string; title: string }> = {
  merge: { label: 'merge commit', title: 'A merge commit on the base branch took it in' },
  direct: { label: 'fast-forward', title: 'The base branch moved onto its commits' },
  copy: { label: 'rebased copy', title: 'Its commits reached base as rebased or cherry-picked copies; the time is its last commit' },
  closed: { label: 'closed', title: 'You closed it in Nethos; nothing in git changed' },
};

/** The thread a branch belongs to: the one that started on it, else the first that made or moved to it, else the one last on it. */
function branchThreads(v: ViewModel): (name: string) => Session | undefined {
  const started = new Map<string, Session>();
  const on = new Map<string, Session>();
  const touched = new Map<string, Session>();
  const newer = (m: Map<string, Session>, k: string, s: Session) => (!m.has(k) || m.get(k)!.updatedAt < s.updatedAt) && m.set(k, s);
  for (const id of v.project.sessionIds) {
    const s = v.byId.get(id);
    if (!s || s.kind !== 'main') continue;
    if (s.branches?.[0]) newer(started, s.branches[0], s);
    if (s.branch) newer(on, s.branch, s);
    for (const n of s.branches ?? []) if (!touched.has(n) || (touched.get(n)!.createdAt ?? 0) > (s.createdAt ?? 0)) touched.set(n, s);
  }
  return (n) => started.get(n) ?? touched.get(n) ?? on.get(n);
}

/**
 * What landed on the base branch, by the thread it came from: the recap under the lanes (last 7
 * days), or everything in the window with Done picked (closed branches too).
 */
function MergedRecap({ v, filters, open, days, windowDays }: { v: ViewModel; filters: Filters; open: (b: string) => void; days?: number; windowDays?: number }) {
  const [all, setAll] = useState(false);
  const base = v.project.baseBranch;
  const done = !days;
  const from = days ? Date.now() - days * 86_400_000 : 0;
  const branchOf = new Map(v.project.branches.map((b) => [b.name, b]));
  const threadOf = branchThreads(v);
  const rows: RecapRow[] = (v.project.landed ?? [])
    .filter((l) => l.at >= from)
    .map((l) => ({ branch: l.branch, at: l.at, how: l.how, subject: l.subject, deleted: l.deleted, b: branchOf.get(l.branch) }));
  if (done) for (const b of v.project.branches) if (b.state === 'closed' && !b.isBase) rows.push({ branch: b.name, at: b.closedAt ?? b.lastActivityAt, how: 'closed', b });
  const q = filters.q.toLowerCase();
  const shown = rows
    .map((r) => ({ ...r, thread: r.branch ? threadOf(r.branch) : undefined }))
    .filter((r) => (r.thread ? filters.tools.includes(r.thread.tool) : v.allTools))
    .filter((r) => !q || [r.branch, r.subject, r.thread?.title].some((t) => t?.toLowerCase().includes(q)))
    .sort((a, b) => b.at - a.at);

  // By thread, the thread with the latest landing first; branches with no thread together at the end.
  const groups = new Map<string, { thread?: Session; rows: RecapRow[] }>();
  for (const r of shown) {
    const k = r.thread?.id ?? '';
    if (!groups.has(k)) groups.set(k, { thread: r.thread, rows: [] });
    groups.get(k)!.rows.push(r);
  }
  const ordered = [...groups.values()].sort((a, b) => Number(!a.thread) - Number(!b.thread) || b.rows[0].at - a.rows[0].at);
  const threads = ordered.filter((g) => g.thread).length;
  const LIMIT = 5;
  const visible = all ? ordered : ordered.slice(0, LIMIT);
  const merged = shown.filter((r) => r.how !== 'closed').length;
  const closed = shown.length - merged;

  if (!done && !shown.length) return null;
  return (
    <>
      <div className="section-title">
        {done ? 'Merged and closed' : 'Merged this week'}{' '}
        <span className="hint">
          {merged} branch{merged === 1 ? '' : 'es'} into {base}
          {closed ? ` · ${closed} closed` : ''}
          {threads ? ` · from ${threads} thread${threads === 1 ? '' : 's'}` : ''} · {done ? `last ${windowDays ?? 30} days` : 'last 7 days'}
        </span>
      </div>
      {!shown.length ? (
        <div className="empty">
          Nothing landed on {base} in the last {windowDays ?? 30} days.
        </div>
      ) : (
        <table className="table recap">
          <thead>
            <tr>
              <th>Branch</th>
              <th>How it landed</th>
              <th className="r">When</th>
            </tr>
          </thead>
          {visible.map((g) => (
            <tbody key={g.thread?.id ?? 'none'}>
              <tr className="recap-thread">
                <td colSpan={3}>
                  {g.thread ? (
                    <>
                      <span className="dot" style={{ background: toolColor(g.thread.tool) }} title={toolLabel(g.thread.tool)} />
                      <ThreadLink s={g.thread} />
                    </>
                  ) : (
                    <span className="t muted">Other branches · no thread Nethos tracks made them</span>
                  )}
                  <span className="muted num">
                    {g.rows.length} branch{g.rows.length === 1 ? '' : 'es'}
                  </span>
                </td>
              </tr>
              {g.rows.map((r, i) => (
                <tr key={`${r.branch}:${r.at}:${i}`} className={r.b ? undefined : 'static'} onClick={r.b ? () => open(r.branch) : undefined}>
                  <td className="grow">
                    <div className="recap-branch">
                      {r.how === 'closed' ? <span className="mark closed" /> : <Icon name="merge" size={13} className="recap-icon" />}
                      {r.branch ? (
                        <BranchName name={r.branch} />
                      ) : (
                        <span className="subject" title={r.subject}>
                          {r.subject}
                        </span>
                      )}
                      {r.deleted && r.branch && <span className="tag">deleted</span>}
                    </div>
                  </td>
                  <td className="muted" title={HOW[r.how].title}>
                    {HOW[r.how].label}
                  </td>
                  <td className="r num muted" title={new Date(r.at).toLocaleString()}>
                    {ago(r.at)}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      )}
      {ordered.length > LIMIT && (
        <button className="recap-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${shown.length} branches`}
        </button>
      )}
    </>
  );
}

function Threads({ mine, dots }: { mine: Session[]; dots?: boolean }) {
  return (
    <ul>
      {mine.slice(0, 3).map((s) => (
        <li key={s.id} className={dots ? 'dotted' : undefined}>
          {dots && <span className="dot" style={{ background: toolColor(s.tool) }} title={toolLabel(s.tool)} />}
          <ThreadLink s={s} />
          <span className="muted num">{ago(s.updatedAt)}</span>
        </li>
      ))}
      {mine.length > 3 && <li className="muted">+{mine.length - 3} more</li>}
    </ul>
  );
}

function Lane({
  tool,
  v,
  rows,
  families,
  loose,
  repo,
  open,
  windowLabel,
}: {
  tool: string;
  v: ViewModel;
  rows: { r: BranchRow; mine: Session[] }[];
  families: Family[];
  loose: Loose[];
  /** The project has a git repository, so branches apply. */
  repo: boolean;
  open: (b: string) => void;
  windowLabel: string;
}) {
  const all = [...new Set([...families.flatMap((f) => [f.owner, ...f.others]), ...rows.flatMap((x) => x.mine), ...loose.flatMap((x) => x.mine)])];
  const live = all.filter((s) => s.live).length;
  const branchCount = rows.length + families.reduce((n, f) => n + f.open.length + f.done.length, 0);
  // Families and single branches together, newest thread first.
  const items = [...families.map((f) => ({ t: f.owner.updatedAt, f, x: undefined })), ...rows.map((x) => ({ t: x.mine[0].updatedAt, f: undefined, x }))].sort((a, b) => b.t - a.t);
  return (
    <section className="lane">
      <div className="lane-head">
        <span className="dot" style={{ background: toolColor(tool), width: 10, height: 10 }} />
        {toolLabel(tool)}
        <span className="stats num">
          {repo && `${branchCount} branch${branchCount === 1 ? '' : 'es'} · `}
          {all.length} session{all.length === 1 ? '' : 's'}
          {live ? ` · ${live} open` : ''}
        </span>
      </div>
      <div className="lane-body">
        {all.length === 0 && (
          <div className="empty">
            No {toolLabel(tool)} threads · {windowLabel.toLowerCase()}
          </div>
        )}
        {items.slice(0, LANE_LIMIT).map(({ f, x }) => {
          if (f) return <FamilyCard key={`f:${f.owner.id}`} f={f} v={v} tool={tool} open={open} />;
          const { r, mine } = x!;
          const others = [...new Set(r.sessions.filter((s) => s.tool !== tool).map((s) => s.tool))];
          const top = mine[0];
          return (
            <div key={r.b.name} className="bcard" onClick={() => open(r.b.name)}>
              <div className="bcard-top">
                <StatusChip status={top.status} />
                <BranchName name={r.b.name} short />
                <AheadBehind b={r.b} base="base" />
              </div>
              {r.b.state !== 'working' && r.b.state !== 'active' && !r.b.isBase && (
                <div style={{ marginTop: 2 }}>
                  <StateBadge workingSeenAt={r.b.workingSeenAt} state={r.b.state} evidence={r.b.evidence} />
                </div>
              )}
              <Threads mine={mine} />
              {(others.length > 0 || r.dirty > 0 || r.b.near) && (
                <div className="also">
                  {others.map((t) => (
                    <span key={t} className="tag warn" title="Another tool is also working on this branch">
                      also {toolLabel(t)}
                    </span>
                  ))}
                  {r.dirty > 0 && <span className="tag">{r.dirty} uncommitted</span>}
                  {r.b.near && (
                    <span className="tag" title="Detached checkout; closest branch">
                      near {r.b.near}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {items.length > LANE_LIMIT && <div className="lane-more muted">+{items.length - LANE_LIMIT} more in Branches</div>}
        {loose.map(({ folder, mine }) => (
          <div key={folder} className="bcard loose" title={folder ? tildify(folder) : 'Their checkouts were deleted, so their branch is unknown'}>
            <div className="bcard-top">
              <StatusChip status={mine[0].status} />
              <span className="branch-name">{folder ? folder.split('/').pop() : 'Deleted checkouts'}</span>
              <span className="muted">{!folder ? 'folder gone' : repo ? 'no branch' : 'folder'}</span>
            </div>
            <Threads mine={mine} />
          </div>
        ))}
      </div>
    </section>
  );
}

/** One branch in a feature lane: who is on it, from any tool. */
function FeatureBranch({ r, open }: { r: BranchRow; open: (b: string) => void }) {
  const tools = [...new Set(r.sessions.map((s) => s.tool))];
  return (
    <div className="bcard" onClick={() => open(r.b.name)}>
      <div className="bcard-top">
        <StatusChip status={r.sessions[0].status} />
        <BranchName name={r.b.name} short />
        {tools.map((t) => (
          <span key={t} className="dot" style={{ background: toolColor(t) }} title={`${toolLabel(t)} · ${r.sessions.filter((s) => s.tool === t).length}`} />
        ))}
        <AheadBehind b={r.b} base="base" />
      </div>
      <Threads mine={r.sessions} dots={tools.length > 1} />
    </div>
  );
}

/**
 * Who is working where, by feature: answers "is anyone on Invoice Preview right now" in one look.
 * A branch counts toward every feature it is attached to; Now features with nobody on them are named
 * underneath, since an empty lane says as much as a busy one.
 */
function FeatureLanes({ v, work, open, openFeature, windowLabel }: { v: ViewModel; work: WorkView; open: (b: string) => void; openFeature: (id: string) => void; windowLabel: string }) {
  const rows = v.rows.filter((r) => !r.b.isBase && r.sessions.length > 0);
  const byName = new Map(rows.map((r) => [r.b.name, r]));
  const claimed = new Set<string>();
  const lanes = work.features
    .map((f) => ({
      f,
      rows: f.branches.map((b) => byName.get(b)).filter((r): r is BranchRow => !!r),
    }))
    .filter((x) => x.rows.length > 0)
    .map((x) => {
      x.rows.forEach((r) => claimed.add(r.b.name));
      x.rows.sort((a, b) => b.sessions[0].updatedAt - a.sessions[0].updatedAt);
      return {
        ...x,
        at: x.rows[0].sessions[0].updatedAt,
        live: x.rows.some((r) => r.sessions.some((s) => s.live)),
      };
    })
    .sort((a, b) => Number(b.live) - Number(a.live) || b.at - a.at);
  const other = rows.filter((r) => !claimed.has(r.b.name)).sort((a, b) => b.sessions[0].updatedAt - a.sessions[0].updatedAt);
  const idle = work.features.filter((f) => f.lane === 'now' && f.counts.remaining > 0 && !lanes.some((l) => l.f.id === f.id));
  const head = (f: FeatureView) => (
    <div className="lane-head clickable" onClick={() => openFeature(f.id)} title={`${f.title} · open the feature`}>
      <span className="tag base">{f.key}</span>
      <span className="lane-title">{f.title}</span>
      <span className="stats num">
        {f.counts.done}/{f.counts.total - f.counts.dropped}
      </span>
      <HealthPill f={f} short />
    </div>
  );
  return (
    <>
      <div className="lanes by-feature">
        {lanes.length === 0 && other.length === 0 && <div className="empty">Nobody on a branch · {windowLabel.toLowerCase()}</div>}
        {lanes.map(({ f, rows }) => (
          <section key={f.id} className="lane">
            {head(f)}
            <div className="lane-body">
              {rows.slice(0, LANE_LIMIT).map((r) => (
                <FeatureBranch key={r.b.name} r={r} open={open} />
              ))}
              {rows.length > LANE_LIMIT && <div className="lane-more muted">+{rows.length - LANE_LIMIT} more in the feature</div>}
            </div>
          </section>
        ))}
        {other.length > 0 && (
          <section className="lane">
            <div className="lane-head">
              <span className="lane-title">No feature</span>
              <span className="stats num">
                {other.length} branch{other.length === 1 ? '' : 'es'}
              </span>
            </div>
            <div className="lane-body">
              {other.slice(0, LANE_LIMIT).map((r) => (
                <FeatureBranch key={r.b.name} r={r} open={open} />
              ))}
              {other.length > LANE_LIMIT && <div className="lane-more muted">+{other.length - LANE_LIMIT} more in Branches</div>}
            </div>
          </section>
        )}
      </div>
      {idle.length > 0 && (
        <div className="idle-now muted">
          Nobody on {idle.length === 1 ? 'this Now feature' : `these ${idle.length} Now features`}:{' '}
          {idle.map((f, i) => (
            <span key={f.id}>
              {i > 0 && ', '}
              <button className="link-btn" onClick={() => openFeature(f.id)} title={f.title}>
                {f.key}
              </button>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

const LANES_BY = 'nethos-lanes-by';

export function OverviewView({ inbox,openInbox,
  v,
  filters,
  open,
  goto,
  health,
  work,
  waiting,
  openFeature,
  windowDays,
  openThread,
  notify,
  widgetAsk,
  clearWidgetAsk, previewJob, clearPreview,
}: {
  inbox?: import('../api').FollowView;
  openInbox?:(id?:string,message?:string)=>void;
  v: ViewModel;
  filters: Filters;
  open: (b: string) => void;
  openFeature: (id: string) => void;
  goto: (tab: string) => void;
  health?: BaseHealth;
  work?: WorkView;
  /** Threads waiting on you, from the coordinator. */
  waiting?: number;
  /** How far back the scan reaches, in days. */
  windowDays?: number;
  openThread?: (id: string) => void;
  notify: (m: string) => void;
  widgetAsk?: string; previewJob?:DesignJob; clearPreview?:()=>void;
  clearWidgetAsk?: () => void;
}) {
  // The tiles count the whole project whatever the filters: a headline must not change meaning with a filter.
  const threads = v.project.sessionIds.map((id) => v.byId.get(id)).filter((s): s is Session => !!s && s.kind === 'main' && !s.closed);
  const live = threads.filter((s) => s.live);
  const busy = threads.filter(s => workingAt(s.status, Date.now()));
  const branches = v.project.branches.filter((b) => !b.isBase && OPEN_STATES.includes(b.state));
  // Ready is counted on evidence; an idle branch the evidence does not back is counted beside it.
  const count = (st: string) => branches.filter((b) => (st === 'ready' ? isReady(b) : b.state === st)).length;
  const idle = branches.filter((b) => b.state === 'ready' && !isReady(b)).length;
  const slowest = slowestFeature(work);
  const windowLabel = SHOWS.find((w) => w.id === filters.show)?.label ?? '';
  const now = work?.features.filter((f) => f.lane === 'now') ?? [];
  const repo = !!v.project.commonDir;
  const planned = work?.features.some((f) => f.hasStatus);
  const [by, setBy] = useState<'tool' | 'feature'>(() => {
    try {
      return localStorage.getItem(LANES_BY) === 'feature' ? 'feature' : 'tool';
    } catch {
      return 'tool';
    }
  });
  const pickBy = (b: 'tool' | 'feature') => {
    setBy(b);
    try {
      localStorage.setItem(LANES_BY, b);
    } catch {
      // Remembering the choice is a convenience.
    }
  };
  // By feature needs a repository's branches and features to put them under.
  const byFeature = by === 'feature' && repo && !!work?.features.length;

  const availableLanes = ['claude', 'codex', 'cursor']
    .filter((t) => filters.tools.includes(t))
    .map((tool) => {
      const { families, taken } = repo ? threadFamilies(v, tool, filters) : { families: [], taken: new Set<string>() };
      return {
        tool,
        families,
        rows: v.rows
          .filter((r) => !taken.has(r.b.name))
          .map((r) => ({ r, mine: r.sessions.filter((s) => s.tool === tool) }))
          .filter((x) => x.mine.length > 0)
          .sort((a, b) => b.mine[0].updatedAt - a.mine[0].updatedAt),
        loose: looseThreads(v, tool),
      };
    });

  const tracked = work?.trackers.filter(t => t.enabled && (t.id === 'jira' || t.id === 'linear' || (t.id === 'docs' && t.config.ledgerFiles))) ?? [];
  const populated = availableLanes.filter(l=>l.families.length||l.rows.length||l.loose.length);
  const lanes = populated.length ? populated : availableLanes;
  const hot = v.project.signals.filter((s) => s.rule === 'shared-branch' || s.severity === 'risk').slice(0, 6);

  return (
    <OpenThread.Provider value={openThread ?? (() => {})}>
      {health && (
        <div className={`health-strip ${health.verdict}`} onClick={() => goto('health')}>
          <VerdictPill v={health.verdict} />
          <span>
            <code>{health.branch}</code> · {health.summary}
          </span>
          <span className="spacer" />
          <span className="muted">
            {health.landings.length} landed this week
            {health.reverts.length ? ` · ${health.reverts.length} revert${health.reverts.length > 1 ? 's' : ''}` : ''} →
          </span>
        </div>
      )}
      <div className="kpis" style={{gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,175px),1fr))'}}>
        <button type="button" className="kpi tone-gold section-surface" onClick={() => goto('coord')}>
          <span className="label">Waiting on you</span>
          <span className="value">{waiting??threads.filter(s => s.status?.status === 'needs-you').length}</span>
          <span className="foot">
            {busy.length ? `${busy.length} working right now` : 'none mid-turn'} · {live.length} open
          </span>
        </button>
        {repo ? (
          <>
            <button type="button" className="kpi" onClick={() => goto('work')}>
              <span className="label">Open branches</span>
              <span className="value">{branches.length}</span>
              <span className="foot">
                {count('working')} working · {count('active')} in progress
              </span>
            </button>
            <button type="button" className="kpi" onClick={() => goto('merge')}>
              <span className="label">Merge order</span>
              <span className="value">{count('ready')}</span>
              <span className="foot">
                local candidates · {idle ? `${idle} idle · ` : ''}
                {count('stalled')} stalled
              </span>
            </button>
          </>
        ) : (
          <button type="button" className="kpi" onClick={() => goto('work')}>
            <span className="label">Open threads</span>
            <span className="value">{threads.filter((s) => s.activity !== 'idle').length}</span>
            <span className="foot">active this week · no git repository, so no branches to merge</span>
          </button>
        )}
        {planned && <><button type="button" className="kpi" onClick={() => goto('plan')}>
          <span className="label">Tickets done · 7 days</span>
          <span className="value">{work ? work.progress.incomplete ? '—' : work.velocity.done7 : '…'}</span>
          <span className="foot">{work?.progress.incomplete ? 'Source refresh incomplete' : work ? `${work.velocity.estimates?.complete ? `${work.velocity.sp7} estimate units · ` : ''}${work.velocity.done30} in 30 days` : 'reading trackers'}</span>
        </button>
        <button type="button" className="kpi tone-indigo section-surface" onClick={() => goto('forecast')}>
          <span className="label">Now + Next done in</span>
          <span className="value" style={{ fontSize: 20 }}>
            {!work ? '…' : work.progress.incomplete ? 'Awaiting refresh' : planned ? forecastText(work.velocity.forecast) : 'No plan yet'}
          </span>
          <span className="foot">
            {!work ? '' : work.progress.incomplete ? work.velocity.forecastWhy : !planned ? 'no tracker has found any tickets' : work.velocity.forecast ? `${work.velocity.remaining.tickets} tickets · 85% of replays by ${dateIn(work.velocity.forecast.p85)}` : work.velocity.forecastWhy || ''}
          </span>
          {slowest && !work?.progress.incomplete && <SlowestNote f={slowest} />}
        </button></>}
      </div>

      {tracked.length > 0 && <div className="tw-overview-scope">
        <strong>Tracked work</strong>
        <div>{tracked.map(t => <div key={t.id}>
          <span>{t.label} · {t.tickets} ticket{t.tickets === 1 ? '' : 's'}</span>
          {(t.error || t.complete === false) && <span className="warn-text"> · Check refresh</span>}
          {scopeSummary(t) && <span className="muted"> · {scopeSummary(t)}</span>}
        </div>)}</div>
        <button className="btn small" onClick={() => goto('plan')}>Open Plan</button>
      </div>}

      {openInbox && <InboxSummary key={'inbox-'+v.project.id} project={v.project.id} view={inbox} open={openInbox} notify={notify}/>}
      <ProjectWidgets previewJob={previewJob} clearPreview={clearPreview} key={v.project.id} project={v.project} nav={{ project: (_id, tab, branch) => { if (branch) open(branch); else if (tab) goto(tab); }, thread: (id) => openThread?.(id) }} notify={notify} startAsk={widgetAsk} clearStartAsk={clearWidgetAsk} />

      {now.length > 0 && (
        <>
          <div className="section-title">
            Features in flight <span className="hint">the Now lane · click one in Plan for tickets and order</span>
          </div>
          <div className="chips">
            {now.slice(0, 14).map((f) => (
              <span key={f.id} className="fchip" onClick={() => goto('plan')} title={`${f.title} · ${f.counts.remaining} tickets left`}>
                <span className="tag base">{f.key}</span>
                <span className="t">{f.title}</span>
                <span className="muted num">
                  {f.counts.done}/{f.counts.total - f.counts.dropped}
                </span>
                <HealthPill f={f} short />
              </span>
            ))}
          </div>
        </>
      )}

      {hot.length > 0 && (
        <>
          <div className="section-title">
            Needs a look <span className="hint">collisions and high-risk drift</span>
          </div>
          <div className="hot">
            {hot.map((s) => s.overlap ? <BranchComparison openThread={openThread} repo={v.project} key={s.id} overlap={s.overlap} open={open} /> : (
              <div key={s.id} className={`hotcard ${s.severity}`} onClick={() => s.branch && open(s.branch)}>
                <div className="t">{s.title}</div>
                <div className="ink2">{s.detail}</div>
                {s.sessionIds && (
                  <div className="kv">
                    {[...new Set(s.sessionIds.map((id) => v.byId.get(id)?.tool).filter(Boolean))].map((t) => (
                      <ToolTag key={t} tool={t!} count={s.sessionIds!.filter((id) => v.byId.get(id)?.tool === t).length} />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}

      {repo && filters.show === 'done' ? (
        <MergedRecap v={v} filters={filters} open={open} windowDays={windowDays} />
      ) : (
        <>
          <div className="section-title with-control">
            Who is working where{' '}
            <span className="hint">
              {!repo
                ? `folders per tool · ${windowLabel.toLowerCase()}`
                : byFeature
                  ? `branches per feature · ${windowLabel.toLowerCase()} · click a feature or branch for details`
                  : `branches per tool · ${windowLabel.toLowerCase()} · click a branch for details`}
            </span>
            {repo && !!work?.features.length && (
              <div className="seg small">
                <button className={!byFeature ? 'sel' : ''} onClick={() => pickBy('tool')}>
                  By tool
                </button>
                <button className={byFeature ? 'sel' : ''} onClick={() => pickBy('feature')}>
                  By feature
                </button>
              </div>
            )}
          </div>
          {byFeature && work ? (
            <FeatureLanes v={v} work={work} open={open} openFeature={openFeature} windowLabel={windowLabel} />
          ) : (
            <div
              className="lanes"
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, lanes.length)}, minmax(0, 1fr))`,
              }}
            >
              {lanes.map((l) => (
                <Lane key={l.tool} tool={l.tool} v={v} rows={l.rows} families={l.families} loose={l.loose} repo={repo} open={open} windowLabel={windowLabel} />
              ))}
            </div>
          )}
          {repo && <MergedRecap v={v} filters={filters} open={open} days={7} windowDays={windowDays} />}
        </>
      )}
    </OpenThread.Provider>
  );
}
