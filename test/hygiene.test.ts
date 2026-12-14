// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Everything that reads the data folder is imported after this, so it lands in a temp folder.
const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-hygiene-')));
process.env.NETHOS_DATA = DATA;

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 13);

test('old decisions shrink to a line, very old ones go, recent ones stay whole', async () => {
  const { compactDecisions, RULES } = await import('../src/core/hygiene');
  const long = 'x'.repeat(900);
  const list: { at: number; question: string; answer: string; basis?: string[]; compact?: boolean }[] = [
    { at: NOW - 400 * DAY, question: 'ancient', answer: 'gone' },
    { at: NOW - (RULES.decisionFullDays + 5) * DAY, question: long, answer: long, basis: ['a rule'] },
    { at: NOW - 2 * DAY, question: long, answer: 'yes', basis: ['a rule'] },
  ];
  const { kept, clipped, dropped } = compactDecisions(list, NOW);
  assert.equal(dropped, 1);
  assert.equal(clipped, 1);
  assert.equal(kept.length, 2);
  assert.ok(kept[0].question.length <= 240 && kept[0].question.endsWith('…') && !('basis' in kept[0]) && kept[0].compact);
  assert.equal(kept[1].question.length, 900, 'a recent decision keeps its full text');
  assert.equal(compactDecisions(kept, NOW).clipped, 0, 'already shortened: nothing more to do');
});

test('tidy removes only what Nethos wrote and you never edited', async () => {
  const { tidy, markWritten, noteKey, journalKey, memoryUsage, RULES } = await import('../src/core/hygiene');
  const { writeProjectNotes, readProjectNotes, appendJournal } = await import('../src/core/memory');
  mkdirSync(path.join(DATA, 'ledger'), { recursive: true });

  // Notes: one the agent wrote long ago, one it wrote long ago that you then edited, one you wrote.
  writeProjectNotes('stale', '# status\nold news', 'agent');
  markWritten(noteKey('stale'), readProjectNotes('stale'), NOW - (RULES.noteDays + 3) * DAY);
  writeProjectNotes('edited', '# status\nold news', 'agent');
  markWritten(noteKey('edited'), readProjectNotes('edited'), NOW - (RULES.noteDays + 3) * DAY);
  writeFileSync(path.join(DATA, 'memory', 'projects', 'edited.md'), '# status\nold news\n\nmy own line\n');
  writeProjectNotes('mine', 'written by hand', 'you');
  writeProjectNotes('fresh', '# status\nnew', 'agent');

  // Journal: two saved answers from long ago, one of them edited since.
  const file = appendJournal({ project: 'P', question: 'q1', answer: 'kept as written', provider: 'claude-cli' });
  const text = readFileSync(file, 'utf8');
  const heading = /^## (.+)$/m.exec(text)![1];
  markWritten(journalKey(heading), text.trim(), NOW - (RULES.journalDays + 2) * DAY);
  const edited = '## 2026-01-01 00:00 · P · claude-cli\n\n**Q:** q2\n\nan answer I then changed\n';
  writeFileSync(file, `${text}\n${edited}`);
  markWritten(journalKey('2026-01-01 00:00 · P · claude-cli'), edited.replace('I then changed', 'as first written'), NOW - 300 * DAY);

  // Ledger: one thread long gone, one recent.
  writeFileSync(
    path.join(DATA, 'ledger', 'ledger.json'),
    JSON.stringify({ version: 1, sessions: { old: { lastActive: NOW - (RULES.ledgerDays + 1) * DAY }, recent: { lastActive: NOW - DAY } }, branches: { 'P::gone': { lastActive: NOW - 400 * DAY } } }),
  );

  const report = tidy([{ slug: 'stale', name: 'Stale project' }], NOW);

  assert.ok(!existsSync(path.join(DATA, 'memory', 'projects', 'stale.md')), 'an unedited agent note past its age goes');
  assert.ok(readProjectNotes('edited').includes('my own line'), 'a note you edited stays');
  assert.equal(readProjectNotes('mine').trim(), 'written by hand', 'a note you wrote stays');
  assert.ok(readProjectNotes('fresh'), 'a recent agent note stays');
  const journal = readFileSync(file, 'utf8');
  assert.ok(!journal.includes('kept as written'), 'an old saved answer you never edited goes');
  assert.ok(journal.includes('an answer I then changed'), 'one you edited stays');
  const ledger = JSON.parse(readFileSync(path.join(DATA, 'ledger', 'ledger.json'), 'utf8'));
  assert.deepEqual(Object.keys(ledger.sessions), ['recent']);
  assert.deepEqual(Object.keys(ledger.branches), []);
  assert.ok(report.actions.some((a) => a.startsWith('Stale project:')), 'the report names the project');
  assert.equal(tidy([], NOW).actions.length, 0, 'a second pass finds nothing to do');
  assert.ok(memoryUsage().stores.find((s) => s.key === 'notes')!.files >= 3);
});

test('the record: claims, reports, message events and the call log are short-lived; notes age like decisions', async () => {
  const { tidy, RULES, memoryUsage } = await import('../src/core/hygiene');
  const dir = path.join(DATA, 'record', 'alpha-x');
  mkdirSync(dir, { recursive: true });
  const write = (f: string, rows: object[]) => writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const read = (f: string) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const old = NOW - (RULES.recordDays + 2) * DAY;
  write(path.join(dir, 'claims.jsonl'), [{ id: 'old', at: old }, { id: 'new', at: NOW - DAY }]);
  write(path.join(dir, 'reports.jsonl'), [{ id: 'old', at: old }, { id: 'new', at: NOW - DAY }]);
  write(path.join(dir, 'messages.jsonl'), [{ event: 'queued', id: 'old', at: old }, { event: 'queued', id: 'new', at: NOW - DAY }, { event: 'delivered', id: 'new', at: NOW }]);
  write(path.join(dir, 'overlaps.jsonl'), [{ at: old, event: 'seen', key: 'a <> b' }]);
  write(path.join(DATA, 'record', 'calls.jsonl'), [{ at: old, what: 'context' }, { at: NOW - DAY, what: 'claim' }]);
  write(path.join(dir, 'notes.jsonl'), [
    { id: 'ancient', at: NOW - 400 * DAY, text: 'gone' },
    { id: 'aged', at: NOW - (RULES.decisionFullDays + 5) * DAY, text: 'y'.repeat(600) },
    { id: 'fresh', at: NOW - 2 * DAY, text: 'z'.repeat(600) },
  ]);
  const report = tidy([{ slug: 'alpha-x', name: 'Alpha' }], NOW);
  assert.deepEqual(read(path.join(dir, 'claims.jsonl')).map((r) => r.id), ['new']);
  assert.deepEqual(read(path.join(dir, 'reports.jsonl')).map((r) => r.id), ['new']);
  assert.deepEqual(read(path.join(dir, 'messages.jsonl')).map((r) => [r.event, r.id]), [['queued', 'new'], ['delivered', 'new']]);
  assert.equal(read(path.join(dir, 'overlaps.jsonl')).length, 1, 'the measurement of collisions is kept');
  assert.deepEqual(read(path.join(DATA, 'record', 'calls.jsonl')).map((r) => r.what), ['claim']);
  const notes = read(path.join(dir, 'notes.jsonl'));
  assert.deepEqual(notes.map((x) => [x.id, x.text.length, !!x.compact]), [['aged', 240, true], ['fresh', 600, false]]);
  assert.ok(report.actions.some((a) => a === 'Alpha: 2 claims and reports over 30 days old removed, 1 message event over 30 days old removed, 1 agent note over 60 days old shortened, 1 agent note over a year old removed'), report.actions.join(' | '));
  assert.ok(report.actions.some((a) => a.startsWith('Record: 1 line of who called')));
  assert.equal(tidy([{ slug: 'alpha-x', name: 'Alpha' }], NOW).actions.filter((a) => /Alpha|Record/.test(a)).length, 0, 'a second pass finds nothing to do');
  assert.ok(memoryUsage().stores.some((s) => s.key === 'record' && s.files >= 5));
});
