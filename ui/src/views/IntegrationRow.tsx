// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons';
import './inbox-setup.css';

const marks = { channels: 'hash', mail: 'mail', issues: 'layers', tool: 'plug' } satisfies Record<string, IconName>;
export type IntegrationKind = keyof typeof marks;

export function IntegrationMark({ kind }: { kind: IntegrationKind }) {
  return <span className={'integration-mark mark-' + kind}><Icon name={marks[kind]} size={18} /></span>;
}

export function IntegrationRow({ kind, title, children, actions }: { kind: IntegrationKind; title: string; children: ReactNode; actions?: ReactNode }) {
  return <div className="integration-row">
    <IntegrationMark kind={kind} />
    <div className="integration-copy"><strong>{title}</strong>{children}</div>
    {actions && <div className="integration-actions">{actions}</div>}
  </div>;
}

export function SetupHeading({ title, scope, close }: { title: string; scope: string; close: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <header className="setup-heading">
    <div><h3 tabIndex={-1} ref={heading}>{title}</h3><span className="setup-scope"><Icon name="folder" size={13}/>{scope}</span></div>
    <button type="button" className="setup-close" onClick={close} aria-label="Close setup"><Icon name="close" size={17}/></button>
  </header>;
}
