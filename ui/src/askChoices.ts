// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { Branch, ModelOption, ToolModels } from './api';
import { supportsContextWindow } from '../../src/core/modelContext';

export interface AskPick { model: string; effort: string; contextWindow?: number }
export type AskPicks = Record<string, AskPick>;
export const ASK_PICKS_KEY = 'nethos-ask-models';

/** Search the entire set of eligible branches, including older work. */
export function askBranchChoices(branches: readonly Branch[], text: string) {
  const open = branches.filter(b => !b.isBase && b.exists && b.state !== 'merged' && b.state !== 'closed');
  const searchable = open.length > 14;
  const query = searchable ? text.trim().toLowerCase() : '';
  const matches = query ? open.filter(b => b.name.toLowerCase().includes(query)) : open;
  const names = matches.sort((a, b) => b.lastActivityAt - a.lastActivityAt).map(b => b.name);
  return { names, total: open.length, query, searchable };
}

/** Stored choices are optional and may come from an older window or a failed write. */
export function parseAskPicks(raw: string | null | undefined): AskPicks {
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const entries: [string, AskPick][] = [];
    for (const [key, pick] of Object.entries(value)) {
      if (!pick || typeof pick !== 'object' || typeof pick.model !== 'string' || typeof pick.effort !== 'string') continue;
      const { model, effort, contextWindow } = pick;
      const restored: AskPick = { model, effort };
      if (Number.isSafeInteger(contextWindow) && contextWindow > 0) restored.contextWindow = contextWindow;
      entries.push([key, restored]);
    }
    return Object.fromEntries(entries);
  } catch { return {}; }
}

const EFFORT_LABEL: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum', ultra: 'Ultra' };

/** A saved size needs rechecking when the local provider catalog changes. */
export function contextPickProblem(pick: AskPick, catalog?: ToolModels, defaultModel?: string): string | undefined {
  if (pick.contextWindow === undefined) return;
  if (!catalog) return 'The saved context size needs a current model list. Refresh the list before asking.';
  const effective = catalog.models.find(model => model.id === (pick.model || defaultModel));
  if (!supportsContextWindow(effective, pick.contextWindow)) return 'The saved context size is unavailable. Choose a listed size or Provider default.';
}
export const effortLabel = (effort: string) => EFFORT_LABEL[effort] ?? effort;

/** Show a version for Default only when the provider or the user's settings name one. */
export function askDefaultLabels(catalog?: ToolModels, settings?: { model?: string; effort?: string }) {
  const model = settings?.model || catalog?.preset?.model;
  const listed = catalog?.models.find(choice => choice.id === model && choice.from !== 'alias');
  // A saved Claude family alias can resolve differently as the subscription changes.
  const savedAlias = catalog?.tool === 'claude' && model && !listed && !/\d/.test(model);
  const label = listed?.label || model;
  const effort = settings?.effort || catalog?.preset?.effort;
  return {
    model: savedAlias ? 'Saved default' : label ? `Default · ${label}` : 'Provider default',
    modelId: model,
    effort: effort ? `Default · ${effortLabel(effort)}` : 'Default',
    effortId: effort,
  };
}
export const modelEfforts = (catalog: ToolModels, model?: ModelOption) => model?.efforts.length ? model.efforts : catalog.efforts;
export const canKeepEffort = (model: ModelOption | undefined, own?: string) => !model?.efforts.length || !own || model.efforts.includes(own);

/** Change only an incompatible effort; empty choices retain their existing meaning. */
export function changedModel(catalog: ToolModels, id: string, effort: string, own?: string, defaultModel?: string): { model: string; effort: string; reset: boolean } {
  const model = catalog.models.find((m) => m.id === (id || defaultModel));
  const allowed = modelEfforts(catalog, model);
  const compatible = effort ? !allowed.length || allowed.includes(effort) : canKeepEffort(model, own);
  return { model: id, effort: compatible ? effort : model?.defaultEffort && allowed.includes(model.defaultEffort) ? model.defaultEffort : allowed[0] ?? '', reset: !compatible };
}
