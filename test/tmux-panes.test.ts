// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectTmuxPanes, readTmuxPanes } from '../src/core/tmux';
import type { Project } from '../src/core/types';

const project = { worktrees: [{ path: '/scratch/Harbor', exists: true }, { path: '/scratch/Harbor fix', exists: true }, { path: '/scratch/stale', exists: false }] } as Pick<Project, 'worktrees'>;
const line = (...fields: string[]) => fields.join('\x1f');

test('tmux metadata joins only exact checkouts and filters malformed, unrelated and duplicate panes', () => {
  const output = [line('%1', 'Development', 'Harbor', '/scratch/Harbor'),
    line('%2', 'API rollout', 'Claude', '/scratch/Harbor fix/'),
    line('%2', 'Duplicate linked window', 'Claude', '/scratch/Harbor fix'),
    line('%3', 'Other work', 'Harbor', '/scratch/Harbor-extra'),
    line('%4', 'A nested directory', 'Harbor', '/scratch/Harbor/src'),
    line('%5', 'Escape\x1b[0m', 'Harbor', '/scratch/Harbor'),
    line('%6', 'Missing worktree', 'Harbor', '/scratch/stale'),
    line('odd-id', 'Development', 'Other', '/scratch/Harbor'),
  ].join('\n');
  assert.deepEqual(projectTmuxPanes(output, project), [
    { id: '%1', session: 'Development', window: 'Harbor', path: '/scratch/Harbor' },
    { id: '%2', session: 'API rollout', window: 'Claude', path: '/scratch/Harbor fix' },
  ]);
});

test('tmux inspection uses only a bounded pane metadata request and hides unrelated diagnostics', async () => {
  const view = await readTmuxPanes(project, async (command, args, options) => {
    assert.equal(command, 'tmux');
    assert.deepEqual(args.slice(0, 3), ['list-panes', '-a', '-F']);
    assert.match(args[3], /pane_current_path/);
    assert.doesNotMatch(args[3], /buffer|command|title/);
    assert.ok(options?.timeoutMs && options.timeoutMs < 5000);
    return { stdout: '', stderr: 'error connecting to /private/example/socket', code: 1 };
  });
  assert.deepEqual(view, { state: 'unavailable', panes: [], reason: 'No reachable local tmux server is running.' });
});
