// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { HostChoice, WidgetToolPicker } from './WidgetToolPicker';
import { widgetServices, widgetSourceLabel, type WidgetService } from './widgetToolGroups';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { RepositoryContext } from './RepositoryCheck';
import { repositoryInputs } from './widgetSourceForm';
import { api, type WidgetResult, type WidgetSpec } from '../api';
import { Spinner } from '../bits';
import type { WidgetHost, WidgetInventory, WidgetSourceTool, WidgetToolRef } from '../../../src/core/widget-sources/providers';
import { isTaskScopeArgument, type TaskBinding, type TaskSample } from '../../../src/core/widget-sources/types';
import { argumentFields, hostNames, missingTaskSource, readArguments, requestedHost, savedWidgetPreference, scalarArguments, snapshotLimit, snapshotValue, sourceFilter, statusLines, suggestedPath, suggestedStatuses, suggestedTool, toolRef, typedArguments, withSavedFields } from './widgetSourceForm';

import { localRecipeSpec, type WidgetRecipe } from '../../../src/core/widgets/recipe';

type Collection = TaskSample['collections'][number];
type Props = {
  place: { id: string; name: string };
  ask: string;
  prior?: WidgetSpec;
  share?: WidgetRecipe;
  back: () => void;
  reviewed: (result: WidgetResult) => void;
};

function FieldChoice({ label, fields, value, change }: {
  label: string; fields: Collection['fields']; value: string; change: (value: string) => void;
}) {
  return <label>{label}
    <select className="field" value={value} onChange={e => change(e.target.value)}>
      <option value="">Choose a field</option>
      {fields.map(f => <option key={f.path} value={f.path}>{f.path}</option>)}
    </select>
  </label>;
}

export function ArgumentInput({ field, value, change }: {
  field: ReturnType<typeof argumentFields>[number]; value: string; change: (value: string) => void;
}) {
  const names:Record<string,string>={repo:'Repository',repository_full_name:'Repository (owner/name)',owner:'Owner',project_id:'Project ID'};
  const name=field.name.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ').replace(/^./,c=>c.toUpperCase());
  return <label title={field.name}>{Object.hasOwn(names,field.name) ? names[field.name] : name}{field.required ? '' : ' (optional)'}
    {field.choices.length || field.type === 'boolean' ?
      <select className="field" value={value} onChange={e => change(e.target.value)}>
        <option value="">Choose a value</option>
        {(field.choices.length ? field.choices : ['true', 'false']).map(v => <option key={v}>{v}</option>)}
      </select> :
      ['array', 'object', 'json'].includes(field.type) ?
        <textarea className="field" rows={2} value={value} placeholder={field.stringList ? 'One value per line' : 'JSON'} onChange={e => change(e.target.value)} /> :
        <input className="field" type={['integer', 'number'].includes(field.type) ? 'number' : 'text'} value={value} onChange={e => change(e.target.value)} />}
    {field.description && <span className="help">{field.description}</span>}
  </label>;
}

export function ConnectorWidgetSetup(props: Props) {
  // A grant, its filter and any sample belong to one project only.
  return <WidgetSourceForm key={props.place.id} {...props} />;
}

/** Each step narrows the read. A changed source or argument invalidates its old sample. */
function WidgetSourceForm({ place, ask, prior, share, back, reviewed }: Props) {
  const previous = prior?.connector;
  const repository=useContext(RepositoryContext)?.result;
  const scopeFields = previous ?? share?.fields;
  const hostKey = 'nethos-widget-host:' + place.id;
  const [host, setHost] = useState<WidgetHost>(() => {
    if (previous) return previous.tool.provider;
    if (!ask && !share) {
      try {
        const last = localStorage.getItem(hostKey);
        if (last && Object.hasOwn(hostNames, last)) return last as WidgetHost;
      } catch { /* The saved catalog works without browser preferences. */ }
    }
    return requestedHost(ask);
  });
  const [automatic, setAutomatic] = useState(false);
  const [loading, setLoading] = useState(false);
  const [inventory, setInventory] = useState<WidgetInventory>();
  const groups = useMemo(() => inventory ? widgetServices(inventory) : [], [inventory]);
  const [tool, setTool] = useState<WidgetSourceTool>();
  const [manual, setManual] = useState(previous?.mode === 'snapshot');
  const [sourceName, setSourceName] = useState(previous?.tool.server ?? '');
  const [importService, setImportService] = useState<WidgetService>();
  const [toolName, setToolName] = useState(previous?.tool.tool ?? '');
  const [raw, setRaw] = useState('');
  const [fileName, setFileName] = useState('');
  const [paste, setPaste] = useState(false);
  const sourceList = useId();
  const activeTool: WidgetToolRef | undefined = manual ?
    (sourceName.trim() && toolName.trim() ? { provider: host, server: sourceName.trim(), tool: toolName.trim(), fingerprint: 'user-import' } : undefined) : tool;
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [sample, setSample] = useState<TaskSample>();
  const [args, setArgs] = useState<Record<string, unknown>>({});
  const [rowsPath, setRowsPath] = useState('');
  const [id, setId] = useState('');
  const [status, setStatus] = useState('');
  const [scope, setScope] = useState('');
  const [scopeValue, setScopeValue] = useState('');
  const [open, setOpen] = useState('');
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const controller = useRef<AbortController>();
  const discovery = useRef<AbortController>();
  useEffect(() => {
    if (!manual) void loadTools(host, 'initial');
    return () => {
      controller.current?.abort();
      discovery.current?.abort();
    };
  }, [place.id, ask, prior, share]);

  async function request(message: string, fn: (signal: AbortSignal) => Promise<void>) {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setBusy(message);
    setError('');
    try { await fn(next.signal); }
    catch (e) { if (!next.signal.aborted) setError((e as Error).message); }
    finally { if (!next.signal.aborted) setBusy(''); }
  }
  const matchesPrior = (t?: WidgetToolRef) => !!t && !!previous &&
    t.provider === previous.tool.provider && t.server === previous.tool.server && t.tool === previous.tool.tool && t.fingerprint === previous.tool.fingerprint;
  function selectTool(next?: WidgetSourceTool) {
    setTool(next);
    setInputs(next && matchesPrior(next) ? typedArguments(next, previous?.args) : next ? repositoryInputs(next,repository) : {});
    setSample(undefined);
    setError('');
  }
  async function loadTools(provider: WidgetHost, mode: 'initial' | 'switch' | 'refresh') {
    discovery.current?.abort();
    const next = new AbortController();
    discovery.current = next;
    const { signal } = next;
    setLoading(true);
    setError('');
    try {
      // Resolve the project's chosen route before touching a host. A late
      // lookup must never override a host switch or a manual import.
      if (mode === 'initial' && !prior && !share) {
        let choices: WidgetInventory | undefined;
        const saved = await savedWidgetPreference(place.id, ask, signal, api.widgetTools,
          route => { provider = route; }, true, inventory => { choices = inventory; });
        if (signal.aborted) return;
        if (saved || choices) {
          setHost('hub');
          setInventory(saved?.inventory ?? choices);
          selectTool(saved?.tool);
          setAutomatic(!!saved);
          return;
        }
        setHost(provider);
      }
      const found = await api.widgetTools(place.id, provider, signal, mode === 'refresh');
      if (signal.aborted) return;
      setInventory(found);
      if (mode === 'refresh' && inventory) {
        if (!tool) return;
        const same = suggestedTool(found.tools, ask, tool);
        if (same) setTool(same); // Preserve arguments and the reviewed sample.
        else {
          selectTool();
          setAutomatic(false);
          setError('The selected tool changed or is unavailable. Choose a read tool and review its fields again.');
        }
        return;
      }
      const priorTool = previous?.tool.provider === provider ? previous.tool : undefined;
      // A second account may still be starting. Only restore an exact prior
      // identity until discovery has completed.
      const candidate = found.complete === false && !priorTool ? undefined : suggestedTool(found.tools, ask, priorTool);
      selectTool(candidate);
      setAutomatic(!!candidate && mode === 'initial' && !prior && !share);
      if (priorTool && !candidate) setError('The saved tool changed or is unavailable. Refresh tools or choose another read.');
    } catch (e) {
      if (!signal.aborted) setError((e as Error).message);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }
  function changeHost(next: WidgetHost) {
    setHost(next);
    setInventory(undefined);
    setAutomatic(false);
    selectTool();
    setManual(false);
    setRaw('');
    setFileName('');
    setToolName('');
    setSourceName('');
    setImportService(undefined);
    try { localStorage.setItem(hostKey, next); } catch { /* Optional UI preference. */ }
    void loadTools(next, 'switch');
  }
  function startImport(row?: WidgetService) {
    discovery.current?.abort();
    setLoading(false);
    setManual(true);
    selectTool();
    setSourceName(row?.server ?? '');
    setImportService(row);
  }
  function leaveImport() {
    if (!manual || previous?.mode === 'snapshot') return back();
    controller.current?.abort();
    setBusy('');
    setManual(false);
    selectTool();
    setFileName('');
    setRaw('');
    setToolName('');
    if (!inventory) void loadTools(host, 'switch');
  }

  function setCollection(col: Collection, currentArgs: Record<string, unknown>, fixedRead?: TaskSample['fixedRead']) {
    const binding = matchesPrior(activeTool) && previous?.rowsPath === col.path ? previous : undefined;
    const fieldChoice = (priorPath: string | undefined, role: 'id' | 'status' | 'scope') =>
      col.fields.some(f => f.path === priorPath) ? priorPath! : suggestedPath(col.fields, role);
    setRowsPath(col.path);
    const mapped = binding ?? (share?.fields?.rowsPath === col.path ? share.fields : undefined);
    setId(fieldChoice(mapped?.idPath, 'id'));
    const statusPath = fieldChoice(mapped?.statusPath, 'status');
    setStatus(statusPath);
    const labels = fixedRead ? fixedRead.kind === 'gmail' ? {open:'unread',done:'read'} : {open:'ask\nnew',done:'finished'}
      : suggestedStatuses(col.fields.find(f => f.path === statusPath));
    setOpen((fixedRead ? binding : mapped)?.openValues?.join('\n') ?? labels.open);
    setDone((fixedRead ? binding : mapped)?.doneValues?.join('\n') ?? labels.done);
    const rowScope = fieldChoice(mapped?.scopePath, 'scope');
    const availableScopes = scalarArguments(currentArgs);
    const argScope = availableScopes.find(a => a.path === mapped?.scopeArgPath) ?? (!rowScope && availableScopes.length === 1 ? availableScopes[0] : undefined);
    if (mapped?.scopePath && mapped.scopeArgPath) {
      const bothMatch = rowScope === mapped.scopePath && argScope?.path === mapped.scopeArgPath && (!binding || argScope.value === binding.scopeValue);
      setScope(bothMatch ? 'both' : '');
    } else setScope(argScope ? 'arg:' + argScope.path : rowScope ? 'row:' + rowScope : '');
    setScopeValue(binding?.scopePath === rowScope ? binding.scopeValue : fixedRead?.scope ?? '');
  }
  function readFields() {
    if (!activeTool) return;
    setSample(undefined);
    void request('Checking available fields…', async signal => {
      const currentArgs = !manual && tool ? readArguments(argumentFields(tool.inputSchema), inputs) : {};
      const inspected = manual ? await api.widgetSnapshotSample(place.id, snapshotValue(raw), signal)
        : await api.widgetSample(place.id, toolRef(activeTool), currentArgs, signal);
      if (signal.aborted) return;
      const next = withSavedFields(inspected, matchesPrior(activeTool) ? previous : undefined);
      setSample(next);
      setArgs(currentArgs);
      if (next.collections.length) setCollection(next.collections.find(c => c.path === (previous?.rowsPath ?? share?.fields?.rowsPath)) ?? next.collections[0], currentArgs, next.fixedRead);
    });
  }
  const collection = sample?.collections.find(c => c.path === rowsPath);
  const argScopes = scalarArguments(args);
  const scopeArg = scope === 'both' ? argScopes.find(a => a.path === scopeFields?.scopeArgPath)
    : scope.startsWith('arg:') ? argScopes.find(a => a.path === scope.slice(4)) : undefined;
  const scopeKey = scopeArg?.value ?? scopeValue.trim();
  const fields = tool ? argumentFields(tool.inputSchema) : [];
  const primaryFields = fields.filter(f => f.required || isTaskScopeArgument(f.name) || ['q', 'query', 'filter'].includes(f.name));
  const extraFields = fields.filter(f => !primaryFields.includes(f));
  const inputFor = (f: typeof fields[number]) => <ArgumentInput key={f.name} field={f} value={inputs[f.name] ?? ''} change={v => {
    setInputs(prev => ({ ...prev, [f.name]: v })); setSample(undefined); setError('');
  }} />;
  const openValues = statusLines(open);
  const doneValues = statusLines(done);
  const sameStatus = openValues.some(value => doneValues.some(d => d.toLowerCase() === value.toLowerCase()));
  const ready = !!activeTool && !!collection && !!id && !!status && id !== status && !!scope && !!scopeKey && !!openValues.length && !!doneValues.length && !sameStatus;
  function preview() {
    if (!ready || !activeTool) return;
    const connector: TaskBinding = {
      tool: toolRef(activeTool), ...(manual ? { mode: 'snapshot' as const } : {}),
      args, rowsPath, idPath: id, statusPath: status,
      openValues, doneValues, scopeValue: scopeKey,
      ...(scope === 'both' ? { scopePath: scopeFields?.scopePath, scopeArgPath: scopeArg?.path }
        : scopeArg ? { scopeArgPath: scopeArg.path } : { scopePath: scope.slice(4) }),
    };
    void request(manual ? 'Counting imported tasks…' : 'Reading the task counts…', async signal => {
      const spec: Partial<WidgetSpec> = {
        id: prior?.id, createdAt: prior?.createdAt, title: prior?.title || share?.title || widgetSourceLabel(activeTool).label + ' task status',
        kind: 'connector', ask: ask || prior?.ask || 'Open and finished tasks', place: place.id, projects: [place.id],
        html: share?.html ?? prior?.html, chart: prior?.chart ?? (share?.chart ? localRecipeSpec(share,[],place.id,[]).chart : undefined), cols: prior?.cols ?? share?.cols, refreshMin: previous && !manual ? prior!.refreshMin : 0, connector,
      };
      const result = manual ? await api.widgetSnapshotPreview(spec, snapshotValue(raw), signal) : await api.widgetPreview(spec, signal);
      if (signal.aborted) return;
      if (!result.data || result.error || !result.receipt) throw Error(result.error || 'Read the source again to review the counts.');
      reviewed(result);
    });
  }
  const source = tool && widgetSourceLabel(tool);
  const missing = !manual && !loading && !tool && !error && inventory && missingTaskSource(inventory, ask);
  return <div className="wm-source">
    <div className="wm-source-heading">
      <h4>{manual ? 'Import a task snapshot' : 'Track tasks from a connected tool'}</h4>
      <button className="btn ghost small" onClick={leaveImport}>Back</button>
    </div>
    {manual && <p className="help">Use a JSON result from your tool. Each update comes from a new import.</p>}
    {!prior && /\b(?:histor\w*|compar\w*|previous|versus|vs|\d+[ -](?:day|week)s?)\b/i.test(ask) &&
      <p className="help" role="status">This tracker shows current task status. Historical comparisons need a source with dated events.</p>}
    {share && <p className="help">Set this connection’s project and tool filters. Shared field names are suggested when they match your sample. Review the open and finished values before saving.</p>}
    <fieldset disabled={!!busy || (loading && !!inventory)}>
      {missing && <p className="help" role="status">No {missing} read tool in {hostNames[host]} for {place.name}. Refresh tools or choose another connection.</p>}
      {automatic && source ? <div className="wm-source-heading">
        <div><strong>{source.label}</strong>
          <p className="help">{hostNames[host]} · {source.action}</p></div>
        <button className="btn small ghost" onClick={() => setAutomatic(false)}>Change source</button>
      </div> : !manual && <WidgetToolPicker key={host} host={host} inventory={inventory} groups={groups} loading={loading} tool={tool}
        suggested={inventory ? sourceFilter(inventory.tools, ask) : ''}
        changeHost={changeHost} refresh={() => void loadTools(host, 'refresh')} select={selectTool} startImport={startImport}/>}
      {!manual && host === 'hub' && <p className="help">Uses the filters and refresh permissions saved in Connected tools for {place.name}.</p>}
      {manual && <>
        <div className="wm-source-pick"><HostChoice host={host} changeHost={changeHost}/></div>
        <div className="wm-source-inputs">
          {importService ? <label>Service<select className="field" title={sourceName} value={importService.key} onChange={e => {
            const row = groups.find(g => g.key === e.target.value);
            setImportService(row); setSourceName(row?.server ?? ''); setToolName(''); setSample(undefined);
          }}>
            {groups.map(({ key, label, via }) => <option key={key} value={key}>{label}{via && ' · ' + via}</option>)}
            <option value="">Other connection…</option>
          </select></label> : <>
            <label>Connection name<input className="field" list={sourceList} maxLength={80} value={sourceName} onChange={e => { setSourceName(e.target.value); setSample(undefined); }} placeholder="e.g. BugX" /></label>
            <datalist id={sourceList}>{inventory?.servers.map(s => <option key={s} value={s} />)}</datalist>
          </>}
          <label>Tool name<input autoFocus={!!importService} className="field" list={sourceList + '-tools'} maxLength={80} value={toolName} onChange={e => { setToolName(e.target.value); setSample(undefined); }} placeholder="e.g. list_tasks" /></label>
          <datalist id={sourceList + '-tools'}>{importService ?
            [...importService.reads, ...importService.unavailable].map(({ tool, label }) => <option key={tool.tool} value={tool.tool}>{label}</option>) :
            inventory?.tools.filter(t => t.server === sourceName).map(t => <option key={t.tool} value={t.tool} />)}</datalist>
        </div>
        {!paste ? <label>JSON file<input type="file" accept=".json,application/json" onChange={e => {
          const file = e.target.files?.[0];
          setSample(undefined); setRaw(''); setFileName('');
          if (!file) return;
          void request('Opening the JSON file…', async signal => {
            if (file.size > snapshotLimit) throw Error('Choose a JSON result under 256 KiB.');
            const contents = await file.text();
            if (!signal.aborted) { setRaw(contents); setFileName(file.name); }
          });
        }} /></label> : <label>Tool result<textarea className="field" rows={3} value={raw} onChange={e => {
          const value = e.target.value;
          setSample(undefined);
          if (value.length > snapshotLimit) { setRaw(''); setError('Choose a JSON result under 256 KiB.'); }
          else { setRaw(value); setError(''); }
        }} placeholder="Paste the JSON returned by the task tool" /></label>}
        <button className="btn ghost small" onClick={() => {
          setPaste(!paste); setRaw(''); setFileName(''); setSample(undefined); setError('');
        }}>{paste ? 'Choose a file instead' : 'Paste JSON instead'}</button>
        <p className="help">{fileName && fileName + ' · '}Up to 256 KiB. Nethos saves the mapping and counts when you add the widget.</p>
        {!sample && <button className="btn primary" disabled={!activeTool || !raw.trim()} onClick={readFields}>Check imported fields</button>}
      </>}
      {!manual && tool && <>
        {tool.description && <p className="help">{tool.description}</p>}
        <div className="wm-source-inputs">{primaryFields.map(inputFor)}</div>
        {!!extraFields.length && <details className="wm-source-filters"><summary>Additional filters ({extraFields.length})</summary>
          <div className="wm-source-inputs">{extraFields.map(inputFor)}</div>
        </details>}
        {!sample && <button className="btn primary" onClick={readFields}>Read task fields</button>}
      </>}
      {sample && <div className="wm-source-mapping">
        {sample.coverageWarning && <p className="help" role="status">{sample.coverageWarning}</p>}
        {!sample.collections.length || !collection?.fields.length ? <p className="help">This read returned no task fields. Try a different filter or read tool to set up the mapping.</p> : null}
        {sample.collections.length > 1 && <label>Task list
          <select className="field" value={rowsPath} onChange={e => setCollection(sample.collections.find(c => c.path === e.target.value)!, args)}>
            {sample.collections.map(c => <option key={c.path} value={c.path}>{c.path || 'Root list'}</option>)}
          </select>
        </label>}
        {!!collection?.fields.length && <>
          <h4>Match tasks to {place.name}</h4>
          {sample.fixedRead && <p className="help">{sample.fixedRead.kind === 'gmail' ? 'Open counts unread inbox messages. Finished counts read messages.' : 'Open counts new conversations and requests. Claude only returns items that need attention, so finished items are excluded.'}</p>}
          <label>Project scope
            <select className="field" value={scope} onChange={e => { setScope(e.target.value); setScopeValue(''); }}>
              <option value="">Choose the project identifier</option>
              {scope === 'both' && <option value="both">Task field {scopeFields?.scopePath} and tool input {scopeFields?.scopeArgPath} = {scopeKey}</option>}
              <optgroup label="Field on each task">{collection.fields.map(f => <option key={f.path} value={'row:' + f.path}>{f.path}</option>)}</optgroup>
              {!!argScopes.length && <optgroup label="Tool input">{argScopes.map(a => <option key={a.path} value={'arg:' + a.path}>{a.path} = {a.value}</option>)}</optgroup>}
            </select>
          </label>
          {scope.startsWith('row:') && <label>Value for {place.name}<input className="field" value={scopeValue} onChange={e => setScopeValue(e.target.value)} placeholder="Project key, team ID, or project label" /></label>}
          <div className="wm-source-inputs">
            <FieldChoice label="Unique task ID" fields={collection.fields.filter(f => f.kind === 'number' || f.kind === 'text')} value={id} change={setId} />
            <FieldChoice label="Status or labels" fields={collection.fields} value={status} change={v => {
              setStatus(v); const labels = suggestedStatuses(collection.fields.find(f => f.path === v)); setOpen(labels.open); setDone(labels.done);
            }} />
          </div>
          <div className="wm-source-inputs">
            <label>Open values<textarea className="field" rows={2} value={open} placeholder="One status or label per line" onChange={e => setOpen(e.target.value)} /></label>
            <label>Finished values<textarea className="field" rows={2} value={done} placeholder="One status or label per line" onChange={e => setDone(e.target.value)} /></label>
          </div>
          <p className="help">{sameStatus ? 'Assign each value to a single category.' : 'Use the statuses or label IDs from your tool. Other values appear under Unmapped.'}</p>
          <button className="btn primary" disabled={!ready} onClick={preview}>Preview task counts</button>
        </>}
      </div>}
    </fieldset>
    {busy && <div className="wm-status" role="status"><Spinner />{busy}</div>}
    {error && <p role="alert" className="wg-error">{error}</p>}
  </div>;
}
