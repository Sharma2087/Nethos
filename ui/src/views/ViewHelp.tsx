// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { HANDBOOK } from '../../../src/core/guide-handbook';
import { Icon } from '../icons';
import { ExampleReference, HelpMode, TutorialPlayer } from './Tutorial';
import type { Tutorial } from './tutorials';
import './view-help.css';

type ProjectTab = 'home' | 'tools' | 'overview' | 'chats' | 'coord' | 'inbox' | 'plan' | 'work' | 'health' | 'ask' | 'widgets';
interface Topic { title: string; description: string; action: string; evidence: string }
interface Section extends Topic { tab: ProjectTab }

function page(id: keyof typeof HANDBOOK, action: string, evidence: string): Topic {
  return {title: HANDBOOK[id].name, description: HANDBOOK[id].summary, action, evidence};
}

const pages: Record<ProjectTab, Topic> = {
  home: page('home', 'Choose Waiting on you to find a request across projects. Open Loops to watch selected conversations while you’re away.',
    'Read the latest exchange before answering an inferred question. For overnight runs, check Activity for the reply and any decisions left to you.'),
  widgets: page('widgets', 'Try Release blockers with sample data or describe a searchable HTML app. The model designs the view. Nethos fills it from project data. For task counts, choose Use a connected tool on Overview.',
    'Verify the rows in Source data. Set Refresh for live sources. File snapshots need a new import. Custom HTML supports local CSS and built-in controls. Scripts and external resources are disabled.'),
  tools: page('tools', 'Choose the project under Show for. After connecting a service in Claude or Codex, choose Check again.',
    'Discovery finds tools. Preview a read to confirm access to the right account and source before saving.'),
  overview: page('overview', 'Start with the latest activity. Open the thread behind a request or inspect the branch behind a change.',
    'Check the target and date range. A filtered session list can be empty even when merges reached the target.'),
  chats: page('chats', 'Open the conversation that asked the question. Check its branch and delivery method. Enable sending applies to all projects.',
    'Look for your message in the transcript before retrying. Queue for check-in waits for a connected agent. Handle permissions in the original app.'),
  coord: page('coordinate', 'Open Review queue to decide what needs an answer now. Use Project loop → Open loops to watch for questions later.',
    'Confirm a dependency only when one answer blocks another thread. A shared ticket alone is not enough.'),
  inbox: page('inbox', 'Open a matched message and check its channel, sender and surrounding conversation before following up.',
    'Manage sources shows which messages the project includes. A quiet inbox may reflect a narrow filter.'),
  plan: page('plan', 'Open Sprint for current work. Use Features for the full release. Choose Trackers to check the source and last refresh.',
    'Sprint totals cover the selected sprint. To post a verified milestone on one issue, open the linked thread and choose … → Jira updates.'),
  work: page('work', 'Select a branch and compare its latest commit with the target. Open a linked thread to see who owns the next step.',
    'Git can confirm that a commit reached the target through another branch. A matching patch with a different ID needs separate review.'),
  health: page('health', 'Open a comparison and check both branch names. Select a file to see the two changes side by side.',
    'A conflict between two feature branches applies to that pair. Check each against the target separately. A model review can suggest a fix. Testing it requires a separate checkout.'),
  ask: page('ask', 'Choose the project or branch and ask one question. Try “Which change is holding up the rollout?”',
    'Check the cited threads and commits before acting. Open the original question to reply to its author.'),
};

function section(tab: ProjectTab, title: string, description: string, action: string, evidence: string): Section {
  return {tab, title, description, action, evidence};
}

const sections = {
  sprint: section('plan','Sprint','Find what holds up a story, even when its blocker has a different status.',
    'Choose To do and open a story. Follow Blocked by to see the other issue, its owner and the latest available comments.',
    'Back returns to the story with your filter intact. Filtering leaves sprint totals and the saved board unchanged.'),
  threads: section('coord','Review queue','Find the decision that would unblock the most work.',
    'Open a question and check which threads need the answer. Choose Review next to move it up.',
    'Prioritizing a question leaves it unanswered. Open its original thread to reply.'),
  loop: section('coord','Project loop','Decide which questions can wait and which have a known answer.',
    'Choose Open loops. Set a goal, threads and duration. Monitor records questions locally. Suggest answers asks your selected reviewer for advice.',
    'Reply by rule can send your exact answer after review and any required test. A workflow preview only suggests replies. Check Activity for the outcome.'),
  workstreams: section('coord','Workstreams','See what changed on a feature since your last review.',
    'Find the feature or ticket and compare its linked branches, threads and checks. Choose Mark reviewed when you finish.',
    'This saves your place for the next comparison. It leaves code approvals unchanged.'),
  review: section('coord','Review old threads','Decide which conversations still need tracking.',
    'Check the latest exchange and whether the branch reached your target. Keep the thread if a decision is still open.',
    'Hide from tracking affects Nethos only. Use Undo last hide to bring the conversation back.'),
  timeline: section('coord','History','Trace when work changed hands between agents.',
    'Locate the event by time and open its source thread. Use Replies to questions to find a past decision.',
    'A check-in records contact. Look for the matching commit or test result before treating a handoff as complete.'),
  decisions: section('coord','Replies to questions','Find a previous answer before giving the same guidance again.',
    'Open the original exchange. If the decision applies more broadly, choose Share with project… and review the wording.',
    'Check the scope. One branch may need an exception that would be wrong for the rest of the project.'),
  rules: section('coord','Rules','Set guidance for reply drafts in this project.',
    'Describe the condition under When and the response under Then. Choose Add to draft, review the wording and Save rules.',
    'Saving guidance cannot send a reply. Send replies from Nethos applies across projects. A loop also requires a specific answer rule and your confirmation.'),
  lanes: section('plan','Feature lanes','Choose what deserves attention first.',
    'Open a feature to check its remaining tickets. Use Now for current priorities, Next for the following work and Later for the backlog.',
    'Changing priority in Nethos leaves the original ticket statuses alone. Check completed work in the source.'),
  areas: section('plan','Areas','Compare progress within each part of the project.',
    'Expand an area and open the feature with outstanding work. Check the tickets behind its total.',
    'A feature can belong to two areas. Use the project total to count each ticket once.'),
  graph: section('plan','Dependency graph','Find the prerequisite that is holding up a feature.',
    'Select a feature, then follow its incoming dependencies. Open the linked tickets to check what remains.',
    'A cycle can prevent a reliable order. Check whether the linked work really needs to finish first.'),
  merge: section('plan','Merge order','Identify the next branch that can land and the check holding it up.',
    'Choose Set up plan or Edit plan. Add local branches or use Find open MRs for a GitLab project. Put prerequisites first and choose Save and check.',
    'Inspect commits and pipelines under Details. Approve and merge in GitLab, then use Check now to verify the target before moving on.'),
  forecast: section('plan','Forecast','See how scope and past delivery affect a possible finish date.',
    'Check the completion history and adjust one input at a time. Compare the resulting date ranges.',
    'Missing dates, unresolved dependencies or too few completed tickets can prevent an estimate. A range is provisional.'),
  trackers: section('plan','Trackers','Choose the source of this project’s tickets and progress.',
    'For Jira, choose Add source → Jira and find your project in Codex or use the API. Confirm the board and active sprint scope.',
    'Active sprint follows the board on refresh. A fixed sprint stays selected. For Linear, choose Track in Plan. Repository documents are a separate local source.'),
  branches: section('work','Branches','Check whether a branch still has work outside the selected target.',
    'Open the branch name. Compare the latest commit, the target and any linked threads.',
    'A local target can lag behind the remote. Check the last fetch before deciding that work is missing.'),
  workThreads: section('work','Threads','Find the conversation behind a checkout.',
    'Open a thread, then match the checkout path and branch with the change you are investigating.',
    'Two agents can work on the same branch. Check which conversation owns the question before replying.'),
  cleanup: section('work','Clean up','Find checkouts you can safely stop tracking or remove.',
    'Check the path, owner and local changes. Inspect any work outside the target before using a cleanup command.',
    'A merged branch can still have unsaved or untracked work. Keep the checkout if you cannot account for those files.'),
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
  const [example, setExample] = useState<Tutorial>();
  const name = child?.title ?? primary.title;
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  function showParent(value: boolean) {
    setExample(undefined);
    setParent(value);
    requestAnimationFrame(() => heading.current?.focus());
  }
  const title = useId();
  const helpId = useId();
  return <>
    <button type="button" className="view-info" aria-label={'About ' + name} title={'About ' + name + ' · Tutorial and reference'}
      aria-haspopup="dialog" aria-controls={helpId} onClick={() => {
        setParent(false); setExample(undefined); setTutorial(true);
        dialog.current?.showModal();
        dialog.current?.scrollTo(0,0);
      }}>
      <Icon name="info" size={17} />
    </button>
    <dialog ref={dialog} id={helpId} className="view-help-dialog" aria-labelledby={title} onClose={() => setTutorial(null)}
      onKeyDown={event => {
        // Dismiss only help when opened from a dialog such as the tour or widget builder.
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          dialog.current?.close();
        }
      }}
      onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
      <div className="view-help-sheet">
        <header><div className="view-help-location"><Icon name="folder" size={14} /><span>{project}</span>
          {child && !parent && <><Icon name="chevronRight" size={12} /><button onClick={() => showParent(true)} aria-label={'About ' + primary.title}>{primary.title}</button></>}
        </div>
        <button autoFocus className="view-info" aria-label="Close view help" onClick={() => dialog.current?.close()}><Icon name="close" /></button></header>
        <h2 id={title} ref={heading} tabIndex={-1}>{topic.title}</h2>
        {tutorial === false && !example && <p>{topic.description}</p>}
        {tutorial !== null && <>
          <HelpMode tutorial={tutorial} change={setTutorial}/>
          <TutorialPlayer id={lesson} active={tutorial} onExample={setExample}/>
        </>}
        {tutorial === false && (example ? <ExampleReference lesson={example}/> : <dl className="view-help-reference">
          <dt>What to do</dt><dd>{topic.action}</dd>
          <dt>What to check</dt><dd>{topic.evidence}</dd>
        </dl>)}
        {child && parent && <button className="link-quiet view-help-return" onClick={() => showParent(false)}>About {child.title} <Icon name="chevronRight" size={13}/></button>}
      </div>
    </dialog>
  </>;
}
