// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ProjectDef } from './api';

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
