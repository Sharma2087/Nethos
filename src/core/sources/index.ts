// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { SessionSource } from './types';
import { claudeSource } from './claude';
import { codexSource } from './codex';
import { cursorSource } from './cursor';

export type { SessionSource, SourceContext, ProjectHint, ScanReport } from './types';

/** Registered session sources. Add a new tool by appending its SessionSource here. */
export const SOURCES: SessionSource[] = [claudeSource, codexSource, cursorSource];

export function sourceById(id: string): SessionSource | undefined {
  return SOURCES.find((s) => s.id === id);
}
