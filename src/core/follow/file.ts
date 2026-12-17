// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { readFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../settings';
import type { Project } from '../types';
import type { FollowFile } from './types';

/** Kept in data/follow/<slug>.json: the sources, the last items each found, and what you marked done. */
export const followPath = (p: Project) => path.join(DATA_DIR, 'follow', p.slug + '.json');
const empty = (): FollowFile => ({ version: 1, sources: [], items: [], done: {}, status: {} });

export function readFollow(p: Project, options?: { readOnly: boolean }): FollowFile {
  let text: string;
  try {
    text = readFileSync(followPath(p), 'utf8');
  } catch {
    return empty();
  }
  try {
    return { ...empty(), ...JSON.parse(text) };
  } catch {
    // Only Inbox can set an unreadable file aside before its next write.
    if (!options?.readOnly) renameSync(followPath(p), followPath(p) + '.unreadable-' + Date.now());
    return empty();
  }
}
