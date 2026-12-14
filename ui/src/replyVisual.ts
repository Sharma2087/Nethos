// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { MAX_VIEW_LENGTH } from '../../src/core/widgets/plot-grammar';
export { MAX_VIEW_LENGTH, replyChartSpec } from '../../src/core/widgets/plot-grammar';
export type ReplyViewKind = 'vega-lite' | 'html-preview';
export type ReplyPalette = { dark: boolean; ink: string; muted: string; surface: string; line: string; accent: string };

export function replyViewKind(language: string, source: string): ReplyViewKind | undefined {
  if (language === 'vega-lite' || language === 'vegalite') return 'vega-lite';
  if (language === 'html-preview' || language === 'html') return 'html-preview';
  if (language === 'json' && source.length <= MAX_VIEW_LENGTH && source.includes('vega-lite')) {
    try {
      const schema = JSON.parse(source)?.$schema;
      if (typeof schema === 'string' && /^https?:\/\/vega\.github\.io\/schema\/vega-lite\/v[\d.]+\.json$/.test(schema)) return 'vega-lite';
    } catch { /* JSON examples and partial JSON stay as code. */ }
  }
}
