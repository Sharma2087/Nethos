// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { FollowItem } from './types';

/**
 * Which project a message is about, without a model: by the project's own words. Slack mentions
 * and mail are read once for everything; an item also shows in the Inbox of each project it names.
 *
 *   names     the project's name and its folder's ("Harbor")
 *   keys      feature and ticket keys from its plan ("PAY", "BILL-176")
 *   phrases   feature titles of two words or more ("Invoice Preview")
 *   keywords  words you add for the project (a customer, a channel, a codename)
 */
export interface ProjectTerms {
  names: string[];
  keys: string[];
  phrases: string[];
  keywords: string[];
}

/** Words too common to mean one project, whatever it is called. */
const COMMON = new Set(['app', 'api', 'web', 'site', 'project', 'projects', 'test', 'tests', 'docs', 'main', 'core', 'server', 'client', 'admin', 'backend', 'frontend', 'platform', 'product', 'products', 'data', 'tools', 'home']);

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** `term` as a whole word or phrase: not inside a longer word, any case. */
const word = (term: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${esc(term)}($|[^\\p{L}\\p{N}])`, 'iu');

export function projectTerms(project: { name: string; root?: string }, features: { key?: string; title?: string }[], keywords: string[] = []): ProjectTerms {
  const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))];
  const folder = project.root?.split('/').filter(Boolean).pop() ?? '';
  return {
    names: uniq([project.name, folder]).filter((n) => n.length >= 3 && !COMMON.has(n.toLowerCase())),
    // A key is short and upper case; two letters ("UI") only count with a ticket number after them.
    keys: uniq(features.map((f) => /^([A-Z][A-Z0-9_]{1,19})(?:-\d+)?$/.exec(f.key ?? '')?.[1] ?? '')),
    phrases: uniq(features.map((f) => f.title ?? '')).filter((t) => t.split(/\s+/).length >= 2 && t.length >= 8),
    keywords: uniq(keywords).filter((k) => k.length >= 2),
  };
}

/** Why an item belongs to the project (the words that matched), or nothing. */
export function relevance(item: Pick<FollowItem, 'where' | 'title' | 'snippet' | 'from'>, t: ProjectTerms): string | undefined {
  const text = [item.where, item.title, item.snippet, item.from].filter(Boolean).join('\n');
  for (const k of t.keywords) if (word(k).test(text)) return k;
  for (const n of t.names) if (word(n).test(text)) return n;
  for (const k of t.keys) {
    // "PAY-12" anywhere; the bare key only in capitals, so "pay" inside a sentence about something else doesn't count.
    const ticket = new RegExp(`(^|[^\\p{L}\\p{N}])${esc(k)}[- ]?\\d+($|[^\\p{L}\\p{N}])`, 'iu').exec(text);
    if (ticket) return ticket[0].replace(/^[^\p{L}\p{N}]/u, '').replace(/[^\p{L}\p{N}]$/u, '');
    if (k.length >= 3 && new RegExp(`(^|[^\\p{L}\\p{N}])${esc(k)}($|[^\\p{L}\\p{N}])`, 'u').test(text)) return k;
  }
  for (const p of t.phrases) if (word(p).test(text)) return p;
  return undefined;
}
