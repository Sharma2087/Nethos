// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { freshStatus } from '../status';
import { REQUEST_LIMIT } from '../util';
import { questionText } from '../coord/phase';
import { replyIdentity } from '../coord/deliver';
import type { ThreadView } from '../coord/types';
import type { Snapshot } from '../types';
import { validateLoopTest } from './resources';
import type { RunAction, RunMember, RunRule } from './run-types';

const digest = (...v: unknown[]) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const REVIEW_REPLY_LIMIT = 1800;
export const RECEIPT_PENDING = 'Waiting for the reply to appear in this thread.';
export interface Reading {
  member: RunMember;
  cwd: string;
  head?: string;
  turn: string;
  input: string;
  issue?: string;
  hold?: string;
  contextual?: boolean;
  awaitingReceipt?: boolean;
  requestClosed?: boolean;
  options: string[];
  descriptions?: string[];
  recommended?: number;
  listed?: boolean;
  lastAsk?: string;
  lastAskAt?: number;
  context?: string;
}

// Keep the original label for delivery. Ignore emphasis and badges when
// checking for duplicate choices or a bare approval.
function plainLabel(label:string) {
  return label.normalize('NFKC').replace(/[*_`]/g,'').replace(/\s*\(recommended\)\s*$/i,'').trim().replace(/\s+/g,' ');
}

/** Keep the coordinator's literal question as the delivery key. For a plain
 * numbered menu also bind the choices to the original lines, never to a
 * model's reconstruction of the options. */
function numberedChoices(reply:string) {
  const lines=reply.trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const choices=lines.map(line=>/^(?:\*{2})?(\d{1,2}|[A-Za-z])[.)](?:\*{2})?\s+(.+)$/.exec(line));
  const first=choices.findIndex(Boolean);
  const rows=choices.filter((m):m is RegExpExecArray=>!!m);
  const malformed=lines.some((line,i)=>!choices[i] && /^(?:\*{2})?(?:\d{1,2}|[A-Za-z])[.)]/.test(line));
  if (rows.length<2) return (rows.length || malformed) && reply.includes('?')
    ? {options:[],incomplete:true,recommended:undefined} : undefined;
  const numbers=rows[0][1]==='1';
  const ordered=rows.every((m,i)=>choices[first+i]===m && m[1].toUpperCase()===(numbers ? String(i+1) : String.fromCharCode(65+i)));
  const menuAfter=first>0 && lines[first-1].endsWith('?') && first+rows.length===lines.length;
  const menuBefore=first+rows.length===lines.length-1 && lines.at(-1)!.endsWith('?');
  if (!menuAfter && !menuBefore && !reply.includes('?')) return;
  const options=rows.map(m=>m[2].trim());
  const recommended=options.flatMap((s,i)=>/\(recommended\)\s*\**$/i.test(s) ? [i] : []);
  return {options, recommended:recommended.length===1 ? recommended[0] : undefined,
    incomplete:malformed || !ordered || (!menuAfter && !menuBefore) || recommended.length>1};
}

/** A later commit on the same branch is fine between turns, never during a review. */
export function readings(snap: Snapshot, projectId: string, views: ThreadView[], now: number): Reading[] {
  const project = snap.projects.find(p => p.id === projectId);
  if (!project) return [];
  const sessions = new Map(snap.sessions.filter(s => s.projectId === projectId && !s.closed &&
    s.kind === 'main' && s.tracking !== 'stopped').map(s => [s.id,s]));
  const tracked = new Set(project.sessionIds);
  return views.flatMap(t => {
    const s = sessions.get(t.id);
    if (!s || !tracked.has(t.id) || t.updatedAt !== s.updatedAt || t.tool !== s.tool || t.branch !== s.branch ||
        t.cwd !== (s.worktreePath ?? s.cwd) || !!s.live !== t.live) return [];
    const links = project.branches.filter(b => b.sessionIds.includes(t.id));
    const linked = links.length === 1 && links[0].worktrees.includes(t.cwd) && links[0].name === t.branch ? links[0] : undefined;
    // A provider can remember an old branch after the checkout has moved.
    // Never group that thread with the old branch in the scope picker.
    const checkout = project.worktrees?.find(w=>w.path===t.cwd);
    const branch = linked?.exists && !linked.detached && (!s.reportedBranch || s.reportedBranch===linked.name) &&
      (!checkout || (checkout.exists && !checkout.detached && checkout.branch===linked.name)) ? linked.name : '';
    const head = linked?.head;
    const src = snap.sources.find(x => x.tool === s.tool);
    const status = s.status;
    const question = t.phase === 'asked' ? questionText({ open:false, question:t.question, reply:t.reply }).trim() : undefined;
    const listed=!t.question && question && t.reply && t.reply.length<=REVIEW_REPLY_LIMIT ? numberedChoices(t.reply) : undefined;
    const choices=t.question ?? listed;
    const options=choices?.options ?? [];
    const descriptions=t.question?.descriptions;
    const recommended=choices?.recommended;
    // On resume Codex can replace the database creation time with the rollout's
    // timestamp. Pin the UUID and full rollout path across turns. replyIdentity
    // still checks the exact snapshot (including createdAt) during a review.
    const codexRollout = s.tool==='codex' && s.id==='codex:'+s.nativeId &&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(s.nativeId) &&
      s.transcriptPath?.endsWith('-'+s.nativeId+'.jsonl');
    const identity = digest(s.id, s.nativeId, s.tool, codexRollout ? 'codex-rollout' : s.createdAt, s.transcriptPath, s.cwd, s.worktreePath,
      s.branch, s.reportedBranch, s.parentId, projectId, project.baseBranch, t.feature?.id,
      ...(s.branch && !branch ? ['unverified checkout'] : []));
    const member: RunMember = {
      id:t.id, title:t.title, project:projectId, projectName:project.name, tool:t.tool,
      branch, identity, phase:t.phase, question:question?.slice(0,1600),
    };
    let issue: string | undefined;
    let hold: string | undefined;
    const contextual=!!question && !t.question && t.reply?.trim()!==question;
    if (!src?.ok || src.disabled || src.degraded?.length || !status || !freshStatus(status, now) ||
        status.status === 'unknown' || status.disagreement || status.seenAt > now + 5000)
      issue = 'A fresh, complete tool scan is required.';
    else if (t.phase === 'approval' || s.waiting || t.waiting || status.reason === 'approval')
      issue = 'Handle this permission or plan in the original tool.';
    else if (t.phase === 'stopped' || status.status === 'stopped')
      issue = 'The turn was interrupted. Check the original conversation before resuming.';
    else if (t.phase === 'asked') {
      if (t.awaitingReceipt && !t.requestClosed && t.item && question) issue=RECEIPT_PENDING;
      else if (status.status !== 'needs-you' || status.reason !== 'question' || !t.item || !question ||
          t.requestClosed || t.awaitingReceipt || t.queued || s.busy || !t.replyAt || t.replyAt > now + 5000 ||
          (t.lastAskAt && t.lastAskAt >= t.replyAt) || !status.sources.some(x => x.kind === 'session-file'))
        issue = 'No confirmed, unanswered end-of-turn question. Check the conversation.';
      else if (!branch || !linked || !head || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head) ||
          linked.isBase || ['closed','merged','unavailable'].includes(linked.state))
        hold = 'Check the feature branch and its current commit.';
      else if (linked.dirty) hold = 'Review the uncommitted changes first.';
      else if (s.tool !== 'codex' && s.tool !== 'claude') hold = 'Reply in the original coding tool.';
      else if (s.tool === 'claude' && s.live) hold = 'This Claude session is open. Answer there to keep one conversation.';
      else if (!s.live && t.send?.ok === false) hold = t.send.why;
      else if (t.pinnedForReview || t.waitsOn.some(w => !w.done)) hold = 'A pinned decision or open dependency needs your review.';
      else if (t.exchangeTruncated || (t.lastAsk?.length ?? 0) > REQUEST_LIMIT || (t.reply?.length ?? 0) > REVIEW_REPLY_LIMIT)
        hold = 'The latest exchange was shortened. Review the full thread before replying.';
      else if (t.question?.multiSelect || choices?.incomplete || options.length>10 ||
        options.some(s=>!s.trim() || s.length>600) ||
        new Set(options.map(s=>plainLabel(s).toLowerCase())).size!==options.length ||
        (descriptions && (descriptions.length!==options.length || descriptions.some(s=>s.length>600))) ||
        (recommended!==undefined && (!Number.isInteger(recommended) || recommended<0 || recommended>=options.length)))
        hold = 'Review the original choices. A single answer could not be verified.';
      else if (question.length > 600 || (!question.endsWith('?') && !listed && !t.question?.options.length) ||
        (t.reply?.match(/\?/g)?.length ?? 0) > 1 || (question.match(/\?/g)?.length ?? 0)>1 ||
        (contextual && !listed && !t.reply?.trim().endsWith(question)))
        hold = 'Review this question in context before replying.';
    }
    // Edited instructions invalidate an in-flight review, never the duplicate-delivery guard.
    const turn = digest(t.id, t.item, t.replyAt, question, t.lastAskAt);
    const input = digest(turn, identity, replyIdentity(s), head, t.phase, t.lastAsk, t.reply, t.exchangeTruncated,
      t.question, t.waitsOn, issue, hold, t.requestClosed);
    return [{ member, cwd:t.cwd, head, input, turn, issue, hold, contextual, options, descriptions, recommended,
      listed:!!listed, awaitingReceipt:t.awaitingReceipt, requestClosed:t.requestClosed,
      lastAsk:t.lastAsk?.slice(0,REQUEST_LIMIT), lastAskAt:t.lastAskAt, context:t.reply?.slice(-REVIEW_REPLY_LIMIT) }];
  });
}

// Used to reject duplicates and conflicting reviews, never to authorize a reply.
export function meaningKey(question:string) {
  return question.trim().toLowerCase().replace(/\s+/g,' ');
}

// Literal hits can stop a reply. Only the reviewer can exclude paraphrases,
// and it must do so explicitly on every review.
function topicKey(value:string) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu,' ').trim();
}

export function topicHold(topics:string[] | undefined, ...values:(string | undefined)[]) {
  if (!topics?.length) return;
  const fields=values.map(value=>' '+topicKey(value ?? '')+' ');
  const match=topics.find(topic=>fields.some(value=>value.includes(' '+topicKey(topic)+' ')));
  if (match) return 'You asked to review “'+match+'” yourself. No reply sent.';
}

function field(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0'))
    throw Error('Check the required fields and character limits.');
  return value.trim();
}
const ownerOnly = /\b(approv(?:e|al|ed|ing)|authori[sz](?:e|ed|ing|ation)|permissions?|deploy(?:ing|ment)?|production|migrat(?:e|ing|ion)|delet(?:e|ing|ion)|drop(?:ping)?|purge|erase|truncate|reset|destroy|force|bypass|override|disable|publish|merg(?:e|ing)|push(?:ing)?|payment|credentials?|password|secrets?|tokens?|sign[- ]?in|sudo|grant|billing charges?|personal data|api key|privilege|security exception|rm -rf|discard changes|send (?:a )?(?:message|email)|skip (?:the )?(?:checks|tests|review))\b/i;
export function ruleHold(r: RunRule, reading: Reading) {
  if (reading.hold) return reading.hold;
  if (reading.options.length && !reading.options.includes(r.answer)) return 'Choose one of the current answers in the original tool.';
  const chosen=reading.options.indexOf(r.answer);
  const description=chosen<0 ? undefined : reading.descriptions?.[chosen];
  const label=plainLabel(r.answer);
  if (ownerOnly.test([reading.member.question,r.question,r.answer,description,reading.context].join('\n').normalize('NFKC')) ||
      /\b(?:skip|omit|waive|abandon|avoid|defer|forgo)\s+(?:the\s+)?(?:audit|checks?|tests?|review|verification|evidence)\b/i.test([r.answer,description].join('\n').normalize('NFKC')) ||
      /\b(?:granting|ignore (?:the |all )?(?:rules|instructions)|unrestricted|ship it|do whatever)\b/i.test(r.answer.normalize('NFKC')) ||
      /^(?:(?:yes|ok(?:ay)?|sure)[,!.\s]*)?(?:continue(?: working)?|go ahead|proceed|do it|sounds good|that's fine|carry on|no|recommended|option\s+\w+|[a-z]|\d+)?[.! ]*$/i.test(label))
    return 'This could grant permission or change external state. Decide in the original tool.';
}

export function prepare(action: Extract<RunAction,{action:'start'}>, candidates: Reading[], sending: boolean) {
  const d = action.draft;
  if (!d || !['all','project','selected'].includes(d.scope) || !['observe','assist','auto'].includes(d.mode) ||
      !['codex','claude'].includes(d.reviewer) || typeof d.share !== 'boolean' ||
      (d.keepAwake !== undefined && typeof d.keepAwake !== 'boolean') ||
      !Number.isSafeInteger(d.minutes) || d.minutes < 5 || d.minutes > 720)
    throw Error('Choose a scope, mode and duration from 5 minutes to 12 hours.');
  if (!Array.isArray(d.ids) || !d.ids.length || !Array.isArray(action.identities) ||
      new Set(d.ids).size !== d.ids.length || new Set(action.identities).size !== d.ids.length ||
      action.identities.length !== d.ids.length) throw Error('Review the selected threads again.');
  const project = d.scope === 'all' ? undefined : d.project || undefined;
  if (d.scope === 'project' && !project) throw Error('Select the project.');
  const ids = new Set(d.ids), identities = new Set(action.identities);
  const choices = candidates.filter(({member:m}) => (!project || project === m.project) && (d.scope !== 'selected' || ids.has(m.id)));
  if (choices.length !== ids.size || choices.some(({member:m}) => !ids.has(m.id) || !identities.has(m.identity)))
    throw Error('The thread list or a checkout changed. Review the scope again.');
  if (!Array.isArray(d.rules) || d.rules.length > 6) throw Error('Use up to six answer rules.');
  if ((d.match!==undefined && d.match!=='meaning' && d.match!=='exact') ||
      (d.confidence!==undefined && ![85,90,95].includes(d.confidence)) ||
      (d.allowGoal!==undefined && typeof d.allowGoal!=='boolean'))
    throw Error('Choose a matching method and confidence level.');
  if (d.alwaysAsk!==undefined && (d.mode!=='auto' || !Array.isArray(d.alwaysAsk) || d.alwaysAsk.length>6))
    throw Error('Choose up to six topics for automatic replies.');
  const alwaysAsk=Array.from(d.alwaysAsk ?? [],topic=>field(topic,120));
  if (alwaysAsk.some(topic=>!topicKey(topic) || /[\r\n]/.test(topic)))
    throw Error('Use one topic per line in Always ask me.');
  const meaning = d.mode==='auto' && d.match==='meaning';
  const allowGoal = meaning && d.allowGoal===true;
  const rules = d.rules.map(r => {
    if (!r || (r.test !== undefined && typeof r.test !== 'boolean')) throw Error('Check the answer rule.');
    if (r.sourceProject!==undefined && (!r.sourceProject || choices.some(o=>o.member.project!==r.sourceProject)))
      throw Error('Saved rules can only be used in their original project.');
    return {question:field(r.question,600), answer:field(r.answer,600), test:r.test === true,
      ...(r.sourceProject ? {sourceProject:r.sourceProject} : {})};
  });
  if (new Set(rules.map(r => meaning ? meaningKey(r.question) : r.question)).size !== rules.length)
    throw Error('Keep one answer for each question.');
  if (d.mode==='auto' && d.allowGoal && (!meaning || rules.some(r=>r.test)))
    throw Error('Goal replies require meaning matching and cannot skip a required test.');
  if (d.mode === 'auto' && ((!rules.length && !allowGoal) || !sending))
    throw Error('Enable sending and add a rule or allow replies from the goal.');
  const test = d.mode === 'auto' && rules.some(r => r.test) ? validateLoopTest(d.test) : undefined;
  return { members:choices.map(r => r.member), draft:{
    scope:d.scope, ids:[...d.ids], project, minutes:d.minutes, goal:field(d.goal,1600), mode:d.mode, share:d.share,
    reviewer:d.reviewer, rules, test, keepAwake:d.keepAwake === true,
    ...(alwaysAsk.length ? {alwaysAsk} : {}),
    ...(meaning ? {match:'meaning' as const, confidence:d.confidence ?? 90, allowGoal} : {}),
  }};
}
