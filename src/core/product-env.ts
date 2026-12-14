// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** Accept an existing installation's environment without exporting aliases to child processes. */
export function productEnv(key: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const current = env['NETHOS_' + key];
  const legacy = env['CROSSOVER_' + key];
  if (key === 'NO_SECRETS' && (current === '1' || legacy === '1')) return '1';
  return current || legacy;
}
