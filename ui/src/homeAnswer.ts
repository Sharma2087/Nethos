// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { HomeThreadSource } from '../../src/core/agent/home-answer';

/** Only the optional, top-level context section is folded. Keep code samples intact. */
export function homeAnswerSections(text: string): { answer: string; context?: string } {
  let fence = '';
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = '';
    } else if (!fence && /^## More project context\s*$/i.test(line) && index > 0) {
      return { answer: lines.slice(0, index).join('\n').trimEnd(), context: lines.slice(index + 1).join('\n').trim() };
    }
  }
  return { answer: text };
}


/** Some providers quote a source instead of emitting a link. Only a complete, uniquely
 * quoted title in this turn's read scope can recover that in-app action. */
export function quotedThreads(text: string, sources: HomeThreadSource[] = []): HomeThreadSource[] {
  return sources.filter(s => {
    if (!s.title || text.includes('(#' + s.ref + ')') || sources.some(other => other.ref !== s.ref && other.title === s.title)) return false;
    return [['“','”'],['"','"'],['**','**'],['`','`']].some(([left,right]) => text.includes(left + s.title + right));
  });
}
