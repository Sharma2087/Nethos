// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { HANDBOOK } from '../../../src/core/guide-handbook';
import { Icon, type IconName } from '../icons';
import { HelpMode, TutorialPlayer } from './Tutorial';
import './view-help.css';

type ProjectTab = 'overview' | 'chats' | 'coord' | 'inbox' | 'plan' | 'work' | 'health' | 'ask';
type Stop = [IconName, string];
type Flow = [Stop, Stop, Stop];
interface Topic { title: string; description: string; flow: Flow; action: string }
interface Section extends Topic { tab: ProjectTab }

function page(id: keyof typeof HANDBOOK, flow: Flow, action: string): Topic {
  return {title: HANDBOOK[id].name, description: HANDBOOK[id].summary, flow, action};
}

const pages: Record<ProjectTab, Topic> = {
  overview: page('overview', [['folder','Project'],['activity','Activity'],['layers','Widgets']], 'Select Filters to narrow the branch list. Waiting on you opens Threads. Merge order opens the saved plan. Ask for a widget adds a view to this project.'),
  chats: page('chats', [['folder','Project'],['message','Conversation'],['terminal','Reply']], 'Select a chat to read the latest exchange. The reply button tells you how it will be delivered. Select a Claude or Codex allowance badge to check the account’s limits and reset time.'),
  coord: page('coordinate', [['branch','Branches'],['message','Threads'],['check','Decisions']], 'Open Threads for a waiting question, Workstreams for a feature, or Project loop to coordinate a selected group.'),
  inbox: page('inbox', [['plug','Source'],['folder','Project match'],['mail','Message']], 'Open a matched item to inspect the conversation. Manage sources controls which channels and messages appear.'),
  plan: page('plan', [['plug','Work source'],['layers','Features'],['merge','Landing order']], 'Use Features to see dependencies and Forecast to estimate delivery. Merge order works with local branches even without a tracker. Connect issue sources in Trackers.'),
  work: page('work', [['folder','Checkout'],['branch','Branch'],['message','Thread']], 'Choose a branch to check its changes, linked conversations and merge readiness.'),
  health: page('health', [['branch','Branches'],['compare','Compare'],['merge','Merge check']], 'Under Branch risks, select Branch overlap. Select a file to inspect the diff and the original thread. Review both branches compares their objectives. Open Intelligent integration to check readiness and test compatible changes in isolation. Use Prepare integration checkout for manual work. Verify CI on the exact combined commit.'),
  ask: page('ask', [['folder','Scope'],['message','Question'],['layers','Answer']], 'Choose a project or branch, then Quick or Deep. From Merge order, inspect the attached snapshot before sending. For help with Nethos, open the guide reference under an answer.'),
};

function section(tab: ProjectTab, title: string, description: string, flow: Flow, action: string): Section {
  return {tab, title, description, flow, action};
}

const sections = {
  threads: section('coord','Threads','See which agent conversations in this project are working, waiting or ready for a decision.', [['terminal','Agent'],['message','Thread'],['check','Review']], 'A feature link suggests related work. Use Confirm a dependency when another thread needs this exact answer. Review next moves an item up without sending a reply.'),
  loop: section('coord','Project loop','Coordinate selected threads around a shared goal and a completion check.', [['layers','Goal and notes'],['branch','Branch evidence'],['check','Decision review']], 'Choose Set up with me for a guided draft. Describe what must still work and a counterexample to try. Save without starting leaves a new loop off. In Set up workflow, choose a Decision reviewer to examine new questions and branch conflicts during preview. Open Supporting evidence to see why it suggested an answer, asked a question or requested a check. Use Review both branches on a current conflict to inspect both objectives or ask the original thread directly. Pin your answer to inform the next review. Intelligent integration is separate. Watch follows two commits. Recommend checks both goals. Auto-integrate builds and tests an isolated candidate only after you opt in.'),
  workstreams: section('coord','Workstreams','Follow a feature from its tickets to the branches and agent conversations working on it.', [['layers','Feature'],['branch','Branch'],['message','Thread']], 'Find a feature, ticket or branch. Choose Mark reviewed to compare visible branch, thread, check and ticket changes on your next visit. This leaves approvals untouched.'),
  review: section('coord','Review old threads','Inspect older conversations and the evidence for keeping or closing them in Nethos.', [['message','Thread'],['branch','Git evidence'],['check','Review']], 'Check for unmerged or uncommitted work before deciding what to close.'),
  timeline: section('coord','Timeline','Read the project’s recorded agent activity in time order.', [['terminal','Agent'],['activity','Event'],['layers','History']], 'Use the event time and thread name to reconstruct when work changed hands.'),
  decisions: section('coord','Decisions','Review previous answers or share a short project brief with connected coding threads.', [['message','Question'],['check','Decision'],['layers','Record']], 'Open Shared context to set a goal, request a thread update or inspect check-ins. Review a reply before sharing it. Use Share with project beside an earlier answer. For AGENTS.md, select the answers or notes you want to copy. Search keeps your selection. With nothing selected, Copy includes up to 25 matching answers.'),
  rules: section('coord','Rules','Set the project guidance Nethos uses to prepare answers for its agents.', [['sliders','Rules'],['message','Question'],['check','Draft review']], 'Save the guidance, then review the coordinator settings for drafting and sending.'),
  lanes: section('plan','Feature lanes','Arrange the project’s features by when you intend to work on them.', [['plug','Tracker'],['layers','Feature'],['activity','Lane']], 'Open a feature to see ticket scope and linked branches. Use its lane control to change its priority.'),
  areas: section('plan','Areas','Compare feature progress across areas of the project.', [['folder','Area'],['layers','Features'],['check','Progress']], 'Open a feature to inspect the tickets behind its counts.'),
  graph: section('plan','Dependency graph','Trace which features depend on one another and inspect the evidence for each link.', [['layers','Prerequisite'],['compare','Link'],['layers','Dependent']], 'Select a feature to focus on its neighbors. Open the ticket dependencies for a closer look.'),
  merge: section('plan','Merge order','See which branch can land next and which check is holding it up.', [['branch','Order'],['merge','Rehearse'],['check','Verify']], 'Nethos reads GitLab. Approve and merge there.'),
  forecast: section('plan','Forecast','Explore how the current scope and observed pace affect the estimated finish.', [['layers','Scope'],['activity','Pace'],['check','Estimate']], 'Check the available history and adjust the what-if inputs to compare outcomes.'),
  trackers: section('plan','Trackers','Choose which work items supply this project’s features and delivery counts.', [['plug','Source'],['sliders','Scope'],['layers','Features']], 'Use Add source. For Jira or Linear, choose Track work for forecasts to browse projects, epics, sprints or cycles. Set up an Inbox view follows recent activity. For local plans, browse Markdown files. Preview the scope before applying.'),
  branches: section('work','Branches','Inspect local branches and compare their work with the selected base.', [['branch','Branch'],['compare','Base'],['check','Review']], 'Open the branch name for changes, readiness and linked threads.'),
  workThreads: section('work','Threads','Inspect the individual conversations attached to this project and its checkouts.', [['terminal','Tool'],['message','Thread'],['folder','Checkout']], 'Open a conversation to read its status and latest exchange.'),
  cleanup: section('work','Clean up','Find checkouts that may be ready to remove and work that still needs preserving.', [['folder','Checkout'],['branch','Local changes'],['check','Review']], 'Inspect the path, ownership and dirty files before using any cleanup command.'),
};

export type ViewSection = keyof typeof sections;
export const ViewSectionContext = createContext<(section?: ViewSection) => void>(() => {});

export function useViewSection(topic?: ViewSection) {
  const report = useContext(ViewSectionContext);
  useLayoutEffect(() => {
    if (!topic) return;
    report(topic);
    return () => report(undefined);
  }, [topic, report]);
}

export function ViewHelp({ tab, selected, project }: { tab: ProjectTab; selected?: ViewSection; project: string }) {
  const primary = pages[tab];
  const child = selected && sections[selected].tab === tab ? sections[selected] : undefined;
  const [parent, setParent] = useState(false);
  const topic = child && !parent ? child : primary;
  const lesson = selected && child && !parent ? selected : tab === 'coord' ? 'coordinate' : tab;
  const [tutorial, setTutorial] = useState<boolean | null>(null);
  const name = child?.title ?? primary.title;
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  function showParent(value: boolean) {
    setParent(value);
    heading.current?.focus();
  }
  const title = useId();
  return <>
    <button type="button" className="view-info" aria-label={'About ' + name} title={'About ' + name + ' · Tutorial and reference'}
      aria-haspopup="dialog" onClick={() => { setParent(false); setTutorial(true); dialog.current?.showModal(); }}>
      <Icon name="info" size={17} />
    </button>
    <dialog ref={dialog} className="view-help-dialog" aria-labelledby={title} onClose={() => setTutorial(null)}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
      <div className="view-help-sheet">
        <header><div className="view-help-location"><Icon name="folder" size={14} /><span>{project}</span>
          {child && !parent && <><Icon name="chevronRight" size={12} /><button onClick={() => showParent(true)} aria-label={'About ' + primary.title}>{primary.title}</button></>}
        </div>
        <button autoFocus className="view-info" aria-label="Close view help" onClick={() => dialog.current?.close()}><Icon name="close" /></button></header>
        <h2 id={title} ref={heading} tabIndex={-1}>{topic.title}</h2>
        <p>{topic.description}</p>
        {tutorial !== null && <>
          <HelpMode tutorial={tutorial} change={setTutorial}/>
          <TutorialPlayer id={lesson} active={tutorial}/>
        </>}
        {tutorial === false && <>
          <ol className="view-help-flow" key={topic.title} aria-label="How this view works">
            {topic.flow.map(([icon,label]) => <li key={label}><span><Icon name={icon} size={19}/></span>{label}</li>)}
          </ol>
          {selected==='merge'&&!parent&&child&&<ol className="view-help-steps">
            <li><strong>Set up plan</strong> or <strong>Edit plan</strong>. Add local branches, or choose GitLab access and <strong>Find open MRs</strong>.</li>
            <li>Put prerequisites first. <strong>Save and check</strong> shows the next step. Open <strong>Evidence</strong> to inspect commits and pipelines.</li>
            <li>After a merge, choose <strong>Check now</strong>. With base CI enabled, wait for the merged commit’s push pipeline.</li>
          </ol>}
          <p>{topic.action}</p>
        </>}
        {child && parent && <button className="link-quiet view-help-return" onClick={() => showParent(false)}>About {child.title} <Icon name="chevronRight" size={13}/></button>}
      </div>
    </dialog>
  </>;
}
