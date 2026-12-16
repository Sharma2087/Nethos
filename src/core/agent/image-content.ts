// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { PromptImage } from './types';

/** Both the SDK and Claude Code stream input accept the same image blocks. */
export function claudeContent(text: string, images?: PromptImage[]) {
  if (!images?.length) return text;
  return [
    ...images.map(({mediaType, data}) => ({
      type: 'image' as const, source: {type: 'base64' as const, media_type: mediaType, data},
    })),
    {type: 'text' as const, text},
  ];
}
