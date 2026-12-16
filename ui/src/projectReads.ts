// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ProjectData, WorkView } from './api';

export type Comparison = { key: string; project: string; base: string; head?: string; healthKey: string; healthRequest: number; checking: boolean };

/** A response belongs to the comparison that requested it, even after a switch away and back. */
export class ProjectReads {
  active?: Comparison;
  private generatedAt = -1;

  leave() {
    this.active = undefined;
    this.generatedAt = -1;
  }

  accept({ project, generatedAt }: ProjectData) {
    if (this.active?.project === project.id && generatedAt < this.generatedAt) return;
    const base = project.branches.find(branch => branch.isBase);
    const head = base?.head;
    const main = project.worktrees.find(tree => tree.isMain);
    const status = main?.status;
    const dirty = status ? status.staged + status.unstaged + status.untracked : 0;
    const key = JSON.stringify([project.id, project.root, project.baseBranch, head]);
    const healthKey = JSON.stringify([key, base?.upstream, main?.path, main?.branch, main?.head, dirty, project.remotes]);
    if (key !== this.active?.key) {
      this.active = { key, project: project.id, base: project.baseBranch, head, healthKey, healthRequest: 0, checking: false };
    } else if (healthKey !== this.active.healthKey) {
      this.active.healthKey = healthKey;
      this.active.healthRequest++;
      this.active.checking = false;
    }
    this.generatedAt = generatedAt;
    return this.active;
  }

  acceptsHealth(comparison: Comparison, request: number, branch: string) {
    return this.active === comparison && comparison.healthRequest === request && branch === comparison.base;
  }

  acceptsWork(scope: Comparison, comparison: WorkView['comparison']) {
    return this.active === scope && (!comparison || (scope.base === comparison.branch && scope.head === comparison.head));
  }

  beginHealth(comparison: Comparison, force: boolean) {
    if (this.active !== comparison || (comparison.checking && !force)) return;
    comparison.checking = true;
    return ++comparison.healthRequest;
  }
}
