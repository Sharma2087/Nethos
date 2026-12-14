// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './settings';

import { cleanAppearance, DEFAULT_APPEARANCE, type Appearance } from './appearance-options';
export { cleanAppearance, DEFAULT_APPEARANCE, type Appearance } from './appearance-options';

const FILE = () => path.join(DATA_DIR, 'appearance.json');

export function loadAppearance(): Appearance {
  try {
    return cleanAppearance(JSON.parse(readFileSync(FILE(), 'utf8')));
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(raw: unknown): Appearance {
  const a = cleanAppearance(raw);
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(a, null, 2));
  renameSync(tmp, FILE());
  return a;
}
