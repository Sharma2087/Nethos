// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

export type DiagramKind = 'mermaid' | 'svg';

export function diagramSupported(kind: DiagramKind, source: string) {
  if (source.length > 20_000 || source.split('\n').length > 300 || !source.trim() || /^\[…\]$/m.test(source)) return false;
  if (kind === 'svg') return /^\s*<svg[\s>]/i.test(source) && /<\/svg>\s*$/i.test(source);
  // Input can choose a diagram family, not renderer settings or external integrations.
  return !/^\s*(?:%%\{|---\s*$)/m.test(source);
}
