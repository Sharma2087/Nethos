// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { UsagePurpose } from './usage';

export interface ModelReport { inputTokens?: number; outputTokens?: number; costUsd?: number }
export type AgentEvent =
  | { type: 'note-proposal'; revision:string }
  | { type: 'provider'; id: string }
  | { type: 'text'; text: string }
  | { type: 'status'; text: string }
  | { type: 'done'; usage?: ModelReport }
  | { type: 'error'; message: string };

export interface PromptImage { mediaType: 'image/png' | 'image/jpeg'; data: string }

export interface AskInput {
  /** App-only accounting metadata, never included in the model's input. */
  purpose?: UsagePurpose;
  reportUsage?: (model: string | undefined, cumulative?: ModelReport) => void;
  /** Stable instructions (role, rules). */
  system: string;
  /** The project digest; large but stable between questions, so it is cached where the provider allows. */
  context: string;
  /** Earlier turns of this conversation, oldest first. */
  history: { role: 'user' | 'assistant'; text: string }[];
  question: string;
  /** Transient, size-checked raster inputs for the current design only. */
  images?: PromptImage[];
  /** Project root; CLI agents run here with read-only tools. */
  cwd: string;
  model?: string;
  /** Reasoning effort, in the provider's own words (low … max; Codex also has ultra). Left out, the provider's default. */
  effort?: string;
  /** Per-run Codex context window or Claude Code auto-compaction threshold, in tokens. */
  contextWindow?: number;
  /** Answer from the digest alone, with no tools: the fast path. */
  quick?: boolean;
  /** Exact-thread context. The provider must not load repository tools or resume a session. */
  transcriptOnly?: boolean;
  /** Local scratch accounting only. Never send this ID to the CLI or model. */
  scratchThreadId?: string;
  /** Generate a widget definition or its brief in a fresh, isolated run. */
  widgetOnly?: boolean;
  /** Additional folders for a cross-project Deep ask. Present (even empty) means no connected tool servers. */
  dirs?: { path: string; git: boolean }[];
}

/** Read-only lookups the API provider exposes to the model as tools. */
export interface ToolHost {
  branchDetail(branch: string, project?: string): Promise<string>;
  sessionExcerpt(sessionId: string, project?: string): Promise<string>;
  searchSessions(query: string, project?: string): Promise<string>;
  /** Present only for a cross-project host. Project arguments are resolved inside its selected scope. */
  projectDigest?(project: string): Promise<string>;
}

/**
 * A way to get answers from an LLM. CLI providers reuse the subscription the
 * tool is already signed in with; API providers use a key.
 * Add one by implementing this and listing it in `agent/index.ts`.
 */
export interface AgentProvider {
  id: string;
  label: string;
  description: string;
  supportsThreadAsk?: boolean;
  supportsImages?: boolean;
  /** `signIn` marks a provider that is installed and only needs its own sign-in. */
  available(): Promise<{ ok: boolean; detail: string; signIn?: boolean }>;
  ask(input: AskInput, emit: (e: AgentEvent) => void, signal: AbortSignal, tools: ToolHost): Promise<void>;
}


export const ANSWER_FORMATS = [
  '',
  'Compose the answer in Markdown. Match the requested visual and combine prose, tables, diagrams and cards when useful. Ordinary questions can have a plain text answer.',
  'For an explicitly random chart, demo or mockup, make up a small illustrative dataset and visibly label it “Sample data” in the title or caption. For actual project work use the supplied or observed figures, identify estimates and explain missing data.',
  'Use a mermaid fence for system diagrams, sequences, timelines and other Mermaid families. A pie can use mermaid: pie showData title Sample data, followed on separate lines by quoted category names, a colon and a positive number. Use a fenced svg for custom vector illustrations.',
  'For interactive charts use a vega-lite JSON fence with inline data.values (rows of scalar fields), mark and encoding. Standard layers, aggregations, point/interval selections and local parameter controls are available. An arc with theta and color encodings makes a pie or donut. Honor requested colors and units.',
  'For a custom card layout or expandable report, use an html-preview fence containing semantic HTML and optional local CSS. Compose sections, articles, tables, details/summary, progress, meter and labeled radio or checkbox controls. Use theme variables --ink, --muted, --surface, --line and --accent. Use ordinary html fences when showing code.',
  'All previews are self-contained. Keep data inline and omit scripts, external assets, forms that submit, and pretend app actions. A reply visual captures this answer; a recurring tracker belongs in a saved widget.',
].join('\n');
