// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Project } from '../types';
import { git } from '../util';
import type { LoopReference } from './preview';

/** Snapshot a bounded excerpt from the selected Git blob. Never follow working-tree symlinks. */
export async function pinReference(project: Project, reference: LoopReference): Promise<LoopReference> {
  if (!reference.doc) return reference;
  const file = reference.doc;
  if (
    !project.commonDir ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(reference.revision) ||
    file.startsWith('/') ||
    file.split('/').some((part) => !part || part === '..' || part === '.') ||
    /[\u0000-\u001f]/.test(file)
  ) {
    throw new Error('This document has no verified path and commit in the project.');
  }
  const entry = await git(project.root, ['--literal-pathspecs', 'ls-tree', '-z', reference.revision, '--', file]);
  const match = /^(100644|100755) blob ([a-f0-9]+)\t([^\0]+)\0$/.exec(entry.stdout);
  if (entry.code || !match || match[3] !== file) throw new Error('The selected document is unavailable at the displayed commit.');
  const size = await git(project.root, ['cat-file', '-s', match[2]]);
  if (size.code || !/^\d+$/.test(size.stdout.trim()) || Number(size.stdout) > 256 * 1024) throw new Error('Select a text document of 256 KB or less.');
  const content = await git(project.root, ['cat-file', 'blob', match[2]]);
  if (content.code || content.stdout.includes('\0')) throw new Error('The selected project document could not be read as text.');
  return { ...reference, detail: content.stdout.trim().slice(0, 1800) || 'Empty document' };
}
