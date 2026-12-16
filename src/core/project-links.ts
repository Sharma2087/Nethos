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

interface Reference { id: string; identity: string; title: string; tool: string; origin: string; branch?: string; updatedAt?: number }
interface File { revision: number; links: Reference[] }
export interface LinkChange { project: string; key: string; revision: number; id: string; identity: string; action: 'link' | 'unlink' }
export interface LinkView {
  key: string; revision: number;
  links: (Reference & { available: boolean })[];
  choices: Reference[]; moreChoices?: boolean;
}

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

  private index(snap: Snapshot, target: Project) {
    const projects = new Map(snap.projects.map(p => [p.id, p]));
    const candidates = new Map<string, Reference>();
    const unique = new Set<string>();
    for (const s of snap.sessions) {
      if (unique.has(s.id)) { candidates.delete(s.id); continue; }
      unique.add(s.id);
      if (s.closed || s.kind !== 'main' || s.projectId === target.id) continue;
      const owner = s.projectId ? projects.get(s.projectId) : undefined;
      if (s.projectId && !owner) continue;
      candidates.set(s.id, this.reference(s, owner));
    }
    return candidates;
  }

  private reference(s: Session, owner?: Project): Reference {
    return { id: s.id, title: s.title, tool: s.tool, origin: owner?.name ?? 'Unassigned folder', branch: s.reportedBranch, updatedAt: s.updatedAt,
      identity: threadReferenceIdentity(s, owner) };
  }

  view(snap: Snapshot, id: string, search?: string, exact?: string): LinkView {
    const project = this.project(snap, id);
    const key = projectKey(project);
    const saved = this.read(key);
    if (!saved.links.length && search === undefined && !exact) return { key, revision: saved.revision, links: [], choices: [] };
    const index = this.index(snap, project);
    const links = saved.links.map(link => {
      const current = index.get(link.id);
      const available = current?.identity === link.identity;
      return { ...(available ? current : link), available };
    });
    const linked = new Set(links.map(l => l.id));
    const terms = search?.trim().toLowerCase();
    const choices = [...index.values()].filter(t => !linked.has(t.id) && (exact ? t.id === exact :
      terms !== undefined && [t.title, t.tool, t.origin, t.branch ?? '', t.id].some(field => field.toLowerCase().includes(terms)))).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.id.localeCompare(b.id));
    return { key, revision: saved.revision, links, choices: choices.slice(0, 30), moreChoices: choices.length > 30 };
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
