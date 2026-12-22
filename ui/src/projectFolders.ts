// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ProjectDef, ProjectSummary } from './api';

type SidebarProject = Pick<ProjectSummary, 'id' | 'name' | 'def' | 'group'> & { counts: { active: number }; lastActivityAt?: number };

/** A selected or active clone keeps its parent reachable, even when the parent is quiet. */
export function sidebarProjects<T extends SidebarProject>(projects: T[], projectId: string | undefined, showQuiet: boolean) {
  const mine = projects.filter(p => p.def);
  const repositories = projects.filter(p => !p.def);
  const leads = new Map<string, T | undefined>();
  for (const p of repositories) {
    if (!p.group) leads.set(p.name, leads.has(p.name) ? undefined : p);
  }
  // The scan includes quiet workspaces. Keep a short, browsable list even
  // on a new machine with no activity in the last 24 hours.
  const recent = new Set(repositories.filter(p => p.lastActivityAt !== undefined)
    .sort((a, b) => b.lastActivityAt! - a.lastActivityAt!).slice(0, 6));
  const visible = (p: T) => showQuiet || p.counts.active > 0 || p.id === projectId || recent.has(p);
  const roots: T[] = [];
  const clones = new Map<T, T[]>();
  let quiet = 0;
  for (const p of repositories) {
    const parent = p.group && leads.get(p.group);
    // Clone links carry a name. Keep ambiguous or missing parents out of the grouping.
    if (!parent) roots.push(p);
    else if (visible(p)) {
      const children = clones.get(parent) ?? [];
      children.push(p);
      clones.set(parent, children);
    } else quiet++;
  }
  const visibleProjects = roots.filter(p => visible(p) || clones.has(p));
  quiet += roots.length - visibleProjects.length;
  return { mine, visibleProjects, quiet, childrenOf: (parent: T) => clones.get(parent) ?? [] };
}

/** Removing a project ignores any unsaved selections in its editor. */
export function editedProjectList(previous: ProjectDef[], id: string, replacement?: ProjectDef): ProjectDef[] {
  if (!replacement) return previous.filter(project => project.id !== id);

  const selected = new Set(replacement.folders);
  const next = previous.map(project => {
    if (project.id === id) return replacement;
    return { ...project, folders: project.folders.filter(folder => !selected.has(folder)) };
  });
  if (!previous.some(project => project.id === id)) next.push(replacement);
  return next;
}
