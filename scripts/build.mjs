// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Bundles the Node side (engine + server, the Electron main process, and the command-line client) into dist/.
import { build } from 'esbuild';

const common = { bundle: true, platform: 'node', target: 'node20', format: 'cjs', sourcemap: 'linked', logLevel: 'warning' };
await Promise.all([
  build({ ...common, entryPoints: ['src/server/index.ts'], outfile: 'dist/server.cjs' }),
  build({ ...common, entryPoints: ['src/desktop/main.ts'], outfile: 'dist/main.cjs', external: ['electron'],
    define:{NETHOS_ADDON_DIGEST:JSON.stringify(process.env.NETHOS_ADDON_DIGEST || '')} }),
  // The `nethos` command and the tool server agents call: a thin client, started once per agent session.
  build({ ...common, entryPoints: ['src/cli/index.ts'], outfile: 'dist/cli.cjs' }),
]);
console.log('built dist/server.cjs, dist/main.cjs and dist/cli.cjs');
