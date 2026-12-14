// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Decision } from '../coord/types';
import { words } from '../record/notes';

const generic = new Set('show tell find please project decision decided earlier again about latest ticket branch feature status ready work need needs done changed happened team give me why when where which recall'.split(' '));
const tokens = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9]+(?:[/-][a-z0-9._-]+)*/g) ?? []).map(t => t.replace(/\.+$/, '')));

// Reserve a few of the existing digest slots for older evidence on the question.
// Exact ticket and branch references outrank ordinary words; generic questions retain recency.
export function recalledDecisions(decisions: Decision[], question = '', branch?: string): Decision[] {
  const recent = decisions.slice(-30);
  if (!question || decisions.length <= recent.length) return recent;
  const terms = [...tokens(question)].filter(t => !generic.has(t) && (t.includes('/') || /[a-z]-?\d/.test(t) || words(t).length && t.length >= 3));
  if (!terms.length) return recent;
  function relevance(d: Decision) {
    if (branch && d.branch && d.branch !== branch) return 0;
    const fields = tokens([d.question,d.answer,d.branch,d.feature?.title,d.thread].join(' '));
    const hits = terms.filter(t => fields.has(t));
    const identifier = hits.some(t => /\/|[a-z]-\d/.test(t));
    return identifier || hits.length >= 2 ? hits.length + (identifier ? 10 : 0) : 0;
  }
  const ranked = (a:{d:Decision;score:number},b:{d:Decision;score:number}) => b.score-a.score || b.d.at-a.d.at;
  const matches = decisions.slice(0,-30).map(d => ({d,score:relevance(d)}))
    .filter(x => x.score > 0).sort(ranked).slice(0,6);
  if (!matches.length) return recent;
  return [...matches,...recent.map(d => ({d,score:relevance(d)}))].sort(ranked)
    .slice(0,30).map(x=>x.d).sort((a,b)=>a.at-b.at);
}

export function noteExcerpt(notes: string, question = '') {
  const text = notes.trim();
  if (text.length <= 4000) return text;
  const refs = [...tokens(question)].filter(t => /\/|[a-z]-\d/.test(t));
  if (!refs.length) return text.slice(0,3999)+'…';
  const lines = text.split('\n');
  const chosen = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const found = tokens(lines[i]);
    if (!refs.some(t => found.has(t))) continue;
    chosen.add(i);
    if (lines[i].startsWith('> Reviewed evidence · ') && i) chosen.add(i-1);
    for (let j=i+1; lines[j]?.startsWith('> Reviewed evidence · '); j++) chosen.add(j);
  }
  if (!chosen.size) return text.slice(0,3999)+'…';
  const relevant = [...chosen].sort((a,b)=>a-b).map(i=>lines[i]).join('\n');
  const rest = lines.filter((_,i)=>!chosen.has(i)).join('\n');
  const excerpt = relevant+'\n…\n'+rest;
  return excerpt.length > 4000 ? excerpt.slice(0,3999)+'…' : excerpt;
}
