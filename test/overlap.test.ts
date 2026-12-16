// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Branch, Project, Session, Worktree } from '../src/core/types';
import type { RecordClaim } from '../src/core/record/schema';
import { activeClaims, claimExpiry, computeOverlaps, gather, overlapsFor, pairKey, pairUp, severityOf, sharedFiles, touching, type BranchWork } from '../src/core/record/overlap';
import { collisionCheck } from '../src/core/record/ready';
import { mergeTreeWorks } from '../src/core/work/integration';
import { uncommittedNames } from '../src/core/git';

const NOW = Date.now();
const HOUR = 3_600_000;
const work = (branch: string, extra: Partial<BranchWork> = {}): BranchWork => ({ branch, hasCommits: true, threads: [`claude:t-${branch}-0001`], tools: ['claude'], lastActivityAt: NOW, committed: [], uncommitted: [], claimed: [], ...extra });
const claim = (extra: Partial<RecordClaim>): RecordClaim => ({ id: 'c', at: NOW - 1000, verified: true, files: [], expiresAt: claimExpiry(NOW - 1000), ...extra });

/** Every file under the repo's .git with its size, to prove nothing was written. */
function snapshot(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(`${p} ${statSync(p).size} ${statSync(p).mtimeMs}`);
    }
  };
  walk(dir);
  return out.sort();
}

test('overlap: which files two branches share, and how far along each side is', () => {
  const a = work('f/a', { committed: ['src/a.ts', 'src/shared.ts'], uncommitted: ['cfg.json', 'new/'], claimed: ['later.ts'] });
  const b = work('f/b', { committed: ['src/shared.ts', 'new/file.ts', 'later.ts'], uncommitted: ['cfg.json'], claimed: ['src/a.ts'] });
  assert.deepEqual(sharedFiles(a, b), [
    { path: 'cfg.json', a: 'uncommitted', b: 'uncommitted' },
    { path: 'later.ts', a: 'claimed', b: 'committed' },
    // An untracked folder on one side covers a file inside it on the other.
    { path: 'new/file.ts', a: 'uncommitted', b: 'committed' },
    { path: 'src/a.ts', a: 'committed', b: 'claimed' },
    { path: 'src/shared.ts', a: 'committed', b: 'committed' },
  ]);
  assert.deepEqual(sharedFiles(work('x', { committed: ['a'] }), work('y', { committed: ['b'] })), []);

  const f = (x: 'uncommitted' | 'committed' | 'claimed', y: 'uncommitted' | 'committed' | 'claimed') => [{ path: 'p', a: x, b: y }];
  assert.equal(severityOf(f('committed', 'committed'), 'conflict'), 'conflict');
  assert.equal(severityOf(f('uncommitted', 'uncommitted'), 'unknown'), 'both-editing');
  assert.equal(severityOf(f('committed', 'committed'), 'clean'), 'same-files');
  assert.equal(severityOf(f('uncommitted', 'committed'), 'unknown'), 'same-files');
  assert.equal(severityOf(f('claimed', 'committed'), 'unknown'), 'intent');
  assert.equal(severityOf(f('claimed', 'claimed'), 'unknown'), 'intent');

  // Pairs come newest activity first, and stop at the cap.
  const many = Array.from({ length: 12 }, (_, i) => work(`b${i}`, { committed: ['same.ts'], lastActivityAt: NOW - i * 1000 }));
  assert.equal(pairUp(many).length, 66);
  const capped = pairUp(many, 5);
  assert.equal(capped.length, 5);
  assert.deepEqual([capped[0].a.branch, capped[0].b.branch], ['b0', 'b1']);
  // Two idle branches are never paired; a pair with somebody on both sides comes before one with an idle side.
  const idle = (name: string, at: number) => work(name, { committed: ['same.ts'], threads: [], tools: [], lastActivityAt: at });
  const mixed = pairUp([idle('idle1', NOW), idle('idle2', NOW), work('hot1', { committed: ['same.ts'], lastActivityAt: NOW - 5000 }), work('hot2', { committed: ['same.ts'], lastActivityAt: NOW - 9000 })]);
  const names = mixed.map((p) => [p.a.branch, p.b.branch].sort().join('+'));
  assert.equal(names[0], 'hot1+hot2');
  assert.deepEqual(names.slice(1).sort(), ['hot1+idle1', 'hot1+idle2', 'hot2+idle1', 'hot2+idle2']);
  assert.equal(pairKey('z', 'a'), pairKey('a', 'z'));

  assert.deepEqual(touching([a, b], ['src/a.ts', 'cfg.json', 'nope.ts'], 'f/a'), [{ branch: 'f/b', threads: b.threads, tools: ['claude'], files: [{ path: 'src/a.ts', state: 'claimed' }, { path: 'cfg.json', state: 'uncommitted' }] }]);
});

test('the comparison limit identifies exactly which branches still have an active peer to check', () => {
  const shared = { committed:['shared.ts'] };
  const works = [work('alpha', shared), work('beta', shared), work('idle', {...shared,threads:[]}), work('unrelated')];
  const omitted = new Map<string, number>();
  assert.equal(pairUp(works, 1, omitted).length, 1);
  assert.deepEqual([...omitted], [['idle', 2]]);
});

test('claims: they lapse after four hours, or when their thread hands back', () => {
  const fresh = claim({ id: 'fresh', thread: 'claude:t1-000001' });
  const old = claim({ id: 'old', at: NOW - 5 * HOUR, expiresAt: claimExpiry(NOW - 5 * HOUR) });
  const done = claim({ id: 'done', thread: 'codex:t2-000001', at: NOW - 3000 });
  const again = claim({ id: 'again', thread: 'codex:t2-000001', at: NOW - 500 });
  assert.equal(claimExpiry(NOW) - NOW, 4 * HOUR);
  assert.deepEqual(activeClaims([fresh, old, done, again], NOW).map((c) => c.id), ['fresh', 'done', 'again']);
  // The Codex thread handed back two seconds ago: its earlier claim is over, the one it made since stands.
  assert.deepEqual(activeClaims([fresh, old, done, again], NOW, (t) => (t === 'codex:t2-000001' ? NOW - 2000 : undefined)).map((c) => c.id), ['fresh', 'again']);
});

test('overlap: real conflicts, clean overlaps, two-sided edits and claims in a repository, with nothing written to it', async (t) => {
  if (!(await mergeTreeWorks())) return t.skip('git older than 2.38');
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'nethos-overlap-')));
  const second = `${root}-second`;
  const g = (dir: string, ...args: string[]) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim();
  const commit = (branch: string, file: string, body: string) => {
    g(root, 'switch', '-q', '-c', branch, 'base');
    writeFileSync(path.join(root, file), body);
    g(root, 'add', file);
    g(root, 'commit', '-q', '-m', branch);
    return g(root, 'rev-parse', 'HEAD');
  };
  try {
    g(root, 'init', '-q', '-b', 'base');
    writeFileSync(path.join(root, 'app.py'), 'a\nb\nc\n');
    writeFileSync(path.join(root, 'util.py'), '1\n2\n3\n4\n5\n6\n7\n8\n9\n');
    writeFileSync(path.join(root, 'cfg.py'), 'x = 1\n');
    g(root, 'add', '.');
    g(root, 'commit', '-q', '-m', 'start');
    const start = g(root, 'rev-parse', 'HEAD');
    const heads: Record<string, string> = {
      one: commit('one', 'app.py', 'a\nONE\nc\n'),
      two: commit('two', 'app.py', 'a\nTWO\nc\n'),
      top: commit('top', 'util.py', 'TOP\n2\n3\n4\n5\n6\n7\n8\n9\n'),
      bottom: commit('bottom', 'util.py', '1\n2\n3\n4\n5\n6\n7\n8\nBOTTOM\n'),
      quiet: commit('quiet', 'app.py', 'a\nQUIET\nc\n'),
    };
    // Two checkouts, each with the same file edited and not committed.
    g(root, 'switch', '-q', 'one');
    g(root, 'worktree', 'add', '-q', second, 'two');
    writeFileSync(path.join(root, 'cfg.py'), 'x = 100\n');
    writeFileSync(path.join(second, 'cfg.py'), 'x = 200\n');
    writeFileSync(path.join(second, 'brand new.py'), 'n\n');
    assert.deepEqual(await uncommittedNames(second), ['cfg.py', 'brand new.py']);

    const commonDir = path.join(root, '.git');
    const tree = (p: string, b: string): Worktree => ({ path: p, head: heads[b], branch: b, detached: false, isMain: p === root, owner: 'manual', exists: true, status: { staged: 0, unstaged: 1, untracked: p === second ? 1 : 0, conflicted: 0, checkedAt: NOW } });
    const sessions = new Map<string, Session>();
    const br = (name: string, tool: string, extra: Partial<Branch> = {}): Branch => {
      const id = `${tool}:t-${name}-0001`;
      sessions.set(id, { id, tool, nativeId: id, kind: 'main', title: name, cwd: root, updatedAt: NOW - 60_000, live: name !== 'quiet' });
      return { name, head: heads[name], ahead: 1, behind: 0, isBase: false, worktrees: [], sessionIds: [id], tools: [tool], lastActivityAt: NOW - 60_000, activity: 'live', features: [], exists: true, state: 'working', dirty: 0, ...extra };
    };
    const project: Project = {
      id: commonDir,
      name: 'T',
      slug: 't',
      root,
      commonDir,
      baseBranch: 'base',
      remotes: [],
      worktrees: [tree(root, 'one'), tree(second, 'two')],
      branches: [
        { ...br('base', 'none'), isBase: true, head: start, ahead: 0, sessionIds: [] },
        br('one', 'claude', { worktrees: [root], dirty: 1 }),
        br('two', 'codex', { worktrees: [second], dirty: 2 }),
        br('top', 'claude'),
        br('bottom', 'cursor'),
        // Nobody has touched this one for days, and it is merged-state: it is not compared.
        br('quiet', 'claude', { state: 'merged' }),
      ],
      sessionIds: [...sessions.keys()],
      signals: [],
      lastActivityAt: NOW,
    };
    sessions.get('claude:t-quiet-0001')!.updatedAt = NOW - 9 * 24 * HOUR;
    const claims = [
      claim({ id: 'c1', thread: 'cursor:t-bottom-0001', tool: 'cursor', branch: 'bottom', files: ['docs/plan.md', 'util.py'] }),
      claim({ id: 'c2', thread: 'claude:t-top-0001', tool: 'claude', branch: 'top', files: ['docs/plan.md'] }),
      claim({ id: 'c3', branch: 'brand-new', tool: 'codex', thread: 'codex:new-thread-01', verified: false, files: ['app.py'] }),
    ];

    // The same checkout was used for both branches and has since returned to base.
    const moved = {
      ...project,
      branches: project.branches.map(b=>({...b,sessionIds:b.isBase?['claude:t-one-0001','codex:t-two-0001']:[]})),
    };
    const idle=new Map([...sessions].map(([id,s])=>[id,{...s,live:false,branch:'base',reportedBranch:s.title}]));
    const movedWork=await gather(moved,idle,[],NOW);
    assert.deepEqual(movedWork.map(w=>w.branch).sort(),['one','two']);
    assert.deepEqual(movedWork.find(w=>w.branch==='one')!.threads,['claude:t-one-0001']);
    assert.equal((await computeOverlaps(moved,movedWork,()=>NOW))[0].merge,'conflict');
    idle.get('claude:t-one-0001')!.live=true;
    assert.deepEqual((await gather(moved,idle,[],NOW)).map(w=>w.branch).sort(),['base','two']);

    const before = snapshot(commonDir);
    const works = await gather(project, sessions, activeClaims(claims, NOW), NOW);
    const overlaps = await computeOverlaps(project, works, () => NOW);
    assert.deepEqual(snapshot(commonDir), before, 'nothing under .git changed');
    assert.equal(g(root, 'status', '--porcelain'), 'M cfg.py', 'the checkout is as it was');

    const by = new Map(overlaps.map((o) => [pairKey(o.a.branch, o.b.branch), o]));
    assert.deepEqual(works.map((w) => w.branch).sort(), ['bottom', 'brand-new', 'one', 'top', 'two']);

    // one and two: the same line of app.py, and both editing cfg.py right now.
    const conflict = by.get(pairKey('one', 'two'))!;
    assert.deepEqual([conflict.severity, conflict.merge, conflict.conflictFiles, conflict.crossTool], ['conflict', 'conflict', ['app.py'], true]);
    assert.deepEqual(overlapsFor(overlaps, 'one').find((o) => o.b.branch === 'two')!.files, [{ path: 'app.py', a: 'committed', b: 'committed' }, { path: 'cfg.py', a: 'uncommitted', b: 'uncommitted' }]);

    // top and bottom: the same file, different ends: merges cleanly. A file both only plan to touch rides along.
    const clean = by.get(pairKey('top', 'bottom'))!;
    assert.deepEqual([clean.severity, clean.merge, clean.conflictFiles], ['same-files', 'clean', []]);
    assert.deepEqual(overlapsFor(overlaps, 'top')[0].files.map((f) => `${f.path}:${f.a}/${f.b}`).sort(), ['docs/plan.md:claimed/claimed', 'util.py:committed/committed']);

    // A claim from a thread on a branch the scan has not seen yet: intent only, no merge to try.
    const intent = by.get(pairKey('brand-new', 'one'))!;
    assert.deepEqual([intent.severity, intent.merge], ['intent', 'unknown']);
    assert.ok([intent.a, intent.b].some((s) => s.branch === 'brand-new' && s.threads.includes('codex:new-thread-01') && s.tools.includes('codex')));

    assert.equal(overlaps[0].severity, 'conflict', 'worst first');
    assert.ok(!overlaps.some((o) => o.a.branch === 'quiet' || o.b.branch === 'quiet'));

    // A previous scan may still be finishing after a feature advances.
    // Keep its input object unchanged and move the actual ref only.
    g(root, 'commit', '--allow-empty', '-qm', 'new tip');
    const unchecked = new Map<string, number>();
    const oldResults = await computeOverlaps(project, works, () => NOW, undefined, unchecked);
    assert.equal(collisionCheck(oldResults, 'two', unchecked.get('two')).state, 'unknown');
    assert.ok(!oldResults.some(o => o.merge === 'conflict' && pairKey(o.a.branch, o.b.branch) === pairKey('one', 'two')));
    assert.ok(oldResults.some(o => o.merge === 'clean' && pairKey(o.a.branch, o.b.branch) === pairKey('top', 'bottom')));

    // Two agents on branches they have only just made (no commit yet, so each reads as "never started")
    // claim the same file: the second is told about the first.
    const fresh = (name: string, tool: string) => br(name, tool, { head: start, ahead: 0, state: 'merged' });
    heads['new/one'] = heads['new/two'] = start;
    const young = { ...project, branches: [project.branches[0], fresh('new/one', 'claude'), fresh('new/two', 'codex')] };
    const first = claim({ id: 'f1', thread: 'claude:brand-new-0001', tool: 'claude', verified: false, branch: 'new/one', files: ['src/app.py'] });
    const youngWorks = await gather(young, new Map(), [first], NOW);
    assert.deepEqual(touching(youngWorks, ['src/app.py'], 'new/two'), [{ branch: 'new/one', threads: ['claude:brand-new-0001'], tools: ['claude'], files: [{ path: 'src/app.py', state: 'claimed' }] }]);
    const later = claim({ id: 'f2', thread: 'codex:brand-new-0002', tool: 'codex', verified: false, branch: 'new/two', files: ['src/app.py'] });
    const both = await computeOverlaps(young, await gather(young, new Map(), [first, later], NOW), () => NOW);
    assert.deepEqual(both.map((o) => [o.severity, o.crossTool, o.files]), [['intent', true, [{ path: 'src/app.py', a: 'claimed', b: 'claimed' }]]]);

    // Asked for by name, an idle branch is compared too (this is how a ready branch gets its collision check).
    const withQuiet = await gather({ ...project, branches: project.branches.map((b) => (b.name === 'quiet' ? { ...b, state: 'ready' as const } : b)) }, sessions, [], NOW, new Set(['quiet']));
    assert.ok(withQuiet.some((w) => w.branch === 'quiet' && w.threads.length === 0 && w.committed.includes('app.py')));
  } finally {
    rmSync(second, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});
