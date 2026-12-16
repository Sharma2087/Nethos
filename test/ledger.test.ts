// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trackerSetupOptions, previewTracker, updateTrackerConfig } from '../src/core/work/trackers';
import type { Project } from '../src/core/types';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import { normStatus, parseLedger } from '../src/core/work/ledger';

test('normStatus: "NOT DONE" is not done, and a ticket superseded by another is dropped', () => {
  assert.equal(normStatus('NOT DONE — BLOCKED: platform-admin authority for the global posture writer'), 'blocked');
  assert.equal(normStatus('NOT DONE — earlier W1–W4 landed and STOPPED (§3.5 STOP 6); re-scoped, waits on -183'), 'blocked');
  assert.equal(normStatus('NOT DONE'), 'todo');
  assert.equal(normStatus('SUPERSEDED by BILL-172 — CLOSED abcd1234'), 'dropped');
  assert.equal(normStatus('DONE — follow-up FU-3 open'), 'done');
  assert.equal(normStatus('CLOSED 450bb6f'), 'done');
});

test('a final resume pointer preserves the next step without Markdown syntax', () => {
  const doc = parseLedger(`# Thing
| ID | Title | SP | Status |
|---|---|---|---|
| TH-1 | One | 3 | DONE |
| TH-2 | Two | 5 | TODO |
## Resume Pointer
- **Active:** none — Review closed.
- **Next**: Verify [release](release.md)
- Blockers: none`, 'docs/Thing/THING_JIRA_BREAKDOWN.md');
  assert.deepEqual(doc?.resume,{active:'none — Review closed.', next:'Verify release', blockers:'none'});
});

test('parseLedger: follow-up tables are kept apart from the tickets', () => {
  const md = [
    '# Thing — JIRA Implementation Breakdown',
    '',
    '| ID | Title | SP | Status |',
    '|---|---|---|---|',
    '| TH-1 | One | 3 | DONE |',
    '| TH-2 | Two | 5 | TODO |',
    '',
    '| ID | Source | Finding | Severity | Status |',
    '|---|---|---|---|---|',
    '| TH-FU-1 | TH-1 review | A gap | P1 | OPEN |',
    '| TH-FU-2 | TH-2 review | Another | P3 (minor) | **CLOSED** `abc1234` |',
  ].join('\n');
  const doc = parseLedger(md, 'docs/Thing/THING_JIRA_BREAKDOWN.md')!;
  assert.deepEqual(
    doc.tickets.map((t) => [t.id, t.status]),
    [
      ['TH-1', 'done'],
      ['TH-2', 'todo'],
    ],
  );
  assert.deepEqual(doc.followUps, [
    { id: 'TH-FU-1', status: 'todo', severity: 'P1' },
    { id: 'TH-FU-2', status: 'done', severity: 'P3' },
  ]);
});

test('parseLedger: ticket headings read their status from notes, the heading, the phase or the checkboxes', () => {
  const md = [
    '# Enrichment — JIRA Breakdown',
    '',
    '## Phase A',
    '',
    '### EN-101: Job model',
    '**Story Points**: 3',
    '- [ ] model',
    '> **EN-101 status (branch `feature/en-1`)**: DONE @ `ab123456` — 46 unit tests green.',
    '',
    '### EN-102: Probe model ✅ DONE',
    '',
    '### EN-103: Redaction',
    '**Status:** **COMPLETE** — shared module',
    '',
    '### EN-104: Adapter registry',
    '- **Implementation Status**: [x] Done at commit `cd123456`',
    '',
    '### EN-105: Logging',
    '**Acceptance Criteria**:',
    '- [x] fields',
    '- [x] enum',
    '',
    '### EN-106: Metrics',
    '- [x] counters',
    '- [ ] dashboard',
    '```md',
    '**Status**: DONE',
    '```',
    '',
    '### EN-107: Endpoints',
    '- [ ] routes',
    '',
    '### Phase A definition of done',
    '- [ ] all green',
    '> **EN-107 status**: In progress — routes half done.',
    '',
    '## Phase B',
    '> **Status**: Phase B: Implemented (2 of 2)',
    '',
    '### EN-201: Worker',
    '### EN-202: Reaper',
    '',
    '## Phase C',
    '### Coordination with EN-301',
    '### EN-301: Later work',
  ].join('\n');
  const doc = parseLedger(md, 'docs/EN_JIRA_BREAKDOWN.md')!;
  const got = Object.fromEntries(doc.tickets.map((t) => [t.id, [t.status, t.rawStatus]]));
  assert.deepEqual(got, {
    'EN-101': ['done', 'DONE @ ab123456'],
    'EN-102': ['done', '✅ DONE'],
    'EN-103': ['done', 'COMPLETE'],
    'EN-104': ['done', '[x] Done at commit cd123456'],
    'EN-105': ['done', '2 of 2 criteria ticked'],
    'EN-106': ['active', '1 of 2 criteria ticked'],
    'EN-107': ['active', 'In progress'],
    'EN-201': ['done', 'phase: Phase B: Implemented'],
    'EN-202': ['done', 'phase: Phase B: Implemented'],
    'EN-301': ['todo', ''],
  });
  assert.equal(doc.tickets.find((t) => t.id === 'EN-102')!.title, 'Probe model');
  assert.equal(doc.tickets.find((t) => t.id === 'EN-301')!.title, 'Later work');
  assert.equal(doc.tickets.find((t) => t.id === 'EN-101')!.sp, 3);
});

test('parseLedger: the document’s own status is not its tickets’ status', () => {
  const md = ['# Auth epic', '', '**Status**: Accepted', '', '### AE-1: Login', '- [ ] form', '', '### AE-2: Logout', '- [x] button'].join('\n');
  const byId = new Map(parseLedger(md, 'docs/auth.md')!.tickets.map((t) => [t.id, t.status]));
  assert.equal(byId.get('AE-1'), 'todo');
  assert.equal(byId.get('AE-2'), 'done');
});

test('selected local planning files with numbered Jira headings, points, design notes and no provider', async t => {
  const root = mkdtempSync(join(tmpdir(), 'nethos-md-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const name = 'Iteration 1, β.md';
  writeFileSync(join(root, name), '# Compatibility\n[Design](specs/contract.md)\n[Design](https://example.invalid/else.md)\n## Jira 1 — Add route\nStory points: 3\n**Status**: Done\n## JIRA 2: Retire route\n**Points**: 5\nStatus: In progress\n');
  mkdirSync(join(root, 'specs'));
  writeFileSync(join(root, 'specs', 'contract.md'), '# API');
  writeFileSync(join(root, 'DESIGN.md'), '# Design notes');
  const table = '# Other\n| Jira ID | Title | Story points | Status |\n|---|---|---|---|\n| Jira 1 | Other | 0 | To do |';
  writeFileSync(join(root, 'BACKLOG.md'), table);
  git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Plan');
  const base = { project: { id: 'fixture', root } as Project, baseSha: git('rev-parse', 'HEAD'), open: [], settings: DEFAULT_SETTINGS };
  const options = await trackerSetupOptions('docs', base, undefined, {}, undefined, true);
  assert.ok(options.focus?.files?.some(f => f.id === name));
  const config = updateTrackerConfig('docs', undefined, { ledgerFiles: JSON.stringify([name]) });
  const preview = await previewTracker('docs', base, undefined, config);
  assert.equal(preview.features, 1);
  assert.equal(preview.sample[0].examples[1].state, 'In progress');
  assert.deepEqual(preview.sample[0].related, ['specs/contract.md','DESIGN.md']);
  assert.deepEqual(preview.sample[0].examples.map(i => [i.key, i.estimate]), [['JIRA-1', 3], ['JIRA-2', 5]]);
  assert.equal(preview.checked?.done, 1);
  const auto = await previewTracker('docs', base, undefined, { ledgerFiles: '' });
  assert.equal(auto.sample[0].examples[0].estimate, 0);
  const both = await previewTracker('docs', base, undefined, { ledgerFiles: JSON.stringify([name, 'BACKLOG.md']) });
  assert.equal(both.tickets, 3, 'independent plans that start again at Jira 1 stay distinct');
  const missing = await previewTracker('docs', base, undefined, { ledgerFiles: '["gone.md"]' });
  assert.equal(missing.complete, false);
  assert.equal(missing.tickets, 0);
  assert.throws(() => updateTrackerConfig('docs', undefined, { ledgerFiles: '["../other.md"]' }), /repository/);
});
