// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import type { Project } from '../src/core/types';
import type { WorkView } from '../src/core/work';
import type { Tracker, TrackerFeature } from '../src/core/work/trackers';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'nethos-tracker-refresh-'));
process.env.NETHOS_DATA = scratch;
process.env.NETHOS_NO_SECRETS = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

const now0 = Date.UTC(2026, 10, 23, 15);
const DAY = 86_400_000;

function feature(source: string, points: number, done: boolean, doneAt?: number): TrackerFeature {
  const key = source === 'jira' ? 'AE' : 'ENG';
  const history = Array.from({ length: 7 }, (_, index) => ({
    id: `${key}-${index + 10}`,
    title: 'Earlier completed work',
    status: 'done' as const,
    rawStatus: 'Done',
    doneAt: now0 - (index + 2) * DAY,
    sp: 1,
    depends: [],
  }));
  return {
    id: `${source}:feature`, key: `${key}-100`, title: `${source} feature`, hasStatus: true, liveStatus: true, historyComplete: true,
    historyFrom: now0 - 30 * DAY,
    tickets: [...history, {
      id: `${key}-200`, title: 'Work item from refresh', status: done ? 'done' : 'active',
      rawStatus: done ? 'Done' : 'In progress', sp: points, depends: [], doneAt,
    }],
  };
}

async function setup(t: TestContext, id: string, collectJira: Tracker['collect'], collectLinear: Tracker['collect']) {
  const [{ Engine }, { writePlan }, { TRACKERS }] = await Promise.all([
    import('../src/core/engine'), import('../src/core/work'), import('../src/core/work/trackers'),
  ]);
  const project: Project = {
    id, slug: id, name: id, root: scratch, commonDir: '', baseBranch: '', remotes: [], branches: [], worktrees: [],
    sessionIds: [], signals: [], lastActivityAt: now0,
  };
  const engine = new Engine();
  engine.snapshot = {
    projects: [project], sessions: [], generatedAt: now0, durationMs: 0, windowDays: 30, unassigned: [], sources: [], folders: [],
  };
  t.mock.method(TRACKERS.find((candidate) => candidate.id === 'jira')!, 'collect', collectJira);
  t.mock.method(TRACKERS.find((candidate) => candidate.id === 'linear')!, 'collect', collectLinear);
  writePlan(project, {
    version: 1, order: [], features: {}, custom: [], branches: {},
    trackers: { docs: { enabled: false }, jira: { enabled: true, site: 'https://fixture.atlassian.net' }, linear: { enabled: true } },
  });
  return engine;
}
const status = (view: WorkView, id: string) => view.trackers.find((tracker) => tracker.id === id)!;
const epic = (view: WorkView, id = 'jira') => view.features.find((row) => row.tracker === id)!;

test('visible Plan follows Jira across an empty sprint interval without waiting for another work-cache window', async (t) => {
  const minute = 60_000;
  let now = now0 + 4 * minute + 30_000;
  t.mock.method(Date, 'now', () => now);
  const id = 'rolling-jira-plan';
  let reads = 0;
  const engine = await setup(t, id, async ({ config }) => {
    assert.equal(config.periods, 'current');
    reads++;
    if (reads === 1) return [];
    if (reads === 3) throw new Error('Jira unavailable');
    return [feature('jira', reads, false)];
  }, async () => []);
  const first = await engine.saveTracker(id, 'jira', { projects: 'AE', periods: 'current' });
  assert.equal(epic(first), undefined);
  for (let i = 0; i < 4; i++) {
    now += minute;
    await engine.work(id);
  }
  assert.equal(reads, 1, 'a new clock window must respect the source cache');
  now += minute;
  const [next, same] = await Promise.all([engine.work(id), engine.work(id)]);
  assert.equal(reads, 2, 'the first poll after Jira expires should see the new sprint');
  assert.equal(next, same);
  assert.equal(epic(next).sp.remaining, 2);

  now += minute;
  await engine.work(id);
  now += 4 * minute;
  const offline = await engine.work(id);
  assert.equal(status(offline, 'jira').complete, false);
  assert.equal(epic(offline).scopeComplete, false);
  assert.equal(epic(offline).sp.remaining, 2);
  now += minute;
  await engine.work(id);
  assert.equal(reads, 3, 'an outage should not trigger rapid retries');
  now += 4 * minute;
  const recovered = await engine.work(id);
  assert.equal(epic(recovered).sp.remaining, 4);
  assert.equal(status(recovered, 'jira').complete, true);

  await engine.saveTracker(id, 'jira', { enabled: false });
  now += 6 * minute;
  assert.equal(epic(await engine.work(id)), undefined);
  assert.equal(reads, 4, 'a disabled source stays disabled');
});

test('a selected source refresh updates status, points, and the aggregate with the other source still cached', async (t) => {
  let now = now0;
  t.mock.method(Date, 'now', () => now);
  let jiraReads = 0;
  let linearReads = 0;
  const engine = await setup(t, 'source-refresh-one', async () => {
    jiraReads++;
    if (jiraReads === 1) return [feature('jira', 3, false)];
    now += 1_000; // The issue closes after the refresh has started.
    return [feature('jira', 5.5, true, now)];
  }, async () => {
    linearReads++;
    return [feature('linear', 2, false)];
  });

  const first = await engine.work('source-refresh-one');
  assert.equal(epic(first).counts.remaining, 1);
  assert.equal(epic(first).sp.remaining, 3);
  assert.deepEqual([status(first, 'jira').attemptedAt, status(first, 'jira').fetchedAt, status(first, 'jira').lastCompleteAt], [now0, now0, now0]);

  now += 30_000;
  const refresh = await engine.work('source-refresh-one', 'jira');
  assert.equal(jiraReads, 2);
  assert.equal(linearReads, 1);
  assert.deepEqual([status(refresh, 'jira').attemptedAt, status(refresh, 'jira').fetchedAt, status(refresh, 'jira').lastCompleteAt], [now0 + 30_000, now, now]);
  assert.equal(status(refresh, 'linear').attemptedAt, now0);
  assert.equal(epic(refresh).counts.remaining, 0);
  assert.equal(epic(refresh).counts.done, 8);
  assert.equal(epic(refresh).sp.done, 12.5);
  assert.equal(refresh.velocity.done30, first.velocity.done30 + 1);
  assert.equal((await engine.work('source-refresh-one')).generatedAt, refresh.generatedAt);
  await assert.rejects(engine.work('source-refresh-one', 'github'), /Enable this tracker/);
  await assert.rejects(engine.work('source-refresh-one', 'not-a-source'), /Unknown tracker/);
  assert.equal(jiraReads, 2);
  assert.equal(linearReads, 1);
});

test('a failed and then partial source read preserve provenance and withhold dates', async (t) => {
  let now = now0;
  t.mock.method(Date, 'now', () => now);
  let behavior: 'normal' | 'failed' | 'partial' = 'normal';
  const engine = await setup(t, 'source-refresh-stale', async (ctx) => {
    if (behavior === 'failed' || ctx.config.site !== 'https://fixture.atlassian.net') throw new Error('Fixture read unavailable');
    if (behavior === 'partial') {
      ctx.scopeIncomplete?.('Some selected work was inaccessible.');
      return [];
    }
    return [feature('jira', 3, false)];
  }, async () => []);

  const first = await engine.work('source-refresh-stale');
  assert.ok(epic(first).forecast, 'the healthy fixture must have a forecast before testing reasons for withholding it');
  behavior = 'failed';
  now += 10_000;
  const failed = await engine.work('source-refresh-stale', 'jira');
  assert.deepEqual([status(failed, 'jira').attemptedAt, status(failed, 'jira').fetchedAt, status(failed, 'jira').lastCompleteAt], [now, now0, now0]);
  assert.equal(status(failed, 'jira').error, 'Fixture read unavailable');
  assert.equal(epic(failed).sp.remaining, 3);
  assert.equal(epic(failed).scopeComplete, false);
  assert.equal(epic(failed).forecast, undefined);

  behavior = 'partial';
  now += 10_000;
  const partial = await engine.work('source-refresh-stale', 'jira');
  assert.deepEqual([status(partial, 'jira').attemptedAt, status(partial, 'jira').fetchedAt, status(partial, 'jira').lastCompleteAt], [now, now0, now0]);
  assert.equal(status(partial, 'jira').complete, false);
  assert.equal(epic(partial).sp.remaining, 3, 'an incomplete empty response cannot remove previously known work');
  assert.equal(epic(partial).scopeComplete, false);
  assert.equal(epic(partial).forecast, undefined);
  assert.ok(epic(partial).warnings?.some((warning) => warning.includes('last complete scope')));

  const changed = await engine.saveTracker('source-refresh-stale', 'jira', { site: 'https://different-fixture.atlassian.net', projects: 'AE' });
  assert.equal(changed.features.some((row) => row.tracker === 'jira'), false, 'another configured source must never inherit cached issues');
  assert.equal(status(changed, 'jira').fetchedAt, undefined);
  assert.equal(status(changed, 'jira').lastCompleteAt, undefined);
});

test('a first partial read shows the available subset, and a later complete removal clears it', async (t) => {
  let now = now0;
  t.mock.method(Date, 'now', () => now);
  let hasFeature = true;
  const engine = await setup(t, 'source-refresh-first-partial', async (ctx) => {
    if (!hasFeature) return [];
    ctx.scopeIncomplete?.('Some selected work was inaccessible.');
    return [feature('jira', 3, false)];
  }, async () => []);

  const partial = await engine.work('source-refresh-first-partial');
  assert.equal(status(partial, 'jira').complete, false);
  assert.equal(status(partial, 'jira').fetchedAt, now);
  assert.equal(status(partial, 'jira').lastCompleteAt, undefined);
  assert.equal(epic(partial).sp.remaining, 3);
  assert.equal(epic(partial).forecast, undefined);
  assert.deepEqual(partial.progress.incomplete, { last: undefined });
  assert.equal(existsSync(path.join(scratch, 'history', 'source-refresh-first-partial.json')), false);

  hasFeature = false;
  now += 10_000;
  const removed = await engine.work('source-refresh-first-partial', 'jira');
  assert.equal(status(removed, 'jira').complete, true);
  assert.equal(status(removed, 'jira').lastCompleteAt, now);
  assert.equal(epic(removed), undefined);
  assert.equal(removed.progress.incomplete, undefined);
  assert.equal(removed.progress.all.at(-1)?.scope, 0);
});

test('refreshes queue behind a poll, coalesce the same source, and incorporate prior concurrent refreshes', async (t) => {
  let release!: () => void;
  let started!: () => void;
  const firstRead = new Promise<void>((resolve) => { started = resolve; });
  const unblock = new Promise<void>((resolve) => { release = resolve; });
  let jiraReads = 0;
  let linearReads = 0;
  const engine = await setup(t, 'source-refresh-concurrent', async () => {
    const observation = ++jiraReads;
    if (observation === 1) {
      started();
      await unblock;
    }
    return [feature('jira', observation === 1 ? 3 : 7, false)];
  }, async () => [feature('linear', ++linearReads, false)]);

  const poll = engine.work('source-refresh-concurrent');
  await firstRead;
  const one = engine.work('source-refresh-concurrent', 'jira');
  const duplicate = engine.work('source-refresh-concurrent', 'jira');
  const other = engine.work('source-refresh-concurrent', 'linear');
  await Promise.resolve();
  release();
  const [before, refreshed, coalesced, latest] = await Promise.all([poll, one, duplicate, other]);
  assert.equal(jiraReads, 2);
  assert.equal(linearReads, 2);
  assert.equal(epic(before).sp.remaining, 3);
  assert.equal(epic(refreshed).sp.remaining, 7);
  assert.equal(refreshed, coalesced);
  assert.equal(epic(latest).sp.remaining, 7);
  assert.equal(epic(latest, 'linear').sp.remaining, 2);
  assert.ok(latest.generatedAt > refreshed.generatedAt);
});

test('an incomplete plan read preserves recorded scope across days', async (t) => {
  let time = now0;
  t.mock.method(Date, 'now', () => time);
  let online = true;
  const id = 'source-refresh-recorded-scope';
  const engine = await setup(t, id, async () => {
    if (!online) throw new Error('Tracker is offline');
    return [feature('jira', 3, false)];
  }, async () => []);
  const first = await engine.work(id);
  assert.equal(first.progress.all.at(-1)?.scope, 8);
  const file = path.join(scratch, 'history', id + '.json');
  const saved = readFileSync(file, 'utf8');
  online = false;
  time += DAY;
  const partial = await engine.work(id, 'jira');
  assert.deepEqual(partial.progress.incomplete?.last?.all, [7, 8]);
  assert.equal(partial.progress.all.length, 0);
  assert.equal(readFileSync(file, 'utf8'), saved);
  online = true;
  const full = await engine.work(id, 'jira');
  assert.equal(full.progress.incomplete, undefined);
  assert.equal(Object.keys(JSON.parse(readFileSync(file, 'utf8')).days).length, 2);
});

test('a commit naming a ticket dates local ledger work and never supplies a missing tracker transition', async (t) => {
  const [{ writePlan, readPlan }, { TRACKERS }, { featureTimeline }] = await Promise.all([
    import('../src/core/work'), import('../src/core/work/trackers'), import('../src/core/work/feature-timeline'),
  ]);
  const repo = mkdtempSync(path.join(scratch, 'repo-'));
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null',
    ...args,
  ], { cwd: repo, encoding: 'utf8' }).trim();
  git('init', '-qb', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'Investigate AE-200 and DOC-22');
  const remote = feature('jira', 3, true);
  const mirrored = { ...remote.tickets.at(-1)!, url: 'https://fixture.invalid/browse/AE-200' };
  remote.tickets = [mirrored];
  const local = { ...mirrored, id: 'DOC-22', url: undefined };
  const id = 'source-refresh-commit-mentions';
  const engine = await setup(t, id, async () => [remote], async () => []);
  const project = engine.snapshot!.projects[0];
  project.root = repo;
  project.baseBranch = 'main';
  project.branches = [{
    name: 'main', head: git('rev-parse', 'HEAD'), isBase: true, worktrees: [], sessionIds: [], tools: [], lastActivityAt: 0,
    activity: 'recent', features: [], exists: true, state: 'active', dirty: 0,
  }];
  t.mock.method(TRACKERS.find(tracker => tracker.id === 'docs')!, 'collect', async () => [{
    id: 'ledger', key: 'DOC', title: 'Fixture ledger', hasStatus: true, tickets: [{ ...mirrored }, local],
  }]);
  const plan = readPlan(project);
  writePlan(project, { ...plan, trackers: { ...plan.trackers, docs: { enabled: true } } });
  const work = await engine.work(id);
  const ledger = epic(work, 'docs');
  assert.equal(epic(work).tickets[0].doneAt, undefined);
  assert.equal(epic(work).tickets[0].startedAt, undefined);
  assert.equal(ledger.tickets.find(ticket => ticket.id === 'AE-200')?.doneAt, undefined);
  assert.ok(ledger.tickets.find(ticket => ticket.id === 'DOC-22')?.doneAt);
  assert.deepEqual(featureTimeline(epic(work), work.features, []), []);
  assert.deepEqual(featureTimeline(ledger, work.features, []).map(event => event.detail), ['DOC-22 · Work item from refresh']);
});
