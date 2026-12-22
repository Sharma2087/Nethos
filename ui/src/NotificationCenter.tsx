// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AppNotice, NoticeAction, NoticeList, PossibleQuestion } from '../../src/core/notifications';
import { api, subscribe } from './api';
import { since } from './format';
import { Icon } from './icons';
import './notifications.css';

interface Props {
  dock: HTMLElement | null;
  viewing?: string;
  openPreview: (id:string) => Promise<void>;
  openThread: (id: string) => void;
}

function NoticeRow({notice:n, reveal}: {notice:AppNotice | PossibleQuestion; reveal:() => void}) {
  const preview = 'kind' in n && n.kind === 'widget-preview';
  const action = preview ? n.choose ? 'Choose a field' : n.retry ? 'Review and retry' : 'Review preview' : 'Open thread';
  const unread = 'read' in n && !n.read;
  const cleared = 'active' in n && !n.active;
  const time = since(n.at);
  const label = [action,n.title,!('kind' in n) && 'Possible question',cleared && 'Cleared',n.detail,unread && 'Unread',time].filter(Boolean).join(' · ');
  const parts = preview ? [n.detail] : n.detail.split(' · ');
  return <li><button className="notice-row" aria-label={label} onClick={reveal}>
    <span className="notice-heading">
      <strong>{n.title}</strong>
      <span className="notice-meta">
        {preview ? time : <span className="notice-when">
          <span>{time}</span>
          <span className="notice-open">{action}</span>
        </span>}
        {unread && <i/>}
      </span>
    </span>
    <span className="notice-detail">
      <small>
        {cleared && <span>Cleared</span>}
        {parts.map((part,i) => i === parts.length - 1 && part === n.branch
          ? <bdi key={i}>{part}</bdi> : <span key={i}>{part}</span>)}
      </small>
      <Icon name="chevronRight" size={14}/>
    </span>
    {preview && <span className="notice-open">{action}</span>}
  </button></li>;
}

export function NotificationCenter({dock,viewing,openThread,openPreview}: Props) {
  const [list,setList] = useState<NoticeList>();
  const [opened,setOpened] = useState(false);
  const [settings,setSettings] = useState(false);
  const [toast,setToast] = useState<string[]>([]);
  const [failure,setFailure] = useState('');
  const [saving,setSaving] = useState<Extract<NoticeAction,{action:'preferences'}>>();
  const [focused,setFocused] = useState(() => document.hasFocus());
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const sequence = useRef(0);
  const marking = useRef(new Set<string>());
  const current = useRef({viewing,opened});
  current.current = {viewing,opened};
  const pendingNative = useRef<string>();
  const refresh = useCallback(async (action?: NoticeAction) => {
    const seq = ++sequence.current;
    try {
      const value = await api.notifications(action);
      setList(previous => previous && previous.revision > value.revision ? previous : value);
      if (seq === sequence.current) setFailure('');
      return value;
    } catch {
      if (seq === sequence.current) setFailure('Couldn’t update notifications. Try again.');
    }
  },[]);
  const read = useCallback(async (ids: string[]) => {
    const next = ids.filter(id => !marking.current.has(id));
    if (!next.length) return;
    next.forEach(id => marking.current.add(id));
    try {
      for (let i=0; i<next.length; i+=1000) await refresh({ action:'read', ids:next.slice(i,i+1000) });
    } finally { next.forEach(id => marking.current.delete(id)); }
  },[refresh]);
  useEffect(() => {
    const focus = () => setFocused(document.hasFocus() && !document.hidden);
    focus();
    window.addEventListener('focus',focus); window.addEventListener('blur',focus);
    document.addEventListener('visibilitychange',focus);
    const native = () => {
      const target = sessionStorage.getItem('nethos-notice-target');
      if (!target) return;
      sessionStorage.removeItem('nethos-notice-target');
      pendingNative.current = target;
      setOpened(true); setSettings(false);
      void refresh();
    };
    window.addEventListener('nethos-open-notices',native);
    native();
    void refresh();
    const off = subscribe(e => {
      if (e.type !== 'notifications') return;
      void refresh().then(value => {
        if (!value || !value.popups || !e.fresh.length || current.current.opened || document.hidden || !document.hasFocus()) return;
        const ids = value.items.filter(n => !n.read && n.active && e.fresh.includes(n.id) && (!n.thread || n.thread !== current.current.viewing)).map(n => n.id);
        if (ids.length) setToast(previous => [...new Set([...previous,...ids])]);
      });
    }, () => {void refresh();});
    return () => {
      off(); window.removeEventListener('focus',focus); window.removeEventListener('blur',focus);
      document.removeEventListener('visibilitychange',focus); window.removeEventListener('nethos-open-notices',native);
    };
  },[refresh]);
  useEffect(() => {
    if (viewing && focused && list) void read(list.items.filter(n => n.thread === viewing && !n.read).map(n => n.id));
  },[list,viewing,focused,read]);
  useEffect(() => {
    if (!toast.length) return;
    const timer = setTimeout(() => setToast([]),5000);
    return () => clearTimeout(timer);
  },[toast]);
  useLayoutEffect(() => {
    if (!opened || !dock) return;
    const position = () => {
      const anchor = dock.getBoundingClientRect(), panel = dialog.current;
      if (!panel) return;
      if (!anchor.width) {
        panel.style.left = '12px';
        panel.style.top = '52px';
        panel.style.maxHeight = 'calc(100dvh - 64px)';
        return;
      }
      panel.style.bottom = 'auto';
      panel.style.left = Math.max(12,Math.min(anchor.left - 8,window.innerWidth - 400)) + 'px';
      panel.style.top = (anchor.bottom + 8) + 'px';
      panel.style.maxHeight = Math.max(120,window.innerHeight - anchor.bottom - 20) + 'px';
    };
    position();
    window.addEventListener('resize',position);
    return () => window.removeEventListener('resize',position);
  },[opened,dock]);
  useEffect(() => {
    if (opened) { setToast([]); dialog.current?.showModal(); }
    else dialog.current?.close();
  },[opened]);
  const close = () => {
    dialog.current?.close();
    setOpened(false);
    button.current?.focus({preventScroll:true});
  };
  const reveal = (n: AppNotice | PossibleQuestion) => {
    if ('kind' in n && n.kind === 'widget-preview') {
      void openPreview(n.draft).then(() => {setToast([]);setOpened(false);},e => setFailure((e as Error).message));
      return;
    }
    if ('read' in n && !n.read) void read([n.id]);
    setToast([]); setSettings(false);
    if (opened) close();
    openThread(n.thread);
  };
  useEffect(() => {
    if (!pendingNative.current || !list) return;
    const target = pendingNative.current;
    pendingNative.current = undefined;
    const match = list.items.find(n => n.id === target);
    if (match) reveal(match);
  },[list,opened]);
  const toggle = async (action: Extract<NoticeAction,{action:'preferences'}>) => {
    setSaving(action);
    try { await refresh(action); } finally { setSaving(undefined); }
  };
  const unread = list?.items.filter(n => !n.read) ?? [];
  const possible = list?.possible ?? [];
  const rows = (items:AppNotice[]) => items.length > 0 && <ul className="notice-rows">{items.map(n =>
    <NoticeRow key={n.id} notice={n} reveal={() => reveal(n)}/>)}</ul>;
  const banners = list && (saving?.popups ?? list.popups) ? list.items.filter(n => toast.includes(n.id) && n.active && !n.read && (!n.thread || n.thread !== viewing)) : [];
  const showList = () => { setSettings(false); setOpened(true); void refresh(); };
  const name = unread.length ? 'Notifications, ' + unread.length + ' unread' : 'Notifications';
  return <>
    {dock && createPortal(<button data-guide="notifications" className="notice-bell no-drag" ref={button} aria-label={name} title={name}
      aria-haspopup="dialog" aria-expanded={opened} onClick={showList}><Icon name="bell" size={18}/>{!!unread.length && <i/>}</button>,dock)}
    <dialog ref={dialog} className="notice-center" aria-labelledby="notice-title" onCancel={close}
      onClick={e => { if (e.target === dialog.current) { const box = e.currentTarget.getBoundingClientRect(); if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close(); } }}>
      <header><Icon name="bell" size={18}/><h2 id="notice-title">Notifications</h2>
        <button className="notice-icon" aria-label="Notification preferences" title="Notification preferences" aria-pressed={settings} onClick={() => {setSettings(!settings);}}><Icon name="sliders"/></button>
        <button className="notice-icon" aria-label="Close notifications" onClick={close}>×</button>
      </header>
      {failure && <p role="alert">{failure} <button className="btn small" onClick={() => void refresh()}>Retry</button></p>}
      {settings ? <section className="notice-settings">
        <h3>Delivery</h3>
        <label><span>In-app pop-ups<small>Show new activity for five seconds.</small></span><input type="checkbox" checked={saving?.popups ?? list?.popups ?? false} disabled={!list || !!saving} onChange={e => void toggle({action:'preferences',popups:e.target.checked})}/></label>
        {list?.nativeAvailable && <label><span>macOS notifications<small>When Nethos is in the background. Previews hide thread and project details. Delivery follows macOS settings.</small></span><input type="checkbox" checked={saving?.desktop ?? list.desktop} disabled={!!saving} onChange={e => void toggle({action:'preferences',desktop:e.target.checked})}/></label>}
        <button className="btn small" onClick={() => setSettings(false)}>Back to notifications</button>
      </section> : <>
        <div className="notice-toolbar"><span>{list ? unread.length + ' unread' : 'Loading…'}</span>{!!unread.length && <button className="btn small ghost" onClick={() => void read(unread.map(n => n.id))}>Mark all as read</button>}</div>
        {!!possible.length && <details className="notice-possible">
          <summary>Possible questions <span>({possible.length})</span></summary>
          <p>Inferred from replies. Open a thread to check.</p>
          <ul className="notice-rows">{possible.map(n =>
            <NoticeRow key={n.thread} notice={n} reveal={() => reveal(n)}/>)}</ul>
        </details>}
        {list && rows(possible.length ? list.items.filter(n => n.active) : list.items)}
        {list && !!possible.length && rows(list.items.filter(n => !n.active))}
        {list && !list.items.length && !possible.length && <div className="notice-empty"><Icon name="check" size={24}/><p>You’re all caught up.</p></div>}
      </>}
    </dialog>
    {!opened && focused && !!banners.length && <aside className="notice-toast" key={banners.map(n => n.id).join()}>
      <Icon name="bell" size={17}/><button onClick={() => banners.length === 1 ? reveal(banners[0]) : showList()}>
        <span role="status">{banners.length === 1 ? banners[0].title : banners.length + ' new notifications'}</span>
        <small>{banners.length === 1 ? banners[0].detail : 'View notifications'}</small></button>
      <button className="notice-icon" aria-label="Dismiss pop-up" onClick={() => setToast([])}>×</button>
    </aside>}
  </>;
}
