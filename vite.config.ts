// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { guideAssets } from './scripts/guide-assets.mjs';
import { replyPreviewAsset } from './scripts/reply-preview.mjs';

export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [react(), replyPreviewAsset(), guideAssets()],
  build: { outDir: '../dist/ui', emptyOutDir: true },
  server: { proxy: { '/api': 'http://127.0.0.1:4317' } },
});
