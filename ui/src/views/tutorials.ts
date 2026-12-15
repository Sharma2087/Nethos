// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { HANDBOOK, handbookPaths } from '../../../src/core/guide-handbook';
import type { GuideTopic } from '../../../src/core/guide-topics';
import type { IconName } from '../icons';
import type { ViewSection } from './ViewHelp';

// Illustrations only. A step has no route, command, project identifier or callback.
type Step = [icon: IconName, label: string, example: string, instruction: string];
interface Lesson {
  title: string;
  steps: [Step, Step, Step];
}

function lesson(title: string, first: Step, second: Step, third: Step): Lesson {
  return { title, steps: [first, second, third] };
}

const pages: Record<GuideTopic, Lesson> = {
  home: lesson('Find the question blocking a release',
    ['home','Waiting on you','1 question across 3 projects','Choose the waiting count on Home to jump to the questions that need an answer.'],
    ['message','Needs you','Harbor · Keep the old route?','Check the project and question. An older mobile client still needs this route.'],
    ['folder','Projects','Harbor · API v2','Open Harbor to check the release plan before answering in Chats.']),
  projects: lesson('Group two checkouts into one project',
    ['plus','+ New','Harbor','Beside Projects, choose + New. Give the project a name you’ll recognize in the sidebar.'],
    ['folder','Folders','harbor-api · harbor-mobile','Select both checkouts so you can follow the API and mobile threads together.'],
    ['message','Chats','2 conversations','Save the project and open Chats. If a thread is missing, check which folder the agent used.']),
  overview: lesson('Find work on the mobile rollout',
    ['folder','Overview','Harbor · main','Choose Harbor and confirm the base branch before interpreting the branch list.'],
    ['sliders','Filters','Claude · feature/legacy','Narrow the list by tool to find the thread maintaining the older client.'],
    ['merge','Merge order','API first, then mobile','Open the saved plan to check prerequisites. Reset filters to see all tools again.']),
  chats: lesson('Reply to the right conversation',
    ['message','Needs you','Codex · Port billing to API v2','Select the waiting chat. Match the branch to the change you mean to discuss.'],
    ['branch','feature/api-v2','“Can we drop the old route?”','Read the latest exchange. Check earlier messages for the mobile release constraint.'],
    ['terminal','Reply','Keep it until mobile QA signs off.','Check the delivery label. A queued message waits for check-in. If the button opens another app, reply there.']),
  coordinate: lesson('Coordinate two agents on one change',
    ['message','Threads','Codex · Waiting for a decision','Read the API question and identify the other thread that depends on it.'],
    ['layers','Shared context','Claude · Mobile compatibility','Use Ask a thread to request the mobile constraint. Review its reply before sharing it.'],
    ['check','Decisions','Keep the route until QA signs off.','Choose Share with project on the reviewed answer. A check-in confirms receipt. Verify implementation separately.']),
  inbox: lesson('Follow the Harbor release channel',
    ['plug','Choose channels','Slack · Read through Codex','Check the project and provider. If you already have a view, open Manage sources → Add source.'],
    ['search','Find channels','#release','Type release or #release and select the right channel, or paste its ID.'],
    ['mail','Preview read','Should we ship on Friday?','Check dates, then Save source. Select the saved source to Refresh or Pin to Overview.']),
  plan: lesson('Plan a release from a ticket list',
    ['plug','Trackers','Harbor · Track only','Choose Add source and preview its scope. Without a tracker, start with Add feature in Features.'],
    ['layers','Features','API compatibility · 3 tickets','Open the feature. Check the included work and associate the branches implementing it.'],
    ['merge','Merge order','API → mobile','Start with the API change that the mobile rollout needs. Check the evidence before merging.']),
  work: lesson('Trace a branch back to its thread',
    ['branch','Branches','feature/api-v2','Open the branch by name. Check that the comparison base is main.'],
    ['compare','Changes','2 files · billing and tests','Inspect the patch for the compatibility behavior the mobile client still needs.'],
    ['message','Threads','Codex · Port billing to API v2','Open the linked conversation and compare the original request with the patch.']),
  health: lesson('Investigate a branch conflict',
    ['compare','Branch overlap','API v2 ↔ legacy · 1 conflict','Under Branch risks, find the two branches. Expand the conflicting file count.'],
    ['document','src/routes.ts','Two changes to the fallback route','Select the file. Compare both revisions with the common ancestor and read any linked thread context.'],
    ['merge','Review both branches','Preserve the fallback for mobile','Check the evidence before requesting a review. A recommendation still needs combined tests and CI.']),
  ask: lesson('Ask what is blocking the rollout',
    ['folder','Scope','Harbor · feature/api-v2','Select the project or branch first so the question refers to the intended work.'],
    ['message','Ask','What still needs mobile sign-off?','Draft a question about one decision. Check the provider and included context before sending.'],
    ['search','Deep','Check the cited branch and ticket','Choose Deep for more evidence. Compare the answer with the ticket and latest branch state.']),
  widgets: lesson('Build an interactive commit chart',
    ['layers','Ask for a widget','Monthly commits on main','On Home or Overview, ask for monthly commit bars on main with a line overlay. Check the Designer.'],
    ['activity','Create preview','Jan 18 · Feb 24 · Mar 31','Hover to inspect a month. Click to pin a point and use the arrow keys to compare nearby values.'],
    ['sliders','Edit','Branch, refresh and appearance','Check the source and refresh schedule before saving. Use Edit on the saved card to refine the view.']),
  usage: lesson('Read the weekly allowance',
    ['sidebar','Sources','Codex · Weekly','Expand Sources and choose the account balance. This limit covers the account across projects.'],
    ['activity','Weekly window','38% remaining · observed 09:10','Compare the observation and reset times. Last known may be out of date.'],
    ['refresh','Refresh usage','Codex · 09:15','Refresh Codex directly. For Claude, run /usage in Claude Code, then choose Reread snapshot.']),
  notifications: lesson('Quiet pop-ups and keep the list',
    ['bell','Notifications','Harbor · 1 waiting question','Open the sidebar bell to see the thread that needs attention.'],
    ['gear','Notification preferences','In-app pop-ups','Choose the preferences for notifications. Check whether you are changing in-app or Mac alerts.'],
    ['sliders','In-app pop-ups','Off · bell still available','Turn pop-ups off to work quietly. The bell still shows waiting items.']),
  tools: lesson('Use an existing connection on Home',
    ['folder','Show for','Harbor','Choose the project. Check again refreshes the list of available connections.'],
    ['plug','Set up for Home','Gmail · Codex','Check Read through. Filter by Subject to focus on release messages.'],
    ['mail','Preview read','Sign off the release','Review the mailbox and matching examples. Save source adds this view to Home.']),
  settings: lesson('Choose a quieter workspace',
    ['gear','Settings','Desktop preferences','Open Settings beside Rescan to change the desktop appearance.'],
    ['moon','Appearance','Dark · sky backdrop off','Select dark mode. Set the sky backdrop to Off if you prefer a plain background.'],
    ['glass','Glass','Off','Adjust glass separately. Save any pending configuration changes before leaving Settings.']),
};

function detail(page: GuideTopic, path: string, sample: Lesson) {
  return { page, path, ...sample };
}

const sections = {
  threads: detail('coordinate','Threads',lesson('Prioritize a waiting thread',
    ['message','Threads','Codex · Keep the fallback?','Read the question, then check which other work is waiting on the answer.'],
    ['branch','Confirm a dependency','Mobile rollout needs the API decision','Confirm only if that thread needs this exact answer. Two threads can share a feature and still work independently.'],
    ['check','Review next','API decision first','Move the question up for review. Open Chats when you’re ready to reply.'])),
  loop: detail('coordinate','Project loop',lesson('Prepare a loop without starting it',
    ['layers','Set up with me','Keep older clients working','Give the loop one goal and a way to disprove it, such as a legacy request returning 401.'],
    ['branch','Show threads','API v2 · mobile compatibility','Select the feature or checkout and review the matching threads. Leave unrelated work out.'],
    ['check','Save without starting','Draft · 2 threads','Save the draft. Review the map and completion check before starting a preview.'])),
  workstreams: detail('coordinate','Workstreams',lesson('Catch changes since your last review',
    ['search','Workstreams','HARBOR-8','Search for a ticket, feature or branch to narrow the workstreams.'],
    ['branch','API compatibility','2 branches · 2 threads','Compare the feature’s branches and checks with the conversations doing the work.'],
    ['check','Mark reviewed','Review point saved','Mark the current state so you can spot changes next time. Approvals stay unchanged.'])),
  review: detail('coordinate','Review old threads',lesson('Decide whether an old thread can close',
    ['message','Review old threads','Claude · Last active 12 days ago','Read the last exchange. Inactivity alone says little about whether the work finished.'],
    ['branch','feature/legacy','1 unmerged commit','Compare the branch with its base. Check the checkout for unsaved or uncommitted changes.'],
    ['folder','Mobile checkout','Keep for review','Leave this thread open. Review the unmerged commit with its owner first.'])),
  timeline: detail('coordinate','Timeline',lesson('Reconstruct a handoff',
    ['activity','Timeline','09:12 · Codex asked about API v2','Find the event by time and thread name. Note the question that started the handoff.'],
    ['message','Mobile compatibility','09:26 · Claude reported a constraint','Look for the related event from the other thread. Older clients still use the original route.'],
    ['check','API compatibility','09:40 · Answer recorded','Match the answer to the question. Open the branch to verify the change actually landed.'])),
  decisions: detail('coordinate','Decisions',lesson('Share one reviewed decision',
    ['search','Decisions','Search for “mobile”','Find the recorded answer and check its source. Make sure the constraint still applies.'],
    ['layers','Share with project','Keep the old route until sign-off.','Share only the decision that future threads need. Review the brief in Shared context.'],
    ['activity','Check-ins','Codex · 09:45','Check which threads received this version. Stop sharing when the constraint expires.'])),
  rules: detail('coordinate','Rules',lesson('Set a boundary for drafted answers',
    ['sliders','Rules','Harbor · release guidance','Open the project rules and identify one decision the coordinator should escalate.'],
    ['document','Save rules','Ask before removing a public route.','Write the condition and the action in plain language, then save the guidance.'],
    ['message','Draft replies automatically','Review the provider before enabling','Check drafting and sending preferences separately. Read the next draft against your rule.'])),
  lanes: detail('plan','Features → Lanes',lesson('Sequence two features',
    ['layers','Lanes','API compatibility · Next','Open the feature to see the tickets and linked branches behind it.'],
    ['activity','Now','API compatibility','Use the lane control to put the prerequisite in Now.'],
    ['layers','Next','Mobile rollout','Leave the rollout in Next until the API behavior has been verified.'])),
  areas: detail('plan','Features → Areas',lesson('Find unfinished work in an area',
    ['folder','Areas','Mobile · 2 features','Choose the area involved in the release and compare its features.'],
    ['layers','Client rollout','2 of 3 tickets complete','Open the incomplete feature and inspect the counted tickets.'],
    ['document','HARBOR-8','Legacy client check · open','Check the remaining ticket before reporting the area as finished.'])),
  graph: detail('plan','Features → Dependency graph',lesson('Trace a release dependency',
    ['layers','Dependency graph','Mobile rollout','Select the rollout to focus on its neighbors. Look for work it needs first.'],
    ['compare','API compatibility → Mobile','Required for older clients','Read the link direction. Here the API behavior must be in place before the client rollout.'],
    ['document','Ticket dependencies','HARBOR-8 needs HARBOR-4','Inspect the underlying tickets to confirm the dependency before changing the order.'])),
  merge: detail('plan','Merge order',lesson('Land the API before the mobile update',
    ['branch','Set up plan','feature/api-v2 · feature/mobile','Add local branches or use GitLab access → Find open MRs. For an existing plan, choose Edit plan.'],
    ['merge','Save and check','API first → mobile second','Put the prerequisite first. Expand Evidence to verify commits and pipelines. Approve and merge in GitLab.'],
    ['refresh','Check now','Base pipeline running · wait','After the merge, refresh the plan. With base CI enabled, wait for the merged commit’s push pipeline.'])),
  forecast: detail('plan','Forecast',lesson('Explain a delivery estimate',
    ['layers','Scope','12 points remaining','Check which features and tickets count. Missing estimates can make the scope look smaller.'],
    ['activity','Pace','4 points per week','Review the history behind the pace. With too little history, treat the date as uncertain.'],
    ['sliders','What if','Add 4 points · one more week','Compare the estimate after increasing scope. Explain the assumption along with the date.'])),
  trackers: detail('plan','Trackers',lesson('Connect a work source',
    ['plug','Add source','Jira, Linear or local documents','Choose Track work for forecasts for Jira or Linear. Set up an Inbox view follows recent activity separately.'],
    ['search','Preview scope','3 tickets · 13 points','Narrow the source, then compare the preview with the tickets you expect. Check for missing estimates.'],
    ['check','Apply to project','Harbor · API compatibility','Apply the verified scope, then open Features. Edit the filters to change what counts later.'])),
  branches: detail('work','Branches',lesson('Review a branch before landing',
    ['branch','feature/api-v2','Compared with main','Open the branch name. Confirm the base and latest commit before reviewing the patch.'],
    ['compare','Changes','src/routes.ts · fallback preserved','Inspect the changed files and check whether the tests cover older clients.'],
    ['message','Ask about this branch','Which clients still need this route?','Take the branch context into Ask. Check the scope and provider before sending.'])),
  workThreads: detail('work','Threads',lesson('Match a conversation to a checkout',
    ['terminal','Threads','Claude · Codex','Choose Threads in Work and locate the conversation for the mobile rollout.'],
    ['folder','Mobile compatibility','harbor-mobile · feature/legacy','Match the checkout and branch. Similar titles can refer to different checkouts.'],
    ['message','Latest exchange','Waiting for mobile QA','Read the current status and latest exchange before deciding whether to follow up.'])),
  cleanup: detail('work','Clean up',lesson('Spot work that needs preserving',
    ['folder','Clean up','harbor-mobile','Find the checkout and confirm the exact path and who is using it.'],
    ['branch','feature/legacy','Uncommitted · tests/legacy.ts','Check for local changes and work missing from the base branch.'],
    ['document','tests/legacy.ts','Keep this checkout','Leave this checkout in place until its owner has preserved the test.'])),
} satisfies Record<ViewSection, ReturnType<typeof detail>>;

const extras = {
  studio: detail('widgets','Expand widget → Chat',lesson('Turn a chart into a directory',
    ['message','Ask','Mobile leads by 2 commits','Expand the saved chart and choose Chat. Check the provider and rows. Ask which branch leads and check the two citations.'],
    ['sliders','Edit view','Searchable directory','Keep the same data. Request expandable branch details and a live total. Choose Preview and search for mobile.'],
    ['compare','Compare saved','51 commits → 14 on mobile','Compare the totals with the saved chart. Choose Show preview and Apply. Revisit Versions to preview an undo.'])),
  jira: detail('plan','Trackers → Jira',lesson('Track a Jira epic in active sprints',
    ['folder','Find Jira projects','HARBOR · Track only','Choose Track work for forecasts or Edit scope. Check the Jira site and select the project.'],
    ['layers','Browse epics, sprints & issues','API v2 · active sprints','Select the epic, then choose “Follow active sprints on refresh” to include only work that meets both conditions.'],
    ['search','Preview scope','3 tickets · 13 points','Verify the ticket hierarchy and story point field. Apply to project when the counts match.'])),
  linear: detail('plan','Trackers → Linear',lesson('Follow a Linear cycle',
    ['folder','Find projects and teams','Harbor · Mobile','Choose Track work for forecasts and select the project and team. Keep Track only for read access.'],
    ['activity','Browse cycles & issues','Follow current cycles on refresh','Follow the current cycle or pin a specific one. Selecting issues narrows the results further.'],
    ['search','Preview scope','HBR-8 · Mobile sign-off','Check the included issues before choosing Apply to project. Use Edit scope to revise the filters.'])),
  markdown: detail('plan','Trackers → Planning documents',lesson('Track a local Markdown plan',
    ['document','Browse Markdown files','main · docs/plan.md','In the local source setup, browse the base branch for the document that lists the tickets.'],
    ['check','Markdown files','plan.md → design.md','Choose the ticket ledger. Keep the design document linked as supporting material.'],
    ['search','Preview scope','3 tickets · 13 points','Verify that ticket headings or table rows and points were recognized before applying.'])),
  context: detail('coordinate','Shared context',lesson('Ask a thread before sharing a constraint',
    ['layers','Edit brief','Goal · keep older clients working','Set the project goal. Check the branch and the current shared decisions.'],
    ['message','Ask a thread','Claude · Which route does mobile use?','Choose the connected mobile thread. A queued question needs a check-in before a reply can arrive.'],
    ['check','Check-ins','Codex received the reviewed brief','Review the reply before sharing. Use check-ins to see which threads received this version.'])),
  integration: detail('health','Intelligent integration',lesson('Check a candidate before merging',
    ['branch','Check readiness','API v2 · legacy support','Select two finished branches. Verify both objectives and the exact revisions before proceeding.'],
    ['compare','Build and test locally','Legacy behavior · regression test','Review the proposed scope and checks before opting in. Conflicting requirements need a human decision.'],
    ['check','Check combined CI','Combined commit · CI pending','Compare the candidate with both goals. Local checks alone cannot confirm the combined commit passed CI.'])),
};

export type TutorialId = GuideTopic | ViewSection;
export function tutorialsFor(id: TutorialId) {
  if (Object.hasOwn(sections, id)) {
    const current = sections[id as ViewSection];
    if (id === 'trackers') return [current, extras.jira, extras.linear, extras.markdown];
    if (id === 'decisions') return [current, extras.context];
    return [current];
  }
  const page = id as GuideTopic;
  return [
    detail(page, '', pages[page]),
    ...Object.values({...sections, ...extras}).filter(item => item.page === page),
  ];
}

export type Tutorial = ReturnType<typeof detail>;

// Ignore a stale section reported while the project switches tabs.
export function preferredLesson(lessons: Tutorial[], section?: ViewSection) {
  return section ? Math.max(0, lessons.indexOf(sections[section])) : 0;
}

export function tutorialPath(item: Tutorial) {
  const root = item.path ? HANDBOOK[item.page].name : handbookPaths[item.page];
  return item.path ? root + ' → ' + item.path : root;
}
