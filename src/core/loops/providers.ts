// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../util';
import { claudeBinary, codexBinary } from '../agent/cli';

export type LoopProvider = 'claude' | 'codex' | 'cursor';

export interface LoopProviderCapability {
  provider: LoopProvider;
  name: string;
  version?: string;
  surface: string;
  status: 'unavailable' | 'unverified';
  detail: string;
  unattended: false;
}

export function inspectLoopProvider(provider: LoopProvider, version: string, help: string): LoopProviderCapability {
  const definitions = {
    claude: {
      name: 'Claude Code',
      surface: 'Claude stream control',
      supported: [
        '--no-session-persistence',
        '--session-id',
        '--input-format',
        '--output-format',
        '--permission-prompts',
        '--restricted',
        '--safe-mode',
        '--strict-mcp-config',
      ].every((flag) => help.includes(flag)),
    },
    codex: { name: 'Codex', surface: 'Codex App Server', supported: /^\s*app-server\b/m.test(help) },
    cursor: { name: 'Cursor', surface: 'Cursor ACP', supported: /^\s*acp(?:\s|$)/m.test(help) },
  };
  const { name, surface, supported } = definitions[provider];
  // Version output can include local paths in diagnostics. Keep only the CLI version identifier.
  const safeVersion = version.match(/(?:^|\s)(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)(?:\s|$)/)?.[1];
  const status = safeVersion && supported ? 'unverified' : 'unavailable';
  let detail = 'Could not identify the installed CLI.';
  if (safeVersion)
    detail = !help
      ? 'The CLI help could not be read.'
      : supported
        ? 'The CLI exposes this interface. Delivery to a project thread requires a verified session and receipt.'
        : provider === 'cursor'
          ? 'This CLI has no ACP command. Open the thread in Cursor to reply.'
          : 'This CLI does not advertise the required scratch-session controls.';
  return { provider, name, version: safeVersion, surface, status, detail, unattended: false };
}

export function cursorLoopBinary(): string | undefined {
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const dir of dirs.filter((d) => path.isAbsolute(d))) {
    for (const name of ['cursor-agent', 'agent']) {
      const binary = path.join(dir, name);
      // "agent" is also a generic executable name. A generic alias must resolve to Cursor's installation.
      if (existsSync(binary) && (name === 'cursor-agent' || realpathSync(binary).split(path.sep).includes('cursor-agent'))) return binary;
    }
  }
}

/** An explicit version/help check. It never attaches to a provider session or starts a model. */
export async function getLoopProviderCapabilities(): Promise<LoopProviderCapability[]> {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'nethos-loop-capabilities-'));
  try {
    const binaries = { claude: claudeBinary(), codex: codexBinary(), cursor: cursorLoopBinary() };
    return await Promise.all(
      (Object.keys(binaries) as LoopProvider[]).map(async (provider) => {
        const bin = binaries[provider];
        if (!bin) return inspectLoopProvider(provider, '', '');
        const opts = { cwd: dir, timeoutMs: 5_000, maxBuffer: 256 * 1024 };
        const version = await run(bin, ['--version'], opts);
        if (version.code) return inspectLoopProvider(provider, '', '');
        const help = await run(bin, ['--help'], opts);
        return inspectLoopProvider(provider, version.stdout, help.code ? '' : help.stdout);
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
