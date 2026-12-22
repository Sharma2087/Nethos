// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, subscribe, type WidgetResult, type WidgetsView } from '../api';

/** Shared widget state. Manual data widgets keep their displayed figures until explicitly refreshed. */
export function useWidgets(place: string, notify: (m: string) => void) {
  const [restoredId, setRestoredId] = useState<string>();
  const [wv, setWv] = useState<WidgetsView>();
  const [loadError, setLoadError] = useState<string>();
  const [shown, setShown] = useState<Record<string, WidgetResult>>({});
  const [asTable, setAsTable] = useState<Record<string, boolean>>({});
  const [refreshing, setRefreshing] = useState<string>();
  const currentPlace = useRef(place);
  const generation = useRef(0);
  const hasLive = useRef(false);
  const latestRead = useRef(0);
  const pendingRefresh = useRef(new Set<string>());
  currentPlace.current = place;

  const loadWidgets = useCallback((force?: string) => {
    const run = ++latestRead.current;
    if (force) pendingRefresh.current.add(force);
    return api.widgets(place).then(
      (v) => {
        if (currentPlace.current !== place || latestRead.current !== run) return;
        const forced = pendingRefresh.current;
        pendingRefresh.current = new Set();
        setLoadError(undefined);
        hasLive.current = v.widgets.some(r => r.spec.onChange);
        setWv(v);
        setShown((prev) => {
          const next: Record<string, WidgetResult> = {};
          for (const r of v.widgets) {
            const old = prev[r.spec.id];
            const due = !old || r.spec.onChange || r.spec.kind === 'brief' || (r.spec.kind === 'connector' || r.spec.kind === 'activity') || forced.has(r.spec.id) || forced.has('*') || JSON.stringify(old.spec) !== JSON.stringify(r.spec) || (r.spec.refreshMin > 0 && r.at - old.at >= r.spec.refreshMin * 60_000);
            next[r.spec.id] = due ? r : old;
          }
          return next;
        });
      },
      (e) => { if (currentPlace.current === place && latestRead.current === run) setLoadError((e as Error).message || 'Widgets could not be loaded.'); },
    );
  }, [place]);

  useEffect(() => {
    setWv(undefined);
    setRestoredId(undefined);
    setLoadError(undefined);
    setShown({});
    setAsTable({});
    setRefreshing(undefined);
    pendingRefresh.current = new Set();
    loadWidgets();
    const timer = setInterval(() => loadWidgets(), 60_000);
    let debounce:ReturnType<typeof setTimeout> | undefined;
    const off = subscribe((e) => {
      if (e.type === 'widgets') loadWidgets();
      if ((e.type === 'updated' || e.type === 'project-git' && (!place || e.project === place)) && hasLive.current && !debounce) debounce=setTimeout(() => {debounce=undefined;void loadWidgets();},250);
    },()=>{void loadWidgets();});
    return () => {
      generation.current++;
      latestRead.current++;
      clearInterval(timer);clearTimeout(debounce);
      off();
    };
  }, [loadWidgets]);

  useEffect(() => {
    const expiries = Object.values(shown).flatMap(r => r.spec.onChange && r.expiresAt ? [r.expiresAt] : []);
    if (!expiries.length) return;
    const timer = setTimeout(() => void loadWidgets(),Math.max(100,Math.min(...expiries)-Date.now()+50));
    return () => clearTimeout(timer);
  },[shown,loadWidgets]);

  const refreshWidget = async (r: WidgetResult) => {
    const scope = generation.current;
    setRefreshing(r.spec.id);
    try {
      if (r.spec.kind === 'brief' || (r.spec.kind === 'connector' || r.spec.kind === 'activity')) await api.widgetRun(r.spec.id);
      if (currentPlace.current === place && generation.current === scope) await loadWidgets(r.spec.id);
    } catch (e) {
      if ((r.spec.kind === 'connector' || r.spec.kind === 'activity') && currentPlace.current === place && generation.current === scope) await loadWidgets(r.spec.id);
      notify((e as Error).message);
    } finally {
      if (currentPlace.current === place && generation.current === scope) setRefreshing(id => id === r.spec.id ? undefined : id);
    }
  };

  return { wv, restoredId, setRestoredId, loadError, shown, setShown, asTable, setAsTable, refreshing, loadWidgets, refreshWidget };
}
