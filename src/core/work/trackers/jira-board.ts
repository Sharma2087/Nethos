// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** REST and the Atlassian connector expose the same two paged board reads. */
export type JiraBoardRead = (
  name: 'listJiraBoards' | 'listJiraBoardSprints',
  inputs: Record<string, unknown>,
) => Promise<unknown>;

const validId = (id: unknown) => (typeof id === 'string' || typeof id === 'number') &&
  /^[1-9]\d{0,15}$/.test(String(id)) && Number.isSafeInteger(Number(id));

export function jiraBoardId(raw: unknown, projects: string[], periods: unknown): string {
  if (raw === undefined || raw === '') return '';
  if (typeof raw !== 'string' || !validId(raw)) throw new Error('Choose a Jira board from the list.');
  if (!projects[0] || new Set(projects).size !== 1 || periods !== 'current') {
    throw new Error('To follow a board, select one Jira project and follow active sprints.');
  }
  return raw;
}

type Row = Record<string, unknown>;
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);

// A partial board read must never turn into an empty or project-wide sprint.
async function pages(read: JiraBoardRead, name: Parameters<JiraBoardRead>[0], params: Row) {
  const results = new Map<string, Row>();
  const incomplete = new Error('Jira returned an incomplete board or sprint list. Refresh to check it again.');
  let total: number | undefined;
  for (let i = 0; i < 10; i++) {
    const startAt = results.size;
    const page = await read(name, { ...params, startAt, maxResults: 50 });
    if (!object(page) || page.error || page.errors || page.ok === false ||
        !Array.isArray(page.values) || page.values.length > 50 ||
        (page.startAt !== undefined && page.startAt !== startAt) ||
        (page.isLast !== undefined && typeof page.isLast !== 'boolean')) throw incomplete;
    if (page.total !== undefined) {
      if (typeof page.total !== 'number' || !Number.isSafeInteger(page.total) ||
          (total !== undefined && total !== page.total)) throw incomplete;
      total = page.total;
    }
    for (const item of page.values) {
      if (!object(item) || !validId(item.id) || results.has(String(item.id))) throw incomplete;
      results.set(String(item.id), item);
    }
    if (total !== undefined && (results.size > total ||
        (page.isLast !== undefined && page.isLast !== (results.size === total)))) throw incomplete;
    if (page.isLast === true || total === results.size) return results;
    if (results.size === startAt || (page.isLast === undefined && total === undefined)) throw incomplete;
  }
  throw incomplete;
}

export async function jiraBoards(read: JiraBoardRead, projectKey: string) {
  if (!/^[A-Z][A-Z0-9_]{0,19}$/.test(projectKey)) throw new Error('Choose a Jira project.');
  const boards = await pages(read, 'listJiraBoards', { projectKeyOrId: projectKey });
  return [...boards].filter(([, board]) => String(board.type).toLowerCase() !== 'kanban').map(([id, board]) => ({
    id, label: typeof board.name === 'string' && board.name.trim() ? board.name.trim().slice(0, 180) : 'Board ' + id,
  }));
}

export async function activeBoardSprints(read: JiraBoardRead, boardId: string): Promise<string[]> {
  if (!validId(boardId)) throw new Error('Choose a Jira board from the list.');
  const sprints = await pages(read, 'listJiraBoardSprints', { boardId: Number(boardId), state: 'active' });
  for (const sprint of sprints.values()) {
    if (String(sprint.state).toLowerCase() !== 'active') {
      throw new Error('Jira did not confirm which sprints are active. Refresh the board.');
    }
  }
  return [...sprints.keys()].sort((a, b) => Number(a) - Number(b));
}
