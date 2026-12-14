// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** Argument parsing for the `nethos` command, kept apart from its entry file so it can be tested without running it. */

export interface Args {
  verb: string;
  rest: string[];
  flags: Map<string, string[]>;
}

/** `--flag value`, `--flag=value` and bare `--flag`; everything else is positional. */
export function parseArgs(argv: string[], bare = new Set(['json', 'live', 'all', 'help', 'instructions'])): Args {
  const flags = new Map<string, string[]>();
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--') || a === '--') {
      rest.push(a);
      continue;
    }
    const eq = a.indexOf('=');
    const key = eq > 0 ? a.slice(2, eq) : a.slice(2);
    const value = eq > 0 ? a.slice(eq + 1) : bare.has(key) || i + 1 >= argv.length || argv[i + 1].startsWith('--') ? '' : argv[++i];
    flags.set(key, [...(flags.get(key) ?? []), value]);
  }
  return { verb: rest.shift() ?? 'help', rest, flags };
}
