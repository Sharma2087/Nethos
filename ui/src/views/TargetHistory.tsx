// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { BaseHealth } from '../api';
import type { HistoryEntry } from '../../../src/core/health/history';
import { Icon } from '../icons';

function HistoryRows({ entries, project }: { entries: HistoryEntry[]; project?: string }) {
  return <ol className="target-log">
    {entries.map(c => <li key={c.sha}>
      {c.request && project
        ? <a target="_blank" rel="noreferrer" href={project + '/-/merge_requests/' + c.request}
            aria-label={'Open GitLab merge request !' + c.request}><code>!{c.request}</code></a>
        : <code title={c.sha}>{c.request ? '!' + c.request : c.sha.slice(0, 8)}</code>}
      <span title={c.subject}>{c.source || c.subject}</span>
      {c.request && <code title={c.sha}>{c.sha.slice(0, 8)}</code>}
      <time dateTime={new Date(c.at).toISOString()} title={new Date(c.at).toLocaleString()}>
        {new Date(c.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
      </time>
    </li>)}
  </ol>;
}

export function TargetHistory({ health: h, localDetails = false }: { health: BaseHealth; localDetails?: boolean }) {
  const history = h.history;
  if (!history) return null;
  const { ref, remote, head, issue, entries } = history;
  const mr = history.kind === 'gitlab';
  const target = mr && remote && h.ci?.find(c => c.target.provider === 'gitlab' && c.target.remote === remote)?.target;
  const project = target ? 'https://' + target.host + '/' + target.project : undefined;
  const source = remote ? 'Saved ' + (mr ? 'GitLab' : remote) : 'Local';
  const sync = remote && h.sync.find(s => s.remote === remote);
  const count = entries.length;
  const unit = mr ? 'merged MR' : 'merge commit';
  const gap = sync && [
    sync.ahead && sync.ahead.toLocaleString() + (sync.ahead === 1 ? ' commit ahead' : ' commits ahead'),
    sync.behind && sync.behind.toLocaleString() + (sync.behind === 1 ? ' commit behind' : ' commits behind'),
  ].filter(Boolean).join(' · ');
  return <details className="target-history">
    <summary>
      <Icon name="merge" size={15}/>
      <strong>{issue || (count ? count + ' ' + unit + (count === 1 ? '' : 's') :
        mr ? 'No matching MR records' : 'No merge commits')}</strong>
      <span>{!issue && '10 days · '}{source} history</span>
      {!localDetails && gap && <span className="target-gap">Local {gap}</span>}
      <span className="target-expand"><span>View history</span><span>Hide history</span> <Icon name="chevronRight" size={14}/></span>
    </summary>
    <div className="target-evidence">
      <div>
        <code>{ref}{head && ' · ' + head.slice(0, 8)}</code>
        {!issue && <> · {h.landings.length} in the last 7 days</>}
      </div>
      <p>{issue ? 'Check that the target is available locally and refresh Health.' :
        mr ? 'Based on Git commits naming this target and a project MR. Squashes and custom messages may be missing.' :
        'Counts first-parent merge commits. These can include syncs and omit fast-forwards and squashes.'}</p>
      {!!count && <HistoryRows entries={entries} project={project}/>}
      {localDetails && h.head && <>
        <div>Local <code>{h.branch} · {h.head.sha.slice(0, 8)}</code>
          {h.direct7 !== undefined && <> · {h.direct7} non-merge {h.direct7 === 1 ? 'commit' : 'commits'} on the first-parent line in 7 days</>}
        </div>
        {!!h.reverts.length && <>
          <div>Revert messages · 14 days</div>
          <HistoryRows entries={h.reverts}/>
        </>}
      </>}
    </div>
  </details>;
}
