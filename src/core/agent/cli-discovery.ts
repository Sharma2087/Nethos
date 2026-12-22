// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { accessSync, constants, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Settings } from '../settings';
import type { SourceHealth } from '../types';
import { HOME } from '../util';

type Cli = 'claude' | 'codex' | 'cursor';
type LookupHost = { home: string; path: string; system: string[]; applications?: string[] };
type Location = { source: 'path' | 'detected' | 'configured'; binary: string }
  | { source: 'invalid' | 'missing' | 'unusable'; binary?: undefined };
export type CliSource = Location['source'];

function entries(folder: string): string[] {
  try {
    return readdirSync(folder).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  } catch { return []; }
}

function* otherInstalls(tool: Cli, home: string, applications: string[] = []) {
  if (tool === 'cursor') return;
  const versions = path.join(home, '.nvm/versions/node');
  for (const v of entries(versions)) {
    if (/^v\d+\.\d+\.\d+$/.test(v)) yield path.join(versions, v, 'bin', tool);
  }
  if (tool === 'claude') {
    yield path.join(home, '.claude/local/claude');
    const base = path.join(home, 'Library/Application Support/Claude/claude-code');
    for (const v of entries(base)) {
      for (const h of entries(path.join(base, v))) yield path.join(base, v, h, 'claude.app/Contents/MacOS/claude');
    }
  }
  if (tool === 'codex') {
    // A desktop launch may have no shell CLI on PATH. Prefer the native bundled
    // executable to the Node wrapper; merely inspect it, never launch a probe.
    for (const folder of new Set([path.join(home, 'Applications'), ...applications])) {
      yield path.join(folder, 'Codex.app/Contents/Resources/codex');
      yield path.join(folder, 'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex');
      yield path.join(folder, 'ChatGPT.app/Contents/Resources/codex-cli/bin/codex');
    }
  }
}

/** Metadata only. Never launch a shell, load a profile, search projects or run a candidate to identify it. */
export function locateCli(tool: Cli, configured = '', host: LookupHost = {
  home: HOME, path: process.env.PATH ?? '', system: ['/opt/homebrew/bin', '/usr/local/bin'], applications: ['/Applications'],
}): Location {
  const { home } = host;
  let unusable = false;
  function usable(file: string) {
    if (!path.isAbsolute(file) || /[\x00-\x1f]/.test(file)) return false;
    try {
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
      // A generic "agent" command may belong to an entirely different application.
      if (tool === 'cursor' && path.basename(file) === 'agent' && !realpathSync(file).split(path.sep).includes('cursor-agent')) return false;
    } catch { return false; }
    try { accessSync(file, constants.X_OK); return true; }
    catch { unusable = true; return false; }
  }
  // Never silently switch executables after the user pinned a particular one.
  if (typeof configured !== 'string') return { source: 'invalid' };
  if (configured) {
    const file = configured.startsWith('~/') ? path.join(home, configured.slice(2)) : configured;
    return usable(file) ? { source: 'configured', binary: file } : { source: 'invalid' };
  }
  const dirs = new Set(host.path.split(path.delimiter).filter(d => path.isAbsolute(d)));
  const common = [path.join(home, '.local/bin'), ...host.system, path.join(home, '.bun/bin'),
    path.join(home, '.npm-global/bin'), path.join(home, '.volta/bin'), path.join(home, 'Library/pnpm'),
    path.join(home, '.local/share/pnpm')];
  for (const dir of new Set([...dirs, ...common])) {
    for (const name of tool === 'cursor' ? ['cursor-agent', 'agent'] : [tool]) {
      const file = path.join(dir, name);
      if (usable(file)) return { source: dirs.has(dir) ? 'path' : 'detected', binary: file };
    }
  }
  for (const file of otherInstalls(tool, home, host.applications)) if (usable(file)) return { source: 'detected', binary: file };
  return { source: unusable ? 'unusable' : 'missing' };
}

/** Share just the lookup result with the window. No executable paths in the scan record. */
export function cliSource(source: SourceHealth, agent: Settings['agent']): CliSource | undefined {
  if (source.disabled) return;
  if (source.tool === 'claude') return locateCli('claude', agent.claudePath).source;
  if (source.tool === 'codex') return locateCli('codex', agent.codexPath).source;
  if (source.tool === 'cursor') return locateCli('cursor').source;
}
