// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { cleanAppearance, DEFAULT_APPEARANCE, skyAt, type Appearance } from '../../src/core/appearance-options';
import { api } from './api';

const KEY = 'nethos-appearance';
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function cachedAppearance(): Appearance {
  try {
    return cleanAppearance(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function applyAppearance(a: Appearance): void {
  const root = document.documentElement;
  root.dataset.scheme = a.theme === 'system' ? (media().matches ? 'dark' : 'light') : a.theme;
  if (a.glass) root.dataset.glass = '';
  else delete root.dataset.glass;
  const sky = skyAt(a.sky, new Date().getHours());
  if (sky) root.dataset.sky = sky;
  else delete root.dataset.sky;
}

export function useAppearance(notify: (message: string) => void): [Appearance, (patch: Partial<Appearance>) => void] {
  const [look, setLook] = useState(cachedAppearance);
  const current = useRef(look);
  const saved = useRef(look);
  const edits = useRef(0);
  const writes = useRef(Promise.resolve());

  useEffect(() => {
    let mounted = true;
    api.appearance().then(a => {
      if (mounted && edits.current === 0) {
        saved.current = current.current = cleanAppearance(a);
        setLook(current.current);
      }
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const apply = () => applyAppearance(look);
    apply();
    try { localStorage.setItem(KEY, JSON.stringify(look)); } catch { /* storage unavailable */ }
    const m = media();
    if (look.theme === 'system') m.addEventListener('change', apply);
    // Re-evaluate at the next local hour and immediately on wake or a return to the window.
    let timer: ReturnType<typeof setTimeout>;
    function syncClock() {
      clearTimeout(timer);
      apply();
      const next = new Date();
      next.setHours(next.getHours() + 1, 0, 0, 0);
      timer = setTimeout(syncClock, Math.max(1, next.getTime() - Date.now()));
    }
    if (look.sky === 'auto') {
      syncClock();
      document.addEventListener('visibilitychange', syncClock);
      window.addEventListener('focus', syncClock);
    }
    return () => {
      clearTimeout(timer);
      m.removeEventListener('change', apply);
      document.removeEventListener('visibilitychange', syncClock);
      window.removeEventListener('focus', syncClock);
    };
  }, [look]);

  const change = (patch: Partial<Appearance>) => {
    const revision = ++edits.current;
    const next = cleanAppearance({ ...current.current, ...patch });
    current.current = next;
    setLook(next);
    // Rapid swatch selections must reach disk in the order the user chose them.
    writes.current = writes.current.then(async () => {
      try {
        saved.current = await api.saveAppearance(next);
      } catch {
        if (edits.current === revision) {
          current.current = saved.current;
          setLook(saved.current);
          notify('Couldn’t save appearance. Your previous selection was restored.');
        }
      }
    });
  };
  return [look, change];
}
