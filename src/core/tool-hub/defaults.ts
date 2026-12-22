// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { codexService, namedService, type DetectedService } from '../tools-discovery';
import type { Connection } from './types';

export type ProjectDefaults = Partial<Record<DetectedService, string>>;

// User-supplied labels and account names are presentation only.
export function connectionService(row: Connection): DetectedService | undefined {
  if (row.provider === 'gmail' || row.provider === 'linear') return row.provider;
  if (row.provider === 'codex') return codexService(row.server, row.tool);
  return namedService(row.server) ?? namedService(row.tool);
}
