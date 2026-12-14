// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** Carry UI choices forward once, leaving session credentials and unrelated keys alone. */
export function upgradePreferences(storage: Storage) {
  const marker = 'nethos-preferences-migrated';
  if (storage.getItem(marker)) return;
  const allowed = /^(?:appearance|ask-mode|ask-models|askall-mode|filters|guide-preferences|home|home-intro|lanes-by|project|seen|setup|side|status-widget|(?:bases:|thread-review-days:|workflow-layout:|fold-|old-threads-dismissed:|project-widgets-folded:|review-).+)$/;
  const keys = Array.from({length: storage.length}, (_, i) => storage.key(i));
  for (const key of keys) {
    if (!key?.startsWith('crossover-')) continue;
    const name = key.slice('crossover-'.length);
    if (!allowed.test(name)) continue;
    const next = 'nethos-' + name;
    const value = storage.getItem(key);
    if (value !== null && storage.getItem(next) === null) storage.setItem(next, value);
  }
  storage.setItem(marker, '1');
}
