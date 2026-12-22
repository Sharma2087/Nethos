// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { STATUS_LIMITS } from '../../src/core/status';
import type { ThreadDetail } from './api';
import { since } from './format';
import type { OutgoingReply } from './threadMessaging';

// Accept a complete Codex notification only. Text inside the message still
// goes through the same Markdown renderer as every other assistant reply.
const notification = /^<heartbeat>\s*<automation_id>\s*[\w.:-]{1,128}\s*<\/automation_id>\s*<decision>\s*NOTIFY\s*<\/decision>\s*<message>([\s\S]*)<\/message>\s*<\/heartbeat>$/;

export function codexDisplay(text: string): string {
  const body = notification.exec(text.trim())?.[1];
  if (!body?.trim() || /<\/?(?:message|heartbeat)>/.test(body)) return text;
  // Trim the wrapper's line breaks without stripping Markdown indentation.
  return body.replace(/^\r?\n|\r?\n$/g, '');
}

/** Codex writes Markdown hard breaks into otherwise plain user text. Decode
 * them only for display, after receipt and transcript matching. */
export function promptDisplay(tool: string | undefined, text = ''): string {
  if (tool !== 'codex' || !/\\[ \t]*\r?\n/.test(text)) return text;
  const lines = text.split('\n');
  const shown: string[] = [];
  let fence = '';
  for (const [i, line] of lines.entries()) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = '';
    }
    const end = !mark && !fence && i < lines.length - 1 && !/^(?: {4}|\t)/.test(line)
      ? /\\[ \t]*(\r?)$/.exec(line) : null;
    if (!end) {
      shown.push(line);
      continue;
    }
    const prefix = line.slice(0, end.index);
    if (!prefix.trim()) {
      // Consecutive separator lines represent a single paragraph gap.
      if (shown.at(-1)?.trim() && lines[i + 1].trim()) shown.push(end[1]);
      continue;
    }
    // Keep command continuations, Windows paths and escaped backslashes literal.
    const literal = /\s$|\\\S*$|(?:^|\s)(?:[a-z]:|\.{1,2})$/i.test(prefix) ||
      /(?:^|\s)(?:[a-z]:\\|\\\\)[^<>:"|?*]*[\w -]$/i.test(prefix);
    shown.push(literal ? line : prefix + end[1]);
  }
  return shown.join('\n');
}

export type ReaderActivity = {id:string; label:string; kind:string; at?:number; item?:string; previousAskAt?:number};

const tasks = {
  command: 'Running a command', editing: 'Applying changes', search: 'Searching the web',
  tool: 'Using a tool', reply: 'Working',
};

/** The thread may already be busy when a follow-up enters the queue. Keep
 * its activity separate from evidence that this particular message arrived. */
export function codexFeedback(d: ThreadDetail, now: number, pending?: OutgoingReply, disconnected = false) {
  if (d.session.tool !== 'codex' || d.phase === 'approval' || d.session.waiting) return;
  const progress = d.codexProgress;
  const waiting = !!pending && pending.kind !== 'uncertain';
  const pickup = waiting && (now - pending.started >= 90_000 ? 'Still waiting for pickup' : 'Waiting for Codex');
  const row = (kind:string, label:string, detail:string, inline?:string) =>
    ({kind, label, detail, inline, pickup, at:waiting ? pending.started : progress?.at});
  if (disconnected || d.codexUnavailable) return row('unknown','Reconnecting','Checking the conversation again.', 'Waiting for a fresh update');
  if (pending?.kind === 'uncertain') return row('unknown','Delivery unconfirmed','Check the conversation before retrying.');
  if (waiting) {
    const earlier = progress?.state === 'working' && now - progress.at < STATUS_LIMITS.recentWriteMs;
    return row('paused', 'Waiting for pickup', 'Watching for your message in the Codex conversation.',
      earlier ? 'Earlier turn in progress' : undefined);
  }
  if (!progress) return;
  if (progress.state === 'interrupted') return row('stopped','Interrupted','Codex recorded an interruption.', 'Turn interrupted');
  if (progress.state === 'failed') return row('stopped','Turn failed','Codex reported a failed turn.', 'Turn failed');
  if (progress.state === 'completed') {
    if (d.phase === 'asked') return d.item ? undefined : row('possible','Possible question','Check the latest reply.');
    return row('finished','Finished turn','Codex recorded the end of this turn.', d.reply ? undefined : 'Turn ended without a reply');
  }
  if (now - progress.at > STATUS_LIMITS.recentWriteMs) {
    return row('unknown','Status unconfirmed','No recent activity in the transcript.', 'Last update ' + since(progress.at,now));
  }
  if (progress.state === 'received') {
    return row('paused','Received','Your message appears in this conversation.', 'Waiting to start');
  }
  return row('running','Working','Codex started this turn.', progress.activity ? tasks[progress.activity] : 'Working');
}
