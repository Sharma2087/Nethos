// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import type { HomeItem } from '../api';
import { BranchName, toolLabel } from '../bits';
import { returningRequest } from '../homeActivity';
import { Icon } from '../icons';
import { CompareQuestions } from './CompareQuestions';
import { cleanText } from '../../../src/core/brief-highlights';

type Open = (id:string, tab:'chats') => void;

export const requestKey = (x:HomeItem) => JSON.stringify([x.projectId,x.id]);

/** A request may appear in several Home sections, and grouping can remount its neighbors. */
export function homeRequestReturn(opener: Element | null) {
  if (!(opener instanceof HTMLButtonElement) || !opener.dataset.homeRequest) return;
  const scope = '.hsec, .daily-brief, .home-intro';
  const section = opener.closest<HTMLElement>(scope);
  if (!section) return;
  const opened = opener.dataset.homeRequest;
  const rows = () => [...section.querySelectorAll<HTMLButtonElement>('[data-home-request]')]
    .filter(row => row.closest(scope) === section && row.getClientRects().length);
  const order = rows().map(row => row.dataset.homeRequest!);
  const recover = () => {
    if (opener.isConnected || !section.isConnected || document.activeElement !== document.body) return;
    const current = new Map(rows().map(row => [row.dataset.homeRequest!, row]));
    const key = returningRequest(order, opened, [...current.keys()]);
    const target = (key ? current.get(key) : undefined)
      ?? section.querySelector<HTMLElement>('.home-filters [aria-pressed=true], .home-filters h2, h2.home-quiet, :scope > .brief-head button, .home-sec-title')
      ?? section.closest('.main')?.querySelector<HTMLElement>('.home-toolbar h1');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'nearest',inline:'nearest'});
  };
  return () => {
    if (!opener.isConnected) return recover();
    // Escape can precede Home's refresh. Only follow the opener until the user moves on.
    if (document.activeElement === opener) {
      opener.addEventListener('blur', () => queueMicrotask(recover), {once:true});
    }
  };
}

export function openWaiting(x: HomeItem, open: Open, openThread: (id: string) => void) {
  if (x.threadId) openThread(x.threadId);
  else open(x.projectId, 'chats');
}

export function waitingBranches({reportedBranch,checkoutBranch,branch}: Pick<HomeItem,'reportedBranch'|'checkoutBranch'|'branch'>) {
  const branches: {label:string; name:string}[] = [];
  if (reportedBranch && reportedBranch !== checkoutBranch) branches.push({label:'Reported', name:reportedBranch});
  if (checkoutBranch) branches.push({label:checkoutBranch === reportedBranch ? '' : 'Checkout', name:checkoutBranch});
  if (!branches.length && branch) branches.push({label:'Last seen on', name:branch});
  return branches;
}

export function branchLabels(branches: ReturnType<typeof waitingBranches>) {
  return branches.map(({label,name}) => <span key={label} className="home-branch">
    {label && (label==='Reported' ? 'Thread reported' : label)+' '}<bdi><BranchName name={name}/></bdi>
  </span>);
}

// Only replace generic provider prompts. Preserve specific approval questions.
export function requestCopy(x: Pick<HomeItem,'where'|'snippet'|'approval'|'title'>) {
  const tool = x.where === 'claude' ? 'Claude Code' : toolLabel(x.where);
  const prompt = x.snippet?.trim();
  if (!x.approval) return {subject:prompt || x.title, origin:tool, preview:x.title};
  const subject = x.title || prompt || 'Approval requested';
  switch (prompt?.toLowerCase()) {
    case 'a plan to accept': return {subject, label:'Plan review', origin:'Review plan in '+tool};
    case 'a permission prompt': return {subject, label:'Permission request', origin:'Review permission in '+tool};
    case 'sign in':
    case 'a sign-in prompt': return {subject, label:'Sign-in request', origin:'Sign in to '+tool};
    case 'your approval':
    case 'your input':
    case 'an approval in cursor': return {subject, origin:'Review approval in '+tool};
    default: return {subject, origin:'Review in '+tool, preview:prompt};
  }
}

function groupable(item: HomeItem) {
  const prompt = item.question || item.snippet;
  return item.threadId && item.branch && !item.approval && prompt && prompt.length<=140 &&
    item.snippet && !item.snippet.includes('…') && cleanText(prompt)===prompt;
}

/** Keep Home's priority order. Only share a question across distinct, verified
 * branches with the same task, provider and complete set of choices. */
export function decisionGroups(items: HomeItem[]) {
  const groups: HomeItem[][] = [];
  for (const item of items) {
    const match = groupable(item) && groups.find(group=>{
      const first = group[0];
      return groupable(first) && first.projectId===item.projectId && first.where===item.where &&
        first.title===item.title && first.question===item.question && first.snippet===item.snippet &&
        group.every(x=>x.branch!==item.branch && x.threadId!==item.threadId);
    });
    if (match) match.push(item);
    else if (groups.length<2) groups.push([item]);
  }
  return groups;
}

export function Decision({items,open,openThread,choice}:{
  items: HomeItem[]; open: Open; openThread: (id:string)=>void;
  choice?:import('../api').ThreadDetail['suggestionProvider'];
}) {
  const x = items[0];
  const {origin,subject,preview} = requestCopy(x);
  const prompt = cleanText(x.approval ? preview : x.question || subject);
  const title = cleanText(x.title);
  const heading = (prompt && prompt.length<=140 && !prompt.endsWith('…') ? prompt : title) ||
    (x.approval ? 'Approval requested' : 'Question to review');
  const shared = items.length>1;
  const link = (item: HomeItem) => {
    const refs = waitingBranches(item);
    const action = item.threadId ? 'Open thread' : 'Opens project Threads';
    const label = [action,heading,origin,...refs.map(b=>(b.label+' '+b.name).trim())].join(' · ');
    return <button key={item.id} type="button" className="decision-link" aria-label={label} data-home-request={requestKey(item)}
      onClick={()=>openWaiting(item,open,openThread)}>
      <span>
        {!shared && <span className="decision-title">{heading}</span>}
        <span className="home-request">
          {!shared && <span>{origin}</span>}
          {branchLabels(refs)}
          {!item.threadId && <span>{action}</span>}
        </span>
      </span>
      <Icon name="chevronRight" size={14}/>
    </button>;
  };
  if (!shared) return link(x);
  return <>
    <span className="decision-title">{heading}</span>
    <span className="decision-links"><span>{origin}</span>{items.slice(0,2).map(link)}
      <CompareQuestions items={items} choice={choice} openThread={openThread}/>
    </span>
    {items.length>2 && <details>
      <summary>{items.length-2} more {items.length===3 ? 'branch' : 'branches'}</summary>
      <span className="decision-links">{items.slice(2).map(link)}</span>
    </details>}
  </>;
}
