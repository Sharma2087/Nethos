// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { sourceMark } from '../BrandMark';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type FollowItem, type FollowView } from '../api';
import type { ReaderDetail } from '../../../src/core/follow/types';
import { Icon } from '../icons';
import { since } from '../format';
import { IntegrationMark } from './IntegrationRow';
import './reader.css';
import { groupedRows, IssueLine, JiraControls, estimate } from './JiraFollow';

type Source = FollowView['sources'][number];
type Item = FollowItem & { match?: string };
type Update = (action: 'jira-update' | 'track' | 'drafts' | 'done', args: Record<string, unknown>, notice?: string) => Promise<void>;
export type LocalDrafts = Map<string, { text: string; include: boolean; context: boolean }>;
type Props = {
  drafts: LocalDrafts;
  project: string;
  view: FollowView;
  items: Item[];
  update: Update;
  initialMessage?: string;
  showAllSprints?: boolean;
};
const reference = ({ id, at }: Item) => ({ id, at });
const version = (i: Item) => JSON.stringify([i.id, i.at, i.messageId]);
const stamp = (at: number) =>
  new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const mark = (s?: Source) =>
  s?.purpose === 'email' || s?.binding?.scope.service === 'gmail' || s?.tools?.some((t) => /mail|outlook/i.test(t))
    ? 'mail'
    : s?.kind === 'slack' || s?.binding?.scope.service === 'slack' || s?.tools?.some((t) => /slack/i.test(t))
      ? 'channels'
      : 'issues';

function messageMark(source?: Source, label?: string) {
  if (label === 'Gmail' || label === 'Outlook' || label === 'Slack' || label === 'Jira') return label.toLowerCase();
  return sourceMark(source);
}

function original(url?: string) {
  if (!url) return;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' || u.username || u.password) return;
    const host = u.hostname;
    const label = /(^|\.)slack\.com$/.test(host)
      ? 'Slack'
      : host === 'mail.google.com'
        ? 'Gmail'
        : /^outlook\.(office365\.com|office\.com|live\.com|cloud\.microsoft)$/.test(host)
          ? 'Outlook'
          : host.endsWith('.atlassian.net')
            ? 'Jira'
            : host;
    return { url: u.href, label };
  } catch {
    return;
  }
}

function externalPreference(project: string) {
  try {
    return localStorage.getItem('nethos-reader:' + project) === 'external';
  } catch {
    return false;
  }
}

// All shortcuts use the same project preference. Only recognized mail links
// can skip the reader. The original is still available inside the reader.
export function mailTarget(project: string, url?: string, external = externalPreference(project)) {
  if (!external) return;
  const link = original(url);
  return link && (link.label === 'Gmail' || link.label === 'Outlook') ? link : undefined;
}

export function readMessage(project: string, url: string | undefined, inside: () => void, external?: boolean) {
  const link = mailTarget(project, url, external);
  if (link) window.open(link.url, '_blank', 'noopener,noreferrer');
  else inside();
}

function Summary({
  project,
  items,
  view,
  update,
  external,
  setExternal,
}: Props & { external: boolean; setExternal: (on: boolean) => void }) {
  const provider = view.suggestions;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [setup, showSetup] = useState(false);
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  if (!provider) return null;
  const run = async () => {
    const c = (controller.current = new AbortController());
    setBusy(true);
    setError('');
    try {
      const result = await api.followAssist(
        project,
        { action: 'summary', items: items.slice(0, 20).map(reference), providerKey: provider.key },
        c.signal,
      );
      if (!c.signal.aborted) setText(result.text);
    } catch (e) {
      if (!c.signal.aborted) setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="inbox-brief" aria-label="Inbox assistance">
      <div className="reader-line">
        <button
          className="btn small ghost"
          title="Send the first 20 visible excerpts to your answer provider and highlight questions, blockers and deadlines"
          disabled={busy || !items.length}
          onClick={run}
        >
          <Icon name="activity" size={15} />
          {busy ? 'Summarizing…' : text ? 'Update summary' : 'Summarize'}
        </button>
        <span>
          {Math.min(20, items.length)} {items.length > 20 ? 'of ' + items.length + ' ' : ''}saved{' '}
          {items.length === 1 ? 'excerpt' : 'excerpts'} · {provider.provider}
        </span>
        <button
          className="btn small ghost reader-end"
          title="Reading preferences and automatic drafts"
          aria-expanded={setup}
          onClick={() => showSetup(!setup)}
        >
          <Icon name="sliders" size={14} /> Auto drafts {provider.auto ? 'on' : 'off'}
        </button>
      </div>
      {setup && (
        <div className="reader-preferences">
          <label className="reader-line">
            Open email in
            <select
              className="field small"
              value={external ? 'external' : 'inside'}
              onChange={(e) => setExternal(e.target.value === 'external')}
            >
              <option value="inside">Nethos</option>
              <option value="external">Gmail or Outlook when linked</option>
            </select>
          </label>
          <div className="reader-setting">
            <span>
              When you open mail or a Slack post here, {provider.provider} receives the saved sender, source and excerpt to
              suggest a reply. Applies to this Inbox only. Uses model quota. Nothing is sent to recipients.
            </span>
            <button
              className="btn small"
              onClick={async () => {
                await update('drafts', { id: provider.key, on: !provider.auto });
                showSetup(false);
              }}
            >
              {provider.auto ? 'Turn off' : 'Enable auto drafts'}
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {text && (
        <div className="reader-setting" role="status">
          <span>{text}</span>
          <button className="btn small ghost" onClick={() => setText('')}>
            Dismiss
          </button>
        </div>
      )}
    </section>
  );
}

type PaneProps = {
  item: Item;
  source?: Source;
  project: string;
  view: FollowView;
  close: () => void;
  update: Update;
  drafts: LocalDrafts;
  auto: boolean;
};
function MessagePane({ item, source, project, view, close, update, drafts, auto }: PaneProps) {
  const id = JSON.stringify([version(item), view.suggestions?.key]);
  const saved = drafts.get(id);
  const provider = view.suggestions;
  const tracked = view.tracked?.includes(item.id);
  const [detail, display] = useState<ReaderDetail>();
  const [thread, extend] = useState(false);
  const [waiting, wait] = useState(false);
  const [error, report] = useState('');
  const [draft, edit] = useState(saved?.text);
  const [writing, write] = useState(false);
  const [issue, setIssue] = useState('');
  const [copied, copy] = useState(false);
  const [include, includeText] = useState(saved?.include ?? false);
  const [context, includeContext] = useState(saved?.context ?? false);
  const composer = useRef<HTMLElement>(null);
  const detailRequest = useRef<AbortController>();
  const modelRequest = useRef<AbortController>();
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const link = original(item.url);
  const kind = mark(source);
  const stale = source?.status.error || source?.status.refreshNeeded;
  const read = source?.kind === 'slack' || (source?.kind === 'codex' && kind !== 'issues');
  const canDraft = provider && source && !stale && kind !== 'issues';
  const saveDraft = (value: string) => {
    if (drafts.size >= 30 && !drafts.has(id)) drafts.delete(drafts.keys().next().value!);
    drafts.set(id, { text: value, include, context });
    edit(value);
    copy(false);
  };
  const load = async (conversation = false) => {
    detailRequest.current?.abort();
    const c = (detailRequest.current = new AbortController());
    wait(true);
    report('');
    if (!saved && draft === undefined) includeText(false);
    try {
      const result = await api.followDetail(project, reference(item), conversation, c.signal);
      if (!c.signal.aborted) {
        display(result);
        extend(conversation);
      }
    } catch (e) {
      if (!c.signal.aborted) report((e as Error).message);
    } finally {
      if (!c.signal.aborted) wait(false);
    }
  };
  const compose = async (automatic = false) => {
    if (!canDraft || writing) return;
    const c = (modelRequest.current = new AbortController());
    write(true);
    setIssue('');
    try {
      const result = await api.followAssist(
        project,
        {
          action: 'draft',
          items: [reference(item)],
          providerKey: provider.key,
          automatic,
          includeBrief: !automatic && context,
          evidence: !automatic && include ? detail?.evidence : undefined,
        },
        c.signal,
      );
      if (!c.signal.aborted) {
        saveDraft(result.text);
        if (!automatic) requestAnimationFrame(() => editor.current?.focus());
      }
    } catch (e) {
      if (!c.signal.aborted) setIssue((e as Error).message);
    } finally {
      if (!c.signal.aborted) write(false);
    }
  };
  // Mount only after an explicit selection. Background refreshes and enabling a
  // preference must never initiate a model request for an already open message.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    const start = window.setTimeout(() => {
      if (read && !stale) void load();
      if (auto && provider?.auto && draft === undefined) void compose(true);
    }, 100);
    return () => {
      clearTimeout(start);
      detailRequest.current?.abort();
      modelRequest.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!provider?.auto && auto) {
      modelRequest.current?.abort();
      write(false);
    }
  }, [provider?.auto]);
  return (
    <article
      className="reader-pane"
      aria-label="Message reader"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && e.target !== editor.current) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="reader-options">
        <button className="btn small ghost" onClick={close} aria-label="Back to messages">
          <Icon name="chevronLeft" size={16} />
          Back
        </button>
        {canDraft && (
          <button
            className="btn small ghost draft-jump"
            onClick={() => {
              if (editor.current) editor.current.focus();
              else {
                composer.current?.scrollIntoView({ block: 'nearest' });
                composer.current?.querySelector('button')?.focus({ preventScroll: true });
              }
            }}
          >
            {writing ? 'Drafting…' : draft !== undefined ? 'View draft' : 'Reply'}
          </button>
        )}
        <button
          className="btn small ghost reader-end"
          aria-pressed={!!tracked}
          onClick={() => update('track', { ...reference(item), on: !tracked })}
        >
          {tracked ? 'Untrack' : 'Track'}
        </button>
        <button
          className="btn small ghost"
          onClick={() => update('done', { ids: [item.id], mute: true }, 'Muted. Restore under Done and muted.')}
        >
          Mute
        </button>
        <button
          className="btn small"
          onClick={() => update('done', { ids: [item.id] }, 'Done. New activity brings it back.')}
        >
          <Icon name="check" size={15} />
          Done
        </button>
      </div>
      <div className="reader-body" tabIndex={0} aria-label="Conversation">
        <div className="reader-line">
          <IntegrationMark kind={kind} brand={messageMark(source, link?.label)} />
          <span>
            {item.where} · {stamp(item.at)}
          </span>
        </div>
        <h3 ref={heading} tabIndex={-1}>
          {kind === 'channels' && detail ? 'Slack conversation' : item.title}
        </h3>
        {item.jira && <div className="jira-detail">
          <div>{[item.snippet,item.jira.sprint?.name,item.jira.epic?.id,estimate(item),item.jira.unassigned?'Unassigned':item.jira.assignee].filter(Boolean).join(' · ')}</div>
          {!stale && !item.match && source?.binding?.fingerprints?.['atlassian.editJiraIssue'] &&
            (item.jira.unassigned || item.jira.points===null) &&
            <JiraControls project={project} item={item} update={update}/>}
        </div>}
        {item.match && <p className="reader-note">Shared · matched “{item.match}”</p>}
        {item.newerReply && !detail && <p className="reader-note">Showing the original post. The time reflects a newer reply.</p>}
        {item.why && <p>{item.why}</p>}
        {stale && <p className="reader-note">Last saved result. Refresh this source before drafting.</p>}
        {detail ? (
          detail.parts.map((part, n) => (
            <div className="reader-part" key={n}>
              <div className="reader-line">
                <b>{part.from || item.from}</b>
                {part.at && <time>{stamp(part.at)}</time>}
              </div>
              <p>{part.text || 'No message text.'}</p>
            </div>
          ))
        ) : item.jira ? null : (
          <div className="reader-part">
            <b>{item.from}</b>
            {item.snippet && <p>{item.snippet}</p>}
          </div>
        )}
        {waiting && (
          <p className="reader-note" role="status">
            Reading {kind === 'mail' ? 'mail' : 'replies'}…
          </p>
        )}
        {error && (
          <p role="alert" className="reader-note">
            {error}
          </p>
        )}
        {detail?.note && <p className="reader-note">{detail.note}</p>}
        {!item.jira && !detail && !waiting && !stale && (
          <p className="reader-note">
            Saved excerpt{link ? ' · Open the original for full details.' : ' · No original link was supplied.'}
          </p>
        )}
        <div className="reader-line">
          {detail && !thread && !waiting && source?.binding?.fingerprints['gmail.read_email_thread'] && (
            <button className="btn small" onClick={() => load(true)}>
              Read conversation
            </button>
          )}
          {error && !waiting && (
            <button className="btn small" onClick={() => load(!!detail)}>
              Retry
            </button>
          )}
          {link && (
            <a className="btn small ghost" href={link.url} target="_blank" rel="noreferrer">
              Open in {link.label}
              <Icon name="arrowUpRight" size={14} />
            </a>
          )}
        </div>
        {canDraft && (
          <section ref={composer} className="reader-compose" aria-label="Reply draft">
            {draft === undefined && !writing && (
              <>
                <div className="reader-line">
                  <button className="btn small" onClick={() => compose()}>
                    Draft reply
                  </button>
                  <span>
                    {provider.provider} · {include ? 'displayed text' : 'saved excerpt'}
                    {context ? ' + project brief' : ''}
                  </span>
                </div>
                {detail?.evidence && (
                  <label>
                    <input
                      type="checkbox"
                      checked={include}
                      disabled={waiting}
                      onChange={(e) => includeText(e.target.checked)}
                    />{' '}
                    Include displayed text
                  </label>
                )}
                {provider.briefAvailable && (
                  <label>
                    <input type="checkbox" checked={context} onChange={(e) => includeContext(e.target.checked)} /> Include
                    shared project brief
                  </label>
                )}
              </>
            )}
            {writing && (
              <div className="reader-line" role="status">
                Drafting with {provider.provider}…
                <button
                  className="btn small ghost"
                  onClick={() => {
                    modelRequest.current?.abort();
                    write(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            )}
            {issue && <p role="alert">{issue}</p>}
            {draft !== undefined && (
              <>
                <label className="reader-line" htmlFor="inbox-reply">
                  <b>Reply draft</b> · {provider.provider} · {include ? 'displayed text' : 'saved excerpt'}
                  {context ? ' + project brief' : ''}
                </label>
                <textarea
                  id="inbox-reply"
                  className="field"
                  ref={editor}
                  value={draft}
                  rows={5}
                  maxLength={8000}
                  onChange={(e) => saveDraft(e.target.value)}
                />
                <div className="reader-line">
                  <button
                    className="btn small primary"
                    disabled={!draft.trim()}
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(draft);
                        copy(true);
                      } catch {
                        editor.current?.select();
                        setIssue('Select the text and copy it with the keyboard.');
                      }
                    }}
                  >
                    {copied ? 'Copied' : 'Copy draft'}
                  </button>
                  <button
                    className="btn small ghost"
                    onClick={() => {
                      drafts.delete(id);
                      edit(undefined);
                      setIssue('');
                      includeText(false);
                      includeContext(false);
                    }}
                  >
                    Discard
                  </button>
                </div>
              </>
            )}
            <small>Review and send in your own app. Drafts stay here until you leave this Inbox.</small>
          </section>
        )}
      </div>
    </article>
  );
}

export function InboxReader(props: Props) {
  const { project, items, view, update } = props;
  const [selected, select] = useState(props.initialMessage);
  const drafts = props.drafts;
  const prefKey = 'nethos-reader:' + project;
  const [external, setExternal] = useState(() => externalPreference(project));
  const [preferenceError, warn] = useState(false);
  const last = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const sources = [...view.sources, ...(view.sharedSources ?? [])];
  const source = (i: Item) => sources.find((s) => s.id === i.sourceId);
  const active = items.find((i) => i.id === selected);
  const config = view.suggestions;
  const [opened, setOpened] = useState('');
  const openKey = (i: Item) =>
    JSON.stringify([version(i), config?.key, source(i)?.status.error, source(i)?.status.refreshNeeded]);
  const close = () => {
    select(undefined);
    requestAnimationFrame(() => {
      if (last.current?.isConnected) last.current.focus({ preventScroll: true });
      else list.current?.focus();
    });
  };
  useEffect(() => {
    if (!active && selected) close();
  }, [!!active, selected]);
  const summaryKey = JSON.stringify([config?.key, ...items.slice(0, 20).map((i) => [version(i), source(i)?.status.error])]);
  return (
    <>
      <Summary
        key={summaryKey}
        {...props}
        external={external}
        setExternal={(on) => {
          setExternal(on);
          try {
            localStorage.setItem(prefKey, on ? 'external' : 'inside');
            warn(false);
          } catch {
            warn(true);
          }
        }}
      />
      {preferenceError && <p role="status">This preference only applies while this Inbox is open.</p>}
      <div className={'reader-layout' + (active ? ' reading' : '')}>
        <div className="reader-list" ref={list} role="region" aria-label="Messages" tabIndex={0}>
          {groupedRows(items,(i) => {
            const s = source(i);
            const tracked = view.tracked?.includes(i.id);
            const externalMail = mailTarget(project, i.url, external);
            return (
              <div key={i.id} className={'reader-row' + (i === active ? ' selected' : '')}>
                <button
                  className="reader-select"
                  title={externalMail ? 'Open in ' + externalMail.label : 'Read in Nethos'}
                  aria-current={i === active ? 'true' : undefined}
                  onClick={(e) => readMessage(project, i.url, () => {
                    last.current = e.currentTarget;
                    select(i.id);
                    setOpened(openKey(i));
                  }, external)}
                >
                  {i.jira ? <IssueLine item={i}/> : <><IntegrationMark kind={mark(s)} brand={messageMark(s, original(i.url)?.label)} size={17} />
                  <span className="reader-copy">
                    <span className="reader-sender">
                      <span>{i.from || i.where}</span>
                      <time>{since(i.at)}</time>
                    </span>
                    <b>{i.title}</b>
                    {i.snippet && <span>{i.snippet}</span>}
                    <span className="reader-source">
                      {i.newerReply && <strong>New reply · Original post · </strong>}
                      {tracked && <strong>Tracking · </strong>}
                      {i.kind === 'ask' && <strong>Needs reply · </strong>}
                      {i.where}
                      {externalMail && ' ↗'}
                      {s?.status.error && ' · Last saved'}
                    </span>
                  </span></>}
                </button>
                {!active && !i.jira && (
                  <div className="reader-quick">
                    <button
                      className="btn small ghost"
                      aria-pressed={!!tracked}
                      onClick={() => update('track', { ...reference(i), on: !tracked })}
                    >
                      {tracked ? 'Untrack' : 'Track'}
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={() => update('done', { ids: [i.id], mute: true }, 'Muted. Restore under Done and muted.')}
                    >
                      Mute
                    </button>
                    <button
                      className="btn small ghost"
                      onClick={() => update('done', { ids: [i.id] }, 'Done. New activity brings it back.')}
                    >
                      Done
                    </button>
                  </div>
                )}
              </div>
            );
          },i=>sources.length>1?source(i)?.label:undefined,i=>{
            const scope=source(i)?.binding?.scope;
            return props.showAllSprints && scope?.service==='jira' ? scope.sprints : undefined;
          })}
        </div>
        {active && (
          <MessagePane
            key={openKey(active)}
            project={project}
            item={active}
            source={source(active)}
            drafts={drafts}
            close={close}
            view={view}
            update={update}
            auto={opened === openKey(active)}
          />
        )}
      </div>
    </>
  );
}

/** Home can also contain sources that have no individual project. */
export function SharedMessage({ project, message, close }: { project: string; message: string; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, set] = useState<FollowView>();
  const [error, report] = useState('');
  const drafts = useRef<LocalDrafts>(new Map()).current;
  useEffect(() => {
    let alive = true;
    const node = dialog.current!;
    const previous = document.activeElement;
    node.showModal();
    node.focus({ preventScroll: true });
    api.follow(project).then(
      (v) => {
        if (alive) set(v);
      },
      () => {
        if (alive) report('Unable to load the shared Inbox.');
      },
    );
    return () => {
      alive = false;
      node.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [project]);
  const item = view?.items.find((i) => i.id === message);
  const update: Update = async (action, args) => {
    try {
      const next = await api.followDo(project, action, args);
      if (action === 'done') close();
      else set(next);
    } catch (e) {
      report((e as Error).message);
    }
  };
  return createPortal(
    <dialog
      ref={dialog}
      className="shared-reader"
      aria-label="Shared Inbox"
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {error && <p role="alert">{error}</p>}
      {view && item ? (
        <MessagePane
          item={item}
          source={view.sources.find((s) => s.id === item.sourceId)}
          project={project}
          view={view}
          drafts={drafts}
          auto={false}
          close={close}
          update={update}
        />
      ) : (
        <div className="reader-setting">
          <span>{view ? 'This message is no longer open.' : !error && 'Opening shared message…'}</span>
          <button className="btn small" onClick={close}>
            Close
          </button>
        </div>
      )}
    </dialog>,
    document.body,
  );
}
