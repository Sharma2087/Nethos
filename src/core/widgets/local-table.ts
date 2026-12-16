// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

/** A disconnected data source. Save the reviewed cells, never a file path. */
export interface LocalTable {
  columns: string[];
  rows: Record<string, string | number>[];
}

export const LOCAL_TABLE_BYTES = 64 * 1024;
const MAX_ROWS = 500;
const MAX_COLUMNS = 16;
const bytes = (s: string) => new TextEncoder().encode(s).length;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export function numericColumns(table: LocalTable): string[] {
  return table.columns.filter(name => table.rows.every(row => typeof row[name] === 'number'));
}

function headers(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_COLUMNS ||
      !raw.every(name => typeof name === 'string' && /^[A-Za-z][\w-]{0,63}$/.test(name) &&
        !Object.hasOwn(Object.prototype, name) && name !== 'prototype'))
    throw Error('Use 2–16 column names starting with a letter. Use letters, digits, spaces, dashes or underscores.');
  if (new Set(raw).size !== raw.length) throw Error('Give each column a distinct name.');
  return raw;
}

/** Run again on the host before preview or save. No invisible fields or navigation metadata. */
export function validateLocalTable(raw: unknown): LocalTable {
  if (!record(raw) || Object.keys(raw).some(k => k !== 'rows' && k !== 'columns') ||
      !Array.isArray(raw.rows) || !raw.rows.length || raw.rows.length > MAX_ROWS)
    throw Error('Choose a table with 1–500 data rows.');
  const columns = headers(raw.columns);
  const rows = raw.rows.map((row, i) => {
    if (!record(row) || Object.keys(row).length !== columns.length || !columns.every(k => Object.hasOwn(row, k)))
      throw Error('Data row ' + (i + 1) + ' must use the same columns as the first row.');
    return Object.fromEntries(columns.map(name => {
      const cell = row[name];
      if (typeof cell === 'number' ? !Number.isFinite(cell) || Math.abs(cell) > Number.MAX_SAFE_INTEGER :
        typeof cell !== 'string' || cell.length > 512 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(cell))
        throw Error('Data row ' + (i + 1) + ' needs plain text up to 512 characters or a finite number in ' + name + '.');
      return [name, cell as number | string];
    }));
  });
  const table = {columns, rows};
  // CSV keys repeat for each object. Bound the stored representation independently of the file.
  if (bytes(JSON.stringify(table)) > LOCAL_TABLE_BYTES * 2)
    throw Error('The expanded table exceeds 128 KiB. Use fewer rows or shorter column names.');
  if (!numericColumns(table).length) throw Error('Include a column with a number in every row.');
  return table;
}

/** Quoted CSV fields support literal commas, doubled quotes and line breaks. */
function csv(text: string): string[][] {
  const lines: string[][] = [];
  let line: string[] = [], field = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (ch === undefined) throw Error('Close the quoted CSV field.');
      else field += ch;
    } else if (ch === ',' || ch === '\r' || ch === '\n' || ch === undefined) {
      if (ch !== ',' && !line.length && !field && !closed) continue;
      line.push(field);
      if (line.length > MAX_COLUMNS) throw Error('Choose up to 16 columns.');
      field = ''; closed = false;
      if (ch !== ',') {
        lines.push(line);
        if (lines.length > MAX_ROWS + 1) throw Error('Choose up to 500 data rows.');
        line = [];
      }
    } else if (closed || ch === '"' && field.length) {
      throw Error('Check the quotes in your CSV.');
    } else if (ch === '"') quoted = true;
    else field += ch;
  }
  return lines;
}

/** Parse only user-selected bytes. Preserve IDs such as 007 and labels in mixed columns. */
export function parseLocalTable(text: string): LocalTable {
  if (bytes(text) > LOCAL_TABLE_BYTES) throw Error('Choose a CSV or JSON file up to 64 KiB.');
  const input = text.replace(/^\uFEFF/, '');
  let names: string[], cells: unknown[][];
  if (/^\s*[\[{]/.test(input)) {
    let raw: unknown;
    try { raw = JSON.parse(input); } catch { throw Error('Check your JSON and choose a list of objects.'); }
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX_ROWS || !raw.every(record))
      throw Error('Choose a JSON array of 1–500 objects.');
    names = Object.keys(raw[0]);
    cells = raw.map((row, i) => {
      if (Object.keys(row).length !== names.length || !names.every(name => Object.hasOwn(row, name)))
        throw Error('Data row ' + (i + 1) + ' must use the same columns as the first row.');
      return names.map(key => row[key]);
    });
  } else {
    [names = [], ...cells] = csv(input);
  }
  const columns = headers(names.map(name => name.trim().replace(/\s+/g, '_')));
  const decimal = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?$/;
  const numeric = columns.map((_, i) => cells.every(row => {
    const cell = row[i];
    return typeof cell === 'number' || typeof cell === 'string' && decimal.test(cell.trim());
  }));
  const rows = cells.map((row, i) => {
    if (row.length !== columns.length) throw Error('Check the number of fields in data row ' + (i + 1) + '.');
    return Object.fromEntries(columns.map((key, j) => [key, numeric[j] ? Number(row[j]) : row[j]]));
  });
  return validateLocalTable({columns, rows});
}
