// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import type { WidgetHost, WidgetInventory, WidgetSourceTool } from '../../../src/core/widget-sources/providers';
import { BrandMark, serviceMark } from '../BrandMark';
import { Spinner } from '../bits';
import { since } from '../format';
import { Icon } from '../icons';
import { hostNames } from './widgetSourceForm';
import { filterServices, type WidgetService } from './widgetToolGroups';

type Props = {
  host: WidgetHost;
  inventory?: WidgetInventory;
  groups: WidgetService[];
  suggested: string;
  loading: boolean;
  tool?: WidgetSourceTool;
  changeHost: (next: WidgetHost) => void;
  refresh: () => void;
  select: (tool?: WidgetSourceTool) => void;
  startImport: (row?: WidgetService) => void;
};

export function HostChoice({ host, changeHost }: Pick<Props, 'host' | 'changeHost'>) {
  return <label><span className="field-identity"><BrandMark name={host} size={15}/>Connection</span>
    <select autoFocus className="field" value={host} onChange={e => changeHost(e.target.value as WidgetHost)}>
      {Object.entries(hostNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
  </label>;
}

export function WidgetToolPicker({ host, inventory, groups, loading, tool, suggested, changeHost, refresh, select, startImport }: Props) {
  const [query, search] = useState('');
  const [key, choose] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const readChoice = useRef<HTMLSelectElement>(null);
  const returnButton = useRef<HTMLButtonElement>(null);
  const hints = key === undefined && suggested ? filterServices(groups, suggested) : [];
  const suggestedKey = hints.length === 1 && hints[0].reads.length ? hints[0].key : undefined;
  const selected = tool ? groups.find(g => g.reads.some(entry => entry.tool === tool)) :
    groups.find(g => g.key === (key ?? suggestedKey));
  const matches = filterServices(selected ? [selected] : groups, query);
  const current = selected && matches[0];
  const imports = host === 'claude' || host === 'cursor';
  const searchable = !tool && (query || (selected ? selected.reads.length + selected.unavailable.length > 6 :
    groups.length > 6 || (inventory?.tools.length ?? 0) > 6));
  const open = (row: WidgetService) => {
    if (imports) return startImport(row);
    choose(row.key);
    if (row.reads.length === 1) {
      search('');
      select(row.reads[0].tool);
    }
    requestAnimationFrame(() => (readChoice.current ?? returnButton.current)?.focus());
  };
  function allServices() {
    select();
    choose('');
    search('');
    requestAnimationFrame(() => {
      const rows = Array.from(list.current?.querySelectorAll('button') ?? []);
      const last = rows.find(row => row.dataset.service === selected?.key);
      (last?.offsetHeight ? last : rows[0])?.focus();
    });
  }
  const rowButton = (row: WidgetService) => <button type="button" className="wm-service" key={row.key}
    data-service={row.key} title={row.server} onClick={() => open(row)}>
    <BrandMark name={serviceMark(row.label)} />
    <span>{row.label}{!imports && row.via && <span className="wm-via"> · {row.via}</span>}</span>
    <span className="wm-count">{imports ? row.via : row.reads.length ?
      row.reads.length + (row.reads.length === 1 ? ' read tool' : ' read tools') : 'No live reads'}</span>
    <Icon name="chevronRight" size={14} />
  </button>;
  const live = matches.filter(g => g.reads.length);
  const other = matches.filter(g => !g.reads.length);
  return <>
    <div className="wm-source-pick">
      <HostChoice host={host} changeHost={changeHost}/>
      {searchable && <label className="wm-tool-search">Search
        <input type="search" className="field" value={query} onChange={e => {
          search(e.target.value);
          if (list.current) list.current.scrollTop = 0;
        }} placeholder={selected ? 'Tool name' : imports ? 'Service or plugin' : 'Service or tool name'} />
      </label>}
      <button type="button" className="btn" disabled={loading} onClick={refresh}
        title={'Check ' + hostNames[host] + ' for new tools and changed fields'}>
        {loading ? <Spinner/> : <Icon name="refresh" size={14}/>}Refresh tools
      </button>
    </div>
    {loading && <p className="help" role="status">{inventory ? 'Refreshing tools…' : 'Loading tools…'}</p>}
    {inventory && <>
      {inventory.message && (!selected || !inventory.checkedAt || inventory.complete === false) &&
        <p role="status" className="help">{inventory.message}</p>}
      {!selected && !!groups.length && <div>
        <div className="wm-catalog-heading">
          <strong>{imports ? 'Connections' : 'Services'} <span>{matches.length}</span></strong>
          {inventory.checkedAt && <span title={new Date(inventory.checkedAt).toLocaleString()}>Checked {since(inventory.checkedAt)}</span>}
        </div>
        <div className="wm-services" ref={list}>
          {live.map(rowButton)}
          {imports || !live.length ? other.map(rowButton) : !!other.length &&
            <details className="wm-source-unavailable"><summary>Services without live reads ({other.length})</summary>{other.map(rowButton)}</details>}
        </div>
      </div>}
      {selected && <div className="wm-source-heading wm-current-service">
        <strong className="field-identity"><BrandMark name={serviceMark(selected.label)}/>{selected.label}{selected.via && ' · ' + selected.via}</strong>
        <button ref={returnButton} className="btn ghost small" onClick={allServices}>All services</button>
      </div>}
      {current && !!current.reads.length && <label>Read tool
        <select ref={readChoice} className="field" value={tool ? current.reads.findIndex(entry => entry.tool === tool) : ''}
          title={tool && tool.server + ' / ' + tool.tool}
          onChange={e => {
            choose(current.key);
            search('');
            select(e.target.value === '' ? undefined : current.reads[Number(e.target.value)].tool);
          }}>
          <option value="">Choose a read tool</option>
          {current.reads.map(({ tool, label }, index) => <option key={index} value={index}>{label}</option>)}
        </select>
      </label>}
      {current && !current.reads.length && <p className="help" role="status">
        {query ? 'No read tools match this search.' : 'This service has no compatible live reads. You can import a JSON result.'}
      </p>}
      {current && !tool && !!current.unavailable.length && <details className="wm-source-unavailable">
        <summary>Unavailable tools ({current.unavailable.length})</summary>
        <ul>{current.unavailable.map(({ tool, label }, i) =>
          <li key={i} title={tool.tool}><strong>{label}</strong> · {tool.reason || 'Unavailable'}</li>)}</ul>
      </details>}
      {!matches.length && (query || !inventory.message || imports) && <p className="help" role="status">{query ? 'No matches. Try another name or refresh tools.' :
        'No connections found. Connect a service in ' + hostNames[host] + ', then refresh tools.'}</p>}
    </>}
    {host !== 'hub' && !tool && <button className="btn small" onClick={() => startImport(selected)}>
      {imports && groups.length ? 'Import from another connection' : 'Import tool result'}
    </button>}
  </>;
}
