// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { after, test } from 'node:test';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const scratch = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-project-base-')));
process.env.NETHOS_DATA = path.join(scratch, 'data');
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

function datedGit(root: string, date: string | undefined, ...args: string[]): string {
  const dates = date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {};
  return execFileSync('git', [
    '-C', root, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'tag.gpgSign=false', '-c', 'core.hooksPath=/dev/null', ...args,
  ], { encoding: 'utf8', env: { ...process.env, ...dates, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();
}

const git = (root: string, ...args: string[]) => datedGit(root, undefined, ...args);

test('a mapped checkout keeps its local base across scans and restarts, independently of other projects', async () => {
  const { Engine } = await import('../src/core/engine');
  const root = path.join(scratch, 'shipping');
  const other = path.join(scratch, 'billing');
  const linked = path.join(scratch, 'linked');
  const notes = path.join(scratch, 'notes');
  for (const repo of [root, other]) {
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    datedGit(repo, '2001-01-01T12:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'Initial');
  }
  mkdirSync(notes);
  git(root, 'branch', 'archive/previous-release');
  git(root, 'switch', '-q', '-c', 'feature/invoice');
  writeFileSync(path.join(root, 'invoice.txt'), 'paid\n');
  git(root, 'add', 'invoice.txt');
  git(root, 'commit', '-q', '-m', 'Invoice');
  git(root, 'branch', 'release/train');
  git(root, 'switch', '-q', 'main');
  git(root, 'tag', 'release/train', 'main');
  git(root, 'branch', 'pending-review');
  git(root, 'switch', '-q', 'pending-review');
  git(root, 'commit', '-q', '--allow-empty', '-m', 'Pending change');
  git(root, 'switch', '-q', 'main');
  git(root, 'worktree', 'add', '-q', linked, 'feature/invoice');
  // Make the clean checkout old enough for the cleanup view to consider it.
  const lastWeek = new Date(Date.now() - 7 * 86_400_000);
  utimesSync(path.join(root, '.git', 'worktrees', 'linked', 'logs', 'HEAD'), lastWeek, lastWeek);

  const engine = new Engine();
  engine.updateSettings({
    ...engine.settings,
    sources: { claude: false, codex: false, cursor: false },
    refreshSeconds: 0,
    work: { ...engine.settings.work, readyIdleHours: 0 },
    myProjects: [
      { id: 'ship', name: 'Shipping', folders: [linked] },
      { id: 'notes', name: 'Notes', folders: [notes] },
    ],
    pinnedRepos: [root, other],
  });
  const shippingId = path.join(root, '.git');
  const billingId = path.join(other, '.git');
  const initial = await engine.current();
  const proposed = { id: 'release', name: 'Release', folders: [other, linked] };
  const preview = await engine.projectPreview([proposed], proposed.id);
  assert.equal(preview.primary, other, 'A project preview respects the first selected repository');
  assert.deepEqual(preview.moves, [{ folder: linked, from: 'Shipping' }]);
  assert.equal((await engine.projectPreview([{ ...proposed, folders: [linked, other] }], proposed.id)).primary, root, 'A linked checkout previews its shared Git repository');
  assert.equal(engine.settings.myProjects[0].id, 'ship', 'Preview never transfers the folder');
  assert.deepEqual(initial.projects.map((p) => p.id).sort(), [shippingId, billingId, 'def:notes'].sort());
  const shipping = initial.projects.find((p) => p.id === shippingId)!;
  assert.equal(shipping.def, 'ship');
  assert.equal(shipping.baseBranch, 'main');
  assert.equal(shipping.baseBranchOverride, undefined);
  assert.ok(shipping.baseBranchChoices?.includes('release/train'));
  assert.ok(shipping.baseBranchChoices?.includes('archive/previous-release'));
  assert.ok(!shipping.branches.some((b) => b.name === 'archive/previous-release'));
  assert.ok(!shipping.baseBranchChoices?.includes('heads/release/train'));
  assert.equal(shipping.branches.find((b) => b.name === 'feature/invoice')?.ahead, 1);
  assert.equal((await engine.cleanup(shippingId)).remove.length, 0);
  const pending = shipping.branches.find((b) => b.name === 'pending-review')!;
  assert.equal(pending.state, 'ready');
  engine.applyRecord(shippingId, { evidence: new Map([[pending.name, { head: pending.head, verdict: 'ready', summary: 'Checked on main' }]]) });
  assert.equal(pending.evidence?.summary, 'Checked on main');

  engine.updateSettings({ ...engine.settings, pinnedRepos: [other], projects: { [shippingId]: { baseBranch: 'release/train' } } });
  const manual = await engine.rescan();
  const selected = manual.projects.find((p) => p.id === shippingId)!;
  assert.equal(selected.name, 'Shipping');
  assert.equal(selected.baseBranch, 'release/train');
  assert.equal(selected.baseBranchOverride, 'release/train');
  assert.equal(selected.branches.find((b) => b.name === 'feature/invoice')?.ahead, 0);
  assert.equal(selected.branches.find((b) => b.name === 'pending-review')?.evidence, undefined);
  assert.deepEqual((await engine.cleanup(shippingId)).remove.map((item) => item.path), [linked]);
  assert.equal((await engine.cleanup(shippingId,true,'pending-review')).checked,0);
  assert.deepEqual((await engine.cleanup(shippingId,true,'feature/invoice')).remove.map(item=>item.path),[linked]);
  assert.deepEqual((await engine.branchDetail(shippingId, 'feature/invoice')).commits, []);
  assert.equal(manual.projects.find((p) => p.id === billingId)?.baseBranch, 'main');
  const reopened = new Engine();
  assert.equal((await reopened.current()).projects.find((p) => p.id === shippingId)?.baseBranch, 'release/train');

  // An equally named tag still exists. It cannot be used as a local base.
  git(root, 'branch', '-D', 'release/train');
  const missing = (await reopened.rescan()).projects.find((p) => p.id === shippingId)!;
  assert.equal(missing.baseBranchOverride, 'release/train');
  assert.equal(missing.baseBranch, 'main');
  assert.equal(missing.branches.find((b) => b.name === 'feature/invoice')?.ahead, 1);
  assert.ok(!missing.baseBranchChoices?.includes('release/train'));
  reopened.updateSettings({ ...reopened.settings, projects: {} });
  const automatic = (await reopened.rescan()).projects.find((p) => p.id === shippingId)!;
  assert.equal(automatic.baseBranchOverride, undefined);
  assert.equal(automatic.baseBranch, 'main');
  assert.equal(git(root, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
  assert.equal(git(linked, 'symbolic-ref', 'HEAD'), 'refs/heads/feature/invoice');
});

test('a newly mapped repository without a first commit has no comparison branch yet', async () => {
  const { Engine } = await import('../src/core/engine');
  const folder = path.join(scratch, 'new-project');
  mkdirSync(folder);
  git(folder, 'init', '-q', '-b', 'trunk');
  const engine = new Engine();
  engine.updateSettings({
    ...engine.settings, sources: { claude: false, codex: false, cursor: false }, refreshSeconds: 0,
    myProjects: [{ id: 'new', name: 'New', folders: [folder] }], pinnedRepos: [], projects: {},
  });
  const empty = (await engine.current()).projects[0];
  assert.equal(empty.id, path.join(folder, '.git'));
  assert.deepEqual(empty.baseBranchChoices, []);
  assert.equal(empty.baseBranch, '');
  assert.deepEqual(empty.branches, []);
  git(folder, 'commit', '-q', '--allow-empty', '-m', 'First commit');
  const initialized = (await engine.rescan()).projects[0];
  assert.equal(initialized.id, empty.id);
  assert.equal(initialized.baseBranch, 'trunk');
  assert.deepEqual(initialized.baseBranchChoices, ['trunk']);
});

test('one planning refresh reads new base and open branch commits for only the selected repository', async () => {
  const { Engine } = await import('../src/core/engine');
  const folder = path.join(scratch, 'intake');
  const other = path.join(scratch, 'dispatch');
  const id = path.join(folder, '.git');
  const doc = path.join(folder, 'JIRA_BREAKDOWN.md');
  const tasks = path.join(folder, 'TODO.md');
  for (const root of [folder, other]) {
    mkdirSync(root);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'commit', '-q', '--allow-empty', '-m', 'Initial');
  }
  writeFileSync(doc, '# Intake — JIRA Implementation Breakdown\n\n| ID | Title | SP | Status |\n|---|---|---|---|\n| SHIP-10 | Prepare intake | 3 | TODO |\n');
  const steps = '# Intake steps\n- [ ] Receive\n- [ ] Check\n- [ ] Store\n';
  writeFileSync(tasks, steps);
  git(folder, 'add', '.');
  git(folder, 'commit', '-qm', 'Intake plan');
  const engine = new Engine();
  engine.updateSettings({
    ...engine.settings, sources: { claude: false, codex: false, cursor: false }, refreshSeconds: 0,
    myProjects: [{ id: 'intake', name: 'Intake', folders: [folder] }], pinnedRepos: [other], projects: { [id]: { baseBranch: 'main' } },
  });
  const scan = await engine.current();
  const before = engine.project(scan, id)!;
  const oldOther = engine.project(scan, path.join(other, '.git'))!;
  const projectsChanged: string[] = [];
  let globalUpdates = 0;
  engine.on('project-git', project => projectsChanged.push(project));
  engine.on('updated', () => globalUpdates++);
  await engine.saveTracker(id, 'tasks', { enabled: true });
  appendFileSync(doc, '| SHIP-11 | New task | 5 | TODO |\n');
  git(folder, 'commit', '-qam', 'Extend intake plan');
  const newHead = git(folder, 'rev-parse', 'HEAD');
  git(other, 'commit', '-q', '--allow-empty', '-m', 'Unrelated work');

  const [first, second] = await Promise.all([engine.work(id, 'docs'), engine.work(id, 'docs')]);
  assert.equal(first, second, 'two in-flight reads of the same source share the result');
  assert.deepEqual(first.comparison, { branch: 'main', head: newHead });
  assert.equal(first.features.find(f => f.tracker === 'docs')?.sp.remaining, 8);
  const refreshed = engine.project(await engine.current(), id)!;
  assert.equal(refreshed.project.branches.find(b => b.isBase)?.head, newHead);
  assert.equal(refreshed.project.worktrees.find(w => w.isMain)?.head, newHead);
  assert.equal(refreshed.project.def, 'intake');
  assert.ok(refreshed.generatedAt > before.generatedAt);
  assert.equal(engine.project(scan, id)!.generatedAt, before.generatedAt, 'old snapshots keep their original timestamp');
  assert.equal(engine.project(await engine.current(), oldOther.project.id)!.project, oldOther.project);
  assert.deepEqual(projectsChanged, [id]);
  assert.equal(globalUpdates, 0);
  await engine.work(id, 'docs');
  assert.deepEqual(projectsChanged, [id], 'unchanged refs do not reload project detail');

  git(folder, 'switch', '-qc', 'feature/receive');
  writeFileSync(tasks, steps.replace('[ ] Receive', '[x] Receive'));
  git(folder, 'commit', '-qam', 'Receive intake');
  git(folder, 'switch', '-q', 'main');
  const overlay = await engine.work(id, 'tasks');
  assert.deepEqual(overlay.comparison, first.comparison);
  assert.equal(overlay.features.find(f => f.tracker === 'tasks')?.counts.done, 1);
  assert.deepEqual(projectsChanged, [id, id], 'a feature-branch-only change also reaches the window');
  assert.equal(globalUpdates, 0);

  renameSync(folder, folder + '-offline');
  try {
    await assert.rejects(engine.work(id, 'docs'), /Could not read.*Git/);
    assert.equal(await engine.work(id), overlay, 'a failed explicit read keeps the previous result');
    assert.deepEqual(projectsChanged, [id, id]);
  } finally { renameSync(folder + '-offline', folder); }
  assert.equal((await engine.work(id, true)).features.find(f => f.tracker === 'tasks')?.counts.done, 1);

  // A simultaneous base selection supersedes a local read that has already begun.
  const pending = engine.work(id, 'docs');
  await new Promise<void>(resolve => queueMicrotask(resolve));
  engine.updateSettings({ ...engine.settings, projects: { [id]: { baseBranch: 'feature/receive' } } });
  const [raced, switched] = await Promise.all([pending, engine.rescan()]);
  const final = engine.project(switched, id)!;
  assert.equal(raced.comparison?.branch, 'feature/receive');
  assert.equal(raced.comparison.head, final.project.branches.find(b => b.isBase)?.head);
  assert.ok(final.generatedAt > refreshed.generatedAt);
});
