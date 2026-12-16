// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

export interface JiraWatch {
  project: string;
  thread: string;
  nonce: string;
  key: string;
  binding: string;
  head: string;
  issue: string;
  actor: string;
  baseline: string[];
}

export interface PendingUpdate {
  message: string;
  at: number;
  uncertain?: boolean;
  facts: string[];
  stages: string[];
  transition?: string;
}

export interface JiraHistory {
  posted: string[];
  stages: string[];
  receipt?: string;
  pending?: PendingUpdate;
  withheld?: string[];
  withheldTransition?: string;
}

function read<T>(file: string): T | undefined {
  if (!existsSync(file)) return;
  try { return JSON.parse(readFileSync(file,'utf8')) as T; }
  catch { throw Error('Could not read the local Jira update record. Check Jira before continuing.'); }
}

function save(file: string, data: unknown) {
  mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(data), {mode:0o600, flush:true});
  renameSync(temp, file);
}

/** Consent belongs to one conversation. Delivery history is shared by
 * every conversation pointing at the same immutable issue on this site. */
export class JiraProgressStore {
  constructor(private readonly root: string) {}
  private location(project: string, thread: string) {
    return path.join(this.root,'watches', digest(project, thread) + '.json');
  }
  watch(project: string, thread: string) {
    return read<JiraWatch>(this.location(project,thread));
  }
  *watches() {
    const dir = path.join(this.root,'watches');
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      try {
        const watch = read<JiraWatch>(path.join(dir,name));
        if (watch && name === digest(watch.project,watch.thread) + '.json') yield watch;
      } catch { /* An unreadable consent record never authorizes a write. */ }
    }
  }
  enable(watch: JiraWatch) {
    save(this.location(watch.project,watch.thread), watch);
  }
  disable(project: string, thread: string) {
    const file = this.location(project,thread);
    if (existsSync(file)) unlinkSync(file);
  }
  private file(issue: string) {
    if (!/^[a-f0-9]{64}$/.test(issue)) throw Error('Invalid Jira update record.');
    return path.join(this.root, 'issues', issue + '.json');
  }
  history(issue: string): JiraHistory {
    return read<JiraHistory>(this.file(issue)) ?? {posted:[], stages:[]};
  }
  /** Reserve before dispatch. After a crash the next process cannot tell
   * whether Jira received the POST, so it must leave the reservation intact. */
  replace(issue: string, expected: JiraHistory, next: JiraHistory) {
    const file = this.file(issue);
    mkdirSync(path.dirname(file), {recursive:true,mode:0o700});
    const lock = file + '.lock';
    try { writeFileSync(lock,'',{flag:'wx',mode:0o600}); }
    catch { throw Error('Jira updates are locked for this issue. Check Jira before continuing.'); }
    try {
      const current = this.history(issue);
      if (digest(expected) !== digest(current)) throw Error('Jira activity changed. Check the issue again.');
      save(file, next);
    } finally { unlinkSync(lock); }
  }
  reserve(issue: string, expected: JiraHistory, pending: PendingUpdate) {
    if (expected.pending) throw Error('Check the previous update in Jira first.');
    const held = {...expected,pending};
    this.replace(issue,expected,held);
    return (history: JiraHistory) => this.replace(issue,held,history);
  }
}
