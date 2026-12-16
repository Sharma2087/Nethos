// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { BrandMark } from '../BrandMark';
import { useEffect, useState } from 'react';
import { api, type AgentDoor as Door } from '../api';
import { ToolTag } from '../bits';
import { Icon } from '../icons';
import { checkInBlock } from '../../../src/core/record/checkin';
import { ago } from '../format';

const WHAT: Record<string, string> = {
  context: 'read its briefing',
  inbox: 'checked for messages',
  who: 'asked who is on a branch',
  overlaps: 'asked what collides',
  ready: 'asked whether a branch is ready',
  decisions: 'looked up decisions',
  landed: 'asked what merged',
  claim: 'said which files it will change',
  note: 'left a note',
  report: 'filed a report',
  needs: 'asked what needs you',
  portfolio: 'read the project table',
  track: 'closed or reopened work here',
};

/**
 * How to let agents use Nethos. It shows the command for each agent and runs nothing:
 * Nethos never edits an agent's configuration to connect itself.
 */
export function AgentDoorCard({ notify }: { notify: (m: string) => void }) {
  const [door, setDoor] = useState<Door>();
  const [setup, setSetup] = useState(false);
  const [client, setClient] = useState<'claude'|'codex'>('claude');
  useEffect(() => {
    api.agentDoor().then(setDoor, () => setDoor(undefined));
  }, []);
  if (!door) return null;
  const copy = async (text: string, message = 'Copied. Paste it in a terminal.') => {
    try { await navigator.clipboard.writeText(text); notify(message); }
    catch { notify('Select the text and copy it manually.'); }
  };
  const command = (text: string, label: string) => <div className="access-command">
    <code>{text}</code><button className="btn small" aria-label={'Copy ' + label + ' command'} onClick={() => copy(text)}>Copy command</button>
  </div>;

  return <section className="agent-access" aria-labelledby="agent-access-title">
    <div className="access-heading">
      <span className="agent-mark"><BrandMark name="mcp" size={21}/></span>
      <div><h2 id="agent-access-title">Let your agents use Nethos</h2>
        <p>Give Claude Code or Codex a view of its project’s branches, overlapping work and decisions.</p></div>
      <button className="btn small surface-action" aria-expanded={setup} aria-controls="agent-access-setup" onClick={()=>setSetup(!setup)}>
        {setup?'Hide setup':'Set up an agent'}<Icon name={setup?'chevronDown':'chevronRight'} size={14}/>
      </button>
    </div>
    {!door.exists && <p className="tag warn">The nethos command is missing at {door.bin}. Build or reinstall Nethos first.</p>}
    <div id="agent-access-setup" className="access-setup" hidden={!setup}>
      <div className="access-clients" role="group" aria-label="Agent setup command">
        <button aria-pressed={client==='claude'} onClick={()=>setClient('claude')}><BrandMark name="claude"/>Claude Code</button>
        <button aria-pressed={client==='codex'} onClick={()=>setClient('codex')}><BrandMark name="codex"/>Codex</button>
      </div>
      <p className="small">Run this command in your terminal. The connection reads project context and records claims, notes and reports in Nethos.</p>
      {command(door[client],client==='claude'?'Claude Code':'Codex')}
      <p className="muted small">Cursor setup is unverified.</p>
      <details className="access-detail"><summary>Tell your agents to check in</summary>
        <p>Paste this block into your project’s AGENTS.md or CLAUDE.md to request check-ins.</p>
        <textarea className="field mono" readOnly value={checkInBlock()} rows={8} aria-label="Nethos check-in block"/>
        <button className="btn small" onClick={()=>copy(checkInBlock(),'Copied. Paste it into AGENTS.md or CLAUDE.md.')}>Copy check-in block</button>
      </details>
      <details className="access-detail"><summary>One agent for all projects</summary>
        <p>This connection reads across projects and can close or reopen work in Nethos. Project scope guides the agent’s work. Local processes running as you can still find the app.</p>
        {command(door.manager,'cross-project')}
        <p>The agent connection excludes sending, drafts, settings, connected tools, credentials, transcripts and your Inbox.</p>
      </details>
    </div>
    <div className="access-activity">
      {door.seen.length ? <details><summary>Seen from agents <span>· {door.seen.length} {door.seen.length===1?'thread':'threads'}</span></summary>
        {door.seen.map(c=>{
          const tool=c.thread?.split(':')[0];
          return <div key={`${c.thread}${c.at}`} className="srow">
            {tool?<ToolTag tool={tool}/>:<span className="tag">Agent</span>}
            <span className="mono small" title={c.thread}>{c.thread?c.thread.slice(c.thread.indexOf(':')+1,c.thread.indexOf(':')+9):'Unknown thread'}</span>
            <span className="muted small">{WHAT[c.what]??c.what}{c.project?` · ${c.project.replace(/-[A-Za-z0-9_-]{6}$/, '')}`:''} · {ago(c.at)} ago</span>
          </div>;
        })}
      </details> : <span><Icon name="activity" size={14}/> No agent check-ins yet</span>}
    </div>
  </section>;
}
