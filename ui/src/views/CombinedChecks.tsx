// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import { combination, matchesCheck, pendingCheck, outcomes, type CheckDraft, type CombinedCheck } from '../../../src/core/landing/combined';
import type { Observation } from '../../../src/core/landing/plan';
import { Icon } from '../icons';

interface Props {
  o: Observation;
  checks: CombinedCheck[];
  current: boolean;
  busy: boolean;
  save: (draft: CheckDraft) => Promise<boolean>;
}

function CheckResult({check, observation}: {check: CombinedCheck; observation?: Observation}) {
  const step = observation?.rows[check.through - 1];
  const when = new Date(check.at);
  return <article className="check-result" data-result={observation ? check.result : 'earlier'}>
    <div className="check-heading">
      <strong>{check.name}</strong>
      <span className="check-outcome">{outcomes[check.result]}</span>
    </div>
    <p>{check.example}</p>
    <dl className="check-pair">
      <div>
        <dt><Icon name="branch" size={14}/>Base{observation && <code>{observation.base}</code>}</dt>
        <dd>{check.baseline}</dd>
      </div>
      <div>
        <dt><Icon name="merge" size={14}/>Combined · step {check.through}{step && <code>{step.branch}</code>}</dt>
        <dd>{check.observed}</dd>
      </div>
    </dl>
    <div className="check-meta">
      <span>{observation ? 'Matches observed inputs' : 'Earlier evidence'}</span>
      <code title={check.tree}>Tree {check.tree.slice(0,12)}</code>
      <time title={when.toLocaleString()}>{when.toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'})}</time>
    </div>
  </article>;
}

function emptyDraft(through: number): CheckDraft {
  return {through, name:'', example:'', baseline:'', observed:'', result:'unresolved'};
}

function CheckEditor({o, current, busy, save, hasChecks, rerun, onSaved, choices}: Omit<Props, 'checks'> & {
  choices: number[];
  hasChecks: boolean;
  rerun?: CombinedCheck;
  onSaved: () => void;
}) {
  const [draft, set] = useState(() => emptyDraft(choices.at(-1) ?? 0));
  const [adding, edit] = useState(false);
  const observed = useRef<HTMLTextAreaElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const ref = combination(o, draft.through);
  if (!ref) return <p className="check-hint">Check the branches and resolve the first conflict before recording a result.</p>;
  const ready = [draft.name, draft.example, draft.baseline, draft.observed].every(v => v.trim());
  function begin(previous?: CombinedCheck) {
    if (previous) {
      const {through, name, example, baseline} = previous;
      set({...emptyDraft(through), name, example, baseline});
    }
    edit(true);
    requestAnimationFrame(() => (previous ? observed : name).current?.focus());
  }
  async function record() {
    if (!busy && current && ready && await save(draft)) {
      set(emptyDraft(choices.at(-1) ?? 0));
      edit(false);
      onSaved();
    }
  }
  if (hasChecks && !adding) return <div className="check-tools">
    {rerun && <button className="btn small" type="button" disabled={busy} onClick={() => begin(rerun)}>
      <Icon name="refresh" size={14}/>Record rerun
    </button>}
    <button className="btn small" type="button" disabled={busy || !current} onClick={() => begin()}>
      <Icon name="plus" size={14}/>Record another check
    </button>
  </div>;
  return <fieldset disabled={!current || busy} className="check-editor">
    <legend>Record a manual check</legend>
    <div className="check-fields">
      <label>Check name
        <input ref={name} className="field" maxLength={100} value={draft.name}
          placeholder="Legacy sign-in" onChange={e => set({...draft, name:e.target.value})}/>
      </label>
      <label>Last included step
        <select className="field" value={draft.through} onChange={e =>
          set({...draft, through:Number(e.target.value), result:'unresolved', observed:''})}>
          {choices.map(n => <option key={n} value={n}>{n} · {o.rows[n-1].branch}</option>)}
        </select>
      </label>
    </div>
    <details className="check-verify">
      <summary>Verify checkout against tree <code>{ref.tree.slice(0,12)}</code></summary>
      <p>In the clean integration checkout, run <code>git rev-parse HEAD^{'{tree}'}</code>. Confirm the full ID matches before recording.</p>
      <code>{ref.tree}</code>
    </details>
    <label>Test input or scenario
      <input className="field" maxLength={500} value={draft.example}
        placeholder="An older client sends only the legacy header" onChange={e => set({...draft, example:e.target.value})}/>
    </label>
    <div className="check-fields">
      <label><span><Icon name="branch" size={14}/>Base result <code>{o.base}</code></span>
        <textarea className="field" rows={2} maxLength={500} value={draft.baseline}
          placeholder="200 · Request accepted" onChange={e => set({...draft, baseline:e.target.value})}/>
      </label>
      <label><span><Icon name="merge" size={14}/>Combined result <code>{o.rows[draft.through-1].branch}</code></span>
        <textarea ref={observed} className="field" rows={2} maxLength={500} value={draft.observed}
          placeholder="401 · Legacy header rejected" onChange={e => set({...draft, observed:e.target.value})}/>
      </label>
    </div>
    <div className="check-fields">
      <label>Outcome
        <select className="field" value={draft.result} onChange={e => set({...draft, result:e.target.value as CheckDraft['result']})}>
          {Object.entries(outcomes).map(([k,label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      <div className="check-tools">
        {hasChecks && <button type="button" className="btn ghost small" onClick={() => {
          edit(false);
          set(emptyDraft(choices.at(-1) ?? 0));
        }}>Cancel</button>}
        <button type="button" className="btn primary" disabled={!ready} onClick={() => void record()}>Record manual result</button>
      </div>
    </div>
  </fieldset>;
}

export function CombinedChecks({o, checks, current, busy, save}: Props) {
  const heading = useRef<HTMLElement>(null);
  const choices = o.rows.flatMap((_, i) => combination(o, i+1) ? [i+1] : []);
  // Refreshing a thread status or CI alone should not erase work in the editor.
  const identity = combination(o, choices.at(-1) ?? 0)?.inputs;
  const matching = current ? checks.filter(c => matchesCheck(o,c)) : [];
  const pending = pendingCheck(o,matching);
  const full = matching.find(c => c.through === o.rows.length);
  // A passing example must never hide an unrelated open finding.
  const featured = pending ?? full ?? matching[0] ?? checks[0];
  const history = checks.filter(c => c !== featured);
  const result = (check: CombinedCheck) =>
    <CheckResult check={check} observation={matching.includes(check) ? o : undefined}/>;
  return <details className="combined-check">
    <summary ref={heading}>
      <Icon name="compare" size={17}/>
      <strong>Combined checks</strong>
      <span role="status" data-result={pending?.result ?? full?.result}>
        {pending ? 'Needs review · step '+pending.through+' of '+o.rows.length :
          full ? 'Manual result · full order' : !current ? 'Recheck branches' :
          !choices.length ? 'Resolve the first step' : choices.length<o.rows.length ? 'Test through step '+choices.length :
          o.rows.length===1 ? 'Record a test' : 'Record a test for all '+o.rows.length+' steps'}
      </span>
      <Icon name="chevronDown" className="check-chevron" size={15}/>
    </summary>
    <div className="check-content">
      {!current && <div className="landing-issue">Use Check now to verify the current branches before recording a result.</div>}
      {featured && result(featured)}
      {history.length > 0 && <details className="check-history">
        <summary>Other manual results ({history.length})</summary>
        {history.map((check,i) => <div key={check.at+'-'+i}>{result(check)}</div>)}
      </details>}
      <p className="check-hint">{pending ? 'Rerun the same example on both versions.' :
        'Run the same test on the base and combined tree.'} Manual results never clear CI or grant approval.</p>
      <CheckEditor key={identity} choices={choices} o={o} current={current} busy={busy} save={save}
        hasChecks={!!checks.length} rerun={pending} onSaved={() => heading.current?.focus()}/>
    </div>
  </details>;
}
