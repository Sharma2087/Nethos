// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Attempt } from './desk';
import type { CiTarget } from '../health/ci';
import { resolutionRemotes } from '../record/resolution';
import { commitId } from '../landing/git';
import { run } from '../util';
import type { Project } from '../types';

export interface Publication {
  destination: CiTarget;
  state: 'pending' | 'pushed' | 'draft' | 'open' | 'closed' | 'merged';
  number?: number;
  checked: number;
}
export type PublishAction = 'publish' | 'refresh-draft' | 'close-draft';
export type DraftCommand = (cmd: string, args: string[], cwd: string) => Promise<string>;
const execute: DraftCommand = async (cmd, args, cwd) => {
  const result = await run(cmd, args, {
    cwd,
    timeoutMs: 45_000,
    maxBuffer: 2_000_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GLAB_PROMPT_DISABLED: '1' },
  });
  if (result.code)
    throw Error(
      cmd === 'git'
        ? args.includes('push')
          ? 'Push unconfirmed. Check Git push permission and branch rules, then refresh the remote.'
          : 'Check Git read access and the remote branch. Refresh before retrying.'
        : args[4] === 'GET'
          ? 'Check ' + cmd + ' sign-in and request read access for this repository. Refresh before retrying.'
          : 'Change unconfirmed. Check ' + cmd + ' write access and draft support. Refresh the request before retrying.',
    );
  return result.stdout;
};
const same = (a: CiTarget, b: CiTarget) =>
  a.host === b.host && a.project === b.project && a.provider === b.provider && a.remote === b.remote;
export function destinations(project: Project) {
  return resolutionRemotes(project)
    .map((r) => r.target)
    .filter(
      (t) =>
        /^[\w][\w.-]*$/.test(t.remote) &&
        /^[a-z0-9][\w.-]*(?::\d+)?$/.test(t.host) &&
        (t.provider === 'gitlab' || t.project.split('/').length === 2),
    );
}
export function tested(row: Attempt) {
  const c = row.candidate;
  return (
    !!c &&
    row.stage === 'verified' &&
    row.plan.mode === 'auto' &&
    row.challenge?.pass === true &&
    row.receipts.length === 4 &&
    (['left', 'right'] as const).every((side) => {
      const source = row.receipts.find((r) => r.side === side && r.phase === 'source');
      const combined = row.receipts.find((r) => r.side === side && r.phase === 'combined');
      return (
        source?.passed === true &&
        combined?.passed === true &&
        source.count > 0 &&
        combined.count === source.count &&
        source.sha === row.pair[side].head &&
        combined.sha === c.sha &&
        source.file === row.plan.tests[side] &&
        combined.file === source.file
      );
    })
  );
}
export function publicationKey(row: Attempt, target: CiTarget, action: PublishAction) {
  return JSON.stringify([
    action,
    row.id,
    row.candidate?.sha,
    row.base,
    row.baseHead,
    target.provider,
    target.host,
    target.project,
    target.remote,
    row.publication?.number ?? 0,
  ]);
}

export async function publishDraft(
  row: Attempt,
  project: Project,
  action: PublishAction,
  target: CiTarget,
  verify: () => Promise<void>,
  save: (state: Publication) => void,
  command: DraftCommand = execute,
) {
  const c = row.candidate;
  const existing = row.publication;
  if (
    !c ||
    !commitId.test(c.sha) ||
    !commitId.test(row.baseHead) ||
    c.branch !== 'integration/nethos-' + row.id ||
    !/^[a-f0-9-]{36}$/.test(row.id) ||
    c.branch === row.base ||
    !destinations(project).some((d) => same(target, d)) ||
    (existing && !same(existing.destination, target))
  )
    throw Error('Reopen the candidate and confirm the destination.');
  if (action === 'publish' && (!tested(row) || existing?.number))
    throw Error('Publishing requires an unpublished candidate with four passing tests and a second review.');
  if (action !== 'publish' && !existing) throw Error('No publication to refresh.');
  if (action === 'close-draft' && (!existing?.number || existing.state !== 'draft'))
    throw Error('Only a confirmed draft can be closed.');
  const gitlab = target.provider === 'gitlab';
  const endpoint = gitlab
    ? 'projects/' + encodeURIComponent(target.project) + '/merge_requests'
    : 'repos/' + target.project + '/pulls';
  const api = async (method: string, suffix: string, fields: Record<string, string | boolean> = {}) => {
    const args = ['api', '--hostname', target.host, '--method', method, endpoint + suffix];
    for (const [key, value] of Object.entries(fields))
      args.push(typeof value === 'boolean' ? '--field' : '--raw-field', key + '=' + value);
    const output = await command(gitlab ? 'glab' : 'gh', args, c.path);
    try {
      return JSON.parse(output);
    } catch {
      throw Error('The host returned an incomplete response. Refresh the draft status.');
    }
  };
  function record(state: Publication['state'], number?: number) {
    save({ destination: target, state, number, checked: Date.now() });
  }
  function identify(value: any): Publication {
    const number = gitlab ? value?.iid : value?.number;
    const identity = gitlab
      ? Number.isSafeInteger(value?.source_project_id) &&
        value.source_project_id === value.target_project_id &&
        value.source_branch === c!.branch &&
        value.target_branch === row.base &&
        value.sha === c!.sha
      : value?.head?.repo?.full_name === target.project &&
        value?.base?.repo?.full_name === target.project &&
        value.head.ref === c!.branch &&
        value.base.ref === row.base &&
        value.head.sha === c!.sha;
    if (
      !identity ||
      !Number.isSafeInteger(number) ||
      number <= 0 ||
      (existing?.number && number !== existing.number) ||
      ![gitlab ? 'opened' : 'open', 'closed', 'merged'].includes(value.state)
    )
      throw Error('The request or its branch changed. Inspect it on the host.');
    const state =
      value.state === 'merged' || value.merged_at
        ? 'merged'
        : value.state === 'closed'
          ? 'closed'
          : value.draft === true
            ? 'draft'
            : 'open';
    return { destination: target, state, number, checked: Date.now() };
  }
  if (existing?.number) {
    const suffix = '/' + existing.number;
    const current = identify(await api('GET', suffix));
    save(current);
    if (action !== 'close-draft') return;
    if (current.state !== 'draft') throw Error('The request is no longer a draft. No close was requested.');
    const closed = identify(
      await api(gitlab ? 'PUT' : 'PATCH', suffix, gitlab ? { state_event: 'close' } : { state: 'closed' }),
    );
    save(closed);
    if (closed.state !== 'closed') throw Error('Refresh to verify the request was closed.');
    return;
  }
  const base = encodeURIComponent(row.base),
    head = encodeURIComponent(c.branch);
  const query = gitlab
    ? '?state=all&source_branch=' + head + '&target_branch=' + base
    : '?state=all&head=' + encodeURIComponent(target.project.split('/')[0]) + ':' + head + '&base=' + base;
  const found = await api('GET', query);
  if (!Array.isArray(found) || found.length > 1)
    throw Error('Check the existing requests on the host before continuing.');
  if (found.length) {
    if (!existing) throw Error('A request already exists for this branch. Inspect it on the host.');
    return save(identify(found[0]));
  }
  if (action === 'refresh-draft')
    throw Error('No matching request found. Check the remote branch before retrying.');
  const git = (...args: string[]) =>
    command(
      'git',
      [
        '--no-replace-objects',
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'http.followRedirects=false',
        '-c',
        'push.followTags=false',
        ...args,
      ],
      c.path,
    );
  // Only publish to the destination the user saw. Reject distinct push URLs, URL
  // rewrites, local paths, HTTP, and credentials embedded in repository URLs.
  const url = (
    await command('git', ['remote', 'get-url', '--push', '--all', target.remote], project.root)
  ).trim();
  const path = target.host + '/' + target.project;
  const allowed = ['https://' + path, 'ssh://git@' + path, 'git@' + target.host + ':' + target.project];
  if (!allowed.includes(url.replace(/\.git$/, '')) || (await git('ls-remote', '--get-url', url)).trim() !== url)
    throw Error('Use a single HTTPS or SSH push URL matching the displayed repository.');
  const pushUrl = (await git('-c', 'remote.nethos-preview.url=' + url, 'remote', 'get-url', '--push', '--all', 'nethos-preview')).trim();
  if (pushUrl !== url) throw Error('The push destination differs from the selected repository.');
  const ref = 'refs/heads/' + c.branch,
    baseRef = 'refs/heads/' + row.base;
  const remote = async () => {
    const output = await git('ls-remote', '--refs', url, baseRef, ref);
    const refs = new Map(
      output
        .trim()
        .split('\n')
        .map((line) => {
          const [sha, name] = line.split('\t');
          return [name, sha];
        }),
    );
    if (refs.get(baseRef) !== row.baseHead)
      throw Error('The remote target changed. Update the local target and rerun checks.');
    if (refs.has(ref) && refs.get(ref) !== c.sha)
      throw Error('Another commit uses the integration branch. Nothing was overwritten.');
    return refs.has(ref);
  };
  const pushed = await remote();
  if (pushed && !existing) throw Error('This branch already exists. Use a fresh candidate.');
  if (!pushed) {
    if (existing?.state === 'pushed') throw Error('The published branch was removed. Review it on the host.');
    await verify();
    record('pending');
    // An empty expected value allows creation only. Never update an existing ref.
    await git('push', '--force-with-lease=' + ref + ':', url, c.sha + ':' + ref);
  }
  record('pushed');
  if (!(await remote())) throw Error('The remote did not confirm the tested commit. Refresh before retrying.');
  await verify();
  const title = 'Integrate ' + row.pair.left.branch + ' and ' + row.pair.right.branch;
  const body =
    'Candidate ' +
    c.sha +
    ' against ' +
    row.baseHead +
    '. Both selected regressions passed on their original and combined commits. Independent review passed. Confirm CI and approvals before merging.';
  const created = identify(
    await api(
      'POST',
      '',
      gitlab
        ? {
            source_branch: c.branch,
            target_branch: row.base,
            title: 'Draft: ' + title.slice(0, 240),
            description: body,
          }
        : { head: c.branch, base: row.base, title: title.slice(0, 240), body, draft: true },
    ),
  );
  save(created);
  if (created.state !== 'draft')
    throw Error('The host did not confirm draft status. Inspect the request there.');
}
