// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { StatusChip } from '../StatusChip';
import { promptDisplay } from '../codexDisplay';
import type { ViewModel } from '../model';
import type { CoordView, Session, ThreadView } from '../api';
import { BranchName, SessionTag } from '../bits';
import type { Track } from './Work';
import { ago, shortPath } from '../format';

const KIND_LABEL: Record<string, string> = { subagent: 'subagent', review: 'review', automation: 'scripted', side: 'side chat' };

/** The first line of a message that says something, without Markdown marks. */
function headline(text?: string): string {
  const line = (text ?? '')
    .split('\n')
    .map((l) => l.replace(/^[#>*\-\s]+/, '').replace(/[*_`]/g, '').trim())
    .find((l) => l.length > 2);
  return line ?? '';
}

/** What a thread is doing or last said: the coordinator's reading when it watches the thread, else your last message. */
function standing(s: Session, t?: ThreadView): { who: string; text: string } | undefined {
  if (t) {
    if (t.phase === 'working') return t.running ? { who: 'now', text: `running ${t.running.tool}` } : t.lastAsk ? { who: 'on', text: headline(promptDisplay(s.tool, t.lastAsk)) } : undefined;
    if (t.phase === 'stopped') return { who: 'now', text: 'stopped mid-turn' };
    if (t.phase === 'approval') return { who: 'waits on', text: t.waiting ?? 'your approval' };
    const said = headline(t.question?.text ?? t.reply);
    if (said) return { who: t.phase === 'asked' ? 'asks' : 'said', text: said };
  }
  const mine = s.lastPrompt && s.lastPrompt !== s.title ? s.lastPrompt : undefined;
  return mine ? { who: 'you', text: headline(promptDisplay(s.tool, mine)) } : s.note ? { who: 'did', text: s.note } : undefined;
}

export function SessionsView({ v, open, track, openThread, coord }: { v: ViewModel; open: (b: string) => void; track: Track; openThread: (id: string) => void; coord?: CoordView }) {
  if (!v.visible.length) return <div className="empty">No threads match these filters.</div>;
  // A project with no repository has no branches to show.
  const repo = !!v.project.commonDir;
  const byId = new Map((coord?.threads ?? []).map((t) => [t.id, t]));
  return (
    <table className="table threads-table">
      <thead>
        <tr>
          <th>Thread</th>
          <th>Where it stands</th>
          <th>Tool</th>
          {repo && <th>Branch</th>}
          <th className="r" title="Messages you sent">
            Turns
          </th>
          <th className="r">Active</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {v.visible.slice(0, 400).map((s) => {
          const t = byId.get(s.id);
          const st = standing(s, t);
          return (
            <tr key={s.id} onClick={() => openThread(s.id)} title="Open this thread: its last exchange and a reply box">
              <td className="grow" style={{ width: '46%' }}>
                <div className="thr-title" title={s.title}>
                  {s.title}
                </div>
                {st && (
                  <div className="thr-line muted" title={st.text}>
                    <span className="thr-who">{st.who}</span> {st.text}
                  </div>
                )}
              </td>
              <td>
                <StatusChip status={s.status} />
              </td>
              <td>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <SessionTag session={s} />
                  {s.kind !== 'main' && <span className="tag">{KIND_LABEL[s.kind]}</span>}
                </div>
                {s.model && (
                  <div className="muted thr-model" title="The model and reasoning effort this thread is set to">
                    {s.model}
                    {s.effort ? ` · ${s.effort}` : ''}
                  </div>
                )}
              </td>
              {repo && (
                <td className="grow" style={{ width: '24%' }}>
                  {s.branch ? (
                    <button
                      className="link-quiet thr-branch"
                      title={`${s.branch} · open the branch`}
                      onClick={(e) => {
                        e.stopPropagation();
                        open(s.branch!);
                      }}
                    >
                      <BranchName name={s.branch} block />
                    </button>
                  ) : (
                    <div className="muted">unknown</div>
                  )}
                  <div className="muted mono thr-model" title={s.cwd}>
                    {s.meta?.cwdMissing ? 'folder deleted' : shortPath(s.worktreePath ?? s.cwd)}{s.meta?.cwdAccessDenied && ' · access blocked'}
                  </div>
                </td>
              )}
              <td className="r num muted">{s.stats?.turns ?? '—'}</td>
              <td className="r muted num" title={`started ${ago(s.createdAt)} ago`}>
                {ago(s.updatedAt)}
              </td>
              <td className="r row-action">
                {s.kind === 'main' ? <button className="btn ghost small" onClick={e => {
                  e.stopPropagation();
                  openThread(s.id);
                }}>Open thread</button> : <button
                  className="btn ghost small"
                  title={s.closed ? 'Track this thread again' : 'Stop tracking this thread here. The thread stays in its tool.'}
                  onClick={(e) => {
                    e.stopPropagation();
                    track({ sessions: [s.id], closed: !s.closed });
                  }}
                >
                  {s.closed ? 'Reopen' : 'Close'}
                </button>}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
