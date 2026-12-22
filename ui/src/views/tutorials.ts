// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { HARBOR_NIGHT } from '../sampleWorkflow';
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
    ['home','Waiting on you','Harbor · Keep the old error format?','Open the Harbor question. If there are no requests, choose Recent sessions to pick up other work.'],
    ['branch','API compatibility migration','Codex · feature/api-compat','Check the branch and the latest exchange. The older mobile app still reads error.message.'],
    ['message','Reply','Keep the original format for older clients.','Tell Codex when to use the new format. Check the reply destination and look for Received before following up.']),
  projects: lesson('Group two checkouts into one project',
    ['plus','+ New','Harbor','Beside Projects, choose + New. Give the project a name you’ll recognize in the sidebar.'],
    ['folder','Folders','harbor-api · harbor-mobile','Select both checkouts so you can follow the API and mobile threads together.'],
    ['message','Threads','2 conversations','Open Threads → Add threads to move individual conversations into the project. Use Linked threads to keep a conversation in its original project and add a shortcut here.']),
  overview: lesson('Separate a request from a progress update',
    ['activity','Daily summary','Claude · Local tests passed, staging pending','Choose Last 24 hours. Read the outcomes first, then follow a source to verify a result. Activity shows the timeline.'],
    ['message','Needs you','Codex · Keep the old error format?', 'Codex may already have an answer. Choose Needs you on Overview to see which requests are still open in Threads.'],
    ['arrowUpRight','Open thread','Codex · feature/api-compat','Check the original question before replying. Back to Overview returns to the project. You can also open this thread from Daily summary.']),
  chats: lesson('Reply to the right conversation',
    ['message','Needs you','Codex · API compatibility migration','Expand the parent. Select the conversation with the question, even if another agent reported the latest change.'],
    ['branch','feature/api-compat','“Can we change the error format?”','Read the question. Older clients rely on the current format. Use Parent thread to check the original requirement.'],
    ['terminal','Reply','Keep the old format for existing clients.','Choose Send. Direct reply starts a turn. For Codex, look for Received on your message and Working on the turn.']),
  coordinate: lesson('Coordinate two agents on one change',
    ['message','Workstreams','API compatibility · 2 threads','Open the feature to see which agents are working on the API and the mobile client.'],
    ['layers','Shared context','Claude · Mobile compatibility','Use Ask a thread to request the mobile constraint. The connected agent picks up your question at check-in.'],
    ['check','Review reply','Older clients need the old format.','Verify the answer against a client test. Review what you share with the project. Return to the Codex thread to reply.']),
  inbox: lesson('Follow the Harbor release channel',
    ['plug','Choose channels','Slack · Read through Codex','Check the project and provider. If you already have a view, open Manage sources → Add source.'],
    ['search','Find channels','#release','Type release or #release and select the right channel, or paste its ID.'],
    ['mail','Preview read','Should we ship on Friday?','Check dates, then Save source. Under Manage sources, open Source details to pin the view to Overview.']),
  plan: lesson('Follow an issue from sprint to release',
    ['plug','Trackers','Harbor · Jira','Choose Add source and check which project and board supply the sprint. Without a tracker, use Add feature in Features.'],
    ['layers','Sprint','HARBOR-7 needs HARBOR-8','Open the rollout story. Follow the blocker to find the compatibility work that needs to finish first.'],
    ['merge','Merge order','API before mobile','Rehearse the branch order separately. A completed ticket alone cannot tell you whether its code landed.']),
  work: lesson('Trace a branch back to its thread',
    ['branch','Find a branch or thread','feature/api-compat','Check the local target, then search by branch name. Open the branch to inspect its commits.'],
    ['compare','Changes','2 files · error handler and test','Look for the old error format and the test that protects it. Matching patches can have different commit IDs.'],
    ['message','Threads','Codex · API compatibility migration','Open the linked conversation and compare the original request with the patch.']),
  health: lesson('Investigate a branch conflict',
    ['compare','Merge conflicts','API and mobile · 1 conflicting file','Under Branch risks, choose All risks → Merge conflicts. These two branches conflict. Check each branch against main separately.'],
    ['document','src/errors.ts','Two edits to the same error handler','Select the file to inspect both changes locally. Compare each with the common ancestor before involving a reviewer.'],
    ['merge','Review both branches','Keep the old format for older clients','Review with Claude Code or Codex shares excerpts with that provider. Verify its recommendation with tests on the combined code.']),
  ask: lesson('Ask what is blocking the rollout',
    ['branch','Whole project','Harbor · feature/api-compat','Open Whole project in the message box. Choose a branch or search by name in longer lists. You can also start from Ask about branch in the branch drawer.'],
    ['message','Ask','What still needs mobile sign-off?','Draft a question about one decision. Check the provider and included context before sending.'],
    ['search','Deep','Check the cited branch and ticket','Choose Deep for more evidence. Compare the answer with the ticket and latest branch state.']),
  widgets: lesson('Build a searchable HTML app',
    ['layers','Create preview','Find a branch by name','Try Browse templates → Branch directory. Or ask for a searchable HTML list of branches and commits ahead of main, then choose Create preview.'],
    ['search','Chart & HTML','feature/api-compat · 3 ahead','Search for “api” and verify the count in Source data. To change the layout, choose Chart & HTML → Edit HTML, then Preview layout.'],
    ['refresh','Widget settings','Refresh on source change','Set Refresh to When source data changes. Choose Add to Overview. After the next scan, the count updates in the saved layout.']),
  usage: lesson('Read the weekly allowance',
    ['sidebar','Sources','Codex · Weekly','Expand Sources and choose the account balance. This limit covers the account across projects.'],
    ['activity','Weekly window','38% remaining · observed 09:10','Compare the observation and reset times. Last known may be out of date.'],
    ['refresh','Refresh usage','Codex · 09:15','Refresh Codex directly. For Claude, run /usage in Claude Code, then choose Reread snapshot.']),
  notifications: lesson('Quiet pop-ups and keep the list',
    ['bell','Notifications','Harbor · 1 waiting question','Open the sidebar bell to see the thread that needs attention.'],
    ['gear','Notification preferences','In-app pop-ups','Choose the preferences for notifications. Check whether you are changing in-app or Mac alerts.'],
    ['sliders','In-app pop-ups','Off · bell still available','Turn pop-ups off to work quietly. The bell still shows waiting items.']),
  tools: lesson('Use an existing connection on Home',
    ['folder','Show for','Harbor','Nethos finds available tools at startup. Select the project. After signing in to a new service, choose Check again.'],
    ['plug','Set up for Home','Gmail · Codex','Check Read through and filter by Subject. Choose New view if you already follow another search.'],
    ['mail','Preview read','Subject contains “Harbor release”','Verify the mailbox and matches. Save source keeps this view for Harbor. Use Open in Inbox to read the same results.']),
  settings: lesson('Choose a quieter workspace',
    ['gear','Settings','Desktop preferences','Open Settings beside Rescan to change the desktop appearance.'],
    ['moon','Appearance','Dark · sky backdrop off','Select dark mode. Set the sky backdrop to Off if you prefer a plain background.'],
    ['glass','Glass','Off','Adjust glass separately. Save any pending configuration changes before leaving Settings.']),
};

function detail(page: GuideTopic, path: string, sample: Lesson) {
  return { page, path, ...sample };
}

const sections = {
  sprint: detail('plan','Sprint',lesson('Find the blocker behind a sprint story',
    ['story','To do','HARBOR-7 · Roll out API v2 · 3 SP','Choose To do. Only the rollout story matches. The sprint total still counts all three issues.'],
    ['bug','Blocked by HARBOR-8','In progress · 2 SP','Open HARBOR-7 and follow its blocker, HARBOR-8. Read the latest comment before asking for an update.'],
    ['chevronLeft','Back to HARBOR-7','Waiting for the compatibility fix','Return to the story. To find other blockers, choose All, then Filters → Dependencies & flags → Blocking others.'])),
  threads: detail('chats','Needs you',lesson('Prioritize a waiting thread',
    ['message','Needs you','Codex · Keep the old error format?','Read the question, then check which other work is waiting on the answer.'],
    ['branch','Confirm a dependency','Mobile rollout needs the API decision','In Context, confirm only if that thread needs this exact answer. Two threads can share a feature and still work independently.'],
    ['check','Review next','API decision first','Open More actions and choose Review next. The whole conversation moves up, with the question under its parent.'])),
  loop: detail('coordinate','Project loops → New loop',lesson('Keep agents moving while you’re away',
    ['message','Example question','Which fixture covers older clients?','Enable Send replies from Nethos under Coordinate → Rules → Reply settings. Choose Auto-answer and Add rule. Enter the question Claude might ask.'],
    ['document','Reply to send','Use the legacy client fixture.','By meaning can recognize “Which fixture works for legacy clients?” The reviewer checks the answer against your goal. If no rule applies, you can opt in to replies based on the goal.'],
    ['check','Review loop','1 thread · 8 hours','Open How loops work → Example run. Use Always ask me for decisions you want to keep. Check the recipients and waiting questions before choosing Start automatic replies. Permission prompts stay with you.'])),
  workstreams: detail('coordinate','Workstreams',lesson('Catch changes since your last review',
    ['search','Workstreams','HARBOR-8','Search for a ticket, feature or branch to narrow the workstreams.'],
    ['branch','API compatibility','2 branches · 2 threads','Compare the feature’s branches and checks with the conversations doing the work.'],
    ['check','Mark reviewed','Review point saved','Mark the current state so you can spot changes next time. Approvals stay unchanged.'])),
  review: detail('coordinate','Inspect threads',lesson('Decide whether an old thread can close',
    ['message','Inspect threads','Claude · Last active 12 days ago','Read the last exchange. Inactivity alone says little about whether the work finished.'],
    ['branch','feature/legacy','1 unmerged commit','Compare the branch with its base. Check the checkout for unsaved or uncommitted changes.'],
    ['folder','Mobile checkout','Keep for review','Check that commit first. Once work is accounted for, choose Stop tracking. You can restore the thread later.'])),
  timeline: detail('coordinate','History',lesson('Reconstruct a handoff',
    ['activity','All events','09:12 · Codex asked about API v2','Find the event by time and thread name. Note the question that started the handoff.'],
    ['message','Mobile compatibility','09:26 · Claude reported a constraint','Search for the related event from the other thread. Older clients still use the original error format.'],
    ['check','Replies to questions','09:40 · Answer recorded','Use this filter for replies sent through Nethos. Open the branch separately to verify the change landed.'])),
  context: detail('coordinate','Shared context',lesson('Share a decision and check who received it',
    ['layers','Set goal','Keep older mobile clients working','Set a goal for the project. Before changing the API, find out which fields the mobile app still reads.'],
    ['message','Ask a thread','Which field does mobile read?','Ask the mobile thread. Review its reply and share the decision to keep error.message for older clients.'],
    ['check','Check-ins','Keep error.message for older clients.','Codex has the decision. Claude will get it at the next check-in. Look for a passing client test before calling the work done.'])),
  decisions: detail('coordinate','History → Replies to questions',lesson('Share one reviewed decision',
    ['search','Replies to questions','Search for “mobile”','Find the sent reply and open its thread. Make sure the constraint still applies.'],
    ['layers','Share with project…','Keep the old format for older clients.','Share only the decision that future threads need. Review the brief in Shared context.'],
    ['activity','Check-ins','Codex · 09:45','Check which threads received this version. Stop sharing when the constraint expires.'])),
  rules: detail('coordinate','Rules',lesson('Set a boundary for drafted answers',
    ['sliders','Saved rules','Harbor · release guidance','Read the saved rules first. Choose Add new rule if the API change needs a new boundary.'],
    ['document','Save rule','Ask before changing the error format.','Fill in When and Then. Check the wording and choose Save rule.'],
    ['message','Draft replies automatically','Review the provider before enabling','Expand Reply settings to check drafting and sending separately. Read the next draft against your rule.'])),
  lanes: detail('plan','Features or Sprint → Lanes',lesson('Sequence two features',
    ['layers','Lanes','API compatibility · Next','Expand Planning lanes and dependencies if shown. In Lanes, open the feature to see its tickets and linked branches.'],
    ['activity','Now','API compatibility','Use the lane control to put the prerequisite in Now.'],
    ['layers','Next','Mobile rollout','Leave the rollout in Next until the API behavior has been verified.'])),
  areas: detail('plan','Features or Sprint → Areas',lesson('Find unfinished work in an area',
    ['folder','Areas','Mobile · 2 features','Expand Planning lanes and dependencies if shown. In Areas, choose the area involved in the release and compare its features.'],
    ['layers','Client rollout','2 of 3 tickets complete','Open the incomplete feature and inspect the counted tickets.'],
    ['document','HARBOR-7','Roll out API v2 · open','Check the remaining ticket before reporting the area as finished.'])),
  graph: detail('plan','Features or Sprint → Dependency graph',lesson('Trace a release dependency',
    ['layers','Dependency graph','Mobile rollout','Open Features or Sprint. Expand Planning lanes and dependencies if shown. Choose Dependency graph and select the rollout.'],
    ['compare','API compatibility → Mobile','Required for older clients','Read the link direction. Here the API behavior must be in place before the client rollout.'],
    ['document','Ticket dependencies','HARBOR-7 needs HARBOR-8','Inspect the underlying tickets to confirm the dependency before changing the order.'])),
  merge: detail('plan','Merge order',lesson('Land the API before the mobile update',
    ['branch','Set up plan','feature/api-compat · feature/mobile','Check the repository and source under Compare using. Choose Find open MRs or add local branches. Edit plan reopens a saved order.'],
    ['merge','Save and check','API first → mobile second','Put the prerequisite first. Expand Details to verify commits and pipelines. Approve and merge in GitLab.'],
    ['refresh','Check now','Base pipeline running · wait','After the merge, refresh the plan. With base CI enabled, wait for the merged commit’s push pipeline.'])),
  forecast: detail('plan','Forecast',lesson('Explain a delivery estimate',
    ['layers','Selected features','API and mobile · 5 tickets left','Check which features count. Forecast starts with Now and Next. A dependency outside that selection can delay the work.'],
    ['activity','Half the replays finish by','Half of simulated runs finish later','Use the range to discuss uncertainty. A missing date can mean there is too little history to estimate delivery.'],
    ['sliders','Ticket count','What if two more tickets arrive?','For one team, type a different remaining ticket count to compare outcomes. Clear the field to use the feature totals again.'])),
  trackers: detail('plan','Trackers',lesson('Connect a work source',
    ['plug','Add source','Jira, Linear or local documents','Choose Find projects in Codex or Use Jira API for Jira. For Linear, choose Track in Plan.'],
    ['search','Check the scope','3 issues · 8 points','Compare the preview with the issues you expect. Standalone bugs can count even without a parent epic.'],
    ['check','Follow active sprints','Harbor · API compatibility','For the Codex connection, save the sprint selection once. Other trackers use Apply to project after Preview scope.'])),
  branches: detail('work','Branches',lesson('Review a branch before landing',
    ['branch','feature/api-compat','Compared with main','Open the branch name. Confirm the local target and latest commit before reviewing the patch.'],
    ['compare','Changes','src/errors.ts · old format preserved','Inspect the changed files and check whether the tests cover older clients.'],
    ['message','Ask about branch','Which clients need this format?','Take the branch context into Ask. Check the scope and provider before sending.'])),
  workThreads: detail('work','Open branch → Threads',lesson('Match a conversation to a checkout',
    ['terminal','Find a branch or thread','Claude · Codex','Choose the branch, then open the linked conversation for the mobile rollout.'],
    ['folder','Mobile compatibility','harbor-mobile · feature/legacy','Match the checkout and branch. Similar titles can refer to different checkouts.'],
    ['message','Latest exchange','Waiting for mobile QA','Read the current status and latest exchange before deciding whether to follow up.'])),
  cleanup: detail('work','Clean up',lesson('Spot work that needs preserving',
    ['folder','Clean up','harbor-mobile','Find the checkout and confirm the exact path and who is using it.'],
    ['branch','feature/legacy','Uncommitted · tests/legacy.ts','Check for local changes and work missing from the base branch.'],
    ['document','tests/legacy.ts','Keep this checkout','Leave this checkout in place until its owner has preserved the test.'])),
} satisfies Record<ViewSection, ReturnType<typeof detail>>;

const extras = {
  overnight: detail('home','Loops',lesson('Collect answers during a meeting or overnight',
    ['layers','Choose threads','API migration · Mobile compatibility','Choose specific conversations, a whole project or All projects. Check the branches. Threads created later stay outside this run.'],
    ['message','Collect answers','Keep older clients working','Monitor records questions locally. Collect answers prepares drafts for you. Only Auto-answer can send a reply to help an agent continue.'],
    ['check','Review loop','Collect answers · 8 hours','Check the goal, deadline and recipients. Choose Start loop. Keep Nethos open and the Mac awake with its lid raised. Quitting pauses the run.'])),
  activity: detail('home','Loops → Activity',lesson('See which questions got an answer',
    ['activity','Activity','Harbor · Two questions','Open the loop status in a chat. Follow one thread, filter by branch or choose All threads to see when Claude and Codex got replies.'],
    ['message','Needs you',HARBOR_NIGHT[1].question,'Open Needs you. The rule only covers test fixtures. Choose Open thread to decide the API behavior. Clear the filter in Activity to see both questions.'],
    ['check','Reply confirmed',HARBOR_NIGHT[0].reply,'Select Claude’s question to see the test result and matching message together. Open the thread to check what the agent did next.'])),
  reuse: detail('coordinate','Project loops → Activity',lesson('Save a useful answer for the next run',
    ['message','Add rule','What fixture covers legacy clients?','Open a routine question. Choose Add rule to inspect a suggestion or Refine rule to improve an earlier answer.'],
    ['document','Save rule','Use the legacy client fixture.','Check When asked and Reply. For a saved answer, use Save as to select it and confirm Update rule. The current run stays as it was.'],
    ['check','Use rule','Harbor · Next loop','In a new Auto-answer loop for Harbor, open Saved rules and choose Use rule. Verify the recipients and required tests before starting.'])),
  goalReply: detail('coordinate','Project loops → New loop',lesson('Choose between two options using the goal',
    ['document','Goal','Keep local audit evidence for every retry.','Choose Auto-answer. Under Rule matching, select By meaning. Your fixture rule covers which data to use. It says nothing about recording results.'],
    ['message','Allow replies based on the goal','How should I record the results?','Turn this on to let the reviewer compare options when no rule applies. The recommended summary hides individual retries. A required Docker test disables goal replies.'],
    ['check','How loops work','Record each retry in the local report.','Two reviews must independently choose the same option at 90% confidence or higher, regardless of the rule setting. Open the question in Activity to see why, then choose Open thread.'])),
  delivery: detail('chats','Select a conversation',lesson('Check a reply before you retry',
    ['arrowUpRight','Live in Claude','Received → Working','Choose “Keep both tests”, then Send. Received means Claude recorded your message. Working appears when the turn starts. Watch for steps like “Reading files”.'],
    ['message','Next turn in Codex','Received · Working','Your follow-up waits for pickup. Received means it appeared in the conversation. Working means Codex started the turn.'],
    ['activity','Queue for check-in','Delivery history · Returned at check-in','This route waits for a connected agent to check in. It cannot wake a session. A returned message alone cannot confirm the agent acted on it.'])),
  jiraUpdates: detail('chats','Open thread → … → Jira updates',lesson('Post a verified milestone to Jira',
    ['plug','Ticket actions','Create and update tickets','To post updates, select Create and update tickets on the direct Jira connection in Plan → Trackers. Sprint tracking through Codex is read-only.'],
    ['document','Comment preview','HARBOR-8 · Pipeline passed','Check the site, issue, branch and evidence. Choose Post comment to send this update once. Look for Jira’s confirmation.'],
    ['check','Automatic comments','Future milestones on HARBOR-8','Turn on automatic comments only for future milestones you want shared. Moving an issue to Done requires a separate confirmation. Stop tracking only leaves Jira unchanged.'])),
  preview: detail('coordinate','Project loops → Workflow preview',lesson('Prepare a workflow without starting it',
    ['layers','Set up with me','Keep older clients working','Give the workflow one goal and a way to disprove it, such as an older client receiving the new error format.'],
    ['branch','Show threads','API v2 · mobile compatibility','Select the feature or checkout and review the matching threads. Leave unrelated work out.'],
    ['check','Save without starting','Draft · 2 threads','Save the draft. Review the map and completion check before starting a preview.'])),
  help: detail('home','',lesson('Use the info icon while you work',
    ['info','Info','Harbor · Plan → Sprint','In a project, choose the circled i beside the tabs. It explains the view you are using, including what its numbers count.'],
    ['story','Harbor example','Follow a blocker in three steps','Read the sample and the action below it. Expand How it works for the steps. The example leaves your project unchanged.'],
    ['document','How it works','Return to the same sprint','Press Escape to continue where you left off. For another example, open Guide → Tutorials and choose Plan.'])),
  priority: detail('chats','Merge first',lesson('Hold other merges while the API lands',
    ['branch','Merge first…','feature/api-compat → main','Open the API thread. If the branch is eligible, choose Merge first… and verify both branch names.'],
    ['check','Mark first','Other agents can keep working','Confirm the priority. Nethos holds other merge candidates and tells connected agents at check-in. Git remains unlocked.'],
    ['merge','Clear priority','Verify the target after a squash','Check the target history. If a squash changed commit IDs, verify the result before clearing the hold manually.'])),
  canvas: detail('widgets','Release blockers',lesson('Explore a release dashboard on the canvas',
    ['layers','Release blockers','9 blocked tickets · Sample data','Choose Ask for a widget on Home or Overview. Open Release blockers to try the chart without connecting a tracker.'],
    ['activity','Blocked','Billing · 4 tickets assigned to Sam','Select Blocked, then Billing. Check the assignee below the chart. Switch to Matrix to compare counts.'],
    ['sliders','Preview','Check the source before saving','Choose Preview with my data on Home or Preview with project data on Overview. Expand Source data to check your Plan tickets before saving.'])),
  commits: detail('widgets','Ask for a widget',lesson('Build an interactive commit chart',
    ['layers','Ask for a widget','Monthly commits on main','On Home or Overview, ask for monthly commit bars on main with a line overlay. Check the Designer.'],
    ['activity','Create preview','Jan 18 · Feb 24 · Mar 31','Hover to inspect a month. Click to pin a point and use the arrow keys to compare nearby values.'],
    ['sliders','Edit','Branch, refresh and appearance','Check the source and refresh schedule before saving. Use Edit on the saved card to refine the view.'])),
  widgetData: detail('widgets','Expand widget → Chat → Ask',lesson('Ask the model to check a dashboard total',
    ['message','Ask','Which features have blocked tickets?','Expand your saved release dashboard. Choose Chat → Ask and open the control that shows the provider and row count. The provider may process data online.'],
    ['search','Inspect outgoing context','Only rows containing “blocked”','Chart filters do not limit what you share. Select Include source rows and note, narrow the rows to “blocked” and check Inspect outgoing context before sending.'],
    ['check','Send','Billing · 4 blocked tickets','Ask “Which features have blocked tickets? Cite the rows.” Choose Send. Compare the cited rows with Source data and check whether any rows were left out.'])),
  studio: detail('widgets','Expand widget → Chat',lesson('Turn a chart into a directory',
    ['message','Ask','Mobile leads by 2 commits','Expand the saved chart and choose Chat. Check the provider and rows. Ask which branch leads and check the two citations.'],
    ['sliders','Edit view','Searchable directory','Keep the same data. Request expandable branch details and a live total. Choose Preview and search for mobile.'],
    ['compare','Compare saved','51 commits → 14 on mobile','Compare the totals with the saved chart. Choose Show preview and Apply. Revisit Versions to preview an undo.'])),
  jira: detail('plan','Trackers → Jira',lesson('Track a Jira epic in active sprints',
    ['folder','Find projects in Codex','Harbor · HARBOR','Use the Atlassian account signed in through Codex. Check the suggested site and project.'],
    ['layers','Follow active sprints from','Mobile board · Sprint 14','Choose your team’s board if the project spans several teams. Check the sprint and issue count.'],
    ['check','Follow active sprints','1 of 3 issues done','Open Sprint to review the blocking issue and its epic. Plan follows the next sprint on a successful refresh.'])),
  linear: detail('plan','Trackers → Linear',lesson('Follow a Linear cycle',
    ['folder','Find projects and teams','Harbor · Mobile','Choose Track in Plan and select the project and team. Keep Track only for read access.'],
    ['activity','Browse cycles & issues','Follow current cycles on refresh','Follow the current cycle or pin a specific one. Selecting issues narrows the results further.'],
    ['search','Preview scope','HBR-8 · Mobile sign-off','Check the included issues before choosing Apply to project. Use Edit scope to revise the filters.'])),
  markdown: detail('plan','Trackers → Planning documents',lesson('Track a local Markdown plan',
    ['document','Browse Markdown files','main · docs/plan.md','In the local source setup, browse the base branch for the document that lists the tickets.'],
    ['check','Markdown files','plan.md → design.md','Choose the ticket ledger. Keep the design document linked as supporting material.'],
    ['search','Preview scope','3 tickets · 13 points','Verify that ticket headings or table rows and points were recognized before applying.'])),
  integration: detail('plan','Merge order → Watch or test two branches',lesson('Check a candidate before merging',
    ['branch','Check readiness','API v2 · legacy support','Select two finished branches. Verify both objectives and the exact revisions before proceeding.'],
    ['compare','Build and test locally','Legacy behavior · regression test','Review the proposed scope and checks before opting in. Conflicting requirements need a human decision.'],
    ['check','Check combined CI','Combined commit · CI pending','Compare the candidate with both goals. Local checks alone cannot confirm the combined commit passed CI.'])),
};

export const homeWidgetLessons = [extras.canvas, extras.commits, extras.widgetData, extras.studio];

export type TutorialId = GuideTopic | ViewSection;
export function tutorialsFor(id: TutorialId) {
  if (Object.hasOwn(sections, id)) {
    const current = sections[id as ViewSection];
    if (id === 'loop') return [current, extras.activity, extras.reuse, extras.goalReply, extras.preview];
    if (id === 'rules') return [current, sections.loop];
    if (id === 'merge') return [current, extras.integration];
    if (id === 'sprint') return [current, extras.jira, extras.jiraUpdates];
    if (id === 'trackers') return [current, extras.jira, extras.linear, extras.markdown];
    if (id === 'decisions') return [current, sections.context];
    return [current];
  }
  const page = id as GuideTopic;
  return [
    detail(page, '', pages[page]),
    ...Object.values({...sections, ...extras}).filter(item => item.page === page),
  ];
}

export type Tutorial = ReturnType<typeof detail>;
export type ExampleId = GuideTopic | keyof typeof sections | keyof typeof extras;

// Detail lessons are shared between their info dialog and the handbook.
const exampleIds = new Map<Tutorial, ExampleId>(
  Object.entries({...sections, ...extras}).map(([key, item]) => [item, key as ExampleId]),
);
export function exampleId(item: Tutorial): ExampleId {
  return exampleIds.get(item) ?? item.page;
}

// Ignore a stale section reported while the project switches tabs.
export function preferredLesson(lessons: Tutorial[], section?: ViewSection) {
  return section ? Math.max(0, lessons.indexOf(sections[section])) : 0;
}

export function tutorialPath(item: Tutorial) {
  if (item === extras.help) return 'Project → Info → How it works';
  if (item === sections.branches) return handbookPaths.work;
  const root = item.path ? HANDBOOK[item.page].name : handbookPaths[item.page];
  return item.path ? root + ' → ' + item.path : root;
}
