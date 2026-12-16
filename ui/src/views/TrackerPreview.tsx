// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ScopeCheck, TrackerScopePreview } from '../../../src/core/work/trackers/action-types';

function TicketTotals({ checked }: { checked: ScopeCheck }) {
  const {done, remaining, dropped} = checked;
  if (done === undefined || remaining === undefined) return <span className="muted">Ticket statuses are incomplete.</span>;
  return <span>{done} done · {remaining} open{dropped > 0 && ` · ${dropped} dropped`}</span>;
}

function EstimateTotals({ checked }: { checked: ScopeCheck }) {
  const {estimated, estimable, scales} = checked;
  if (!estimable) return null;
  const known = estimated < estimable ? 'Known ' : '';
  function scaleTotals(scale: ScopeCheck['scales'][number]) {
    return checked.done === undefined
      ? `${known}${scale.unit} · ${(scale.done + scale.left).toLocaleString()} total`
      : `${known}${scale.unit} · ${scale.done.toLocaleString()} done · ${scale.left.toLocaleString()} open`;
  }
  return <div className="tw-estimate-review">
    <span className="muted">{estimated} of {estimable} estimated</span>
    {scales.length === 1 && <span>{scaleTotals(scales[0])}</span>}
    {scales.length > 1 && <details>
      <summary>Estimate scales ({scales.length})</summary>
      <ul>{scales.map(scale => <li key={scale.key}>
        <span>{scale.label || 'Estimate scale'} · {scale.example}</span>
        <span>{scaleTotals(scale)}</span>
      </li>)}</ul>
    </details>}
  </div>;
}

export function TrackerPreview({preview}: {preview: TrackerScopePreview}) {
  const failed = preview.diagnostics.some(d => d.code === 'SOURCE_READ_FAILED');
  const remote = preview.provider === 'jira' || preview.provider === 'linear';
  const empty = remote && !preview.tickets;
  const noun = preview.provider === 'linear' ? 'project' : preview.provider === 'jira' ? 'group' : 'feature';
  const summary = failed ? 'Couldn’t read the source'
    : empty ? (preview.complete ? 'No matching issues' : 'Issue count unavailable')
    : `${preview.features} ${noun}${preview.features===1?'':'s'} · ${preview.tickets} unique ticket${preview.tickets===1?'':'s'}`;
  const diagnostics = remote
    ? preview.diagnostics.filter(d => !['SCOPE_INCOMPLETE', 'HISTORY_INCOMPLETE'].includes(d.code) && (preview.complete || d.code !== 'NO_MATCHES'))
    : preview.diagnostics;
  return <section className="tw-preview tw-scope-preview" aria-label="Scope preview">
    <div role="status" className="tw-scope-check">
      {!!preview.sprintNames?.length && <strong>{preview.sprintNames.join(' · ')}</strong>}
      <strong><span className="tw-count">Preview · </span>{summary}</strong>
      {!failed && !empty && preview.checked && <>
        <TicketTotals checked={preview.checked}/>
        <EstimateTotals checked={preview.checked}/>
      </>}
      {!failed && (!preview.complete || !preview.historyComplete) && <span className="warn-text">{preview.complete ? 'Completion history is incomplete.' : empty ? 'The read was incomplete. Check access and filters, then preview again.' : 'Partial scope. These counts cover the returned work.'}</span>}
    </div>
    {(!empty || preview.complete) && preview.sample.length > 0 && <div className="tw-preview-features">
      {preview.sample.map(feature => <details key={feature.id} className="tw-preview-feature">
        <summary><strong>{feature.key}</strong> {feature.title} <span className="muted">· {feature.tickets} ticket{feature.tickets===1?'':'s'}</span></summary>
        <div className="tw-feature-scope">
          {feature.doc ? <span className="muted">{feature.doc}</span> : feature.area && feature.area !== feature.title && <span className="muted">{feature.area}</span>}
          {!!feature.related?.length && <span>Design and planning files · {feature.related.join(' · ')}</span>}
          {(!remote || feature.tickets > 0) && (!preview.checked || preview.features > 1 || preview.tickets !== feature.tickets) && <>
            <TicketTotals checked={feature.checked}/>
            <EstimateTotals checked={feature.checked}/>
          </>}
          {feature.examples.length > 0 && <>
            <strong>{feature.examples.length < feature.tickets ? `First ${feature.examples.length} of ${feature.tickets} counted tickets` : 'Counted tickets'}</strong>
            <ul className="tw-sample-tickets">{feature.examples.map(ticket => <li key={ticket.key + ticket.title}>
              <span><b>{ticket.key}</b> {ticket.title}</span>
              <span className="muted">{ticket.state}{ticket.estimate === undefined ? ' · Unestimated' : ` · ${ticket.estimate.toLocaleString()}`}</span>
            </li>)}</ul>
          </>}
        </div>
      </details>)}
    </div>}
    {diagnostics.map(d => <span key={d.code+d.message} className="muted">{d.message}</span>)}
  </section>;
}
