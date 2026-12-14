// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../settings';
import { TrackerCreateUnconfirmedError, type TrackerTicketCreateInput, type TrackerTicketReceipt } from './trackers/action-types';

export interface IssueActivity {
  requestId: string;
  provider: 'jira' | 'linear';
  transport?: 'api' | 'mcp';
  featureId?: string;
  title: string;
  destination: string;
  at: number;
  state: 'pending' | 'created' | 'rejected' | 'uncertain';
  issue?: TrackerTicketReceipt;
  checkedAt?: number;
  problem?: string;
}

type Stored = IssueActivity & { fingerprint: string };
const working = new Set<string>();
const projectFolder = (projectId: string) => path.join(DATA_DIR, 'issue-activity', createHash('sha256').update(projectId).digest('hex'));
const isRequestId = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const fileFor = (projectId: string, id: string) => {
  if (!isRequestId(id)) throw new Error('Invalid ticket request ID.');
  return path.join(projectFolder(projectId), `${id.toLowerCase()}.json`);
};

function load(file: string): Stored | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Stored;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
}

function view(file: string, { fingerprint: _, ...row }: Stored): IssueActivity {
  if (row.state !== 'pending' || working.has(file)) return row;
  return {
    ...row,
    state: 'uncertain',
    problem: 'A previous create request was interrupted. Check the destination before creating another ticket.',
  };
}

function replace(file: string, row: Stored) {
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, JSON.stringify(row), { mode: 0o600 });
  renameSync(temp, file);
}

export function issueActivity(projectId: string): IssueActivity[] {
  const folder = projectFolder(projectId);
  let files: string[];
  try {
    files = readdirSync(folder);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return files.filter((file) => file.endsWith('.json') && isRequestId(file.slice(0, -5))).flatMap((file) => {
    const location = path.join(folder, file);
    const row = load(location);
    return row ? [view(location, row)] : [];
  }).sort((a, b) => b.at - a.at).slice(0, 200);
}

/** Reserve the operation on disk before calling the provider. The same request never issues two creates. */
export async function recordIssueCreation(
  projectId: string, requestId: string, provider: IssueActivity['provider'], transport: 'api' | 'mcp',
  input: TrackerTicketCreateInput, featureId: string | undefined, create: () => Promise<TrackerTicketReceipt>,
): Promise<IssueActivity> {
  const file = fileFor(projectId, requestId);
  const fingerprint = createHash('sha256').update(JSON.stringify([
    provider, transport, featureId, input.externalProject, input.externalTeam, input.issueType, input.parent, input.releaseVersion, input.title, input.description,
  ])).digest('hex');
  const row: Stored = {
    requestId, provider, transport, featureId, title: input.title, destination: input.externalProject || input.externalTeam || '',
    at: Date.now(), state: 'pending', fingerprint,
  };
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(file, JSON.stringify(row), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const previous = load(file);
    if (!previous || previous.fingerprint !== fingerprint) throw new Error('This request ID is already reserved for a different ticket draft.');
    return view(file, previous);
  }
  working.add(file);
  try {
    try {
      row.issue = await create();
      row.state = 'created';
      if (row.issue.verified) row.checkedAt = Date.now();
    } catch (error) {
      row.state = error instanceof TrackerCreateUnconfirmedError ? 'uncertain' : 'rejected';
      row.problem = String((error as Error).message ?? 'The tracker did not confirm creation.').slice(0, 400);
    }
    try {
      replace(file, row);
    } catch {
      row.problem = 'The result could not be saved locally. Check the destination before sending again.';
    }
    return view(file, row);
  } finally {
    working.delete(file);
  }
}

export async function verifyIssueActivity(
  projectId: string, requestId: string, verify: (activity: IssueActivity, key: string) => Promise<TrackerTicketReceipt>,
): Promise<IssueActivity> {
  const file = fileFor(projectId, requestId);
  const row = load(file);
  if (!row?.issue) throw new Error('This request has no ticket key to verify.');
  try {
    const observed = await verify(view(file, row), row.issue.key);
    if (observed.provider !== row.provider || observed.id !== row.issue.id) throw new Error('The tracker returned a different issue identity. The existing receipt was kept.');
    row.issue = observed;
    if (row.issue.verified) row.checkedAt = Date.now();
    row.problem = undefined;
  } catch (error) {
    row.problem = String((error as Error).message ?? 'Could not verify the ticket.').slice(0, 400);
  }
  replace(file, row);
  return view(file, row);
}
