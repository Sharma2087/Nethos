// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normStatus, parseLedger } from '../src/core/work/ledger';

test('normStatus: "NOT DONE" is not done, and a ticket superseded by another is dropped', () => {
  assert.equal(normStatus('NOT DONE — BLOCKED: platform-admin authority for the global posture writer'), 'blocked');
  assert.equal(normStatus('NOT DONE — earlier W1–W4 landed and STOPPED (§3.5 STOP 6); re-scoped, waits on -183'), 'blocked');
  assert.equal(normStatus('NOT DONE'), 'todo');
  assert.equal(normStatus('SUPERSEDED by BILL-172 — CLOSED abcd1234'), 'dropped');
  assert.equal(normStatus('DONE — follow-up FU-3 open'), 'done');
  assert.equal(normStatus('CLOSED 450bb6f'), 'done');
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
