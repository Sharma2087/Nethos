// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import path from 'node:path';
import type { FolderAccessIssue } from '../core/types';

/** Start the chooser at a reported blocked checkout, without probing it again or widening scope. */
export function suggestedAccessFolder(issues: FolderAccessIssue[] = []): string | undefined {
  const reported = issues.find(issue => path.isAbsolute(issue.path))?.path;
  if (!reported) return;
  const git = reported.indexOf(path.sep + '.git' + path.sep);
  if (git >= 0) return reported.slice(0, git);
  return reported.endsWith(path.sep + '.git') ? path.dirname(reported) : reported;
}

export interface FolderAccessChoice {
  canceled: boolean;
  path?: string;
}

/** Native actions are supplied by the desktop process, never by the request body. */
export interface FolderAccessCallbacks {
  openSettings?: () => Promise<void>;
  chooseFolder?: (suggestedFolder?: string) => Promise<FolderAccessChoice>;
}

interface FolderAccessHost extends FolderAccessCallbacks {
  platform?: NodeJS.Platform;
  suggestedFolder: () => string | undefined;
  refresh: () => Promise<{ projects: number; remaining: number }>;
  closing?: () => boolean;
}

interface Reply {
  status: number;
  body: Record<string, unknown>;
}

/** These routes remain available even when an initial workspace scan cannot read a folder. */
export class FolderAccess {
  private choosing = false;

  constructor(private host: FolderAccessHost) {}

  async route(method: string | undefined, pathname: string, header: unknown, windowToken: string): Promise<Reply | undefined> {
    if (!['/api/folder-access', '/api/folder-access/settings', '/api/folder-access/choose'].includes(pathname)) return;
    // Query tokens and the record token cannot open native settings or a folder dialog.
    if (typeof header !== 'string' || header !== windowToken) return { status: 401, body: { error: 'Open folder access in the Nethos window.' } };
    if (pathname === '/api/folder-access') {
      if (method !== 'GET') return { status: 405, body: { error: 'Use GET to check folder access options.' } };
      return { status: 200, body: {
        platform: this.host.platform ?? process.platform,
        canChooseFolder: !!this.host.chooseFolder,
        canOpenSettings: !!this.host.openSettings,
      } };
    }
    if (method !== 'POST') return { status: 405, body: { error: 'Use POST for folder access actions.' } };
    if (this.host.closing?.()) return { status: 409, body: { error: 'Nethos is closing.' } };
    if (pathname === '/api/folder-access/settings') {
      if (!this.host.openSettings) return { status: 501, body: { error: 'Open System Settings → Privacy & Security → Files & Folders on the Mac running Nethos.' } };
      try {
        await this.host.openSettings();
        return { status: 200, body: { ok: true } };
      } catch {
        return { status: 500, body: { error: 'Couldn’t open System Settings. Open Privacy & Security → Files & Folders manually.' } };
      }
    }
    if (!this.host.chooseFolder) return { status: 501, body: { error: 'Choose a folder in the Nethos desktop app, or review folder access on the Mac running Nethos.' } };
    if (this.choosing) return { status: 409, body: { error: 'A folder dialog is already open. Finish that selection first.' } };
    this.choosing = true;
    try {
      const suggestion = this.host.suggestedFolder();
      const selected = await this.host.chooseFolder(suggestion && path.isAbsolute(suggestion) ? suggestion : undefined);
      if (selected.canceled) return { status: 200, body: { ok: true, canceled: true } };
      if (!selected.path || !path.isAbsolute(selected.path)) return { status: 500, body: { error: 'The folder selection did not return a local folder. Try again.' } };
      if (this.host.closing?.()) return { status: 409, body: { error: 'Nethos is closing.' } };
      // Selecting a folder does not prove that every blocked location is now readable.
      // Rescan without changing project mappings or interpreting unreadable paths as missing.
      try {
        const refreshed = await this.host.refresh();
        return { status: 200, body: { ok: true, canceled: false, path: selected.path, ...refreshed } };
      } catch {
        return { status: 500, body: { error: 'The folder was selected, but the workspace could not be refreshed. Try again.' } };
      }
    } catch {
      return { status: 500, body: { error: 'Couldn’t open the folder dialog. Review folder access in System Settings and try again.' } };
    } finally {
      this.choosing = false;
    }
  }
}
