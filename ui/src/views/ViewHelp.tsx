// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { HANDBOOK } from '../../../src/core/guide-handbook';
import { Icon } from '../icons';
import { HelpExample } from './TutorialScene';
import { homeWidgetLessons, tutorialsFor, tutorialPath } from './tutorials';
import './tutorial.css';
import './view-help.css';

type ProjectTab = 'home' | 'tools' | 'overview' | 'chats' | 'coord' | 'inbox' | 'plan' | 'work' | 'health' | 'ask' | 'widgets' | 'homeWidgets';
interface Topic { title: string; headline: string; action: ReactNode; evidence: string }
interface Section extends Topic { tab: ProjectTab }

function page(id: keyof typeof HANDBOOK, headline: string, action: ReactNode, evidence: string): Topic {
  return {title: HANDBOOK[id].name, headline, action, evidence};
}

const pages: Record<ProjectTab, Topic> = {
  home: page('home', 'Find the question that needs you',
    <>Open a question under <b>Waiting on you</b> to check the thread and branch. Choose <b>Recent sessions</b> to resume other work.</>,
    'Read the latest exchange before answering a possible question. A recent update may need no reply.'),
  overview: page('overview', 'See what needs a decision on this project',
    <>Read <b>Daily summary</b> for changes across agents. Open <b>Needs you</b> for requests that still need a reply.</>,
    'Expand Activity for the timeline or Recent sessions to browse conversations. View history shows what landed on the target branch.'),
  chats: page('chats', 'Reply where the question came from',
    <>Expand the parent and open the thread marked <b>Needs you</b>. Check its branch before replying.</>,
    'Select the loop status to see this thread’s decisions. In a shared loop, choose All threads for the full timeline. Open a question to see why Nethos replied or waited.'),
  coord: page('coordinate', 'Keep a project moving while you’re away',
    <>Open <b>Project loops</b> to check what’s running. Choose <b>New loop</b> to set a goal, select threads and decide when Nethos may reply.</>,
    'Choose Collect answers for drafts or Auto-answer to let routine work continue after review.'),
  inbox: page('inbox', 'Keep the release discussion beside the code',
    <>Start with <b>Choose channels</b>. If you already follow a source, use <b>Manage sources → Add source</b>.</>,
    'Preview the date range and channel before saving. A quiet inbox may reflect a narrow filter.'),
  plan: page('plan', 'Find the work holding up a release',
    <>In <b>Sprint</b>, open the rollout story and follow its blocker. Without a Jira sprint, open the rollout in <b>Features</b>.</>,
    'Check the source and last refresh in Trackers. In Sprint, expand Planning lanes and dependencies if shown to review the whole release.'),
  work: page('work', 'See which changes still need to land',
    <>Choose a branch and compare its latest commit with the target. Open the linked thread to find its owner.</>,
    'Git can confirm inclusion through an integration branch. A matching patch with a different commit ID needs separate review.'),
  health: page('health', 'See where two branches disagree',
    <>Open the pair under <b>Branch risks</b> and select the file. Check each branch against main separately.</>,
    'This conflict applies to the two branches shown. A reviewer can suggest a combined change. Verify it with tests in a separate checkout.'),
  ask: page('ask', 'Get an answer you can check',
    <>For a branch question, choose <b>Whole project</b> in the message box and select the branch. Check the answer against the ticket or commit.</>,
    'Check the provider and context before sending. Open the original conversation to reply to its author.'),
  homeWidgets: page('widgets', 'See which feature needs help first',
    <>Open <b>Release blockers</b> and select <b>Blocked → Billing</b> to see who owns the four tickets.</>,
    'The example uses sample data. Choose Preview with my data and check Source data before saving. You can also describe a custom HTML dashboard.'),
  widgets: page('widgets', 'Turn a repeated lookup into a saved view',
    <>Try <b>Browse templates → Branch directory</b> for local work. For a connected tool, describe what to measure and over which dates.</>,
    'Check the suggested connection and filters before previewing. Verify the figures in Source data and choose a page under Show on. Refresh a plugin widget to update its figures.'),
  tools: page('tools', 'Use a connection you already have',
    <>Select the project under <b>Show for</b>. On Gmail, choose <b>Set up for Home</b> or <b>New view</b>, then <b>Preview read</b>.</>,
    'Finding a tool does not confirm access. After signing in through Claude or Codex, choose Check again.'),
};

function section(tab: ProjectTab, title: string, headline: string, action: ReactNode, evidence: string): Section {
  return {tab, title, headline, action, evidence};
}

const sections = {
  sprint: section('plan','Sprint','See why a story is waiting',
    <>Open the story and follow <b>Blocked by</b>. The blocker stays reachable even when your filter hides it.</>,
    'Back keeps your filter. List filters leave totals unchanged. Those totals cover the issues in your saved Jira scope for the selected sprint.'),
  threads: section('chats','Needs you','Which question should you answer first?',
    <>Open the API thread and choose <b>More actions → Review next</b>. The mobile rollout depends on that answer.</>,
    'Review next changes the order. Set aside pauses loop replies to this question. Use Set aside → Restore in Threads to bring it back.'),
  loop: section('coord','Project loops','Keep agents working while you’re away',
    <>Choose <b>New loop</b>. Use <b>Collect answers</b> for drafts or <b>Auto-answer</b> to unblock routine work during a meeting or overnight.</>,
    'Rules reuse your answer. With goal replies enabled, two reviews can clear a routine choice outside those rules. Open a question in Activity to see why.'),
  workstreams: section('coord','Workstreams','Pick up where you left off',
    <>Find a ticket to see its branches and conversations together. Choose <b>Mark reviewed</b> to save your place.</>,
    'Saving a review point leaves code approvals unchanged.'),
  review: section('coord','Inspect threads','Which conversations can you stop tracking?',
    <>Check the latest exchange and compare the branch with its target. Keep this thread until you account for the unmerged commit.</>,
    'Hide until active is temporary. Stop tracking keeps the thread hidden until you choose Restore in Threads. The original chat stays intact.'),
  timeline: section('coord','History','Trace a decision back to the conversation',
    <>Open an event to read the source thread. Filter by <b>Replies to questions</b> to find the answer you gave.</>,
    'A check-in records contact. Look for a commit or test result before treating a handoff as complete.'),
  context: section('coord','Shared context','Share one decision across threads',
    <>Choose <b>Browse sent replies</b> to pin an answer. Connected threads receive it at their next check-in.</>,
    'Received means the thread got this version. Check the code or tests to confirm the change. Workflows keep the copy you selected.'),
  decisions: section('coord','Replies to questions','Reuse an answer you already gave',
    <>Open the original exchange. If the answer applies to other threads, choose <b>Share with project</b>.</>,
    'Check the wording first. A branch may need an exception that would be wrong for the rest of the project.'),
  rules: section('coord','Rules','Set limits on drafted replies',
    <>Choose <b>Add new rule</b>. Write the condition under <b>When</b> and the response under <b>Then</b>. Saving a rule leaves sending off unless you enable it separately.</>,
    'These rules guide drafts. To allow automatic replies, choose Project loops → New loop → Auto-answer and review its scope.'),
  lanes: section('plan','Feature lanes','Put the prerequisite first',
    <>Move API compatibility to <b>Now</b>. Leave the rollout in <b>Next</b> until the older client passes its test.</>,
    'Changing priority in Nethos leaves the source ticket statuses alone.'),
  areas: section('plan','Areas','Find the unfinished part of a feature',
    <>Expand an area. Open the incomplete feature to see the tickets behind its total.</>,
    'A feature can belong to two areas. Use the project total to count each ticket once.'),
  graph: section('plan','Dependency graph','Follow the dependency to its source',
    <>Select the rollout and follow its incoming link. Open the prerequisite to see what still needs to change.</>,
    'A cycle can prevent a reliable order. Check whether each link represents work that must finish first.'),
  merge: section('plan','Merge order','Know when the next branch can land',
    <>Choose <b>Save and check</b> after ordering the branches. Here the mobile change should wait for the pipeline on main.</>,
    'Inspect commits and pipelines under Details. Approve and merge in GitLab, then use Check now to verify the target.'),
  forecast: section('plan','Forecast','How much time could two extra tickets add?',
    <>For one team, change the remaining ticket count. In this example, adding two tickets moves the median finish four days later.</>,
    'For multiple teams, select features to compare workloads. Missing dates or limited history can prevent a useful estimate.'),
  trackers: section('plan','Trackers','Follow the next sprint automatically',
    <>Choose <b>Add source → Jira → Find projects in Codex</b>. Verify the project and choose <b>Follow active sprints</b>.</>,
    'Select a board to narrow the project’s active sprints. For a fixed sprint, choose Use Jira API. Linear cycles and repository documents have separate setup options.'),
  branches: section('work','Branches','Is this commit already in the target?',
    <>Open the branch and check its latest commit. A branch can reach main through an integration branch.</>,
    'A local target can lag behind the remote. Check the last fetch. A matching patch with a different ID needs separate review.'),
  workThreads: section('work','Threads','Find the conversation behind a checkout',
    <>Open the linked thread. Match the checkout path and branch before following up.</>,
    'Two agents can work on one branch. Check which conversation owns the question before replying.'),
  cleanup: section('work','Clean up','Spot local work you could lose',
    <>Inspect local changes before removing a checkout. Keep this one until the test is saved elsewhere.</>,
    'Even a merged branch can have untracked files. Verify the path, owner and work outside the target first.'),
};

export type ViewSection = keyof typeof sections;
export type HelpId = Exclude<ProjectTab, 'coord'> | 'coordinate' | ViewSection;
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
  const [open, setOpen] = useState(false);
  const name = child?.title ?? primary.title;
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  function showParent(value: boolean) {
    setParent(value);
    dialog.current?.scrollTo(0, 0);
    requestAnimationFrame(() => heading.current?.focus());
  }
  const title = useId();
  const helpId = useId();
  return <>
    <button type="button" className="view-info" aria-label={'About ' + name} title={'About ' + name + ' · ' + project}
      aria-haspopup="dialog" aria-controls={helpId} onClick={() => {
        setParent(false);
        setOpen(true);
        dialog.current?.showModal();
        dialog.current?.scrollTo(0,0);
      }}>
      <Icon name="info" size={17} />
    </button>
    <dialog ref={dialog} id={helpId} className="view-help-dialog" aria-labelledby={title} onClose={() => setOpen(false)}
      onKeyDown={event => {
        // Dismiss only help when opened from a dialog such as the tour or widget builder.
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          dialog.current?.close();
        }
      }}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
      <div className="view-help-sheet" key={lesson}>
        <header>
          <div className="view-help-location">
            <Icon name="info" size={15}/>
            {child && !parent && <>
              <button type="button" onClick={() => showParent(true)} aria-label={'About ' + primary.title}>{primary.title}</button>
              <Icon name="chevronRight" size={12}/>
            </>}
            <span>{topic.title}</span>
          </div>
          <button type="button" autoFocus className="view-info" aria-label="Close view help" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </header>
        <h2 id={title} ref={heading} tabIndex={-1}>{topic.headline}</h2>
        {open && <>
          <div className="help-example">
            <div className="help-sample-label">{lesson === 'home' ? 'Example projects' : 'Harbor · Example'}</div>
            <div className="lesson-frame"><HelpExample id={lesson}/></div>
          </div>
          <p className="help-action">{topic.action}</p>
          <HelpDetails id={lesson} evidence={topic.evidence}/>
        </>}
        {child && parent && <button type="button" className="link-quiet view-help-return" onClick={() => showParent(false)}>About {child.title} <Icon name="chevronRight" size={13}/></button>}
      </div>
    </dialog>
  </>;
}

function HelpDetails({ id, evidence }: { id: HelpId; evidence: string }) {
  const lessons = id === 'homeWidgets' ? homeWidgetLessons : tutorialsFor(id);
  const [index, choose] = useState(0);
  const item = lessons[index];
  return <details className="help-steps">
    <summary>How it works</summary>
    {lessons.length > 1 && <select aria-label="Choose example" className="field" value={index} onChange={e => choose(Number(e.target.value))}>
      {lessons.map((lesson, i) => <option key={lesson.title} value={i}>{lesson.title}</option>)}
    </select>}
    <div className="tutorial-path">{tutorialPath(item)}</div>
    <ol>{item.steps.map(([,label,,instruction]) => <li key={label}>{instruction}</li>)}</ol>
    {index === 0 && <p>{evidence}</p>}
  </details>;
}
