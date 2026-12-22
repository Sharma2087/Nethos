// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { SourceHealth } from './api';
import { Icon } from './icons';

const guides = {
  claude: 'https://code.claude.com/docs/en/quickstart',
  codex: 'https://developers.openai.com/codex/cli/',
};

const statuses = {
  path: 'Found on PATH',
  configured: 'Using your saved path',
  detected: 'Found outside PATH. No path change needed.',
  invalid: 'Check the saved path or clear it to detect automatically.',
  unusable: 'Found a file without permission to run it.',
  missing: 'Missing from PATH and common install folders.',
};

const needsSetup = (s: SourceHealth) => s.cli === 'missing' || s.cli === 'invalid' || s.cli === 'unusable';

export function CliHint({ sources, open }: { sources: SourceHealth[]; open: () => void }) {
  const available = sources.filter(s => !s.disabled && s.cli && (s.tool === 'claude' || s.tool === 'codex'));
  const missing = available.filter(needsSetup);
  const relevant = missing.filter(s => s.sessions || s.ok || s.cli !== 'missing');
  const setup = relevant.length ? relevant : missing.length === available.length ? missing : [];
  if (!setup.length) return null;
  return <button type="button" className="source link-btn side-note" onClick={open}
    title="Review optional command-line tools for Ask and replies. Thread discovery works without them.">
    <Icon name="terminal" size={14} />
    {setup.length === 1 ? 'Check ' + setup[0].label + ' CLI' : 'Check command-line tools'}
    <Icon name="chevronRight" size={12} />
  </button>;
}

export function CliSetup({ sources }: { sources: SourceHealth[] }) {
  const checked = sources.filter(s => !s.disabled && s.cli);
  if (!checked.length) return null;
  const fix = checked.some(s => s.tool !== 'cursor' && needsSetup(s));
  return <>
    <span>Command-line tools</span>
    <div className="small">Local threads load without a CLI. Ask and replies can use Claude Code or Codex.</div>
    {checked.map(s => {
      const tool = s.tool === 'codex' ? 'codex' : s.tool === 'claude' ? 'claude' : undefined;
      const label = tool === 'claude' ? 'Claude Code' : tool ? s.label : 'Cursor Agent';
      return <div key={s.tool} className="help">
        <strong>{label}</strong> · {statuses[s.cli!]}{' '}
        {tool && needsSetup(s) && <>
          <button className="link" type="button" aria-label={'Set ' + label + ' CLI path'}
            onClick={() => document.getElementById(tool + '-cli-path')?.focus()}>Set path</button>
          {' · '}<a className="link" href={guides[tool]} target="_blank" rel="noreferrer"
            aria-label={label + ' CLI install guide'}>Install guide <Icon name="arrowUpRight" size={11} /></a>
        </>}
        {!tool && needsSetup(s) && 'Optional for Cursor loop checks.'}
      </div>;
    })}
    {fix && <div className="help">Already installed? Set the full path or reopen Nethos after changing PATH. After a new install, choose Rescan. Nethos leaves installation and system settings to you.</div>}
  </>;
}
