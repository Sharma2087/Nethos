// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

// Dev loop: rebuilds the Node side, runs the API on :4317, and serves the UI with hot reload on :5173.
import { spawn, execSync } from 'node:child_process';

import {randomBytes} from 'node:crypto';

const token = process.env.NETHOS_TOKEN || process.env.CROSSOVER_TOKEN || randomBytes(32).toString('hex');
execSync('node scripts/build.mjs', { stdio: 'inherit' });
const api = spawn('node', ['dist/server.cjs', '--port=4317'], { stdio: 'inherit', env: { ...process.env, NETHOS_TOKEN: token } });
const ui = spawn('npx', ['vite', '--port', '5173', '--strictPort'], { stdio: 'inherit' });
console.log(`\nOpen http://localhost:5173/#token=${token}\n`);
const stop = () => { api.kill(); ui.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
