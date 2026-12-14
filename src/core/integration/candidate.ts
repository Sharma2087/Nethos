// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { commitId, createCheckout } from '../landing/git';
import { run } from '../util';
import type { Inspection } from './eligibility';

export interface Candidate {
  path: string;
  branch: string;
  sha: string;
}

export async function checked(dir: string, ...args: string[]) {
  const result = await run(
    'git',
    [
      '--no-replace-objects',
      '--literal-pathspecs',
      '-C',
      dir,
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'core.fsmonitor=false',
      ...args,
    ],
    {
      maxBuffer: 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Nethos',
        GIT_AUTHOR_EMAIL: 'nethos@localhost',
        GIT_COMMITTER_NAME: 'Nethos',
        GIT_COMMITTER_EMAIL: 'nethos@localhost',
      },
    },
  );
  if (result.code) throw Error('Git could not verify the isolated checkout during ' + args[0] + '.');
  return result.stdout;
}

export async function regular(dir: string, file: string) {
  const p = path.join(await realpath(dir), file);
  if (!file.split('/').every((s) => /^[a-zA-Z0-9_][\w.-]*$/.test(s)) || (await realpath(p)) !== p)
    throw Error('Select a regular repository file.');
  const info = await stat(p);
  if (!info.isFile() || info.size > 512 * 1024 || info.nlink !== 1)
    throw Error('The selected file requires manual review.');
  return p;
}

// Equal keys or symbols can be incompatible even if Git shows two insertions.
// This is a veto for obvious collisions, never evidence that other edits are safe.
function bindings(lines: string[]) {
  const result = new Set<string>();
  for (const line of lines) {
    const match =
      /^\s*(?:(?:export|public|async|static|final|private)\s+)*(?:(?:const|let|var|def|fn|func|class|function)\s+([\w$]+)|["']?([\w$.-]+)["']?\s*(?::|=(?!=|>))|[\w.$]+\(\s*["']([^"']+)["']\s*[,)])/.exec(
        line,
      );
    if (match) result.add(match[1] ?? match[2] ?? match[3]);
  }
  return result;
}

// A conflicting block is eligible only when Git shows an empty ancestor and two
// distinct insertions. Check containment against both complete index stages too.
export function combineInsertions(marked: string, first: string, second: string) {
  const manual = () => {
    throw Error('This conflict requires an ordering or replacement decision. Inspect the file comparison.');
  };
  const marker = /^(?:<{7}|\|{7}|={7}|>{7})/;
  if (
    [first, second, marked].some((t) => /[\0\r\ufffd]/.test(t)) ||
    [first, second].some((t) => t.split('\n').some((l) => marker.test(l)))
  )
    manual();
  const lines = marked.split('\n'),
    out: string[] = [];
  let count = 0,
    i = 0;
  function block() {
    const values: string[] = [];
    while (i < lines.length && !marker.test(lines[i])) values.push(lines[i++]);
    return values;
  }
  while (i < lines.length) {
    out.push(...block());
    if (i === lines.length) break;
    if (lines[i++] !== '<<<<<<< HEAD') manual();
    const a = block();
    if (!lines[i++]?.startsWith('||||||| ') || lines[i++] !== '=======') manual();
    const b = block();
    if (lines[i++] !== '>>>>>>> input/1' || !a.length || !b.length) manual();
    const words = new Set(a.map((l) => l.trim()).filter((l) => /\w/.test(l)));
    const keys = bindings(a);
    if (b.some((l) => words.has(l.trim())) || [...bindings(b)].some((k) => keys.has(k))) manual();
    out.push(...a, ...b);
    count++;
  }
  if (!count) manual();
  for (const text of [first, second]) {
    let pos = 0;
    for (const line of text.split('\n')) {
      pos = out.indexOf(line, pos);
      if (pos < 0) manual();
      pos++;
    }
  }
  return out.join('\n');
}

export async function intact(candidate: Candidate) {
  const git = (...args: string[]) => checked(candidate.path, ...args);
  return (
    (await git('rev-parse', 'HEAD')).trim() === candidate.sha &&
    (await git('symbolic-ref', '--short', 'HEAD')).trim() === candidate.branch &&
    !(await git('status', '--porcelain', '--untracked-files=all'))
  );
}

export function automaticLimit({ facts }: Inspection) {
  for (const f of facts.files) {
    if (
      !f.complete ||
      f.pinnedDigest ||
      !f.edits ||
      f.edits.left.removed ||
      f.edits.right.removed ||
      !f.edits.left.added ||
      !f.edits.right.added ||
      !/\.(?:[cm]?[jt]sx?|py|go|rs|java|rb|swift|kt|cpp|h|c)$/.test(f.path) ||
      /migrat|generated|(?:^|\/)test[s_]|[._]test\.|\.spec\./i.test(f.path)
    )
      return (
        'Review ' + f.path + ' manually. Automatic conflict resolution only combines insertions in source files.'
      );
  }
}

export async function construct(input: Inspection, parent: string, id: string, signal: AbortSignal) {
  const { facts, project, gate } = input,
    { pair } = facts;
  if (gate.blockers.length || facts.base !== gate.baseHead || facts.git === 'unknown' || facts.limits.length)
    throw Error('Refresh the common base and review the full change set.');
  signal.throwIfAborted();
  const limit = automaticLimit(input);
  if (limit) throw Error(limit);
  const [first, second] = pair.mergeFirst === pair.left.branch ? [pair.left, pair.right] : [pair.right, pair.left];
  const { path: dir, conflict } = await createCheckout(project, parent, first.head, [second], true);
  const git = (...args: string[]) => checked(dir, ...args);
  try {
    signal.throwIfAborted();
    const paths = (await git('diff', '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean);
    if (
      !!conflict !== (facts.git === 'conflict') ||
      paths.length !== facts.conflictCount ||
      paths.length !== facts.files.length ||
      facts.files.some((f) => !paths.includes(f.path))
    )
      throw Error('Git found a different set of conflicts. Refresh the evidence.');
    for (const f of facts.files) {
      signal.throwIfAborted();
      const file = f.path;
      const full = await regular(dir, file);
      const [marked, a, b] = await Promise.all([
        readFile(full, 'utf8'),
        git('show', ':2:' + file),
        git('show', ':3:' + file),
      ]);
      const text = combineInsertions(marked, a, b);
      await writeFile(full, text);
      await git('add', '--', file);
      if ((await git('show', ':0:' + file)) !== text)
        throw Error('Git modified the combined contents. Inspect the conversion rules.');
    }
    if (conflict) await git('commit', '--no-edit', '--no-gpg-sign');
    const branch = 'integration/nethos-' + id;
    await git('branch', '-m', branch);
    const [sha, ...parents] = (await git('rev-list', '--parents', '-1', 'HEAD')).trim().split(' ');
    const candidate = { path: dir, branch, sha };
    if (!commitId.test(sha) || parents.join(' ') !== first.head + ' ' + second.head || !(await intact(candidate)))
      throw Error('The candidate does not contain both exact commits in the requested order.');
    const diff = await git('diff', '--no-ext-diff', '--no-textconv', '--no-color', gate.baseHead, sha, '--');
    if (!diff || diff.length > 24000 || /Binary files|[\0\ufffd]/.test(diff))
      throw Error('The combined patch needs a full manual review.');
    signal.throwIfAborted();
    return { candidate, diff };
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
