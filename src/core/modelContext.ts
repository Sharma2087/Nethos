// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { ModelOption } from './models';

export interface ModelContextWindow {
  maxTokens: number;
  /** The provider's model default, when published. A local configuration can override it. */
  defaultTokens?: number;
  /** A provider setting with precedence over the launch flag already selects this value. */
  fixedTokens?: number;
}

export function positiveTokenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function contextWindowChoices(model?: ModelOption): number[] {
  const window = model?.contextWindow;
  if (!window || !positiveTokenCount(window.maxTokens)) return [];
  if (window.fixedTokens !== undefined) {
    return positiveTokenCount(window.fixedTokens) && window.fixedTokens <= window.maxTokens ? [window.fixedTokens] : [];
  }
  const presets = [100_000, 200_000, 300_000, 400_000, 500_000, window.defaultTokens, window.maxTokens];
  return [...new Set(presets.filter(positiveTokenCount).filter(value => value <= window.maxTokens))].sort((a, b) => a - b);
}

/** Check exactly what the menu offers against the model found at dispatch time. */
export function supportsContextWindow(model: ModelOption | undefined, tokens: unknown): tokens is number {
  return positiveTokenCount(tokens) && contextWindowChoices(model).includes(tokens);
}
