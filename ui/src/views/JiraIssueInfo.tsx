// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState, type ReactNode } from 'react';
import type { JiraIssueDetail } from '../../../src/core/work/trackers/jira-detail';
import type { TrackerTicket } from '../../../src/core/work/trackers/types';
import { Icon } from '../icons';
import './jira-issues.css';

export interface IssueReader {
  projectId: string;
  readIssue: (project: string, key: string, url: string) => Promise<JiraIssueDetail>;
}

function IssueText({body, truncated}: {body:string; truncated?:boolean}) {
  const [more, setMore] = useState(false);
  const first = body.split('\n').slice(0, 6).join('\n').slice(0, 460);
  return <div className="ji-text">
    {more || first === body ? body : first.trimEnd() + '…'}
    {first !== body && <> <button type="button" className="ji-link" onClick={()=>setMore(!more)}>{more ? 'Show less' : 'Show more'}</button></>}
    {truncated && <div className="muted">Excerpt only. Open in Jira for the full text.</div>}
  </div>;
}

export function IssueContent({data}: {data: JiraIssueDetail}) {
  const {description, comments, totalComments, commentsPartial} = data;
  const descriptionState = description === undefined ? 'Description unavailable' : 'No description';
  const commentState = comments && !commentsPartial && !totalComments ? 'No comments' : 'Comments unavailable';
  if (!description && !comments?.length) return <span className="muted">{descriptionState} · {commentState}</span>;
  return <>
    {description ? <IssueText body={description} truncated={data.descriptionTruncated}/> :
      <span className="muted">{descriptionState}</span>}
    {comments?.length ? <details>
      <summary>{commentsPartial || (totalComments ?? 0) > comments.length
        ? 'Recent comments (' + comments.length + (totalComments != null ? ' of ' + totalComments : '') + ')'
        : 'Comments (' + comments.length + ')'}</summary>
      {comments.map((comment, i) => <div className="ji-comment" key={i}>
        <div><strong>{comment.author}</strong>
          {comment.at != null && <time dateTime={new Date(comment.at).toISOString()} title={new Date(comment.at).toLocaleString()}>
            {new Date(comment.at).toLocaleString(undefined,{month:'short', day:'numeric',hour:'numeric',minute:'2-digit'})}
          </time>}
        </div>
        <IssueText body={comment.body} truncated={comment.truncated}/>
      </div>)}
      {commentsPartial && <div className="muted">Open in Jira for the full discussion.</div>}
    </details> : <span className="muted">{commentState}</span>}
  </>;
}

// This component is mounted only on an explicit disclosure. Keep the bodies
// local to the open issue and ignore any late response after switching rows.
export function JiraIssueInfo({ticket, projectId, readIssue, children, actions}: IssueReader & {
  ticket:TrackerTicket; children?:ReactNode; actions?:ReactNode;
}) {
  const [result, setResult] = useState<JiraIssueDetail>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const { id, url } = ticket;
  useEffect(() => {
    if (!url) return;
    let current = true;
    setResult(undefined);
    setError('');
    readIssue(projectId, id, url).then(data => {
      if (!current) return;
      if (data.key !== id) throw new Error('Refresh Jira to verify this issue.');
      setResult(data);
    }).catch(e => {
      if (current) setError(e instanceof Error ? e.message : 'Could not load issue details.');
    });
    return () => { current = false; };
  }, [projectId, id, url, readIssue, attempt]);
  return <div className="ji-detail" role="region" aria-label={id + ' details'}>
    {children}
    {!url ? <span className="muted">Issue link unavailable</span> : error ?
      <div role="status">{error} <button className="ji-link" type="button" onClick={()=>retry(n=>n+1)}>Retry</button></div> :
      result?.key === id ? <IssueContent data={result}/> : <span className="muted" role="status">Reading {id}…</span>}
    <div className="ji-actions">
      {url && <a href={url} className="ji-link" target="_blank" rel="noreferrer">Open in Jira <Icon name="arrowUpRight" size={14}/></a>}
      {actions}
    </div>
  </div>;
}
