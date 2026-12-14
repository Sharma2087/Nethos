// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

const CLAUDE_APP: [RegExp, string][] = [
  [/desktop/, 'desktop app'],
  [/vscode|jetbrains|ide/, 'editor extension'],
  [/sdk|print/, 'a script'],
  [/remote|web|cloud/, 'the web'],
  [/^cli$/, 'terminal'],
];

const CODEX_APP: [RegExp, string][] = [
  [/exec/i, 'a script'],
  [/desktop|^codex[-_ ]?app$/i, 'desktop app'],
  [/vscode|ide|jetbrains/i, 'editor extension'],
  [/cli|tui/i, 'terminal'],
];

export function recordedClient(tool: string, value: unknown, desktopRecord?: unknown): string | undefined {
  if (tool === 'claude' && desktopRecord === true) return 'desktop app';
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const names = tool === 'claude' ? CLAUDE_APP : tool === 'codex' ? CODEX_APP : [];
  return names.find(([pattern]) => pattern.test(value))?.[1] ?? value;
}
