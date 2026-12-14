// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { productEnv } from './product-env';

/** Reuse an existing profile in place. Never copy data or credentials on launch. */
export function resolveProfile(home: string, env: NodeJS.ProcessEnv, exists: (path: string) => boolean = existsSync) {
  const root = path.join(home, 'Library', 'Application Support');
  const current = path.join(root, 'Nethos', 'data');
  const previous = path.join(root, 'CrossOver', 'data');
  const checkout = path.join(home, 'CrossOver', 'data');
  // An unrelated app may also have a folder with the old product's name.
  const recognized = (dir: string) => exists(path.join(dir, 'settings.json')) ||
    (exists(path.join(dir, 'coord')) && exists(path.join(dir, 'memory', 'projects')));
  const override = productEnv('DATA', env);
  const data = override || [current, checkout, previous].find(recognized) || current;
  const legacy = data === checkout || data === previous || !!(!env.NETHOS_DATA && env.CROSSOVER_DATA);
  const service = legacy ? 'CrossOver' : 'Nethos';
  const support = path.join(root, service);
  return { data, service, support, reuseDesktop: legacy && !override && exists(path.join(support, 'Local Storage')) };
}

export const PROFILE = resolveProfile(homedir(), process.env);
