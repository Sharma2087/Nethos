// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { api, type ProviderInfo } from '../api';
import { Icon } from '../icons';
import './ask-composer.css';

/**
 * The one box you ask from, shared by a project's Ask and Home's ask across projects. The text
 * goes on top; along the bottom edge sit what the question is about (left) and how it is
 * answered (right): quick or deep, which provider and model, and send. Each of those is a quiet
 * button that opens a small panel; nothing is spread out around the box.
 */

const Chevron = () => (
  <svg className="composer-chevron" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 3.75 5 6.5l3-2.75" />
  </svg>
);

/** A button on the composer's edge that opens a small panel. Escape or a click outside closes it. */
export function ComposerMenu({
  label,
  title,
  children,
  align = 'left',
  drop = 'up',
  disabled,
  tone,
  onOpen,
}: {
  label: ReactNode;
  /** Says what the panel is for; also the button's tooltip. */
  title: string;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'left' | 'right';
  /** Which way the panel opens: up when the composer sits at the bottom of the page, down when it sits at the top. */
  drop?: 'up' | 'down';
  disabled?: boolean;
  tone?: 'problem';
  /** Called each time the panel opens, for a panel that reads what it shows only when asked. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      ref.current?.querySelector<HTMLButtonElement>('.composer-chip')?.focus();
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);
  return (
    <div className={`composer-menu ${align} ${drop}`} ref={ref}>
      <button type="button" className={`composer-chip${tone ? ` ${tone}` : ''}${open ? ' open' : ''}`} aria-haspopup="dialog" aria-expanded={open} title={title} disabled={disabled} onClick={() => { if (!open) onOpen?.(); setOpen(!open); }}>
        {label}
        <Chevron />
      </button>
      {open && (
        <div className="composer-pop" role="dialog" aria-label={title}>
          {typeof children === 'function' ? children(() => setOpen(false)) : children}
        </div>
      )}
    </div>
  );
}

// A suggestion is an editable draft. Only the composer's send action starts a request.
export function QuestionIdeas({ questions, composer, write, draft, busy, drop }: {
  questions: readonly string[];
  composer: RefObject<HTMLTextAreaElement>;
  write: (text: string) => void;
  draft: string;
  busy: boolean;
  drop?: 'up' | 'down';
}) {
  return <ComposerMenu drop={drop} title={draft ? 'Clear your draft to use an idea' : 'Ideas for a question'}
    disabled={busy || !!draft}
    label={<><Icon name="bolt" size={14} /><span className="composer-chip-text">Ideas</span></>}>
    {(close) => <>
      <div className="composer-pop-title">Choose a draft</div>
      {questions.map(question => <ComposerOption key={question} on={false} onClick={() => {
        close();
        write(question);
        composer.current?.focus();
      }}>{question}</ComposerOption>)}
    </>}
  </ComposerMenu>;
}

/** A menu option shows a tick beside the current choice. */
export function ComposerOption({ on, onClick, children, note, disabled, role = 'radio' }: { on: boolean; onClick: () => void; children: ReactNode; note?: ReactNode; disabled?: boolean; role?: 'radio' | 'checkbox' }) {
  return (
    <button type="button" className={`composer-option${on ? ' on' : ''}`} role={role === 'radio' ? 'menuitemradio' : 'menuitemcheckbox'} aria-checked={on} disabled={disabled} onClick={onClick}>
      <span className="composer-tick" aria-hidden="true">
        {on ? '✓' : ''}
      </span>
      <span className="composer-option-text">
        <span>{children}</span>
        {note && <span className="muted composer-option-note">{note}</span>}
      </span>
    </button>
  );
}

/** Quick or Deep, as two small words rather than a control of its own. */
export function ModeSwitch({ mode, setMode, disabled, hints }: { mode: 'quick' | 'deep'; setMode: (m: 'quick' | 'deep') => void; disabled?: boolean; hints: { quick: string; deep: string } }) {
  return (
    <div className="composer-mode" role="group" aria-label="How to answer">
      {(['quick', 'deep'] as const).map((m) => (
        <button key={m} type="button" className={mode === m ? 'sel' : ''} aria-pressed={mode === m} disabled={disabled} title={hints[m]} onClick={() => setMode(m)}>
          {m === 'quick' ? 'Quick' : 'Deep'}
        </button>
      ))}
    </div>
  );
}

/** What answers: a dot in the provider's colour, its name, the model, and the effort set apart. */
export function ModelLabel({ color, provider, model, effort, waiting }: { color?: string; provider: string; model?: string; effort?: string; waiting?: boolean }) {
  return (
    <span className="composer-model">
      <span className="composer-dot" style={{ background: color ?? 'var(--ink-3)' }} aria-hidden="true" />
      <span className="composer-provider">{provider}</span>
      {model && <span className="composer-model-name">{model}</span>}
      {effort && <span className="composer-effort">{effort}</span>}
      {waiting && <span className="muted">…</span>}
    </span>
  );
}

export function AskComposer({
  value,
  onChange,
  onSend,
  onStop,
  busy,
  canSend,
  placeholder,
  autoFocus,
  inputRef,
  left,
  right,
  note,
  rows = 2,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  busy: boolean;
  canSend: boolean;
  placeholder: string;
  autoFocus?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement>;
  /** What the question is about: project, branch, thread. */
  left?: ReactNode;
  /** How it is answered: mode, provider and model. */
  right?: ReactNode;
  /** One line under the box: a problem to fix before asking. */
  note?: ReactNode;
  rows?: number;
}) {
  const fallback = useRef<HTMLTextAreaElement>(null);
  const area = inputRef ?? fallback;
  // Grow with the text, up to a third of the window; then scroll.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, Math.max(120, window.innerHeight * 0.33))}px`;
  }, [value]);
  return (
    <div className="composer-wrap">
      <div className="composer-card" onClick={(e) => e.target === e.currentTarget && area.current?.focus()}>
        <textarea
          ref={area}
          rows={rows}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label={placeholder.replace(/…$/, '')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (canSend && !busy) onSend();
            }
          }}
        />
        <div className="composer-bar">
          <div className="composer-left">{left}</div>
          <div className="composer-right">
            {right}
            {busy ? (
              <button type="button" className="composer-send stop" aria-label="Stop" title="Stop" onClick={onStop}>
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <button type="button" className="composer-send" aria-label="Ask" title="Ask (Enter)" disabled={!canSend} onClick={onSend}>
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M7 11.5v-9M3 6.2l4-3.9 4 3.9" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </div>
      {note && <div className="composer-note">{note}</div>}
    </div>
  );
}


/**
 * The line under the box when the chosen provider cannot answer. A provider that only needs its
 * own sign-in gets a button that opens Terminal on that tool's sign-in command; the sign-in itself
 * never passes through this window. Coming back to the window checks again.
 */
export function ProviderProblem({ info, text, recheck, checking, notify }: {
  info?: ProviderInfo;
  text: string;
  recheck: () => void;
  checking?: boolean;
  notify: (message: string) => void;
}) {
  const [opening, setOpening] = useState(false);
  const [command, setCommand] = useState<string>();
  const again = useRef(recheck);
  again.current = recheck;
  useEffect(() => {
    const onFocus = () => again.current();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  const needsSignIn = !!info?.signIn;
  const signIn = async () => {
    if (!info) return;
    setOpening(true);
    try {
      const r = await api.providerSignIn(info.id);
      setCommand(r.command);
      notify(r.opened ? 'Terminal opened. Finish signing in there; this checks again when you come back.' : 'Run the command shown in a terminal to sign in.');
    } catch (e) { notify(String((e as Error).message ?? e)); }
    finally { setOpening(false); }
  };
  return <span role="status" className="composer-problem">
    {needsSignIn ? `${info!.label.replace(/ \(.*\)$/, '')} needs its own sign-in.` : text}{' '}
    {needsSignIn && <button className="composer-signin" disabled={opening} onClick={signIn} title="Opens Terminal and runs the tool’s own sign-in command. Nethos never sees your password or token.">Sign in…</button>}{' '}
    <button className="link-quiet" disabled={checking} onClick={recheck}>Check again</button>
    {needsSignIn && command && <span className="composer-problem-how"> Running <code>{command}</code> in Terminal.</span>}
  </span>;
}
