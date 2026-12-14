// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseTasks, tasksTracker } from '../src/core/work/trackers/tasks';
import { loadSettings } from '../src/core/settings';
import type { Branch, Project } from '../src/core/types';

test('parseTasks: boxes, phases, points, and code blocks', () => {
  const p = parseTasks(
    [
      '# Offline mode',
      '- [x] Cache the shell (2 SP)',
      '## Sync',
      '- [ ] Queue writes',
      '- [/] Replay on reconnect',
      '### Edge cases',
      '- [-] Conflict UI',
      '- [ ] ~~Old idea~~',
      '- [ ] Blocked on the API',
      '```',
      '- [ ] not a task',
      '```',
    ].join('\n'),
  );
  assert.equal(p.title, 'Offline mode');
  assert.equal(p.count, 6);
  const all = p.sections.flatMap((s) => s.tasks);
  assert.deepEqual(
    all.map((t) => t.status),
    ['done', 'todo', 'active', 'dropped', 'dropped', 'blocked'],
  );
  assert.equal(all[0].sp, 2);
  assert.equal(all[0].text, 'Cache the shell');
  assert.equal(all[3].heading, 'Edge cases');
  assert.deepEqual(
    p.sections.map((s) => s.title),
    [undefined, 'Sync'],
  );
});

test('tasks tracker: a feature per plan file, done dated by the commit that ticked the box, branches ahead of base', async () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-tasks-')));
  const g = (...args: string[]) =>
    execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();
  const write = (f: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    writeFileSync(path.join(root, f), text);
  };
  const commit = (msg: string, date: string) => {
    g('add', '-A');
    g('commit', '-q', '-m', msg, '--date', date);
  };
  try {
    g('init', '-q', '-b', 'main');
    write('docs/search/PLAN.md', '# Search\n- [ ] Index docs\n- [ ] Query API\n- [ ] Ranking\n');
    write('README.md', '# App\n- [ ] one\n- [ ] two\n- [ ] three\n');
    write('TODO.md', '# Chores\n- [x] a\n- [ ] b\n');
    commit('plan', '2026-10-01T10:00:00');
    write('docs/search/PLAN.md', '# Search\n- [x] Index docs\n- [ ] Query API\n- [ ] Ranking\n');
    commit('index done', '2026-10-05T10:00:00');
    g('checkout', '-q', '-b', 'feat/query');
    write('docs/search/PLAN.md', '# Search\n- [x] Index docs\n- [x] Query API\n- [ ] Ranking\n- [ ] Typeahead\n');
    commit('query done', '2026-10-07T10:00:00');
    g('checkout', '-q', 'main');

    const baseSha = g('rev-parse', 'main');
    const branch = { name: 'feat/query', head: g('rev-parse', 'feat/query'), ahead: 1, isBase: false } as Branch;
    const features = await tasksTracker.collect({
      project: { root } as Project,
      baseSha,
      open: [branch],
      settings: loadSettings(),
      config: { enabled: true },
    });

    // README isn't a plan file and TODO.md has only two boxes.
    assert.deepEqual(
      features.map((f) => [f.key, f.title, f.area]),
      [['SEARCH', 'Search', 'search']],
    );
    const [f] = features;
    assert.deepEqual(
      f.tickets.map((t) => [t.title, t.status, t.aheadOn]),
      [
        ['Index docs', 'done', undefined],
        ['Query API', 'done', 'feat/query'],
        ['Ranking', 'todo', undefined],
        ['Typeahead', 'todo', 'feat/query'],
      ],
    );
    assert.equal(new Date(f.tickets[0].doneAt!).toISOString().slice(0, 10), '2026-10-05');
    assert.equal(new Date(f.tickets[1].doneAt!).toISOString().slice(0, 10), '2026-10-07');

    // One feature per ## section when asked.
    write('ROADMAP.md', '# Roadmap\n## Billing\n- [ ] Plans\n- [ ] Invoices\n## Teams\n- [x] Invites\n');
    commit('roadmap', '2026-10-08T10:00:00');
    const split = await tasksTracker.collect({
      project: { root } as Project,
      baseSha: g('rev-parse', 'main'),
      open: [],
      settings: loadSettings(),
      config: { enabled: true, split: 'heading' },
    });
    assert.deepEqual(
      split.map((x) => [x.key, x.tickets.length]).sort(),
      [
        ['BILLING', 2],
        ['SEARCH', 3],
        ['TEAMS', 1],
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
