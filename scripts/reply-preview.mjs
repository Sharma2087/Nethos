// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Opaque frames cannot import from the app origin. Each receives its own locally built
// classic script. A card never downloads or initializes the chart libraries.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const entries = {
  'assets/reply-chart.js': 'replyChartRuntime.ts',
  'assets/reply-html.js': 'replyHtmlRuntime.ts',
};
async function bundle(entry) {
  const file = fileURLToPath(new URL('../ui/src/' + entry, import.meta.url));
  const result = await build({ entryPoints: [file], platform: 'browser', target: 'es2022', format: 'iife', bundle: true, minify: true, write: false, legalComments: 'inline' });
  return result.outputFiles[0].text;
}
export function replyPreviewAsset() {
  return {
    name: 'reply-preview',
    configureServer(server) {
      for (const [file,entry] of Object.entries(entries)) server.middlewares.use('/' + file, async (_request, response, next) => {
        try { response.setHeader('Content-Type', 'text/javascript'); response.end(await bundle(entry)); }
        catch (error) { next(error); }
      });
    },
    async generateBundle() {
      await Promise.all(Object.entries(entries).map(async ([fileName,entry]) => {
        this.emitFile({ type: 'asset', fileName, source: await bundle(entry) });
      }));
    },
  };
}
