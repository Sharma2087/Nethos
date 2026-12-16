// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/**
 * Ticket ledgers: Markdown files in the repo that list a feature's tickets in a
 * table (ID, title, story points, dependencies, status). This is how the
 * repo's "JIRAs" are planned and tracked, so it's what the planner reads.
 */

export type TicketStatus = 'todo' | 'active' | 'review' | 'blocked' | 'done' | 'dropped';

export interface Ticket {
  id: string;
  /** A local shorthand such as “Jira 1” may restart in a different document. */
  localNumber?: boolean;
  title: string;
  sp?: number;
  depends: string[];
  status: TicketStatus;
  rawStatus: string;
  /** Commit the ledger records for the ticket, when it has one. */
  commit?: string;
  phase?: string;
}

/** A review finding or deferral kept in the ledger beside the tickets (a table with Finding or Severity columns). */
export interface FollowUp {
  id: string;
  status: TicketStatus;
  /** P1, P2…, as the ledger writes it. */
  severity?: string;
}

export interface LedgerDoc {
  path: string;
  /** Relative Markdown references. The tracker resolves them against the actual file's tree. */
  reading?: string[];
  title: string;
  /** Ticket prefix, e.g. SHIP for SHIP-1..SHIP-8. */
  key: string;
  /** Branch the doc says the work happens on. */
  branchHint?: string;
  tickets: Ticket[];
  followUps: FollowUp[];
  /** "Recommended order: …", as ticket ids. */
  recommended?: string[];
  resume?: { active?: string; next?: string; blockers?: string };
  /** False when the doc records no status at all, so "todo" only means "not marked". */
  hasStatus: boolean;
}

const ID_TOKEN = /[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?:\.\d+)?/g;
export const isTicketId = (s: string) => /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?:\.\d+)?$/.test(s) && /\d/.test(s);

/** Every ticket-looking id in a piece of text, in order. */
export function ticketIds(text: string): string[] {
  return (text.match(ID_TOKEN) ?? []).filter(isTicketId);
}

/**
 * Ticket ids in a branch name, where words usually follow the id:
 * feature/AE-12-fix-login gives AE-12-FIX-LOGIN, AE-12-FIX, AE-12 (longest first).
 */
export function branchTicketIds(name: string): string[] {
  const out: string[] = [];
  for (const tok of name.toUpperCase().match(ID_TOKEN) ?? []) {
    const parts = tok.split('-');
    for (let n = parts.length; n >= 2; n--) {
      const id = parts.slice(0, n).join('-');
      if (isTicketId(id)) out.push(id);
    }
  }
  return out;
}

const DROPPED = /\bDROPPED\b|\bCUT\b|\bSUPERSEDED\b|\bRETIRED\b|\bREPLACED\b|\bMOVED\b|\bWON'?T\b|\bDEFERRED\b|\bOBSOLETE\b/;
const BLOCKED = /\bBLOCKED\b|⏸|\bON HOLD\b|\bPAUSED\b/;

const STATUS_RULES: [RegExp, TicketStatus][] = [
  [/\bDONE\b|✅|\bCOMPLETE|\bMERGED\b|\bLANDED\b|\bSHIPPED\b|\bCLOSED\b|\bACCEPTED\b|\bIMPLEMENTED\b/, 'done'],
  [DROPPED, 'dropped'],
  [BLOCKED, 'blocked'],
  [/\bNOT STARTED\b|\bTODO\b|\bOPEN\b|\bPLANNED\b/, 'todo'],
  [/\bREVIEW\b/, 'review'],
  [/\bIN[ -]PROGRESS\b|\bCLAIMED\b|\bACTIVE\b|\bWIP\b|\bSTARTED\b|\bPART/, 'active'],
];

export function normStatus(raw: string): TicketStatus {
  const s = raw.toUpperCase().trim();
  // "NOT DONE — earlier waves landed…" is not done, whatever else the note mentions.
  if (/^NOT (YET )?(DONE|COMPLETE|MERGED|LANDED|SHIPPED|CLOSED)\b/.test(s)) return BLOCKED.test(s) || /\bWAIT/.test(s) ? 'blocked' : 'todo';
  // Nor is "SUPERSEDED by X — CLOSED": the ticket was replaced, and X carries the work.
  if (DROPPED.exec(s)?.index === 0) return 'dropped';
  for (const [re, st] of STATUS_RULES) if (re.test(s)) return st;
  return 'todo';
}

/** How far along a status is; used to pick the most advanced copy of a ticket. */
export const STATUS_RANK: Record<TicketStatus, number> = { todo: 0, blocked: 1, active: 2, review: 3, dropped: 4, done: 5 };

const clean = (cell: string) =>
  cell
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/<[^>]+>/g, ' ')
    .trim();

// Recognize the numbered Jira shorthand only inside a ledger, never in arbitrary prose or branches.
const ledgerText = (text: string) => text.replace(/\bjira(?:\s+|\s*#\s*)(\d+)\b/gi, 'JIRA-$1');

const COLS: Record<string, RegExp> = {
  id: /^(id|ticket|jira|jira id|issue key|key)$/,
  title: /^(title|task|summary|name)$/,
  description: /^description$/,
  sp: /^(sp|points|story ?points|story pts)$/,
  depends: /^(depends( on)?|dependencies|deps|blocked by)$/,
  status: /^status$/,
  commit: /^(commit|commits)$/,
  phase: /^(phase|stage)$/,
  skip: /^(finding|severity|sev|question|decision|reviewer)$/,
  severity: /^(severity|sev|priority)$/,
  finding: /^(finding|severity|sev)$/,
};

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export function parseLedger(text: string, path: string): LedgerDoc | undefined {
  const lines = text.split('\n');
  const tickets = new Map<string, Ticket>();
  const followUps = new Map<string, FollowUp>();
  for (let i = 0; i < lines.length - 2; i++) {
    if (!lines[i].trimStart().startsWith('|') || !/^\s*\|?\s*:?-{3,}/.test(lines[i + 1])) continue;
    const head = splitRow(lines[i]).map((h) => clean(h).toLowerCase());
    const col = (k: string) => head.findIndex((h) => COLS[k].test(h));
    const c = { id: col('id'), title: col('title'), description: col('description'), sp: col('sp'), depends: col('depends'), status: col('status'), commit: col('commit'), phase: col('phase') };
    if (c.id >= 0 && c.status >= 0 && col('finding') >= 0) {
      const sev = col('severity');
      for (let j = i + 2; j < lines.length && lines[j].trimStart().startsWith('|'); j++) {
        const cells = splitRow(lines[j]);
        const id = ticketIds(clean(cells[c.id] ?? ''))[0];
        if (!id || followUps.has(id)) continue;
        const severity = sev >= 0 ? clean(cells[sev] ?? '').match(/^P\d|^\w+/i)?.[0].toUpperCase() : undefined;
        followUps.set(id, { id, status: normStatus(clean(cells[c.status] ?? '')), severity });
      }
      continue;
    }
    if (c.id < 0 || head.some((h) => COLS.skip.test(h))) continue;
    if (c.title < 0 && c.description < 0) continue;
    if (c.status < 0 && c.sp < 0 && c.depends < 0) continue;
    for (let j = i + 2; j < lines.length && lines[j].trimStart().startsWith('|'); j++) {
      const cells = splitRow(lines[j]);
      const rawId = cells[c.id] ?? '';
      const id = ticketIds(ledgerText(clean(rawId)))[0];
      if (!id || tickets.has(id)) continue;
      const struck = /~~/.test(rawId);
      const rawStatus = c.status >= 0 ? clean(cells[c.status] ?? '') : '';
      const commit = c.commit >= 0 ? clean(cells[c.commit] ?? '').match(/\b[0-9a-f]{7,40}\b/)?.[0] : undefined;
      const status: TicketStatus = struck ? 'dropped' : c.status >= 0 ? normStatus(rawStatus) : commit ? 'done' : 'todo';
      const dep = c.depends >= 0 ? clean(cells[c.depends] ?? '') : '';
      const sp = c.sp >= 0 ? parseFloat(clean(cells[c.sp] ?? '')) : NaN;
      tickets.set(id, {
        id,
        ...(ledgerText(clean(rawId)) !== clean(rawId) && /^JIRA-\d+$/.test(id) ? {localNumber: true} : {}),
        title: clean(cells[c.title >= 0 ? c.title : c.description] ?? '').replace(/~~/g, ''),
        sp: Number.isFinite(sp) ? sp : undefined,
        depends: ticketIds(ledgerText(dep)).filter((d) => d !== id),
        status,
        rawStatus,
        commit,
        phase: c.phase >= 0 ? clean(cells[c.phase] ?? '') || undefined : undefined,
      });
    }
  }
  let hasStatus = [...tickets.values()].some((t) => t.rawStatus || t.commit);
  if (!tickets.size) hasStatus = parseHeadings(lines, tickets);
  if (!tickets.size) return;

  const h1 = lines.find((l) => /^#\s/.test(l)) ?? '';
  const prefixes = new Map<string, number>();
  for (const id of tickets.keys()) prefixes.set(id.split('-')[0], (prefixes.get(id.split('-')[0]) ?? 0) + 1);
  const common = [...prefixes].sort((a, b) => b[1] - a[1])[0][0];
  const key = h1.match(/\(([A-Z][A-Z0-9-]*)\)\s*$/)?.[1] ?? common;
  const title =
    h1
      .replace(/^#\s+/, '')
      .replace(/\([^)]*\)\s*$/, '')
      .split(/\s+[—–-]\s+|:\s/)[0]
      .replace(/\bJIRA\b.*$/i, '')
      .trim() || key;

  const doc: LedgerDoc = { path, title, key, tickets: [...tickets.values()], followUps: [...followUps.values()], hasStatus };
  const references = [...text.matchAll(/\[([^\]]*)\]\(([^()\n]+?\.md)(?:#[^)]*)?\)/gi)]
    .filter(([_, label, file]) => /design|spec|rfc|architecture|contract|plan/i.test(label + ' ' + file))
    .map(([, , file]) => file.trim()).slice(0, 16);
  if (references.length) doc.reading = references;
  doc.branchHint = text.match(/\*\*Branch[^*]*\*\*[^`\n]*`([^`]+)`/)?.[1];
  const rec = text.match(/Recommended order:\s*([^\n]+(?:\n\s+[^\n-][^\n]*)*)/);
  if (rec) doc.recommended = ticketIds(ledgerText(rec[1])).filter((id) => tickets.has(id));
  const resume = /(?:^|\n)##[ \t]+Resume Pointer\b[^\n]*\n([\s\S]*?)(?=\n#{1,2}[ \t]|$)/i.exec(text);
  if (resume) {
    const line = (label: string) => {
      const value = resume[1].match(new RegExp('^[ \\t]*[-*][ \\t]+(?:\\*\\*)?' + label + '\\b[^:\\n]*:[ \\t]*(.+)$','mi'))?.[1];
      if (!value) return;
      const note = clean(value).replace(/\s+/g,' ');
      return note.length > 360 ? note.slice(0,359).trimEnd() + '…' : note;
    };
    doc.resume = { active: line('Active'), next: line('Next'), blockers: line('Blockers') };
  }
  return doc;
}

/** The first clause of a status note: "DONE @ `abc` — 48 tests" gives "DONE", "Phase 1: Implemented (6 of 6)" gives "Phase 1: Implemented". */
const leadClause = (s: string) => s.split(/[.;(]|\s[—–]\s|\s-\s/)[0];

/** A status written as prose: judged by its first clause, else its first sentence. */
export function noteStatus(raw: string): TicketStatus {
  const text = clean(raw).replace(/\s+/g, ' ');
  const lead = leadClause(text);
  const s = normStatus(lead);
  return s !== 'todo' || /\b(TODO|NOT STARTED|OPEN|PLANNED)\b/i.test(lead) ? s : normStatus(text.slice(0, 160));
}

/** A status at the end of a ticket heading: "(shipped)", "✅ DONE", "⏸ BLOCKED". */
const HEADING_STATUS = /\s+(\([^)]*\)|(?:✅|✔️?|☑️?|⏸️?|🚧)(?:\s*[A-Z][A-Z -]*)?|\b(?:DONE|COMPLETE|COMPLETED|SHIPPED|MERGED|LANDED|BLOCKED|DEFERRED|IN PROGRESS|WIP)\b)\s*$/;

/**
 * A status line: "**Status**: done", "**Status:** **DONE** — …", "**Status (2026-03-21)**: Completed",
 * "**Implementation Status**: [x] Done at commit `abc`", or a note that names its ticket, "> **AENR-101 status (branch x)**: DONE @ `abc`".
 */
const STATUS_LINE = /^\s*(?:[>*-]\s*)*\*\*\s*(?:([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?:\.\d+)?)\s+)?(?:(?:implementation|delivery|ticket|current|overall)\s+)?status\b[^*]*?\*\*\s*:?\s*(.+)$/i;
const STATUS_LINE_INNER = /\*\*status:\*\*\s*(.+)$/i;

/**
 * Older ledgers give each ticket a heading ("### GDPR-001: Schema …") with its status in one of
 * several places, most explicit first: the end of the heading ("✅ DONE", "(shipped)"), a status
 * line or note under it, a status line for the whole phase the ticket sits in, and last, its
 * acceptance-criteria checkboxes (all ticked is done, some ticked is in progress).
 * Returns whether any ticket recorded a status.
 */
function parseHeadings(lines: string[], tickets: Map<string, Ticket>): boolean {
  let any = false;
  let cur: Ticket | undefined;
  let level = 0;
  /** The `##` section a ticket sits in, and status lines written for a whole section. */
  let section = 0;
  const sectionOf = new Map<Ticket, number>();
  const sectionStatus = new Map<number, string>();
  const boxes = new Map<Ticket, { ticked: number; open: number }>();
  const field = (line: string, label: RegExp) => {
    const m = line.match(new RegExp(`\\*\\*${label.source}\\*\\*\\s*:?\\s*([^*\\n]+)`, 'i')) ?? line.match(new RegExp(`\\*\\*${label.source}:\\*\\*\\s*([^*\\n]+)`, 'i'));
    return m?.[1].replace(/[·|]\s*$/, '').trim();
  };
  const setStatus = (t: Ticket, raw: string, status = noteStatus(raw)) => {
    t.rawStatus = clean(leadClause(clean(raw))).slice(0, 80) || clean(raw).slice(0, 80);
    t.status = status;
    any = true;
  };
  let fence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const h = line.match(/^(#{2,4})\s+(.*)$/);
    if (h) {
      // A ticket heading starts with its id ("### AENR-502: …", "## 4. `GL-018` — …"); one that only
      // mentions ids ("### Coordination with GL-011") is not that ticket.
      const heading = ledgerText(h[2]);
      const lead = heading.match(/^[^A-Za-z]{0,8}(?:(?:ticket|story|task)\s+)?([A-Za-z][\w.-]*)/i)?.[1] ?? '';
      const id = ticketIds(lead)[0];
      if (id && !tickets.has(id)) {
        level = h[1].length;
        let after = clean(heading.slice(heading.indexOf(id) + id.length)).replace(/^[\s:·—–-]+/, '');
        cur = { id, title: after, depends: [], status: 'todo', rawStatus: '' };
        if (heading !== h[2] && /^JIRA-\d+$/.test(id)) cur.localNumber = true;
        const tail = after.match(HEADING_STATUS);
        if (tail && normStatus(tail[1].replace(/^\(|\)$/g, '')) !== 'todo') {
          setStatus(cur, tail[1].replace(/^\(|\)$/g, ''), normStatus(tail[1].replace(/^\(|\)$/g, '')));
          after = after.slice(0, tail.index).trim();
        } else after = after.replace(/\([^)]*\)\s*$/, '').trim();
        cur.title = after;
        tickets.set(id, cur);
        sectionOf.set(cur, section);
        continue;
      }
      if (h[1].length === 2) section++;
      if (h[1].length <= level) cur = undefined;
      continue;
    }
    const note = line.match(STATUS_LINE) ?? line.match(STATUS_LINE_INNER)
      ?? (cur ? line.match(/^\s*(?:[-*]\s+)?status\s*:\s*(\S.*)$/i) : null);
    // A note that names its ticket speaks for that ticket wherever it sits.
    const named = note && note.length > 2 && note[1] ? tickets.get(note[1].toUpperCase()) : undefined;
    const value = note ? (note.length > 2 ? note[2] : note[1]) : undefined;
    if (!cur && !named) {
      // A status line between tickets speaks for its whole section ("> **Status**: Phase 1: Implemented").
      // Before the first section it is the document's own status ("Accepted"), not its tickets'.
      if (value && section > 0 && !value.trim().startsWith('|') && !sectionStatus.has(section)) sectionStatus.set(section, value);
      continue;
    }
    if (value) {
      const t = (named ?? cur)!;
      if (!t.rawStatus) setStatus(t, value);
    }
    if (!cur) continue;
    const box = line.match(/^\s*[-*+]\s+\[([ xX])\]/);
    if (box) {
      const b = boxes.get(cur) ?? { ticked: 0, open: 0 };
      if (box[1] === ' ') b.open++;
      else b.ticked++;
      boxes.set(cur, b);
    }
    const sp = field(line, /(?:story points|points|sp)/) ?? line.match(/^\s*(?:[-*]\s+)?(?:story points|points|sp)\s*:\s*(\d+(?:\.\d+)?)\s*$/i)?.[1];
    if (sp && cur.sp === undefined && Number.isFinite(parseFloat(sp))) cur.sp = parseFloat(sp);
    const dep = field(line, /(?:depends on|dependencies|deps|blocked by)/);
    if (dep && !cur.depends.length) cur.depends = ticketIds(ledgerText(dep)).filter((d) => d !== cur!.id);
  }
  for (const t of tickets.values()) {
    if (t.rawStatus) continue;
    const phase = sectionStatus.get(sectionOf.get(t) ?? -1);
    if (phase && noteStatus(phase) !== 'todo') {
      setStatus(t, phase);
      t.rawStatus = `phase: ${t.rawStatus}`;
      continue;
    }
    const b = boxes.get(t);
    if (!b?.ticked) continue;
    const n = b.ticked + b.open;
    t.status = b.open ? 'active' : 'done';
    t.rawStatus = `${b.ticked} of ${n} criteria ticked`;
    any = true;
  }
  return any;
}
