// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from './product-env';
import os from 'node:os';
import path from 'node:path';
import type { Project } from './types';
import { run } from './util';

export interface TmuxPane {
  id: string;
  session: string;
  window: string;
  path: string;
}

export interface TmuxView {
  state: 'ok' | 'unavailable';
  panes: TmuxPane[];
  reason?: string;
}

const separator = '\x1f';
const format = ['#{pane_id}', '#{session_name}', '#{window_name}', '#{pane_current_path}'].join(separator);
const invalidText = /[\u0000-\u001f\u007f-\u009f]/;
const MAX_PANES = 200;

/** Exact paths prove a checkout match only. tmux pane IDs do not identify agent threads. */
export function projectTmuxPanes(stdout: string, project: Pick<Project, 'worktrees'>): TmuxPane[] {
  const paths = new Set(project.worktrees.filter((tree) => tree.exists && path.isAbsolute(tree.path)).map((tree) => path.resolve(tree.path)));
  const panes = new Map<string, TmuxPane>();
  for (const line of stdout.split('\n')) {
    const fields = line.split(separator);
    if (fields.length !== 4) continue;
    const [id, session, window, cwd] = fields;
    if (!/^%\d{1,12}$/.test(id) || !session || !window || session.length > 160 || window.length > 160 || fields.some((field) => invalidText.test(field)) || !path.isAbsolute(cwd) || cwd.split(path.sep).includes('..')) continue;
    const folder = path.resolve(cwd);
    if (!paths.has(folder) || panes.has(id)) continue;
    panes.set(id, { id, session, window, path: folder });
    if (panes.size === MAX_PANES) break;
  }
  return [...panes.values()];
}

export async function readTmuxPanes(project: Pick<Project, 'worktrees'>, exec = run): Promise<TmuxView> {
  if (exec === run && productEnv('NO_SECRETS') === '1') return { state: 'unavailable', panes: [], reason: 'tmux inspection is disabled in this scratch workspace.' };
  if (!project.worktrees.some((tree) => tree.exists)) return { state: 'ok', panes: [] };
  const result = await exec('tmux', ['list-panes', '-a', '-F', format], {
    cwd: os.tmpdir(),
    timeoutMs: 2500,
    maxBuffer: 512 * 1024,
    env: { ...process.env, PATH: [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'].filter(Boolean).join(path.delimiter) },
  });
  if (result.code !== 0) {
    const reason = /ENOENT|not found/i.test(result.stderr) ? 'tmux was not found on this Mac.'
      : /no server running|error connecting|failed to connect/i.test(result.stderr) ? 'No reachable local tmux server is running.'
      : 'Could not read pane locations from the local tmux server.';
    return { state: 'unavailable', panes: [], reason };
  }
  const panes = projectTmuxPanes(result.stdout, project);
  return { state: 'ok', panes, ...(panes.length === MAX_PANES ? { reason: `Showing the first ${MAX_PANES} matching panes.` } : {}) };
}
