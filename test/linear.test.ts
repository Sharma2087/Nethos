// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { previewTracker } from '../src/core/work/trackers';
import { linearTracker } from '../src/core/work/trackers/linear';
import { DEFAULT_SETTINGS } from '../src/core/settings';
import type { Project } from '../src/core/types';
import type { TrackerConfig, TrackerContext } from '../src/core/work/trackers/types';

const team = (key: string, type = 'fibonacci') => ({ id: `team-${key}`, key, name: key === 'ENG' ? 'Engineering' : 'Operations', issueEstimationType: type, issueEstimationExtended: false });
const page = <T>(nodes: T[], hasNextPage = false, endCursor?: string) => ({ nodes, pageInfo: { hasNextPage, endCursor } });
const project = (id: string, name = 'Offline mode', extra: Record<string, unknown> = {}) => ({ id, name, url: `https://linear.app/acme/project/${id}`, createdAt: '2026-08-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', completedAt: null, canceledAt: null, teams: page([team('ENG')]), initiatives: page([{ id: 'mobile', name: 'Mobile' }]), ...extra });
const issue = (identifier: string, type = 'unstarted', name = 'Todo', extra: Record<string, unknown> = {}) => ({
  id: `uuid-${identifier}`, identifier, title: `Do ${identifier}`, url: `https://linear.app/acme/issue/${identifier}`,
  estimate: null, createdAt: '2026-08-02T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', startedAt: null, completedAt: null,
  state: { type, name }, team: team('ENG'), parent: null, children: page([]), assignee: null, inverseRelations: page([]), ...extra,
});
const context = (config: Partial<TrackerConfig> = {}, warnings: string[] = []): TrackerContext => ({ project: {} as Project, baseSha: '', open: [], settings: DEFAULT_SETTINGS, config: linearTracker.validate!({ enabled: true, ...config }), secret: 'fixture-linear-key', warn: (text) => warnings.push(text) });
interface Request { query: string; variables: Record<string, string>; authorization?: string }
async function fixture(handler: (request: Request) => unknown, run: (requests: Request[]) => Promise<void>) {
  const requests: Request[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => body += chunk).on('end', () => {
      try {
        const request = { ...JSON.parse(body), authorization: req.headers.authorization } as Request;
        requests.push(request);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: handler(request) }));
      } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: String(e) })); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const previous = process.env.NETHOS_LINEAR_URL;
  process.env.NETHOS_LINEAR_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/graphql`;
  try { await run(requests); }
  finally {
    if (previous === undefined) delete process.env.NETHOS_LINEAR_URL; else process.env.NETHOS_LINEAR_URL = previous;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
const graph = (projects: ReturnType<typeof project>[], issues: Record<string, unknown[]>) => ({ query, variables }: Request) => {
  if (query.startsWith('query Projects')) return { projects: page(projects) };
  if (query.startsWith('query ProjectById')) return { project: projects.find((p) => p.id === variables.id) ?? null };
  if (query.startsWith('query ProjectIssues')) return { project: { issues: page(issues[variables.id] ?? []) } };
  throw new Error('Unexpected query');
};

test('Linear tracker: projects become features, pages are followed, states and blockers carry over', async () => {
  await fixture(({ query, variables }) => {
    if (query.startsWith('query Projects')) return { projects: page([project('p1'), project('p2', 'Ops cleanup', { teams: page([team('OPS')]), initiatives: page([]) })]) };
    if (query.startsWith('query ProjectIssues') && variables.id === 'p1') return { project: { issues: variables.after === 'c1'
      ? page([issue('ENG-3', 'canceled', 'Canceled', { completedAt: '2026-10-03T00:00:00Z' }), issue('ENG-4', 'started', 'In Review')])
      : page([issue('ENG-1', 'completed', 'Done', { estimate: 3, startedAt: '2026-09-28T00:00:00Z', completedAt: '2026-10-02T00:00:00Z' }), issue('ENG-2', 'unstarted', 'Todo', { inverseRelations: page([{ id: 'r1', type: 'blocks', issue: { id: 'uuid-ENG-1', identifier: 'ENG-1' } }, { id: 'r2', type: 'related', issue: { identifier: 'ENG-9' } }]) })], true, 'c1') } };
    throw new Error('Unexpected project');
  }, async (requests) => {
    const features = await linearTracker.collect(context({ teams: 'eng' }));
    assert.equal(features.length, 1, 'OPS is filtered out');
    const [f] = features;
    assert.deepEqual([f.key, f.title, f.area, f.open, f.liveStatus, f.scopeComplete, f.historyComplete], ['OFFLINE-MODE', 'Offline mode', 'Mobile', true, true, true, true]);
    assert.deepEqual(f.tickets.map((t) => [t.id, t.status, t.sp ?? null, t.depends]), [['ENG-1', 'done', 3, []], ['ENG-2', 'todo', null, ['ENG-1']], ['ENG-3', 'dropped', null, []], ['ENG-4', 'review', null, []]]);
    assert.equal(new Date(f.tickets[0].doneAt!).toISOString().slice(0, 10), '2026-10-02');
    assert.equal(f.tickets[2].doneAt, undefined, 'cancellation never contributes a completion');
    assert.ok(requests.every((r) => r.authorization === 'fixture-linear-key'));
    assert.ok(requests.every((r) => r.query.includes('includeArchived: true')), 'archived scope and completion history must be read');
    assert.ok(requests.some((r) => r.query.includes('team { id key name issueEstimationType')));
  });
});

test('Linear tracker: needs a key, and grouping/count/filter controls are validated', async () => {
  const ctx = context(); ctx.secret = undefined;
  await assert.rejects(linearTracker.collect(ctx), /API key/);
  assert.equal(linearTracker.validate!({ enabled: true, teams: 'eng mobile' }).teams, 'ENG, MOBILE');
  assert.throws(() => linearTracker.validate!({ enabled: true, teams: 'my team!' }), /Team keys/);
  assert.throws(() => linearTracker.validate!({ enabled: true, groupBy: 'anything' }), /Group Linear/);
  assert.throws(() => linearTracker.validate!({ enabled: true, count: 'all-rows' }), /Count top-level/);
  const config = linearTracker.validate!({ enabled: true, initiatives: 'Mobile,  initiative-b', projects: 'Offline mode', groupBy: 'team', count: 'leaves' });
  assert.deepEqual([config.initiatives, config.projects, config.groupBy, config.count], ['Mobile, initiative-b', 'Offline mode', 'team', 'leaves']);
});

test('Linear tracker: a shared project filters the actual issues by team and keeps estimate units separate', async () => {
  const p = project('shared', 'Shared app', { teams: page([team('ENG'), team('OPS', 'linear')]) });
  const issues = [issue('ENG-1', 'unstarted', 'Todo', { estimate: 0 }), issue('OPS-1', 'completed', 'Done', { team: team('OPS', 'linear'), estimate: 5, completedAt: '2026-10-02T00:00:00Z' }), issue('ENG-2', 'unstarted', 'Todo', { estimate: -3 }), issue('ENG-3', 'unstarted', 'Todo', { estimate: '3' })];
  await fixture(graph([p], { shared: issues }), async (requests) => {
    const [eng] = await linearTracker.collect(context({ teams: 'ENG' }));
    assert.deepEqual(eng.tickets.map((t) => t.id), ['ENG-1', 'ENG-2', 'ENG-3']);
    assert.equal(eng.tickets[0].sp, 0, 'zero is a real estimate, unlike missing');
    assert.equal(eng.tickets[1].sp, undefined); assert.equal(eng.tickets[2].sp, undefined);
    assert.equal(eng.capacityGroup, 'linear:team:team-ENG');
    assert.deepEqual((requests.find((r) => r.query.startsWith('query ProjectIssues'))!.variables as Record<string, unknown>).filter, { team: { key: { in: ['ENG'] } } }, 'the API also receives the team filter');
    const [all] = await linearTracker.collect(context());
    assert.notEqual(all.tickets[0].estimateUnit, all.tickets[1].estimateUnit, 'different teams/scales must not become one points unit');
    assert.equal(all.capacityGroup, undefined, 'a shared project is not proof of shared team capacity');
    assert.equal(all.tickets[0].canonicalId, 'linear:uuid-ENG-1');
  });
});

test('Linear tracker: all initiative memberships survive paging and never duplicate a project or its tickets', async () => {
  const p = project('shared', 'Shared app', { initiatives: page([{ id: 'i1', name: 'Mobile' }], true, 'membership-1') });
  await fixture(({ query, variables }) => {
    if (query.startsWith('query Projects')) return { projects: page([p]) };
    if (query.startsWith('query ProjectMembership')) { assert.equal(variables.after, 'membership-1'); return { project: { initiatives: page([{ id: 'i2', name: 'Compliance' }]) } }; }
    return { project: { issues: page([issue('ENG-1')]) } };
  }, async () => {
    const features = await linearTracker.collect(context({ initiatives: 'i2' }));
    assert.equal(features.length, 1); assert.equal(features[0].tickets.length, 1);
    assert.deepEqual(features[0].groups, [{ id: 'linear:initiative:i1', label: 'Mobile' }, { id: 'linear:initiative:i2', label: 'Compliance' }]);
    assert.equal(features[0].areaId, 'linear:initiative:i1|linear:initiative:i2');
  });
});

test('Linear tracker: project and initiative filters stay narrow; team or no grouping is configurable', async () => {
  const projects = [project('p1'), project('p2', 'Another project', { initiatives: page([{ id: 'i2', name: 'Compliance' }]) })];
  await fixture(graph(projects, { p1: [issue('ENG-1')], p2: [issue('ENG-2')] }), async () => {
    const [grouped] = await linearTracker.collect(context({ projects: 'Offline mode', groupBy: 'team' }));
    assert.equal(grouped.id, 'linear:p1'); assert.equal(grouped.area, 'Engineering');
    assert.deepEqual(grouped.groups, [{ id: 'linear:team:team-ENG', label: 'Engineering' }]);
    const [none] = await linearTracker.collect(context({ initiatives: 'Compliance', groupBy: 'none' }));
    assert.equal(none.id, 'linear:p2'); assert.equal(none.area, undefined); assert.deepEqual(none.groups, []);
    const warnings: string[] = [];
    assert.deepEqual(await linearTracker.collect(context({ projects: 'Missing project' }, warnings)), []);
    assert.ok(warnings.some((w) => /not found/.test(w)), 'an unmatched filter never broadens to all projects');
  });
});

test('Linear tracker: explicit UUID project selection bypasses the workspace-wide collection cap', async () => {
  const id = '11111111-2222-4333-8444-555555555555';
  await fixture(graph([project(id)], { [id]: [issue('ENG-1')] }), async (requests) => {
    const result = await linearTracker.collect(context({ projects: id }));
    assert.equal(result.length, 1);
    assert.ok(requests.some((r) => r.query.startsWith('query ProjectById')));
    assert.ok(!requests.some((r) => r.query.startsWith('query Projects')));
  });
});

test('Linear tracker: top-level or leaf counting excludes one side of parent/sub-issue work and retains orphans', async () => {
  const parent = issue('ENG-1', 'unstarted', 'Todo', { children: page([{ id: 'uuid-ENG-2' }]) });
  const child = issue('ENG-2', 'completed', 'Done', { completedAt: '2026-10-02T00:00:00Z', parent: { id: 'uuid-ENG-1', identifier: 'ENG-1', url: parent.url } });
  const orphan = issue('ENG-3', 'unstarted', 'Todo', { parent: { id: 'uuid-OPS-1', identifier: 'OPS-1' } });
  await fixture(graph([project('p1')], { p1: [parent, child, orphan] }), async () => {
    const [standard] = await linearTracker.collect(context({ count: 'standard' }));
    assert.deepEqual(standard.tickets.map((t) => [t.id, t.container]), [['ENG-1', false], ['ENG-2', true], ['ENG-3', false]]);
    assert.equal(standard.tickets[1].parentId, 'linear:uuid-ENG-1');
    assert.equal(standard.scopeComplete, true, 'an intentionally scoped-out parent is not lost scope');
    const [leaves] = await linearTracker.collect(context({ count: 'leaves' }));
    assert.deepEqual(leaves.tickets.map((t) => [t.id, t.container]), [['ENG-1', true], ['ENG-2', false], ['ENG-3', false]]);
  });
});

test('Linear tracker: canceled containers with unfinished work and missing completion dates cannot give false forecasts', async () => {
  const projects = [project('cancel', 'Canceled work', { canceledAt: '2026-10-03T00:00:00Z' }), project('dates', 'Missing history')];
  await fixture(graph(projects, { cancel: [issue('ENG-1', 'started', 'In Progress'), issue('ENG-2', 'canceled', 'Canceled')], dates: [issue('ENG-3', 'completed', 'Done')] }), async () => {
    const features = await linearTracker.collect(context());
    const canceled = features.find((f) => f.id === 'linear:cancel')!;
    assert.deepEqual(canceled.tickets.map((t) => t.status), ['active', 'dropped'], 'actual child states stay visible for scope review');
    assert.equal(canceled.open, false); assert.equal(canceled.scopeComplete, false); assert.equal(canceled.historyComplete, false);
    assert.ok(canceled.warnings?.some((w) => /review the scope/.test(w)));
    const dates = features.find((f) => f.id === 'linear:dates')!;
    assert.equal(dates.scopeComplete, true); assert.equal(dates.historyComplete, false);
    assert.equal(dates.tickets[0].doneAt, undefined);
  });
});

test('Linear tracker: repeated, missing and non-progressing cursors are visible incomplete reads', async () => {
  for (const kind of ['missing', 'repeated', 'same-resources', 'repeated-final-page']) {
    await fixture(({ query, variables }) => {
      if (query.startsWith('query Projects')) return { projects: page([project('p1')]) };
      if (!variables.after) return { project: { issues: page([issue('ENG-1')], true, kind === 'missing' ? undefined : 'c1') } };
      return { project: { issues: page([issue(kind === 'same-resources' || kind === 'repeated-final-page' ? 'ENG-1' : 'ENG-2')], kind !== 'repeated-final-page', kind === 'repeated' ? 'c1' : 'c2') } };
    }, async (requests) => {
      const warnings: string[] = [];
      const [f] = await linearTracker.collect(context({}, warnings));
      assert.equal(f.scopeComplete, false, kind); assert.equal(f.historyComplete, false, kind);
      assert.ok(warnings.some((w) => /cursor|repeated a page/.test(w)), kind);
      assert.ok(requests.length <= 3, 'a broken cursor cannot loop indefinitely');
    });
  }
});

test('Linear tracker: hitting the issue cap preserves the partial scope and suppresses forecast confidence', async () => {
  let issueCalls = 0;
  await fixture(({ query, variables }) => {
    if (query.startsWith('query Projects')) return { projects: page([project('p1')]) };
    issueCalls++;
    const batch = Number(variables.after ?? 0);
    return { project: { issues: page(Array.from({ length: 100 }, (_, i) => issue(`ENG-${batch * 100 + i + 1}`)), true, String(batch + 1)) } };
  }, async () => {
    const warnings: string[] = [];
    const [f] = await linearTracker.collect(context({}, warnings));
    assert.equal(f.tickets.length, 2000); assert.equal(issueCalls, 20);
    assert.equal(f.scopeComplete, false); assert.equal(f.historyComplete, false);
    assert.ok(warnings.some((w) => /2,000-item read limit/.test(w)));
  });
});


test('Linear tracker: long dependency pages are followed, immutable ids survive renamed keys, and reopened work is unfinished', async () => {
  const changed = issue('MOBILE-1', 'started', 'Reopened', { id: 'stable-uuid', completedAt: '2026-09-01T00:00:00Z', inverseRelations: page([{ id: 'r1', type: 'blocks', issue: { id: 'blocking-a', identifier: 'ENG-8' } }], true, 'relations-1') });
  const withoutId = issue('ENG-2', 'unstarted', 'Todo', { id: undefined });
  await fixture(({ query, variables }) => {
    if (query.startsWith('query Projects')) return { projects: page([project('p1')]) };
    if (query.startsWith('query IssueRelations')) {
      assert.deepEqual(variables, { id: 'stable-uuid', after: 'relations-1' });
      return { issue: { inverseRelations: page([{ id: 'r2', type: 'blocks', issue: { id: 'blocking-b', identifier: 'ENG-9' } }]) } };
    }
    return { project: { issues: page([changed, withoutId]) } };
  }, async () => {
    const [f] = await linearTracker.collect(context());
    assert.deepEqual(f.tickets[0].depends, ['ENG-8', 'ENG-9']);
    assert.equal(f.tickets[0].canonicalId, 'linear:stable-uuid', 'a key change does not change source identity');
    assert.equal(f.tickets[0].status, 'active'); assert.equal(f.tickets[0].doneAt, undefined, 'an old completedAt is not delivery after reopening');
    assert.equal(f.tickets[1].canonicalId, 'url:https://linear.app/acme/issue/ENG-2');
    assert.equal(f.scopeComplete, true); assert.equal(f.historyComplete, true);
  });
});

test('read-only Linear issue picker and saved cycles respect teams, projects and membership changes', async () => {
  const id = '22222222-2222-4222-8222-222222222222';
  const cycle = { id: '11111111-1111-4111-8111-111111111111', number: 7, name: 'April', isActive: true };
  const p = project(id);
  const a = issue('ENG-1', 'started', 'In progress', { cycle, project: p, estimate: 3 });
  const b = issue('ENG-2', 'completed', 'Done', { cycle, project: p, completedAt: '2026-10-01T00:00:00Z' });
  let active = true;
  const config = { projects: id, teams: 'ENG', periods: 'current', issueKeys: 'eng-1' };
  await fixture(req => {
    if (req.query.startsWith('query SetupTeams')) return { teams: page([team('ENG')]) };
    if (req.query.startsWith('query ScopeIssues')) return { issues: page([a, b, { ...b, id: 'other', identifier: 'OPS-1', team: team('OPS') }]) };
    if (req.query.startsWith('query ProjectIssues')) {
      const filter = req.variables.filter as unknown as { cycle: { isActive?: { eq: boolean } }; team: { key: { in: string[] } } };
      assert.deepEqual(filter.team, { key: { in: ['ENG'] } });
      assert.deepEqual(filter.cycle, filter.cycle.isActive ? { isActive: { eq: true } } : { id: { in: [cycle.id] } });
      return { project: { issues: page(filter.cycle.isActive && !active ? [] : [a, b]) } };
    }
    return graph([p], {})(req);
  }, async requests => {
    const choices = await linearTracker.setupOptions!(context(config), true);
    assert.deepEqual(choices.focus?.issues?.map(i => i.id), ['ENG-1','ENG-2']);
    assert.equal(choices.focus?.periods?.length, 1);
    const features = await linearTracker.collect(context(config));
    assert.deepEqual(features[0].tickets.map(i => [i.id, i.sp]), [['ENG-1', 3]]);
    active = false;
    const warnings: string[] = [];
    assert.deepEqual(await linearTracker.collect(context({ ...config, initiatives: 'Mobile' }, warnings)), []);
    assert.ok(warnings.some(s => s.includes('current cycles')));
    assert.ok(!warnings.some(s => s.includes('initiatives were not found')));
    const pinned = await linearTracker.collect(context({ ...config, issueKeys: '', periods: cycle.id }));
    assert.equal(pinned[0].tickets.length, 2);
    const excluded = await linearTracker.collect(context({ ...config, issueMode: 'exclude', periods: cycle.id }));
    assert.deepEqual(excluded[0].tickets.map(i=>i.id), ['ENG-2']);
    assert.ok(requests.every(r => r.query.startsWith('query ')));
    assert.throws(() => context({ periods: '7' }), /specific/);
  });
});

test('Linear: moving and reopening an issue keeps one current ticket and withholds the forecast', async () => {
  const id = 'e726a840-9459-48a4-96a8-831ad12f59ae';
  const earlier = issue('ENG-94', 'completed', 'Released', { id, estimate: 3, completedAt: '2026-09-30T12:00:00Z' });
  const later = issue('OPS-11', 'started', 'Blocked', {
    id, team: team('OPS'), estimate: 5, updatedAt: '2026-10-02T10:00:00Z', completedAt: null,
    inverseRelations: page([{ id: 'self', type: 'blocks', issue: { id, identifier: 'ENG-94' } }]),
  });
  const projects = [project('first', 'Engineering'), project('second', 'Operations', { teams: page([team('OPS')]) })];
  for (const order of [projects, [...projects].reverse()]) {
    await fixture(graph(order, { first: [earlier], second: [later] }), async requests => {
      const features = await linearTracker.collect(context());
      assert.deepEqual(features.flatMap(f => f.tickets.map(t => [f.id, t.id, t.status, t.sp, t.doneAt, t.depends])), [
        ['linear:second', 'OPS-11', 'blocked', 5, undefined, []],
      ]);
      assert.ok(features.every(f => !f.scopeComplete && !f.historyComplete));
      assert.ok(features[0].warnings?.some(w => /multiple projects/.test(w)));
      assert.ok(requests.every(request => request.query.startsWith('query ')));
    });
  }
});

test('Linear: overlapping pages do not duplicate reopened work or hide unknown states in preview', async () => {
  await fixture(({query, variables}) => {
    if (query.startsWith('query Projects')) return { projects: page([project('p')]) };
    return { project: { issues: !variables.after
      ? page([issue('ENG-1', 'completed', 'Released', { estimate: 8, completedAt: '2026-09-01T00:00:00Z' })], true, 'page-2')
      : page([issue('ENG-1', 'started', 'Unblocked', { updatedAt: '2026-10-02T00:00:00Z', estimate: 5 }), issue('ENG-2', 'custom', 'Awaiting delivery')]) } };
  }, async () => {
    const ctx = context();
    const [project] = await linearTracker.collect(ctx);
    assert.equal(project.tickets[0].status, 'active');
    assert.equal(project.tickets[0].doneAt, undefined);
    assert.equal(project.hasStatus, false);
    const preview = await previewTracker('linear', ctx, undefined, ctx.config, 'fixture-linear-key');
    assert.equal(preview.tickets, 2);
    assert.equal(preview.complete, false);
    assert.equal(preview.checked?.done, undefined);
    assert.equal(preview.checked?.remaining, undefined);
    assert.deepEqual(preview.sample[0].examples.map(x => x.state), ['Unblocked', 'Awaiting delivery']);
    assert.ok(preview.diagnostics.some(d => /workflow state/.test(d.message)));
  });
});

test('Linear: leaf counts require evidence that a parent has no sub-issues', async () => {
  await fixture(graph([project('p')], { p: [issue('ENG-1', 'started', 'In development', { children: null })] }), async () => {
    await assert.rejects(linearTracker.collect(context({count: 'leaves'})), /ENG-1 has sub-issues/);
    const [standard] = await linearTracker.collect(context());
    assert.equal(standard.tickets[0].container, false);
  });
});

test('Linear: selecting the same UUID in different cases fetches and counts a single project', async () => {
  const id = 'e726a840-9459-48a4-96a8-831ad12f59ae';
  await fixture(graph([project(id)], { [id]: [issue('ENG-1')] }), async requests => {
    const [scope] = await linearTracker.collect(context({ projects: [id, id.toUpperCase()].join(', ') }));
    assert.equal(scope.scopeComplete, true);
    assert.equal(scope.tickets.length, 1);
    assert.equal(requests.filter(r => r.query.startsWith('query ProjectById')).length, 1);
  });
});

test('Linear: conflicting copies with identical timestamps never produce a completed count', async () => {
  await fixture(graph([project('p')], { p: [issue('ENG-1', 'completed', 'Done'), issue('ENG-1', 'started', 'Reopened')] }), async () => {
    await assert.rejects(linearTracker.collect(context()), /conflicting copies of ENG-1/);
  });
});
