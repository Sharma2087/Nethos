// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Engine } from '../engine';
import type { Project, Session, Turn } from '../types';
import type { FeatureView, WorkView } from '../work';
import { PROVIDERS, toolHost } from '../agent';
import { ago } from '../agent/digest';
import { clip, clipText, git } from '../util';
import type { Decision, Draft, ThreadView } from './types';
import { readGuidance } from './store';
import { questionText } from './phase';

const SYSTEM = `You stand in for a developer whose coding agents (Claude Code, Codex, Cursor) work on one repository in parallel. One agent has stopped and is waiting on the developer. Draft the reply the developer would send it.

Ground the reply in what you are given: the developer's guidance, the feature's design docs, earlier decisions, and what the other threads are doing. You may read files in the repository to check a fact. Never change anything.

Set needsYou to true when those sources don't settle it: a product or scope call the guidance doesn't cover; anything destructive or hard to undo (deleting data, force-pushing, merging into the base branch, production changes, spending money); or earlier decisions that conflict. Still suggest a reply when one is reasonable.

The answer goes to the agent as the developer's own message: plain and direct, no preamble, one short paragraph or a few bullets. When the agent offered options, name the one you pick in its words.

Reply with only this JSON object:
{"answer": "...", "confidence": "high" | "medium" | "low", "basis": ["guidance: <the rule>", "<doc path>", "decision <date>: <gist>"], "needsYou": false, "why": "<one line: why this answer, or what the developer has to decide>"}`;

const TASK = 'Draft the developer’s reply to the waiting thread. Reply with only the JSON object.';

const TOOL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' };

/** Design docs first, then the ledger itself; read from the base branch. */
async function featureDocs(project: Project, f: FeatureView | undefined): Promise<string[]> {
  if (!f) return [];
  const paths = [...(f.related ?? []).map((r) => r.path).filter((p): p is string => !!p).sort((a, b) => Number(/DESIGN|SPEC/i.test(b)) - Number(/DESIGN|SPEC/i.test(a))).slice(0, 2), f.doc].filter(
    (p): p is string => !!p,
  );
  const out: string[] = [];
  for (const p of paths) {
    const r = await git(project.root, ['show', `refs/heads/${project.baseBranch}:${p}`], 10_000);
    if (r.code === 0 && r.stdout.trim()) out.push(`### ${p}\n${clipText(r.stdout, p === f.doc ? 3500 : 6000)}`);
  }
  return out;
}

function decisionLine(d: Decision): string {
  return `- ${new Date(d.at).toLocaleString()} · ${d.thread}${d.branch ? ` (${d.branch})` : ''}\n  Q: ${clip(d.question, 300)}\n  A: ${clip(d.answer, 300)}`;
}

export interface DraftInput {
  engine: Engine;
  project: Project;
  session: Session;
  turn: Turn;
  thread?: ThreadView;
  others: ThreadView[];
  work?: WorkView;
  decisions: Decision[];
}

async function context(i: DraftInput): Promise<string> {
  const { project, session: s, turn: t, thread } = i;
  const f = thread?.feature ? i.work?.features.find((x) => x.id === thread.feature!.id) : undefined;
  const lines = [`# ${project.name} (base branch ${project.baseBranch})`, '', '## The thread waiting on you'];
  lines.push(`${TOOL[s.tool] ?? s.tool} · "${s.title}"${s.branch ? ` · branch ${s.branch}` : ''} · folder ${s.worktreePath ?? s.cwd}`);
  if (thread?.feature) {
    const waits = thread.waitsOn.map((w) => `${w.title} (${w.done ? 'done' : `${w.remaining} tickets left`})`).join(', ');
    lines.push(`Feature: ${thread.feature.title}, ${thread.feature.remaining} tickets left.${waits ? ` Depends on: ${waits}.` : ''}`);
  }
  if (thread) lines.push(`Waiting since ${ago(thread.since)}.`);
  if (t.lastAsk) lines.push('', '## What you last asked it', t.lastAsk);
  if (t.reply) lines.push('', '## Its message to you', t.reply);
  const q = t.pending?.question ?? t.question;
  lines.push('', '## The question', questionText(t));
  if (q?.incomplete) lines.push('This form is incomplete. Ask the owner to inspect the original question.');
  else if (q?.options.length) {
    lines.push(q.multiSelect ? 'Options it offered (multiple selections allowed)' : 'Options it offered');
    q.options.forEach((label, i) => {
      const description = q.descriptions?.[i];
      lines.push(JSON.stringify({label, description:description || undefined, recommendedByAgent:q.recommended === i || undefined}));
    });
  }
  const excerpt = await i.engine.sessionExcerpt(s.id, 5000).catch(() => '');
  if (excerpt) lines.push('', '## Recent conversation (oldest first)', excerpt);
  const g = readGuidance(project);
  lines.push('', '## Your guidance', g.saved ? clipText(g.text, 12_000)! : 'None written yet.');
  const docs = await featureDocs(project, f);
  if (docs.length) lines.push('', '## Design docs for this feature', ...docs);
  const mine = i.decisions.filter((d) => (f && d.feature?.id === f.id) || (s.branch && d.branch === s.branch) || d.threadId === s.id);
  const rest = i.decisions.filter((d) => !mine.includes(d));
  const picked = [...mine.slice(-10), ...rest.slice(-6)];
  if (picked.length) lines.push('', '## Earlier decisions', ...picked.map(decisionLine));
  const others = i.others.filter((o) => o.id !== s.id && o.phase !== 'quiet').slice(0, 15);
  if (others.length) {
    lines.push('', '## Other threads right now');
    for (const o of others) lines.push(`- ${o.tool} "${clip(o.title, 80)}"${o.branch ? ` on ${o.branch}` : ''}: ${o.phase}${o.feature ? `, feature ${o.feature.title}` : ''}`);
  }
  return lines.join('\n');
}

export function parseDraft(text: string): Omit<Draft, 'provider' | 'at'> {
  const body = text.replace(/```(?:json)?/g, '');
  const a = body.indexOf('{');
  const b = body.lastIndexOf('}');
  try {
    const o = JSON.parse(body.slice(a, b + 1)) as Record<string, unknown>;
    if (typeof o.answer === 'string' && o.answer.trim()) {
      return {
        answer: o.answer.trim(),
        confidence: o.confidence === 'high' || o.confidence === 'medium' ? o.confidence : 'low',
        basis: Array.isArray(o.basis) ? o.basis.filter((x): x is string => typeof x === 'string').slice(0, 8) : [],
        // Anything short of an explicit "no" comes back to you.
        needsYou: o.needsYou !== false,
        why: typeof o.why === 'string' ? o.why : '',
      };
    }
  } catch {
    /* not JSON */
  }
  return { answer: text.trim(), confidence: 'low', basis: [], needsYou: true, why: 'The drafter didn’t answer in the expected form. Read it before using it.' };
}

/** Ask the configured agent for a reply, grounded in your guidance, the feature's docs and earlier decisions. */
export async function draftReply(i: DraftInput, signal: AbortSignal): Promise<Draft> {
  const { engine, project } = i;
  const provider = PROVIDERS.find((p) => p.id === engine.settings.agent.provider) ?? PROVIDERS[0];
  let text = '';
  let error: string | undefined;
  await provider.ask(
    { purpose:'Reply draft', system: SYSTEM, context: await context(i), history: [], question: TASK, cwd: project.root, model: engine.settings.agent.model || undefined, effort: engine.settings.agent.effort || undefined },
    (e) => {
      if (e.type === 'text') text += e.text;
      else if (e.type === 'error') error = e.message;
    },
    signal,
    toolHost(engine, project.id),
  );
  if (!text.trim()) throw new Error(error ?? 'The drafter returned nothing.');
  return { ...parseDraft(text), provider: provider.label, at: Date.now() };
}
