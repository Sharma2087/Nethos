// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useId, useState } from 'react';
import { contextWindowChoices, supportsContextWindow } from '../../src/core/modelContext';
import type { ModelOption, ToolModels } from './api';
import { canKeepEffort, changedModel, effortLabel, modelEfforts } from './askChoices';

const GROUPS: { from: ModelOption['from']; label: string }[] = [
  { from: 'catalog', label: 'Provider catalog' },
  { from: 'account', label: 'Account models' },
  { from: 'threads', label: 'Previously used' },
];

function tokensLabel(tokens: number): string {
  if (tokens % 1_000_000 === 0) return `${tokens / 1_000_000}M tokens`;
  if (tokens % 1_000 === 0) return `${tokens / 1_000}K tokens`;
  return `${tokens.toLocaleString('en-US')} tokens`;
}

/**
 * Pick a model and a reasoning effort for one tool. The lists are the tool's own (see
 * src/core/models.ts); the first choice of each is "leave it as it is", worded by `keep`.
 * The efforts offered are the ones the chosen model takes.
 */
export function ModelPicker({
  catalog,
  model,
  effort,
  onChange,
  keep,
  disabled,
  error,
  retry,
  showContext = false,
  contextWindow,
}: {
  catalog?: ToolModels;
  /** '' means keep. */
  model: string;
  effort: string;
  onChange: (model: string, effort: string, contextWindow?: number) => void;
  /** What "not picking" means here: the thread's own, or the tool's default. `effortId` is that effort itself, when known. */
  keep: { model: string; modelId?: string; effort: string; effortId?: string };
  disabled?: boolean;
  error?: string;
  retry?: () => void;
  showContext?: boolean;
  contextWindow?: number;
}) {
  const [notice, setNotice] = useState('');
  const contextHelpId = useId();
  const problem = error || catalog?.error;
  const status = problem && <div className="tf-help model-pick-note" role="status">{problem}{retry && <> <button type="button" className="link-quiet" disabled={disabled} onClick={retry}>Try again</button></>}</div>;
  if (!catalog) {
    if (!problem) return <span className="muted model-pick-wait">Reading the models…</span>;
    return <>{status}{showContext && contextWindow !== undefined && <div className="model-pick-note tf-help">
      <button type="button" className="link-quiet" disabled={disabled} onClick={() => onChange(model, effort, undefined)}>Use provider default window</button>
    </div>}</>;
  }
  const tool = catalog.tool === 'codex' ? 'Codex' : 'Claude';
  const choices = catalog.models.filter(m => m.from !== 'alias');
  const chosen = choices.find(m => m.id === model);
  const effective = model ? chosen : choices.find(m => m.id === keep.modelId);
  const efforts = modelEfforts(catalog, effective);
  const windows = contextWindowChoices(effective);
  const hasWindow = contextWindow !== undefined;
  const staleWindow = showContext && hasWindow && !supportsContextWindow(effective, contextWindow);
  const contextVisible = showContext && (hasWindow || choices.some(m => contextWindowChoices(m).length > 0));
  const contextTitle = catalog.tool === 'claude' ? 'Auto-compact window' : 'Context window';
  const windowHelp = staleWindow ? 'This saved window is unavailable. Choose a listed window or Provider default.'
    : catalog.tool === 'claude' && windows.length ? 'Claude summarizes earlier messages as the conversation approaches this window.'
    : undefined;
  // "Leave the effort" only makes sense while the chosen model takes the effort being kept.
  const canKeep = (m?: ModelOption) => canKeepEffort(m, keep.effortId);
  const pickModel = (id: string) => {
    const next = changedModel(catalog, id, effort, keep.effortId, keep.modelId);
    const nextOption = choices.find(m => m.id === (id || keep.modelId));
    const resetWindow = showContext && hasWindow && (!id || !supportsContextWindow(nextOption, contextWindow));
    const updates = [];
    if (next.reset) updates.push(`Effort changed to ${effortLabel(next.effort) || 'Default'} because this model does not support the previous effort.`);
    if (resetWindow) updates.push('The context window returned to Provider default for this model.');
    setNotice(updates.join(' '));
    onChange(next.model, next.effort, resetWindow ? undefined : contextWindow);
  };
  const keepEffort = /^its own/i.test(keep.effort) ? `Keep thread effort${keep.effortId ? ` (${effortLabel(keep.effortId)})` : ''}` : keep.effort.replace(/^default/, 'Default');
  return (
    <div className="model-pick" role="group" aria-label={contextVisible ? `${tool} model, effort and context` : `${tool} model and effort`}>
      <label className="model-pick-model">
        <span className="lbl">Model</span>
        <select className="field" value={model} disabled={disabled} onChange={(e) => pickModel(e.target.value)} title={chosen?.id || model || keep.modelId || catalog.source}>
          <option value="">{keep.model}</option>
          {model && !chosen && <optgroup label="Saved choice"><option value={model}>{model}</option></optgroup>}
          {GROUPS.map((g) => {
            const list = choices.filter(m => m.from === g.from);
            return list.length ? (
              <optgroup key={g.from} label={g.from === 'catalog' && catalog.catalogOrigin ? `Codex ${catalog.catalogOrigin === 'desktop' ? 'Desktop' : 'CLI'} catalog` : g.label}>
                {list.map((m) => (
                  <option key={m.id} value={m.id} title={m.id}>
                    {m.label}
                    {choices.some(other => other.id !== m.id && other.label === m.label) ? ` · ${m.id}` : ''}
                  </option>
                ))}
              </optgroup>
            ) : null;
          })}
        </select>
      </label>
      <label className="model-pick-effort">
        <span className="lbl">Effort</span>
        <select className="field" value={effort} disabled={disabled} onChange={(e) => { setNotice(''); onChange(model, e.target.value, contextWindow); }}>
          <option value="" disabled={!canKeep(effective)}>{keepEffort}</option>
          {effort && !efforts.includes(effort) && <option value={effort} disabled>{effortLabel(effort)} (unavailable)</option>}
          {efforts.map((e) => <option key={e} value={e}>{effortLabel(e)}{effective?.defaultEffort === e ? ' · model default' : ''}</option>)}
        </select>
      </label>
      {contextVisible && <label className="model-pick-context">
        <span className="lbl">{contextTitle}</span>
        <select className="field" value={contextWindow ?? ''} disabled={disabled || (!windows.length && !hasWindow)}
          aria-describedby={windowHelp ? contextHelpId : undefined}
          onChange={e => {
            setNotice('');
            if (!e.target.value) return onChange(model, effort, undefined);
            const value = Number(e.target.value);
            if (effective && supportsContextWindow(effective, value)) onChange(effective.id, effort, value);
          }}>
          <option value="">{!effective && !model && !hasWindow ? 'Choose a model' : 'Provider default'}</option>
          {staleWindow && <option value={contextWindow} disabled>{tokensLabel(contextWindow)} (unavailable)</option>}
          {windows.map(value => <option key={value} value={value}>{tokensLabel(value)}</option>)}
        </select>
      </label>}
      {contextVisible && windowHelp && <div id={contextHelpId} className="tf-help model-pick-note">{windowHelp}</div>}
      {notice && <div className="tf-help model-pick-note" role="status">{notice}</div>}
      {status}
    </div>
  );
}
