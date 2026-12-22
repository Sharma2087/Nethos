// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import './folder-access.css';

export interface FolderAccessIssue {
  path: string;
  code: 'EPERM' | 'EACCES';
  operation: 'read' | 'stat' | 'realpath';
}
export interface FolderAccessCapabilities {
  platform: string;
  canChooseFolder: boolean;
  canOpenSettings: boolean;
}
type FolderAccessAction = 'choose' | 'settings' | 'retry';
type FolderAccessHost = {
  chooseAccessFolder: () => Promise<{ok: boolean; canceled: boolean; path?: string}>;
  openFolderAccessSettings: () => Promise<{ok: boolean}>;
};
type FolderAccessProps = {
  issues?: FolderAccessIssue[];
  error?: string;
  onRetry: () => void | Promise<void>;
  compact?: boolean;
};

export function isFolderAccessError(error?: string): boolean {
  return !!error && /\b(?:EPERM|EACCES)\b|permission denied|operation not permitted/i.test(error);
}

// Choosing a folder is only a request to the OS. Only the next scan can tell
// whether it is readable; cancellation must not imply a grant or start a scan.
export async function recoverFolderAccess(action: FolderAccessAction, host: FolderAccessHost, retry: FolderAccessProps['onRetry']): Promise<string> {
  if (action === 'settings') {
    const result = await host.openFolderAccessSettings();
    if (!result.ok) throw new Error('Could not open System Settings. Follow the steps below, then check access again.');
    return 'System Settings opened. Review folder access, then return here and check access again.';
  }
  if (action === 'choose') {
    const result = await host.chooseAccessFolder();
    if (result.canceled) return 'Folder selection canceled. Access has not been checked again.';
    if (!result.ok) throw new Error('Could not choose a folder. Follow the steps below, then check access again.');
    await retry();
    return 'Folder selected and access checked again. Any folders still blocked remain listed.';
  }
  await retry();
  return 'Access checked again. Any folders still blocked remain listed.';
}

function protectedFolder(issues: FolderAccessIssue[], error?: string): string | undefined {
  for (const path of [...issues.map(issue => issue.path), error ?? '']) {
    const match = path.match(/(?:\/Users\/[^/]+\/|~\/)(Documents|Desktop|Downloads)(?:\/|$)/);
    if (match) return match[1];
  }
  return undefined;
}

export function FolderAccessPanel({ issues = [], error, compact, capabilities, busy, status, problem, capabilitiesUnavailable, onAction }: Omit<FolderAccessProps, 'onRetry'> & {
  capabilities?: FolderAccessCapabilities;
  busy?: FolderAccessAction;
  status?: string;
  problem?: string;
  capabilitiesUnavailable?: boolean;
  onAction: (action: FolderAccessAction) => void;
}) {
  const folder = protectedFolder(issues, error);
  const mac = capabilities?.platform === 'darwin' || !!folder;
  const paths = [...new Set(issues.map(issue => issue.path))];
  const recovery = <>
    {mac ? <>
      {!compact && <p>macOS remembers “Don’t Allow”. Checking again cannot force the original permission dialog to appear.</p>}
      <p>In <strong>System Settings → Privacy &amp; Security → Files and Folders → Nethos</strong>, allow {folder ? `${folder} Folder` : 'the folder you want Nethos to read'}, then check access again.</p>
      {capabilities?.canChooseFolder && <p>{compact ? 'For access to a single project, choose its folder below.' : 'You can also choose the project folder in the macOS folder picker. macOS controls whether another permission prompt appears.'}</p>}
      {!folder && <p>If the folder is not listed there, check that your account can read it in Finder’s Get Info → Sharing &amp; Permissions.</p>}
    </> : <p>Check that your account can read the project folder and its Git metadata, then check access again. If a system permission was denied, enable folder access in your system’s privacy settings.</p>}
    {!!paths.length && <details className="folder-access-details"><summary>Folders Nethos could not read ({paths.length})</summary>
      <ul>{paths.map(path => <li key={path}><code>{path}</code></li>)}</ul>
    </details>}
    {error && <details className="folder-access-details"><summary>Error details</summary><p>{error}</p></details>}
    {capabilitiesUnavailable && <p className="folder-access-feedback">Native recovery controls are unavailable here. Follow the steps above, then check access again.</p>}
    <div className="folder-access-actions">
      {capabilities?.canChooseFolder && <button className="btn primary" disabled={!!busy} onClick={() => onAction('choose')}>{busy === 'choose' ? 'Choosing folder…' : 'Choose project folder…'}</button>}
      {capabilities?.canOpenSettings && <button className="btn" disabled={!!busy} onClick={() => onAction('settings')}>{busy === 'settings' ? 'Opening settings…' : 'Open Files and Folders settings'}</button>}
      <button className="btn" disabled={!!busy} onClick={() => onAction('retry')}>{busy === 'retry' ? 'Checking access…' : 'Check access again'}</button>
    </div>
    {status && <p className="folder-access-feedback" role="status" aria-live="polite">{status}</p>}
    {problem && <p className="folder-access-feedback" role="alert">{problem}</p>}
  </>;
  if (compact) return <details className="folder-access folder-access-compact" aria-busy={!!busy}
    onKeyDown={e=>{
      if (e.key!=='Escape' || !e.currentTarget.open || e.nativeEvent.isComposing) return;
      e.stopPropagation();
      e.currentTarget.open=false;
      e.currentTarget.querySelector('summary')?.focus();
    }}>
    <summary>Review folder access <span>{paths.length} blocked {paths.length===1 ? 'path' : 'paths'}</span></summary>
    <div className="folder-access-recovery">{recovery}</div>
  </details>;
  return <section className="folder-access" aria-label="Folder access" aria-busy={!!busy}>
    <h2>Nethos needs access to a project folder</h2>
    <p>Nethos couldn’t read a project folder. This does not mean its threads or files were deleted.</p>
    {recovery}
  </section>;
}

export function FolderAccessNotice(props: FolderAccessProps) {
  const [capabilities, setCapabilities] = useState<FolderAccessCapabilities>();
  const [capabilitiesUnavailable, setCapabilitiesUnavailable] = useState(false);
  const [busy, setBusy] = useState<FolderAccessAction>();
  const [status, setStatus] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const mounted = useRef(true);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let canceled = false;
    api.folderAccess().then(result => { if (!canceled) setCapabilities(result); }, () => { if (!canceled) setCapabilitiesUnavailable(true); });
    return () => { canceled = true; mounted.current = false; };
  }, []);
  const onAction = async (action: FolderAccessAction) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(action); setStatus(undefined); setProblem(undefined);
    try {
      const result = await recoverFolderAccess(action, api, props.onRetry);
      if (mounted.current) setStatus(result);
    } catch (error) {
      if (mounted.current) setProblem(error instanceof Error ? error.message : 'Could not check folder access. Please try again.');
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(undefined);
    }
  };
  return <FolderAccessPanel {...props} capabilities={capabilities} capabilitiesUnavailable={capabilitiesUnavailable} busy={busy} status={status} problem={problem} onAction={onAction}/>;
}
