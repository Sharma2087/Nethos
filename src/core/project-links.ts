// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Project, Session, Snapshot } from './types';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const projectKey = (p: Project) => p.def ? 'mapping:' + p.def : 'repository:' + p.id;

export function threadReferenceIdentity(s: Session, owner?: Project) {
  return digest([s.id, s.nativeId, s.tool, s.cwd, s.createdAt ?? null, owner ? projectKey(owner) : null]);
}

/** Both the link and membership pickers must reject ambiguous IDs. */
export function uniqueThreads(sessions: Session[]) {
  const index = new Map<string, Session | undefined>();
  for (const s of sessions) index.set(s.id, index.has(s.id) ? undefined : s);
  return index;
}

export function matchesThread(s: Session, owner: Project | undefined, words: string[]) {
  if (!words.length) return true;
  const text = [s.title, s.tool, s.id, s.cwd, s.branch, s.reportedBranch, owner?.name ?? 'unassigned', s.closed ? 'stopped' : ''].join(' ').toLowerCase();
  return words.every(word => text.includes(word));
}

interface Reference { id: string; identity: string; title: string; tool: string; origin: string; branch?: string; updatedAt?: number }
interface File { revision: number; links: Reference[] }
export interface LinkChange { project: string; key: string; revision: number; id: string; identity: string; action: 'link' | 'unlink' }
export interface LinkView {
  key: string; revision: number;
  links: (Reference & { available: boolean })[];
  choices: Reference[]; choicePage?: number; moreChoices?: boolean;
}
const PAGE_SIZE = 8;

export class ProjectThreadLinks {
  constructor(private dir: string) {}
  private file(key: string) { return path.join(this.dir, digest(key) + '.json'); }
  private read(key: string): File {
    try {
      const data: File = JSON.parse(readFileSync(this.file(key), 'utf8'));
      if (!Number.isSafeInteger(data.revision) || !Array.isArray(data.links)) throw new Error('Cannot read saved thread links.');
      return data;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { revision: 0, links: [] };
      throw e;
    }
  }

  /** Saved references keep their sources discoverable after the usual scan
   * cutoff. Ownership and identity are checked again by view() before opening. */
  retained(keys: Set<string>) {
    const ids = new Set<string>();
    for (const key of keys) {
      try {
        for (const row of this.read(key).links) {
          if (typeof row.id === 'string' && row.id.startsWith(row.tool + ':')) ids.add(row.id);
        }
      } catch {
        // The affected project's link view reports the read failure. Keep other readers usable.
      }
    }
    return ids;
  }

  private project(snap: Snapshot, id: string) {
    const project = snap.projects.find(p => p.id === id);
    if (!project) throw new Error('The project changed. Reopen it to manage its links.');
    return project;
  }

  private reference(s: Session, owner?: Project): Reference {
    return { id: s.id, title: s.title || 'Untitled thread', tool: s.tool, origin: owner?.name ?? 'Unassigned', branch: s.branch ?? s.reportedBranch, updatedAt: s.updatedAt,
      identity: threadReferenceIdentity(s, owner) };
  }

  // Omit search for saved links only. An empty search explicitly browses recent threads.
  view(snap: Snapshot, id: string, search?: string, exact?: string, page = 0): LinkView {
    const project = this.project(snap, id);
    const key = projectKey(project);
    const saved = this.read(key);
    if (!saved.links.length && search === undefined && !exact) return { key, revision: saved.revision, links: [], choices: [] };
    const projects = new Map(snap.projects.map(p => [p.id, p]));
    // Hash only saved and displayed rows.
    const index = uniqueThreads(snap.sessions);
    const eligible = (s: Session) => !s.closed && s.tracking !== 'stopped' && s.kind === 'main'
      && s.projectId !== id && (!s.projectId || projects.has(s.projectId));
    const owner = (s: Session) => s.projectId ? projects.get(s.projectId) : undefined;
    const links = saved.links.flatMap(link => {
      const session = index.get(link.id);
      // A moved thread appears in the project itself. Keep its old reference dormant.
      if (session?.projectId === id) return [];
      const current = session && eligible(session) ? this.reference(session, owner(session)) : undefined;
      const available = current?.identity === link.identity;
      return [{ ...(available ? current : link), available }];
    });
    if (!exact && search === undefined) return { key, revision: saved.revision, links, choices: [] };
    const linked = new Set(links.map(l => l.id));
    const terms = search?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
    const matches: Session[] = [];
    for (const s of exact ? [index.get(exact)] : index.values()) {
      if (!s || !eligible(s) || linked.has(s.id)) continue;
      if (!matchesThread(s, owner(s), terms)) continue;
      matches.push(s);
    }
    matches.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.id.localeCompare(b.id));
    const last = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
    const choicePage = Number.isSafeInteger(page) && page > 0 ? Math.min(page, last) : 0;
    const start = choicePage * PAGE_SIZE;
    const choices = matches.slice(start, start + PAGE_SIZE).map(s => this.reference(s, owner(s)));
    return { key, revision: saved.revision, links, choices, choicePage, moreChoices: choicePage < last };
  }

  change(snap: Snapshot, edit: LinkChange) {
    const view = this.view(snap, edit.project, undefined, edit.id);
    if (edit.key !== view.key || view.revision !== edit.revision) throw new Error('Thread links changed. Review the current list and try again.');
    const saved = this.read(view.key);
    if (edit.action === 'link') {
      const candidate = view.choices.find(t => t.id === edit.id && t.identity === edit.identity);
      if (!candidate) throw new Error('The original thread changed or is already linked.');
      saved.links.push(candidate);
    } else if (edit.action === 'unlink') {
      const index = saved.links.findIndex(t => t.id === edit.id && t.identity === edit.identity);
      if (index < 0) throw new Error('This reference changed. Reopen the project.');
      saved.links.splice(index, 1);
    } else throw new Error('Choose a link action.');
    saved.revision++;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const file = this.file(view.key);
    const temp = file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(saved), { mode: 0o600 });
    renameSync(temp, file);
    return this.view(snap, edit.project);
  }
}
