// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FollowItem, FollowSource, FollowView } from '../src/core/follow/types';
import { afterSourceRead, lastSuccessfulRead, requestSourceRefresh, sourceFreshness } from '../src/core/follow/status';
import { projectTerms, relevance } from '../src/core/follow/relevance';

const DATA = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-inbox-setup-')));
process.env.NETHOS_DATA = DATA;
process.env.NETHOS_NO_SECRETS = '1';

test('source freshness keeps the last successful read when later reads fail or saved settings change', () => {
  const first = afterSourceRead(undefined, { checkedAt: 1000, found: 4 });
  assert.equal(first.lastSuccessAt, 1000);
  const failed = afterSourceRead(first, { checkedAt: 2000, error: 'Fixture connection expired' });
  assert.deepEqual([failed.checkedAt, failed.lastSuccessAt, failed.found, failed.error], [2000, 1000, 4, 'Fixture connection expired']);
  const changed = requestSourceRefresh(failed);
  assert.deepEqual([changed.checkedAt, changed.lastSuccessAt, changed.refreshNeeded], [undefined, 1000, true]);
  const recovered = afterSourceRead(changed, { checkedAt: 3000, found: 0 });
  assert.deepEqual([recovered.lastSuccessAt, recovered.found, recovered.error, recovered.refreshNeeded], [3000, 0, undefined, undefined]);
  assert.equal(lastSuccessfulRead({ checkedAt: 900 }), 900, 'legacy successful status migrates without losing its timestamp');
  assert.equal(lastSuccessfulRead({ checkedAt: 900, error: 'failed' }), undefined, 'a legacy failure cannot be presented as a successful read');
  assert.equal(sourceFreshness({ enabled: true, everyMin: 5, status: first }, 400000).state, 'stale');
  assert.equal(sourceFreshness({ enabled: true, everyMin: 5, status: failed }, 2000).state, 'error');
  assert.equal(sourceFreshness({ enabled: false, everyMin: 5, status: first }, 2000).state, 'paused');
});

test('project rules recognize numbered Jira feature keys and expose deterministic boundaries', () => {
  const terms = projectTerms({ name: 'Harbor' }, [{ key: 'AE-42', title: 'Customer migration' }, { key: 'AE-71' }, { key: 'UI-8' }], ['Acme Ltd']);
  assert.deepEqual(terms.keys, ['AE', 'UI']);
  const item = (title: string) => ({ title, where: 'Gmail', from: 'A teammate' });
  assert.equal(relevance(item('ae-123 needs your answer'), terms), 'ae-123');
  assert.equal(relevance(item('UI-123abc is an unrelated identifier'), terms), undefined);
  assert.equal(relevance(item('No match for harborside themes'), terms), undefined);
  assert.equal(relevance(item('Question from ACME LTD'), terms), 'Acme Ltd');
  assert.equal(relevance(item('Customer migration cutover'), terms), 'Customer migration');
});

test('shared email is configured once, routed per project, persists across restart and recovers without losing cached results', async () => {
  const { Follower, EVERYWHERE } = await import('../src/core/follow');
  const projects = [
    { id: 'a', slug: 'harbor-inbox', name: 'Harbor', root: path.join(DATA, 'a') },
    { id: 'b', slug: 'zephyr-inbox', name: 'Zephyr', root: path.join(DATA, 'b') },
  ];
  const engine = { current: async () => ({ projects }), snapshot: { projects }, work: async (id: string) => ({ features: [{ key: id === 'a' ? 'AE-42' : 'ZEPH-9', title: id === 'a' ? 'Customer migration' : 'Realtime billing' }] }) };
  let reads = 0; let failing = false; let recovered = false;
  const metadata = async (): Promise<Pick<FollowView, 'slack' | 'claude' | 'trusted'>> => ({ slack: { saved: false }, claude: { available: false, detail: 'No real CLI used in this test.' }, trusted: false });
  const runtime = { metadata, read: async (_project: unknown, source: FollowSource): Promise<FollowItem[]> => {
    reads++;
    if (failing) throw new Error('Fixture connection needs sign-in');
    return (recovered ? ['AE-12 follow-up'] : ['AE-12 rollout review', 'ZEPH-9 launch review', 'Acme renewal', 'Personal access notice']).map((title, i) => ({ id: `${source.id}:message-${i}`, sourceId: source.id, where: 'Gmail', title, snippet: 'A cached fixture snippet.', at: Date.now() - i, kind: 'ask' }));
  } };
  let follower = new Follower(engine as never, runtime);
  const shared = await follower.saveSource(EVERYWHERE, { kind: 'claude', purpose: 'email', label: 'Shared email fixture', watch: 'Read unanswered fixture email', tools: ['mcp__claude_ai_Gmail__search_threads'], everyMin: 30 });
  const source = shared.sources[0];
  assert.equal(reads, 0, 'saving a source or reading its view does not contact mail');
  const check = () => (follower as unknown as { check: (project: object, id: string) => Promise<void> }).check({ id: EVERYWHERE, slug: '_everywhere', name: 'Fixture shared', root: DATA }, source.id);
  await check();
  let a = await follower.view('a'); let b = await follower.view('b');
  assert.deepEqual(a.related.map((item) => item.title), ['AE-12 rollout review']);
  assert.deepEqual(b.related.map((item) => item.title), ['ZEPH-9 launch review']);
  assert.equal(reads, 1, 'both projects reuse one shared read');
  assert.ok(a.matchRules?.some((rule) => rule.kind === 'ticket' && rule.value === 'AE'));
  assert.equal(a.sharedSources?.[0].status.found, 4);
  const succeededAt = a.sharedSources![0].status.lastSuccessAt!;
  a = await follower.saveKeywords('a', ['Acme']);
  assert.deepEqual(a.related.map((item) => item.title).sort(), ['AE-12 rollout review', 'Acme renewal']);
  assert.equal((await follower.view('b')).related.length, 1, 'project keywords never broaden another project');

  follower = new Follower(engine as never, runtime);
  a = await follower.view('a');
  assert.deepEqual(a.keywords, ['Acme']); assert.equal(a.sharedSources?.length, 1);
  assert.equal(a.sharedSources?.[0].purpose, 'email', 'explicit email setup survives restart without relying on a vendor name');
  assert.equal(reads, 1, 'restart preserves shared setup and cached messages without a duplicate read');
  failing = true;
  await check();
  a = await follower.view('a');
  assert.equal(a.sharedSources?.[0].status.lastSuccessAt, succeededAt);
  assert.match(a.sharedSources![0].status.error!, /Fixture connection/);
  assert.equal(a.related.length, 2, 'failed refresh preserves matched cached messages');
  await follower.saveSource(EVERYWHERE, { ...source, watch: 'Changed fixture query' });
  a = await follower.view('a');
  assert.equal(a.sharedSources![0].status.refreshNeeded, true);
  assert.equal(a.sharedSources![0].status.lastSuccessAt, succeededAt);
  assert.equal(a.related.length, 2);
  failing = false; recovered = true;
  await check();
  a = await follower.view('a'); b = await follower.view('b');
  assert.equal(a.sharedSources![0].status.error, undefined);
  assert.equal(a.sharedSources![0].status.refreshNeeded, undefined);
  assert.ok(a.sharedSources![0].status.lastSuccessAt! >= succeededAt);
  assert.deepEqual(a.related.map((item) => item.title), ['AE-12 follow-up']);
  assert.equal(b.related.length, 0, 'a successful current read replaces only that source’s old cached results');
  await assert.rejects(follower.checkNow('a', source.id), /no longer followed/, 'a shared source cannot be refreshed as a project-local source');
  assert.equal(reads, 3, 'all reads used the injected fixture, never a live mailbox or CLI');
});
