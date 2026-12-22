// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useRef, useState } from 'react';
import { api, type WidgetsView } from '../api';
import { Spinner } from '../bits';

export function RemovedWidgets({items, place, changed, notify}: {
  items: WidgetsView['removed']; place: string; changed: (restoredId?:string) => void; notify: (message:string) => void;
}) {
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLElement>(null);
  async function act(action:'restore'|'delete', item:WidgetsView['removed'][number]) {
    if (busy) return;
    setBusy(item.token);
    setError('');
    let restoredId: string | undefined;
    try {
      await api.manageRemovedWidget(action,item.id,place,item.token);
      if (action === 'restore') restoredId = item.id;
      setConfirm('');
      notify(action === 'restore' ? 'Restored '+item.title+' to '+(place ? 'this project.' : 'Home.') : 'Permanently deleted '+item.title+'.');
      heading.current?.focus();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); changed(restoredId); }
  }
  return <details className="wm-options removed-library">
    <summary ref={heading}>Removed widgets ({items.length})</summary>
    <p className="muted">{items.length ? 'Refresh is paused. Restore a widget to use its saved design and refresh settings again.' : 'Widgets removed from this dashboard will appear here.'}</p>
    <ul>{items.map(item => <li key={item.token}>
      <span className="library-name">{item.title}<small className="muted">Removed {new Date(item.at).toLocaleDateString()}</small></span>
      {confirm === item.token ? <div className="library-confirm">
        <p>Permanently delete “{item.title}” and its saved widget data from this Mac?</p>
        <button className="btn small" disabled={!!busy} onClick={() => setConfirm('')}>Keep widget</button>
        <button className="btn small library-delete" disabled={!!busy} onClick={() => act('delete',item)}>Delete permanently</button>
      </div> : <div className="library-actions">
        <button className="btn small" disabled={!!busy} onClick={() => act('restore',item)}>Restore</button>
        <button className="btn small ghost" disabled={!!busy} onClick={() => setConfirm(item.token)}>Delete…</button>
      </div>}
      {busy === item.token && <Spinner/>}
    </li>)}</ul>
    {error && <p className="wg-error" role="alert">{error}</p>}
  </details>;
}
