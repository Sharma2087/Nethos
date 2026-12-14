// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Shared by the check-in reader and the editor's pre-save warning.
export const receipt = '> Reviewed evidence · ';

export function receiptSet(lines: string[]) {
  return new Set(lines.filter(line => line.startsWith(receipt)).map(line => line.slice(receipt.length)));
}

export function removalWarning(text: string, reviewed?: {evidence: string}[]): string {
  if (!reviewed?.length) return '';
  const retained = receiptSet(text.split(/\r?\n/));
  const count = reviewed.filter(f => !retained.has(f.evidence)).length;
  if (!count) return '';
  return 'Saving removes ' + count + ' reviewed observation' + (count === 1 ? '' : 's') + ' from project notes and future check-ins.';
}
