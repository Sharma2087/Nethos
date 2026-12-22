// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { matchesThread, projectKey, threadReferenceIdentity, uniqueThreads } from './project-links';
import { readTracking, writeTracking, type Tracking } from './tracking';
import type { Project, Session, Snapshot } from './types';

interface Selection { id: string; identity: string; stopped: boolean }
export interface AddProjectThreads { project: string; key: string; selections: Selection[] }
export interface ThreadChoice extends Selection {
  title: string; tool: Session['tool']; updatedAt: number; folder: string; origin?: string; branch?: string; here: boolean;
}
export interface ThreadChoices { key: string; rows: ThreadChoice[]; total: number }

function destination(snap: Snapshot, id: string) {
  const target = snap.projects.find(p => p.id === id);
  if (!target) throw new Error('This project changed. Reopen it to add threads.');
  return target;
}

function candidates(snap: Snapshot, target: Project) {
  const projects = new Map(snap.projects.map(p => [p.id, p]));
  const rows = new Map<string, { s: Session; owner?: Project }>();
  for (const s of uniqueThreads(snap.sessions).values()) {
    if (!s || s.kind !== 'main' || (s.projectId === target.id && !s.closed)) continue;
    const owner = s.projectId ? projects.get(s.projectId) : undefined;
    if (s.projectId && !owner) continue;
    rows.set(s.id, { s, owner });
  }
  return rows;
}

/** Metadata from the current scan only. Never open a transcript to populate the picker. */
export function threadChoices(snap: Snapshot, project: string, query: string, limit: number, filter = 'all'): ThreadChoices {
  const target = destination(snap, project);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [...candidates(snap, target).values()].filter(({s, owner}) => {
    if (filter === 'unassigned' && owner) return false;
    if (filter === 'stopped' && !s.closed) return false;
    return matchesThread(s, owner, words);
  }).sort((a, b) => Number(!!a.s.closed) - Number(!!b.s.closed) || b.s.updatedAt - a.s.updatedAt || a.s.id.localeCompare(b.s.id));
  const rows = matches.slice(0, limit).map(({s, owner}) => ({
    id: s.id, identity: threadReferenceIdentity(s, owner), title: s.title, tool: s.tool,
    folder: s.cwd, updatedAt: s.updatedAt, origin: owner?.id === target.id ? undefined : owner?.name,
    here: owner === target, stopped: !!s.closed, branch: s.branch ?? s.reportedBranch,
  }));
  return { key: projectKey(target), rows, total: matches.length };
}

/** Validate the entire selection before one atomic tracking write. A concurrent move,
 * changed source or newly stopped thread requires a new selection. */
export function addProjectThreads(snap: Snapshot, change: AddProjectThreads) {
  const target = destination(snap, change.project);
  const ownerKey = projectKey(target);
  if (change.key !== ownerKey || !Array.isArray(change.selections) || !change.selections.length)
    throw new Error('Choose a project and at least one thread.');
  const available = candidates(snap, target);
  const tracking = readTracking();
  const prefs = tracking.preferences ??= {};
  const assigned = assignmentIndex(tracking);
  for (const pick of change.selections) {
    const row = available.get(pick?.id);
    if (!row || threadReferenceIdentity(row.s, row.owner) !== pick.identity || !!row.s.closed !== pick.stopped)
      throw new Error('A selected thread changed. Reload the list and choose again.');
    const { s } = row;
    const source = threadReferenceIdentity(s);
    const prior = assigned.get(source);
    if (prefs[pick.identity]?.mode !== s.tracking ||
        (prior && prior !== pick.identity && snap.projects.some(p => projectKey(p) === prefs[prior].owner)))
      throw new Error('A thread moved or tracking changed. Reload the list and choose again.');
    if (prior) delete prefs[prior];
    delete prefs[pick.identity];
    delete tracking.sessions[s.id];
    prefs[threadReferenceIdentity(s, target)] = {
      owner: ownerKey, id: s.id, nativeId: s.nativeId, title: s.title, tool: s.tool,
      mode: 'kept', assignment: { source, root: target.root },
    };
    available.delete(s.id);
  }
  writeTracking(tracking);
}

function assignmentIndex(t: Tracking) {
  const index = new Map<string, string>();
  for (const [identity, ref] of Object.entries(t.preferences ?? {})) {
    if (ref.assignment) index.set(ref.assignment.source, identity);
  }
  return index;
}

/** A destination may have no recent threads of its own after a restart. */
export function assignedRoots(t: Tracking) {
  const folders = new Set<string>(), repos = new Set<string>();
  for (const ref of Object.values(t.preferences ?? {})) {
    if (!ref.assignment || !ref.owner.startsWith('repository:')) continue;
    (ref.owner.startsWith('repository:folder:') ? folders : repos).add(ref.assignment.root);
  }
  return { folders: [...folders], repos: [...repos] };
}

type Groups = {
  claimed: Map<string, { sessions: Session[]; repos: Map<string, Session[]> }>;
  byCommon: Map<string, Session[]>;
  byFolder: Map<string, Session[]>;
  unassigned: string[];
};

/** Remove overrides from their natural groups before computing Git evidence.
 * A foreign thread is a project member, never proof about a same-named local branch. */
export function assignProjectThreads(t: Tracking, sessions: Session[], groups: Groups, hidden: (id: string) => boolean) {
  const { claimed, byCommon, byFolder, unassigned } = groups;
  const extras = new Map<string, Session[]>();
  const assigned = Object.values(t.preferences ?? {}).filter(ref => ref.assignment);
  if (!assigned.length) return extras;
  const index = uniqueThreads(sessions);
  const targets = new Map<string, string>();
  for (const ref of assigned) {
    const s = index.get(ref.id);
    if (s?.kind !== 'main' || threadReferenceIdentity(s) !== ref.assignment!.source) continue;
    const key = ref.owner;
    const id = key.slice(key.indexOf(':') + 1);
    if (key.startsWith('mapping:') ? !claimed.has(id)
        : hidden(id) || (id.startsWith('folder:') ? !byFolder.has(id.slice(7)) : !byCommon.has(id))) continue;
    targets.set(s.id, key);
  }
  const keep = (s: Session, owner: string) => {
    if (targets.get(s.id) === owner) targets.delete(s.id);
    return !targets.has(s.id);
  };
  for (const [id, group] of claimed) {
    group.sessions = group.sessions.filter(s => keep(s, 'mapping:' + id));
    for (const [common, members] of group.repos) group.repos.set(common, members.filter(s => !targets.has(s.id)));
  }
  for (const [id, members] of byCommon) byCommon.set(id, members.filter(s => keep(s, 'repository:' + id)));
  for (const [root, members] of byFolder) byFolder.set(root, members.filter(s => keep(s, 'repository:folder:' + root)));
  let retained = 0;
  for (const id of unassigned) if (!targets.has(id)) unassigned[retained++] = id;
  unassigned.length = retained;
  for (const [id, key] of targets) {
    const s = index.get(id)!;
    if (key.startsWith('mapping:')) claimed.get(key.slice(8))!.sessions.push(s);
    else if (key.startsWith('repository:folder:')) byFolder.get(key.slice('repository:folder:'.length))!.push(s);
    else {
      const common = key.slice('repository:'.length);
      const list = extras.get(common) ?? [];
      list.push(s);
      extras.set(common, list);
    }
  }
  return extras;
}
