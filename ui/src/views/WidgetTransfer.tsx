// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useId, useRef, useState } from 'react';
import type { MetricInfo, WidgetSpec } from '../api';
import { exportRecipe, localRecipeSpec, parseRecipe, recipeBytes, type WidgetRecipe } from '../../../src/core/widgets/recipe';
import './widget-transfer.css';

export function WidgetExport({ spec, back }: { spec: WidgetSpec; back: () => void }) {
  const [recipe, setRecipe] = useState(() => exportRecipe(spec));
  const [feedback, setFeedback] = useState('');
  const json = JSON.stringify(recipe, null, 2);
  const valid = recipe.title.trim() && (recipe.kind !== 'brief' || recipe.prompt?.trim());
  function download() {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = (recipe.title.trim().replace(/[^a-z0-9_-]+/gi, '-').slice(0, 64) || 'widget') + '.nethos-widget.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="widget-transfer">
    <p className="help">Share this file or copy its configuration into a team chat. The recipient previews it with their own data and connections.</p>
    <label>Shared title<input autoFocus className="field" maxLength={80} value={recipe.title} onChange={e => { setRecipe({ ...recipe, title: e.target.value }); setFeedback(''); }} /></label>
    {recipe.kind === 'brief' && <label>Prompt included in the file<textarea className="field" rows={4} maxLength={600} value={recipe.prompt} onChange={e => { setRecipe({ ...recipe, prompt: e.target.value }); setFeedback(''); }} /></label>}
    {recipe.html && <p className="help">The shared file includes your layout text and styles. Check the configuration for project-specific wording before sharing.</p>}
    <details><summary>Review configuration</summary><pre tabIndex={0}>{json}</pre></details>
    <div className="transfer-actions"><button className="btn" onClick={back}>Back</button><span className="spacer" />
      <button className="btn" disabled={!valid} onClick={download}>Download JSON</button>
      <button className="btn primary" disabled={!valid} onClick={async () => {
        try { await navigator.clipboard.writeText(json); setFeedback('Copied. Ready to share.'); }
        catch { setFeedback('Clipboard unavailable. Download the file or copy the configuration above.'); }
      }}>Copy configuration</button>
    </div>
    <span role="status">{feedback}</span>
  </section>;
}

export function WidgetImport({ metrics, projects, place, busy, back, prepare }: {
  metrics: MetricInfo[]; projects: { id: string; name: string }[]; place?: { id: string; name: string }; busy: boolean;
  back: () => void; prepare: (recipe: WidgetRecipe, spec: Partial<WidgetSpec>) => void;
}) {
  const [input, setInput] = useState('');
  const [recipe, setRecipe] = useState<WidgetRecipe>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const [values, setValues] = useState<string[]>([]);
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const readGeneration = useRef(0);
  const fileId = useId();
  function inspect(value: string) {
    setError(''); setRecipe(undefined); setValues([]); setChosen([]); setAll(false);
    try {
      const r = parseRecipe(value, metrics);
      setRecipe(r); setAll(r.scope === 'portfolio');
    } catch (e) { setError((e as Error).message); }
  }
  function preview() {
    if (!recipe) return;
    try {
      setError('');
      if (!place && !all && !chosen.length) throw Error('Choose a local project to preview this widget.');
      prepare(recipe, localRecipeSpec(recipe, all ? [] : chosen, place?.id, values));
    } catch (e) { setError((e as Error).message); }
  }
  const chartNames = { bars: 'Bar chart', line: 'Line chart', table: 'Table', stat: 'Number' };
  const metric = metrics.find(m => m.id === recipe?.metric);
  const sourceLabel = recipe?.query ? recipe.query.source : metric?.label;
  const needsProject = recipe?.kind === 'connector' && !place;
  return <section className="widget-transfer">
    {!recipe ? <>
      <label>Widget configuration<textarea autoFocus className="field transfer-input" rows={5} placeholder="Paste the Nethos widget JSON" maxLength={recipeBytes} value={input}
        onChange={e => { readGeneration.current++; setInput(e.target.value); setError(''); }} /></label>
      <div className="transfer-actions">
        <input ref={file} id={fileId} hidden type="file" accept=".json,application/json" onChange={async e => {
          const f = e.target.files?.[0]; e.target.value = '';
          if (!f) return;
          const read = ++readGeneration.current;
          try {
            if (f.size > recipeBytes) throw Error('Choose a widget configuration under 24 KiB.');
            const content = await f.text();
            if (read === readGeneration.current) inspect(content);
          } catch (err) { if (read === readGeneration.current) setError((err as Error).message); }
        }} />
        <button className="btn" onClick={() => file.current?.click()}>Choose JSON file</button>
        <button className="btn primary" disabled={!input.trim()} onClick={() => { readGeneration.current++; inspect(input); }}>Review configuration</button>
      </div>
    </> : <>
      <div><h4>{recipe.title}</h4><span className="muted small">{recipe.view ? [recipe.chart ? (recipe.chart.renderer?.id ?? recipe.chart.layers.map(l => l.mark).join(' + ')) + ' chart' : chartNames[recipe.view], sourceLabel, recipe.query?.groupBy && 'by ' + recipe.query.groupBy].filter(Boolean).join(' · ') : recipe.kind === 'brief' ? 'Written brief' : 'Connected task counts'}</span></div>
      <p className="help">{recipe.kind === 'brief' ? 'Preview sends the prompt and selected project digest to your configured model.' :
        recipe.kind === 'connector' ? 'Choose your local task source and confirm its mapping before previewing counts.' :
        'Preview calculates the widget using the selected local work.'} Refresh is manual until you choose a schedule.</p>
      {recipe.kind === 'brief' && <label>Prompt<textarea className="field" rows={3} disabled={busy} maxLength={600} value={recipe.prompt} onChange={e => setRecipe({ ...recipe, prompt: e.target.value })} /></label>}
      {recipe.query?.source === 'tickets' && <p className="help">This chart reads tickets already visible in Plan. Review the tracker scope if the preview is incomplete.</p>}
      {place ? <div className="transfer-destination"><span>Project</span><strong>{place.name}</strong></div> : !needsProject && <fieldset disabled={busy}>
        <legend>Local projects</legend>
        {recipe.scope === 'portfolio' && <label className="check"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> All projects</label>}
        {!all && projects.map(p => <label className="check" key={p.id}><input type="checkbox" checked={chosen.includes(p.id)}
          onChange={e => setChosen(e.target.checked ? [...chosen, p.id] : chosen.filter(id => id !== p.id))} />{p.name}</label>)}
      </fieldset>}
      {recipe.query?.filters?.map((filter, i) => filter.value === null && <label key={i}>Local {filter.field} · {filter.op === 'neq' ? 'exclude' : 'match'}
        <input className="field" disabled={busy} maxLength={160} value={values[i] ?? ''} onChange={e => setValues(prev => { const next = [...prev]; next[i] = e.target.value; return next; })} /></label>)}
      {recipe.chart?.overrides?.map((o,i) => o.value === null && <label key={i}>Local {o.field} for color {o.color}
        <input className="field" maxLength={160} disabled={busy} value={values[(recipe.query?.filters?.length ?? 0)+i] ?? ''} onChange={e => setValues(prev => { const next=[...prev];next[(recipe.query?.filters?.length ?? 0)+i]=e.target.value;return next; })}/></label>)}
      <details><summary>Chart and source settings</summary><pre>{JSON.stringify(recipe, null, 2)}</pre></details>
      {needsProject && <p role="status">Open the destination project’s Overview and import this configuration there.</p>}
      <div className="transfer-actions"><button className="btn" disabled={busy} onClick={() => { setRecipe(undefined); setError(''); }}>Choose another</button>
        <button className="btn primary" disabled={busy || needsProject || (recipe.kind === 'brief' && !recipe.prompt?.trim())} onClick={preview}>
          {recipe.kind === 'connector' ? 'Map task source' : recipe.kind === 'brief' ? 'Preview with my model' : 'Preview widget'}
        </button></div>
    </>}
    {error && <p role="alert" className="wg-error">{error}</p>}
    <button className="link-quiet" disabled={busy} onClick={back}>Back to widget designer</button>
  </section>;
}
