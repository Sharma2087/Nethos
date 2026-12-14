// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { productEnv } from '../core/product-env';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import pkg from '../../package.json';
import type { RecordPacket } from '../core/record/schema';
import { packetMarkdown } from '../core/record/packet';
import { NOT_RUNNING, NotRunning, RecordFailure, call, findServer, type Params } from './client';
import { checkInBlock } from '../core/record/checkin';
import { parseArgs } from './args';
import { serveMcp, type Scope } from './mcp';
import { renderBranches, renderClaim, renderContext, renderDecisions, renderLanded, renderNeeds, renderOverlaps, renderPortfolio, renderReady, renderReadyAll, renderStatus, renderThreads, renderWorkflow } from './render';

/**
 * `nethos`: the record from a terminal or a script. Live record commands call the running
 * app. The product guide is a local static file and needs no project or server.
 *
 * Exit codes: 0 fine, 1 something went wrong, 2 Nethos isn't running, 3 this folder is not in
 * a project Nethos tracks.
 */
const HELP = `nethos: the record of agent work on this machine (Claude Code, Codex, Cursor)

  nethos guide                  print the offline product guide for a person or agent
  nethos status                 is it running, what it reads, and this folder's project
  nethos context                what an agent should know before editing here
  nethos workflow               saved goal, enrolled threads and decisions that need review
  nethos threads                agent threads in this project  [--branch B] [--phase P] [--live] [--all]
  nethos branches               open branches and their state  [--state S | --all]
  nethos landed                 what merged into base          [--days N]
  nethos overlaps [branch]      open work changing the same files, and whether it conflicts
  nethos ready [branch]         ready to merge, judged on evidence  [--all: every idle branch]
  nethos packet [branch]        the review packet for a branch, as Markdown
  nethos decisions <words>      decisions already taken that match
  nethos claim <files…>         say you are about to change files  [--intent "…"]
  nethos note --kind decision|handoff|risk "text"
  nethos report "summary"       [--check "npm test=pass"]… [--open "…"]…
  nethos needs                  what needs you across every project
  nethos portfolio              one row per project
  nethos connect                print connection commands; --instructions prints the check-in block
  nethos serve [--port=N]       run Nethos without its window
  nethos mcp [--scope worker|manager]   the tool server agents call (stdin/stdout)

  --project <path or name>   another project than this folder's      --json   print the raw answer
`;

async function main(): Promise<number> {
  const { verb, rest, flags } = parseArgs(process.argv.slice(2));
  const flag = (k: string) => flags.get(k)?.[0] || undefined;
  const has = (k: string) => flags.has(k);
  const cwd = process.cwd();
  const project = flag('project') ?? cwd;
  const json = has('json');
  const out = (data: unknown, text: (d: any) => string) => console.log(json ? JSON.stringify(data, null, 2) : text(data));
  const get = <T>(what: string, params: Params = {}) => call<T>('GET', what, 'cli', params);
  const post = <T>(what: string, body: unknown) => call<T>('POST', what, 'cli', {}, body);

  switch (verb) {
    case 'help':
    case '--help':
      console.log(HELP);
      return 0;
    case 'guide': {
      const file = path.join(__dirname, 'ui', 'Nethos-Agent-Guide.md');
      if (!existsSync(file)) {
        console.error('The agent guide is missing. Rebuild or reinstall Nethos.');
        return 1;
      }
      const guide = readFileSync(file, 'utf8');
      process.stdout.write(json ? JSON.stringify({ guide }) + '\n' : guide);
      return 0;
    }
    case 'version':
      console.log(pkg.version);
      return 0;
    case 'mcp': {
      const scope: Scope = flag('scope') === 'manager' ? 'manager' : 'worker';
      await serveMcp(scope, pkg.version);
      return 0;
    }
    case 'serve': {
      const run = findServer();
      if (run) {
        console.log(`Nethos is already running (pid ${run.pid}, port ${run.port}).`);
        return 0;
      }
      const file = path.join(__dirname, 'server.cjs');
      if (!existsSync(file)) {
        console.error('The server bundle is missing. Run `npm run build` in the Nethos folder.');
        return 1;
      }
      // Loaded at run time: the server is a bundle of its own, far larger than this command.
      const { startServer } = createRequire(__filename)(file) as typeof import('../server');
      const h = await startServer({ uiDir: path.join(__dirname, 'ui'), port: Number(flag('port')) || 4317, token: productEnv('TOKEN') });
      console.log(`Nethos running at ${h.url}`);
      return new Promise<number>((resolve) => {
        const stop = () => {
          h.close();
          resolve(0);
        };
        process.once('SIGINT', stop);
        process.once('SIGTERM', stop);
      });
    }
    case 'connect': {
      if (has('instructions')) {
        console.log(checkInBlock());
        return 0;
      }
      const bin = path.join(__dirname, '..', 'bin', 'nethos');
      const q = `"${bin}"`;
      console.log(
        [
          'To let an agent read and write Nethos\'s record, run the line for it yourself. Nethos changes no agent\'s configuration.',
          '',
          'Claude Code:',
          `  claude mcp add --scope user nethos -- ${q} mcp`,
          '',
          'Codex:',
          `  codex mcp add nethos -- ${q} mcp`,
          '',
          'For one agent you talk to about everything (all projects; can close and reopen in Nethos):',
          `  claude mcp add --scope user nethos-manager -- ${q} mcp --scope manager`,
          '',
          'Agents can read: thread titles, branches, files changed, where each thread stands, the question a thread is waiting on, and decisions.',
          'Agents can write: claims, notes and reports, into Nethos\'s own record. Never a repository, a thread, settings or a credential.',
          'Worker and manager are a guard against wandering, not a wall: anything running as you can read run.json.',
        ].join('\n'),
      );
      return 0;
    }
    case 'status':
      out(await get('status', { cwd }), renderStatus);
      return 0;
    case 'context':
      out(await get('context', { cwd, thread: flag('thread') }), renderContext);
      return 0;
    case 'workflow': {
      const usage = 'Usage: nethos workflow [--project <path or name>] [--json]';
      if (has('help')) {
        console.log(usage);
        return 0;
      }
      if (rest.length || (has('project') && !flag('project')) || [...flags.keys()].some(k => k !== 'project' && k !== 'json')) {
        console.error(usage);
        return 1;
      }
      const selector = /^(?:\.{1,2})(?:\/|$)/.test(project) ? path.resolve(cwd, project) : project;
      out(await get('workflow', { project: selector }), renderWorkflow);
      return 0;
    }
    case 'threads':
      out(await get('threads', { project, branch: flag('branch'), phase: flag('phase'), live: has('live'), kind: has('all') ? 'all' : undefined }), (d) => renderThreads(d));
      return 0;
    case 'branches':
      out(await get('branches', { project, state: has('all') ? 'all' : flag('state') }), renderBranches);
      return 0;
    case 'landed': {
      const days = Number(flag('days')) || 7;
      out(await get('landed', { project, days }), (d) => renderLanded(d, days));
      return 0;
    }
    case 'overlaps': {
      const branch = rest[0] ?? flag('branch');
      out(await get('overlaps', { project, branch }), renderOverlaps);
      return 0;
    }
    case 'ready':
      if (has('all')) out(await get('ready', { project, all: true }), renderReadyAll);
      else out(await get('ready', { project, branch: rest[0] ?? flag('branch') }), renderReady);
      return 0;
    case 'packet': {
      const data = await get<{ project?: { name: string }; packet: RecordPacket }>('packet', { project, branch: rest[0] ?? flag('branch') });
      out(data, (d) => packetMarkdown(d.packet, d.project?.name ?? ''));
      return 0;
    }
    case 'decisions': {
      const about = rest.join(' ');
      out(await get('decisions', { project, q: about, branch: flag('branch'), limit: Number(flag('limit')) || undefined }), (d) => renderDecisions(d, about || undefined));
      return 0;
    }
    case 'claim':
      out(await post('claim', { cwd, thread: flag('thread'), files: rest, intent: flag('intent') }), renderClaim);
      return 0;
    case 'note':
      out(await post('note', { cwd, thread: flag('thread'), kind: flag('kind'), text: rest.join(' ') }), (d) => d.message);
      return 0;
    case 'report': {
      const checks = (flags.get('check') ?? []).map((c) => {
        const i = c.lastIndexOf('=');
        return { command: i > 0 ? c.slice(0, i) : c, result: i > 0 ? c.slice(i + 1) : 'not-run' };
      });
      out(await post('report', { cwd, thread: flag('thread'), summary: rest.join(' '), checks, open: flags.get('open') ?? [] }), (d) => d.message);
      return 0;
    }
    case 'needs':
      out(await get('needs', { scope: 'manager' }), (d) => renderNeeds(d, true));
      return 0;
    case 'portfolio':
      out(await get('portfolio', { scope: 'manager' }), renderPortfolio);
      return 0;
  }
  console.error(`nethos: no command "${verb}".\n\n${HELP}`);
  return 1;
}

if (require.main === module) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      if (e instanceof NotRunning) {
        console.error(NOT_RUNNING);
        process.exit(2);
      }
      if (e instanceof RecordFailure) {
        console.error(e.message);
        process.exit(e.code === 'no-project' ? 3 : 1);
      }
      console.error(String((e as Error).message ?? e));
      process.exit(1);
    },
  );
}
