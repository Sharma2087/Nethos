// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { STATUS_LIMITS } from '../../src/core/status';
import type { Branch, Session, Signal } from './api';
import { stateText } from './format';

export const TOOL_VARS: Record<string, string> = { claude: 'var(--claude)', codex: 'var(--codex)', cursor: 'var(--cursor)' };
export const TOOL_LABEL: Record<string, string> = { claude: 'Claude', codex: 'Codex', cursor: 'Cursor' };

export const toolColor = (t: string) => TOOL_VARS[t] ?? 'var(--ink-3)';
export const toolLabel = (t: string) => TOOL_LABEL[t] ?? t;

/**
 * A branch name with its kind prefix (`claude/`, `feature/`) dimmed, so the part that names the work
 * stands out; `short` drops the prefix where space is tight. The full name is always on hover.
 */
export function BranchName({ name, short, block, style }: { name: string; short?: boolean; block?: boolean; style?: React.CSSProperties }) {
  const cut = name.indexOf('/');
  const prefix = cut > 0 && cut <= 12 ? name.slice(0, cut + 1) : '';
  const Tag = block ? 'div' : 'span';
  return (
    <Tag className="branch-name" title={name} style={style}>
      {prefix && !short && <span className="branch-prefix">{prefix}</span>}
      {name.slice(prefix.length)}
    </Tag>
  );
}

/** Tool identity is always a colored dot plus its name, never color alone. */
export function ToolTag({ tool, count }: { tool: string; count?: number }) {
  return (
    <span className="tag tool">
      <span className="dot" style={{ background: toolColor(tool) }} />
      {toolLabel(tool)}
      {count !== undefined && count > 1 && <span className="muted">×{count}</span>}
    </span>
  );
}

export function ToolTags({ sessions }: { sessions: Session[] }) {
  const counts = new Map<string, number>();
  for (const s of sessions) counts.set(s.tool, (counts.get(s.tool) ?? 0) + 1);
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
      {[...counts].map(([t, n]) => (
        <ToolTag key={t} tool={t} count={n} />
      ))}
    </span>
  );
}

export function AheadBehind({ b, base }: { b: Branch; base: string }) {
  if (b.isBase) return <span className="tag base">base</span>;
  if (b.ahead === undefined) return <span className="muted">—</span>;
  return (
    <span className="ab" title={`${b.ahead} commits not in ${base} · ${b.behind} commits in ${base} not here`}>
      <span className="a">+{b.ahead}</span> <span className="b">−{b.behind}</span>
    </span>
  );
}

const SEV_ICON = { risk: '!', warn: '!', info: 'i' } as const;
const SEV_LABEL = { risk: 'Risk', warn: 'Warning', info: 'Note' } as const;

export function SignalRow({ s, onClick }: { s: Signal; onClick?: () => void }) {
  return (
    <div className="sig" onClick={onClick}>
      <span className={`icon ${s.severity}`} aria-label={SEV_LABEL[s.severity]}>
        {SEV_ICON[s.severity]}
      </span>
      <div style={{ minWidth: 0 }}>
        <div className="t">{s.title}</div>
        <div className="d">{s.detail}</div>
      </div>
      <span className={`tag ${s.severity}`} style={{ marginLeft: 'auto', alignSelf: 'flex-start' }}>
        {SEV_LABEL[s.severity]}
      </span>
    </div>
  );
}

export function Spinner() {
  return <span className="spin" />;
}

/** Lifecycle state as a dot plus words; the color never carries it alone. */
export function StateBadge({ state, evidence, workingSeenAt }: { state: string; workingSeenAt?: number; evidence?: { verdict: string; summary: string } }) {
  const t = state === 'working' && workingSeenAt && Date.now() - workingSeenAt >= STATUS_LIMITS.unseenMs
    ? { cls: 'unverified', label: 'Not seen since ' + new Date(workingSeenAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), title: 'The branch has no fresh observation.' }
    : stateText(state, evidence);
  return (
    <span className={`state ${t.cls}`} title={t.title}>
      <span className="dot" />
      {t.label}
    </span>
  );
}

/** Done share of a feature's tickets, with the count beside it. */
export function Progress({ done, total, label }: { done: number; total: number; label?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className="progress" title={`${done} of ${total} done`}>
      <span className="bar">
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="num muted">{label ?? `${done}/${total}`}</span>
    </span>
  );
}
