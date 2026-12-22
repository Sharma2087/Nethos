// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { findGuideTopics, GUIDE_TOPICS, topicIds, type GuideTopic } from './guide-topics';

interface Article {
  name: string;
  summary: string;
  steps: string[];
  caption: string;
}

// Page names, directions and captions are shared by the offline reader and the answer providers.
export const HANDBOOK: Record<GuideTopic, Article> = {
  usage: {
    name:'Subscription usage', summary:'Check the last account reading before starting another long run.',
    steps:[
      'Expand Sources and select the balance under Claude or Codex.',
      'Compare the window, observation and reset times. Last known means the reading may be stale. All projects share this allowance.',
      'For Codex, choose Refresh usage. For Claude, run /usage in Claude Code and choose Reread snapshot here.',
    ],
    caption:'The allowance detail shows the provider, reporting windows and time of observation.',
  },
  notifications: {
    name:'Notifications', summary:'Check requests across projects and find questions in replies.',
    steps:[
      'Select a request in the bell to open its thread. This marks the notice as read and leaves the decision open.',
      'Expand Possible questions to check replies that sound like requests. These entries stay out of the unread count and never trigger alerts.',
      'Open Notification preferences to change In-app pop-ups. On Mac, check background alerts separately.',
    ],
    caption:'Notification preferences let you change delivery while keeping the list accessible from the bell.',
  },
  home: {
    name:'Home', summary:'Pick up where you left off or find the one answer another agent needs.',
    steps:[
      'Start with Waiting on you. Open a request and check the project and branch before replying. Choose Recent sessions to resume other work.',
      'After 30 minutes away, open Daily summary → Since your visit. Check pending decisions and unresolved failures. Expand Activity for the events behind a report.',
      'Use Loops to watch selected conversations. The next morning, open Activity → Needs you to review open decisions.',
      'For practice, choose Customize → Explore sample workspace and open Harbor’s waiting question.',
    ],
    caption:'Harbor’s API compatibility question is waiting on a decision about older clients.',
  },
  projects: {
    name:'Project setup', summary:'Keep conversations about one release together, even when two agents use different folders.',
    steps:[
      'Hover over the sidebar button and choose + New beside Projects. Enter a name such as Harbor.',
      'Under Folders, select the API and mobile checkouts that belong to the release. Leave unrelated repositories out.',
      'Choose Save. In Threads → Add threads, select any other conversations you want to move here. To keep a conversation in its original project, use Linked threads instead.',
    ],
    caption:'The New project window pairs a project name with its folders.',
  },
  overview: {
    name:'Overview', summary:'Check the project’s latest work and separate confirmed requests from possible questions.',
    steps:[
      'Read up to three points in Daily summary. Choose a period and expand Activity to check the timeline behind the recap.',
      'Choose Needs you to open Threads filtered to current requests. Check Possible questions in context before acting.',
      'Expand Recent sessions to browse threads. Select a title to open the conversation or use its chevron to see subthreads. Back to Overview returns to your list.',
      'Expand Merge conflicts above Project details to check a pair of branches. View history covers the last seven days on Overview and ten days in Health.',
    ],
    caption:'Harbor’s Overview brings recent conversations and branch evidence into the same project.',
  },
  chats: {
    name:'Threads', summary:'Answer the right agent, even when a parent thread has several conversations in progress.',
    steps:[
      'Start with Needs you or search by title, branch or tool. Expand a parent and select the subthread that asked the question.',
      'Check Context for dependencies. More actions → Review next pins the question. Set aside defers it. Handle approvals in the original app.',
      'Enable sending applies to all projects. Check the delivery method beside Send. Verify your message in the transcript before retrying.',
      'For a tracked feature branch, choose … → Jira updates to review a milestone and the issue it would update.',
      'Choose Show thread details for the branch and parent. Select Loop in the thread header to set up monitoring or the current loop status to review activity.',
    ],
    caption:'The selected conversation shows which agent and branch will receive the reply.',
  },
  coordinate: {
    name:'Coordinate', summary:'Watch selected conversations, check work by feature and share decisions across agents.',
    steps:[
      'Open Project loops. Select a running loop to inspect Activity or choose New loop. Verify the listed threads and deadline before starting.',
      'Expand Workflow preview for dependency and conflict checks without sending replies. Try the sample under Examples and tools.',
      'Use Workstreams to compare related branches. In History → Replies to questions, check an answer before choosing Share with project…',
      'Open Rules to guide drafts or Inspect threads to stop tracking inactive conversations. Answer questions in Threads → Needs you.',
    ],
    caption:'Harbor’s project loops show which conversations are being watched and when each run ends.',
  },
  inbox: {
    name:'Inbox', summary:'Keep release messages beside the project and follow up in the original app.',
    steps:[
      'For a new source, choose a service or open Manage sources → Add source. Check the project and the account under Read through.',
      'Narrow the channel or subject, then choose Preview read. Verify the dates and examples before Save source.',
      'Open a message. Track keeps it for follow-up. Done hides it until a newer update arrives. Mute hides future updates too. Use Done and muted to restore it.',
    ],
    caption:'Waiting on you isolates Sam’s Slack question about Friday’s release. All also shows Morgan’s email with the release notes.',
  },
  plan: {
    name:'Plan', summary:'Find the issue holding up a release and trace it to the branch doing the work.',
    steps:[
      'Choose Trackers → Add source → Jira → Find projects in Codex. Verify the project and choose Follow active sprints. Without a Jira sprint, use Features → Add feature to group local branches.',
      'In Sprint, select To do. Open a blocked story and follow its blocker, even when the blocker is In progress. Back returns to the story with your filter intact.',
      'For the dependency graph, open Planning lanes and dependencies if it appears below the sprint. Use Merge order to check the branch sequence or choose Watch or test two branches.',
    ],
    caption:'Harbor’s sprint has one completed issue. HARBOR-8 blocks the API rollout in HARBOR-7.',
  },
  work: {
    name:'Branches', summary:'Check whether a branch’s commits reached the local target before planning another merge.',
    steps:[
      'Confirm the local target. Use the branch state menu to select In main if main is your target, or search by thread or branch.',
      'Choose the conflict count below a branch to see its active peers. Expand a peer for filenames. The local summary counts each file once across pairs. Hide summary keeps the branch list visible.',
      'Open the branch. “All commits in main” confirms that main contains this tip, including through an integration branch. Matching patches alone leave the original commits outside the target.',
      'Check the current files and linked thread. Before Clean up, check who owns the folder and whether local edits remain.',
    ],
    caption:'The branch list lets you check the target before opening a branch’s changes.',
  },
  health: {
    name:'Health', summary:'Separate what landed on the target from what would conflict between two branches.',
    steps:[
      'Check the target, last fetch and local commit gap. Open View history to see which saved commits the count includes.',
      'Under Branch risks, choose All risks → Merge conflicts when a pair conflicts. Branch overlap also includes files both branches changed cleanly.',
      'Expand the pair and choose a file to compare the changes locally. Check Preview review inputs before sharing excerpts with a reviewer.',
    ],
    caption:'The API and mobile branches conflict in src/errors.ts. The merge commit above belongs to main’s history. Check Plan → Merge order to see how each branch would land.',
  },
  ask: {
    name:'Ask', summary:'Ask a question about the selected project, branch or thread and check the evidence behind the answer.',
    steps:[
      'Choose a branch from Whole project in the message box. Longer lists let you search by name. You can also start with Ask about branch in the branch drawer.',
      'Choose Quick for a digest or Deep for more evidence. Review the provider and included context before sending.',
      'Compare the answer with the ticket and current patch. In Context and notes, choose Review memory updates if available, or Edit notes.',
    ],
    caption:'Harbor’s sample answer links the rollout blocker to the Codex thread and explains why the release has no forecast.',
  },
  widgets: {
    name:'Widgets', summary:'Save a check you repeat as a chart, table or interactive view.',
    steps:[
      'Open Ask for a widget on Home or Overview. Try Agent workload → Waiting with sample data. For a searchable app in your project, choose Browse templates → Branch directory.',
      'For a project tool, describe the source, measure and time window in Overview. Review the suggested connection before Preview widget. If a plugin is missing, connect it in Codex or Claude Code and choose Check again.',
      'Check the dates and figures against Source data. Choose a page under Show on for project widgets. Refresh a saved plugin widget to move the window forward.',
    ],
    caption:'Release blockers shows nine blocked tickets. Sam owns the four in Billing. Choose Preview with my data on Home or Preview with project data on Overview.',
  },
  tools: {
    name:'Connected tools', summary:'See which services Claude and Codex already offer and choose what each project follows.',
    steps:[
      'Nethos checks available tool names at startup. Choose a project under Show for. After a sign-in, choose Check again. Use Add a tool for missing services.',
      'Choose Sprint tracking for Jira or Cycle tracking for Linear. For an existing tracker, use Manage in Plan.',
      'For Slack, Gmail or Outlook, check Read through and Preview read before Save source. A detected tool may still lack access to a mailbox or channel.',
    ],
    caption:'Connected tools groups the available providers and saved sources for one project.',
  },
  settings: {
    name:'Settings', summary:'Control which sessions appear, when Nethos checks for updates and how the desktop looks.',
    steps:[
      'Open Settings at the bottom of the sidebar. If an older conversation is missing, check the scan window and enabled sources.',
      'Nethos starts in Light. Choose Match the system under Appearance to follow your Mac. Glass and the sky backdrop are optional.',
      'Save configuration changes. Use Show guide to restore a hidden guide.',
    ],
    caption:'Settings includes desktop guide controls, appearance and scanning preferences.',
  },
};
export const handbookOrder: GuideTopic[] = ['home','projects','overview','chats','coordinate','inbox','plan','work','health','ask','widgets','usage','notifications','tools','settings'];
export const pageTopic = (screen: string) => topicIds.find(id => GUIDE_TOPICS[id].anchor === screen) ?? 'home';
export const screenshotPath = (id: GuideTopic) => './handbook/' + id + '.jpg';

export const handbookPaths: Record<GuideTopic,string> = {
  home:'Sidebar → Home', projects:'Sidebar → Projects → + New', overview:'Project → Overview',
  chats:'Project → Threads', coordinate:'Project → Coordinate', plan:'Project → Plan', health:'Project → Health',
  work:'Project → Branches', inbox:'Project → Inbox', ask:'Project → Ask', widgets:'Home or project Overview → Ask for a widget',
  usage:'Sidebar → Sources → Claude or Codex', notifications:'Sidebar → Notifications', tools:'Sidebar → Connected tools',
  settings:'Sidebar → Settings',
};

interface GuideTask { planMode?:'merge'|'roadmap'|'trackers'|'forecast'; local?:'agent'|'ask'; why?:string; figure?:{file:string;caption:string}; topic:GuideTopic; title:string; path:string; match:RegExp; steps:string[] }
export const guideTasks: GuideTask[] = [
  {
    topic:'home', title:'Practice a task in a tutorial', path:'Guide → Tutorials',
    match:/\b(?:tutorials?|guided sample|practice (?:a|this) task|(?:info|information|i) icon|info button|circled i)\b/i,
    why:'The circled i opens help for the view you are using. Follow a Harbor example without changing your project.',
    steps:[
      'Choose the circled i. In Sprint, see the issue holding up the rollout. In Shared context, see which agent still needs the decision.',
      'Expand How it works for the steps. Press Escape to return to your work.',
      'For a longer example, open Guide → Tutorials. Choose a task and use Next and Back at your own pace. Reference shows the steps in writing.',
    ],
  },
  {
    topic:'overview', title:'Manage automatic summaries for a project', path:'Project → Overview → Daily summary → Summary options → Automatic summaries',
    match:/\b(?:automatic summar(?:y|ies)|(?:enable|disable|turn (?:on|off)|model for) (?:the )?daily summar(?:y|ies))\b/i,
    steps:[
      'Daily summary uses local records by default. Check the quick model and turn on Automatic summaries for this project.',
      'Calls use your quota and can include event labels, tool and thread names, branches, merge subjects and ticket IDs. Short question and reply excerpts are optional for automatic recaps.',
      'Optionally choose a Backup model. If the first model fails, the backup can try once with the same details. A provider policy refusal stops the request.',
      'Uncheck Automatic summaries to stop scheduled calls and remove saved recaps. Changing the quick model pauses summaries until you enable them again.',
    ],
  },
  {
    topic:'overview', title:'Summarize one period or retry a failed recap', path:'Project → Overview → Daily summary',
    match:/\b(?:summarize (?:this|a) (?:day|period|project)|(?:load|retry|generate) (?:the |a )?(?:model |daily )?(?:summary|recap)|model summary)\b/i,
    steps:[
      'Choose a period, open Summary options and choose a model under One recap with short excerpts. This shares event details and short question and reply excerpts with that provider.',
      'If a call fails, try another installed model beside Activity or open Summary options to see the reason and retry. Both actions keep the same sharing choice. Check sign-in in Agent settings.',
      'Follow a source link to verify what happened. Use Needs you for current requests.',
    ],
  },
  {
    topic:'overview', title:'Check monthly Nethos usage', path:'Settings → Agent → Nethos usage',
    match:/\b(?:nethos usage|model usage|usage by (?:task|month)|clear month|monthly (?:usage|costs?)|token costs?)\b/i,
    steps:[
      'Pick a month to compare summaries, questions, loop reviews and other Nethos calls by provider and model.',
      'A dash means the provider omitted the figure. Partial totals show reporting coverage. Check your provider for billing.',
      'Clear month removes local totals after confirmation. Your threads and bill stay unchanged.',
    ],
  },
  {
    topic:'home', title:'See what changed overnight', path:'Home → Daily summary',
    match:/\b(?:daily summar(?:y|ies)|what (?:changed|happened) (?:overnight|last night|today|yesterday)|since (?:my|your) (?:last )?visit|while i was away)\b/i,
    steps:[
      'Choose Last 24 hours to cover the night, or select Today or Yesterday. After time away, Since your visit covers up to seven days.',
      'Open a source to verify a decision or test result. Expand Activity for timestamps. Seen shows when Nethos observed a change.',
      'For requests still open, choose Needs you in the project’s Overview. For a single loop, open Loops → Activity → Needs you.',
    ],
  },
  {
    topic:'home', title:'Review a loop’s decisions', path:'Home → Loops → Activity',
    match:/\b(?:loop (?:history|activity|timeline)|only decisions and errors|reply visible in thread|reply confirmed|draft a rule for next time)\b|\b(?:inspect|check|review)\b.*\b(?:overnight run|loop results?)\b/i,
    figure:{file:'loop-timeline.png',caption:'Two replies reached the agents. The renewal policy still needs an owner’s decision.'},
    steps:[
      'Select a run by its start time and goal. From a chat, select its loop status for This thread. For a shared run, choose All threads to compare decisions in time order. Activity → Needs you filters open decisions.',
      'Open a question in Activity to see why the reviewer chose a reply or left the decision with you. For a goal decision, compare the choices with the goal.',
      'Reply confirmed means the message appeared in the transcript. Choose Open thread to check what the agent did next, or Back to activity for the other decisions.',
    ],
  },
  {
    topic:'coordinate', title:'Choose what a loop can decide', path:'Project → Coordinate → Project loops → New loop',
    match:/\b(?:goal|loop)\b.*\b(?:vs\.?|versus|difference|compared (?:to|with)|and)\b.*\brules?\b|\brules?\b.*\b(?:vs\.?|versus|difference|compared (?:to|with)|and)\b.*\b(?:goal|loop)\b|\b(?:how replies work|loop (?:graph|route)|what can (?:a|my) loop (?:do|decide))\b/i,
    why:'A loop watches selected threads until its deadline. The goal sets boundaries. A reply rule pairs a routine question with your answer.',
    steps:[
      'Use Collect answers to review suggestions yourself. For Auto-answer, add a rule such as “Which fixture covers retries?” → “Run the legacy retry fixture.”',
      'If no rule applies, Allow replies based on the goal lets the reviewer choose a routine step after two checks. Coordinate → Rules guides drafts only.',
      'Choose How loops work to see which decisions stay with you. Choose Review loop to check the recipients. Automatic replies need a question at the end of a turn. Live prompts stay in the original tool.',
    ],
  },
  {
    topic:'coordinate', title:'Collect answers without sending', path:'Project → Coordinate → Project loops → New loop',
    match:/\b(?:collect(?:ing)? answers?|suggest answers|overnight drafts?|loop suggestions?|drafts? (?:without sending|for (?:the )?morning))\b/i,
    why:'Collect answers asks your reviewer to prepare drafts. Only you can send them.',
    steps:[
      'Set a narrow goal, choose threads and select Collect answers. The reviewer receives your goal and the recent exchange. Choose Monitor to keep questions local instead.',
      'Choose Review loop. Check the recipients, reviewer and deadline. Choose Start loop. Keep Nethos open and the Mac awake.',
      'In Activity, select Needs you and open a question. Check the context and suggestion. Choose Copy reply, then Open thread. Review your answer before sending.',
    ],
  },
  {
    topic:'coordinate', title:'Save a reply for another loop', path:'Project → Coordinate → Project loops → Activity',
    match:/\b(?:refine (?:a |my |the )?rule|learn (?:a |from )?(?:rules?|replies)|save (?:a |an? )?(?:answer|reply|loop rule)|reuse (?:a |my |saved )?rules?|suggested rules?|loop rules?|use rule)\b/i,
    steps:[
      'Open a routine question. Choose Add rule or Refine rule. A suggestion stays out of your rules until you confirm.',
      'Check When asked and Reply. Under Save as, choose New rule or an existing rule. Choose Save rule or Update rule. This leaves the current run unchanged.',
      'In a future Auto-answer loop for the same project, open Saved rules → Use rule. Review each recipient and any test before starting.',
    ],
  },
  {
    topic:'coordinate', title:'Check whether two questions mean the same thing', path:'Project → Coordinate → Project loops → New loop → Auto-answer',
    match:/\b(?:rule matching|match (?:questions|by meaning)|by meaning|exact words only|paraphras(?:e[sd]?|ing)|match(?:ing)? (?:the )?(?:meaning|wording)|(?:confidence|matching) (?:threshold|level|score)|(?:loop|auto[ -]answer|rule) confidence|word for word)\b/i,
    why:'By meaning can recognize a paraphrase. A high confidence estimate can still be wrong.',
    steps:[
      'Choose Add rule. Pair “Which fixture covers older clients?” with “Use the legacy client fixture.”',
      'Under Rule matching, choose By meaning and set 85%, 90% (default) or 95% confidence for written rules. A goal reply still needs two reviews at 90% or higher.',
      'Choose Exact words only to require matching text, including case and punctuation. Either way, the reviewer can hold the reply if the context changed.',
    ],
  },
  {
    topic:'coordinate', title:'Keep a topic for yourself', path:'Threads → Loop → Auto-answer → Always ask me',
    match:/\b(?:always ask me|anti[ -]?rules?|never (?:reply|answer|allow)|protected topics?|hold (?:a |these )?topics?)\b/i,
    why:'Keep a decision with you even if a reply rule or the goal would let the agent continue.',
    steps:[
      'Add up to six short topics, one per line. For example, “Changes to log retention periods” can catch a question about expiring logs.',
      'Choose How loops work → Example run and open the last question. Direct matches stop the reply. The reviewer checks paraphrases and must clear each topic.',
      'Choose Review loop to check the list and recipients. This limits Nethos replies. Set hard restrictions in the agent’s own permissions.',
    ],
  },
  {
    topic:'coordinate', title:'Allow a reply based on the goal', path:'Project → Coordinate → Project loops → New loop → Auto-answer',
    match:/\b(?:goal[ -]based repl(?:y|ies)|repl(?:y|ies) based on (?:the |my )?goal|goal[ -]only|(?:answer|reply|continue|unblock) (?:from (?:a |the |my )?goal|without (?:a )?rule)|goal (?:alone|itself|unblock|decide|choose)|(?:loop|reviewer) (?:choose|pick) (?:an option|between options|the recommended option))\b/i,
    why:'When no rule applies, the reviewer can compare the options against your goal. A recommendation can be wrong.',
    steps:[
      'Set a goal such as “Keep local audit evidence for every retry.” Choose By meaning and enable Allow replies based on the goal. A required Docker test disables this option.',
      'The reviewer can choose a local report with each retry over a recommended summary that hides individual results. Two reviews must each reach 90% confidence in that choice. Both count toward the 12 reviews.',
      'Open How loops work → Example run. For a list of options, the second review chooses without seeing the first pick. Conflicting rules, unclear choices and permissions stay with you. Open a question in Activity to see the decision, then choose Open thread.',
    ],
  },
  {
    topic:'coordinate', title:'Send a routine answer by rule', path:'Project → Coordinate → Project loops → New loop',
    match:/\b(?:automatically (?:answer|reply|unblock)|automatic (?:answers?|repl(?:y|ies))|auto[ -]?answer|reply by rule|answer rules?|unblock (?:my |an? )?(?:agents?|threads?)|(?:reply|answer|unblock) automatically)\b/i,
    why:'Auto-answer can send a reviewed reply to the selected threads. A queued message can still arrive after you pause.',
    steps:[
      'Enable Send replies from Nethos in Coordinate → Rules → Reply settings. In New loop, set the goal, duration and threads. Choose Auto-answer and your reviewer.',
      'Choose Add rule. Enter an example question and the reply to send. Select By meaning for paraphrases or Exact words only. A required Docker test must pass first.',
      'Choose Review loop. Check each recipient and any open questions. Choose Start automatic replies. Keep Nethos open and the Mac awake. Permissions and uncertain decisions stay with you.',
    ],
  },
  {
    topic:'chats', title:'Check a thread’s loop status', path:'Project → Threads → Select a conversation',
    match:/\b(?:loop (?:on|off|paused|status)|check loop|loop (?:for|on) (?:this |a )?(?:thread|branch)|is (?:this |my )?thread (?:in|part of) a loop)\b/i,
    steps:[
      'Select Loop in the header of a tracked main thread. Choose This branch to include its other threads or Choose branches to include several branches.',
      'Check every recipient in Review loop. A branch selects the current threads once. Future conversations stay out.',
      'Monitoring records questions. Collecting answers leaves drafts to you. Loop on allows reviewed replies. Select the status to check Activity.',
    ],
  },
  {
    topic:'coordinate', title:'Manage a project loop', path:'Project → Coordinate → Project loops',
    match:/\b(?:project loops?|choose branches|branch loops?|existing loops?|loop (?:for|across) (?:selected |multiple )?branches)\b/i,
    steps:[
      'Choose New loop and set a goal and deadline. Select Choose threads, Choose branches or Whole project. Check every recipient in Review loop. Later threads stay out.',
      'Choose Monitor to record questions without replying. Open a running loop to check Activity or pause it. Expand Earlier loops for past runs.',
      'For a map of dependencies, use Workflow preview → Set up workflow manually. Try a sample under Examples and tools.',
    ],
  },
  {
    topic:'home', title:'Keep agents working while you’re away', path:'Home → Loops',
    match:/\b(?:thread loops?|(?:a|new|global|start|set up) loop|overnight(?: runs?| loops?)?|monitor (?:my |selected )?threads|watch (?:my |selected )?threads|loops)\b/i,
    why:'A loop can unblock selected agents during a meeting or overnight. Auto-answer can send a reply your rules or goal support. You choose the threads and a duration of up to 12 hours.',
    steps:[
      'Enter a goal and choose threads, branches, a whole project or All projects. Set the duration. If Loops is missing, make sure a project is visible on Home.',
      'Monitor records questions locally. Collect answers asks your reviewer for drafts. Auto-answer can send reviewed replies within the scope you choose.',
      'Choose Review loop and check every recipient. Keep Nethos open and the computer awake. Quitting pauses the run. Review Activity when you return.',
    ],
  },
  {
    topic:'settings', title:'Check what leaves your Mac', path:'Sidebar → Settings',
    match:/\b(?:privacy|private data|stays? local|stored locally|leave(?:s)? (?:this |the |my )?(?:mac|computer|device)|shared with (?:a |the )?(?:provider|model)|what (?:data|information) (?:does nethos (?:share|send)|is shared))\b/i,
    why:'Nethos reads local session histories and Git checkouts. The handbook works offline. Features that use other services can transmit data.',
    steps:[
      'Check the enabled sources in Settings. Treat the local profile as private because saved drafts and run history can contain project information.',
      'Check the account and project under Connected tools. Review each saved source and refresh schedule. A service may receive requests in the background.',
      'Check the provider before using Ask or a reviewer. A reply can resume an agent with its own permissions. Posting a Jira comment shares it with people who can read that issue.',
    ],
  },
  {
    topic:'home', title:'Try Nethos without connecting an account', path:'Home → Explore sample workspace',
    match:/\b(?:first steps?|getting started|get started|where (?:do|can|should) (?:i|we) (?:begin|start)|try (?:nethos|crossover)|sample workspace|without (?:connecting|an account|a provider)|harbor demo)\b/i,
    why:'Harbor lets you practice a release decision with fictional data.',
    steps:[
      'Choose Customize if the sample is hidden. In Harbor, choose Open waiting question. Check which clients need the old error format.',
      'Choose Queue sample answer → Simulate check-in. Returned means the tool included your message in its response. Check the agent’s reply separately. Choose Exit sample when done.',
      'For your own work, choose Projects → + New, map your checkout and verify the base branch. Tools and phone access are optional.',
    ],
  },
  {
    topic:'health', title:'Refresh GitHub or GitLab checks', path:'Project → Health → GitHub or GitLab → Refresh connections',
    match:/\b(?:github|gitlab)\b.*\b(?:refresh|connect\w*|sign[ -]?in|access|pipelines?|actions)\b|\b(?:refresh|connect\w*|sign[ -]?in|access)\b.*\b(?:github|gitlab)\b/i,
    steps:[
      'Open Connected tools and choose your project. Under Repositories, check the host and path. Choose Connect or Manage to set the source for this repository.',
      'After signing in through Claude or Codex, choose Refresh connections. Confirm the selected source can read this repository’s runs.',
      'Choose Check again in Health. With Claude or Codex, expand Check another branch to check a single commit. A successful CI read only verifies pipeline access.',
    ],
  },
  {
    topic:'tools', title:'Find a connection you already have', path:'Sidebar → Connected tools',
    match:/\b(?:connected tools|tool discovery|startup|check again|sprint tracking|cycle tracking|set up for home|(?:find|discover|detect|refresh|available)\w*\b.*\b(?:tools?|connections?|services?|connectors?))\b/i,
    why:'Nethos checks available Claude and Codex tool names at startup. You decide which project can use a saved source.',
    steps:[
      'Select a project under Show for. After signing in, choose Check again. Add a tool lists the other services.',
      'For GitLab or GitHub, use Repositories → Connect or Manage. With multiple repositories, choose Use as default. Existing plans keep their target.',
      'For Jira, choose Sprint tracking. For Linear, choose Cycle tracking. Manage in Plan opens a saved tracker.',
      'For Slack, Gmail or Outlook, choose Set up for Home. Check Read through and Preview read before Save source. A listed connection can still lack access.',
    ],
  },
  {
    topic:'projects', title:'Switch projects with the sidebar hidden', path:'Sidebar → Folder → All projects',
    match:/\b(?:all projects|project picker|switch projects?|fold(?:ed)? sidebar|(?:collapsed|hidden) sidebar|(?:hide|show|pin|preview) (?:the )?sidebar|search (?:for )?(?:a )?project)\b/i,
    steps:[
      'Hover over the sidebar button beside the window controls to preview the panel. Move away to hide it or click the button to keep it open.',
      'Open the folder for recent projects. Choose All projects or press ⌘K to search by name or folder, even when the sidebar is hidden.',
      'Select a project to open it. If you need to group folders, choose New project.',
    ],
  },
  {
    topic:'chats', title:'Check thread storage', path:'Project → Threads → Context → Storage',
    match:/\b(?:thread storage|disk (?:usage|space)|reclaim (?:space|memory)|clear (?:the )?(?:thread )?cache|free up (?:space|memory)|temporary files|thread ram)\b/i,
    steps:[
      'Open Context → Storage. A 40 MiB conversation may have just 180 bytes of removable cache. The conversation stays intact.',
      'For several threads, use the drive icon beside Find a thread. Filter first, then select threads and choose Review cleanup. Changing the search or filter clears the selection.',
      'Release memory drops Nethos lookups. To remove files too, select Also clear disk cache and choose Clear cache. Rebuilding summaries may use model credits. Nethos skips active or changed threads.',
    ],
  },
  {
    topic:'chats', title:'Focus on one conversation', path:'Project → Threads → Focus thread',
    match:/\b(?:focus (?:on )?(?:(?:one|a|this|the) )?(?:thread|chat|conversation)|full[ -]?screen (?:thread|chat)|(?:thread|chat) full[ -]?screen|(?:hide|show) thread details|compact (?:thread|header))\b/i,
    steps:[
      'The header starts compact. Choose Show thread details for the branch and parent, then Hide thread details to fold it again. Select the branch count for conflicts.',
      'Choose Focus thread to use the whole Nethos window for this chat.',
      'Choose Back to restore your workspace and draft. Escape closes an open panel first.',
    ],
  },
  {
    topic:'coordinate', title:'Inspect inactive threads', path:'Project → Coordinate → Inspect threads',
    match:/\b(?:inspect (?:old(?:er)? |inactive )?threads?|(?:review|remove|hide|clean up) (?:old(?:er)? |inactive )threads?|hide until active)\b/i,
    steps:[
      'Choose an age within the scan window. Expand a row to check its branch, then choose Open thread to read the conversation.',
      'Choose Stop tracking → Confirm stop to hide a conversation even if activity resumes. Use Undo or Threads → Stopped tracking → Restore. The original chat stays intact.',
      'To bring a landed conversation back on new activity, expand its row and choose Hide until active instead.',
    ],
  },
  {
    topic:'coordinate', title:'Guide drafts with saved rules', path:'Project → Coordinate → Rules',
    match:/\b(?:add (?:a |new )?rule|reply rules?|rules for drafts?|saved rules?|edit rules|reply settings|draft guidance)\b/i,
    steps:[
      'Read Saved rules. Choose Add new rule. Fill in When and Then, then choose Save rule.',
      'Choose Use template to start a draft or Edit rules to change saved guidance. Reply settings apply to all projects.',
      'These rules guide drafts. For automatic replies use Project loops → New loop → Auto-answer. Check each loop rule separately.',
    ],
  },
  {
    topic:'chats', title:'Keep an older thread in this project', path:'Project → Threads',
    match:/\b(?:old(?:er)? (?:conversations?|threads?|sessions?)|keep in|keep (?:an? |this )?thread|stop(?:ped)? tracking|restore (?:an? |this )?thread|subthreads?|parent threads?|child threads?)\b/i,
    why:'Conversation history can outlast the recent activity window. Keep the thread you still need.',
    steps:[
      'Search by title, tool or branch. Search covers the scan window and kept threads. Expand a parent to see subthreads.',
      'On a main thread, open More actions and choose Keep in followed by the project name. Use automatic tracking restores the usual time window.',
      'Stop tracking hides a thread in Nethos. The agent keeps running and queued replies remain queued. Under Stopped tracking, choose Restore to bring it back.',
    ],
  },
  {
    topic:'chats', title:'Give one branch merge priority', path:'Project → Threads → Merge first…',
    match:/\b(?:merge first|merge (?:on hold|priority)|hold (?:other )?merges?|clear priority)\b/i,
    why:'Other agents can keep coding while one change goes first. This is a coordination request. Git still permits other merges.',
    steps:[
      'Open the intended thread. Expand its comparison to see committed changes on unmerged local branches active in the last 48 hours.',
      'Choose Merge first… when available. Verify the branch and target before Mark first. Other branches wait in Nethos and connected agents learn about the hold at check-in.',
      'Open View history in Overview to check what landed. After a squash, verify the changes before choosing Clear priority.',
    ],
  },
  {
    topic:'work', title:'Check whether a branch already landed', path:'Project → Branches',
    match:/\b(?:already (?:merged|landed|in (?:the )?(?:target|base))|all commits in|matching patches|patch(?:es)? match|integration branch|merged branches|commit inclusion)\b/i,
    why:'A branch can still exist after its commits reached the target through an integration branch.',
    steps:[
      'Confirm the local target. Filter by In main for a target named main, or search by branch to review a single result.',
      'Open the branch. All commits in main confirms Git ancestry. Matching patches can mean a cherry-pick. Check the actual files for later edits and reverts.',
      'Check active threads and uncommitted changes before considering Clean up.',
    ],
  },
  {
    topic:'health', title:'Read the target’s merge history', path:'Project → Health → View history',
    match:/\b(?:target history|view history|merge history|what (?:has |actually )?landed|merged MRs?|local (?:target|base) (?:is )?behind|saved gitlab)\b/i,
    why:'The history label tells you whether the count comes from a local branch or a saved remote reference.',
    steps:[
      'Confirm the target, fetch time and commit gap. For newer remote commits, fetch in your Git client and refresh Health.',
      'Expand View history. The ten-day GitLab count comes from commits that name this target and an MR. A squash or custom message may omit this record.',
      'A merge commit count can include branch syncs. Open the request on its host for the current review and approval status.',
    ],
  },
  {topic:'chats',title:'Update a Jira issue from a thread',path:'Project → Threads → Open thread → … → Jira updates',match:/\b(?:post|write|add|leave|send|automate|automatic)\b.*\b(?:jira\b.*\bcomment\w*|comment\w*\b.*\bjira)\b|\b(?:move|transition|close|finish|update|mark|comment on)\b.*\bjira\b|\bjira\b.*\b(?:updates?|transition|move to|mark as|post a comment|automatic comments?)\b/i,
    why:'Verify a milestone on the branch before sharing it with the team. Automatic comments never change issue status.',
    steps:['Choose Create and update tickets under Ticket actions on the direct Jira API connection in Plan → Trackers. Sprint tracking through Codex is read-only.',
      'Open the tracked feature thread. In Jira updates, check the site, issue, branch and Comment preview. Choose Post comment for this update. Look for Jira’s confirmation.',
      'To share future milestones, choose Turn on under Automatic comments. This skips repeated events such as another passing pipeline.',
      'Stop tracking only keeps Jira unchanged. To finish the issue, check the named transition and confirm. For a workflow with required fields, open Jira.']},
  {
    topic:'plan',planMode:'roadmap', title:'Find the blocker behind a sprint story', path:'Project → Plan → Sprint',
    match:/\b(?:sprints?|jira)\b.*\b(?:filters?|status(?:es)?|comments?|descriptions?|blocked|blockers?|blocking|dependenc(?:ies|y)|assignees?|flags?|in progress|to do|done|story points?|sp)\b|\b(?:filters?|blocked|blockers?|blocking|comments?|descriptions?|dependenc(?:ies|y)|assignees?|story points?|in progress|to do|done)\b.*\b(?:sprints?|jira)\b/i,
    why:'A story can depend on work in another status. List filters leave sprint totals and the saved project scope intact.',
    figure:{file:'harbor-sprint.png',caption:'Harbor’s rollout story HARBOR-7 needs HARBOR-8. Its blocker is already in progress.'},
    steps:[
      'Choose a sprint if several are active. Select To do, In progress or Done. In Harbor, choose To do and open HARBOR-7.',
      'Follow Blocked by HARBOR-8. Check its story points (SP), description and up to five recent comments when available. Follow a branch mentioning its key to inspect the work.',
      'Choose Back to HARBOR-7. For a wider review, select All, then Filters → Dependencies & flags → Blocking others. An outside dependency has unknown status.',
    ],
  },
  {
    topic:'home', title:'Choose the first thing to unblock', path:'Home → Waiting on you',
    match:/\b(?:what (?:needs me|should (?:i|we) (?:check|do|review)) first|start my day|morning triage|first thing today)\b/i,
    why:'An answer that unblocks another thread can be more useful than clearing an old notification.',
    steps:[
      'Open the waiting item and check the latest question, project and branch.',
      'In Threads → Needs you, open the question and check dependencies in Context.',
      'Use More actions → Review next to prioritize this question or reply in the conversation.',
    ],
  },
  {
    topic:'home', local:'agent', title:'Give another agent the Nethos guide', path:'Sidebar → Guide → Agent guide',
    match:/\b(?:agent guide|agent spec|product spec|nethos guide for|guide (?:to|for) (?:an? |my )?(?:agent|claude|codex|cursor)|teach (?:an? |my )?(?:agent|claude|codex)|nethos guide\b.*\bcopy)\b/i,
    why:'An agent can explain the product without access to your workspace.',
    steps:[
      'Preview the static reference and choose Copy agent guide. The text contains no data from your projects.',
      'Paste it into a chat and ask a concrete question, such as “How can I check two branches before merging?”',
      'The command nethos guide prints the same text offline. To connect a working agent, use Connected tools → Advanced connections and agent permissions → Set up an agent instead.',
    ],
  },
  {
    topic:'ask', local:'ask', title:'Choose between Guide and Ask', path:'Sidebar → Guide → Ask a question',
    match:/\b(?:guide (?:vs\.?|or|and) (?:project )?ask|ask (?:vs\.?|or|and) guide|local handbook|guide answer provider|ask the guide|offline help|help without (?:an? )?(?:ai|model))\b/i,
    why:'Guide explains the controls. Project Ask answers questions about your work.',
    steps:[
      'Choose Local handbook for offline instructions. Open a handbook reference to see the example.',
      'Claude Code · copy brief prepares text for you to inspect. GPT · Codex and Claude · API key send a question with guide and screen context. Check the project name and optional chat excerpt first.',
      'For live project questions, open the project’s Ask tab and review the scope before sending.',
    ],
  },
  {
    topic:'tools', title:'Connect a coding agent to this project', path:'Connected tools → Advanced connections and agent permissions → Set up an agent',
    match:/\b(?:set up an agent|my_context|check[ -]?in block|tell your agents|nethos mcp|connect(?:ing)? (?:my |a |an )?(?:coding agent|claude(?: code)?|codex|cursor) (?:to|with)|(?:claude|codex|agent) (?:setup|check[ -]?ins?))\b/i,
    why:'The connection lets a participating agent check project evidence and record progress.',
    steps:[
      'Choose Claude Code or Codex. Review the command and its scope before running it in the intended checkout. Cursor setup is unverified.',
      'In Tell your agents to check in, review the optional instructions for AGENTS.md or CLAUDE.md. The app never edits those files for you.',
      'Ask the original agent to call my_context. Verify the project and branch in the response. The Tools hub is for separate service reads.',
    ],
  },
  {
    topic:'coordinate', title:'Check a pending request', path:'Project → Coordinate → Shared context → Requests',
    match:/\b(?:waiting for reply|earlier brief|pending request|request (?:is |still )?queued|question (?:is |still )?queued|queued (?:question|request)|no reply|hasn.t (?:answered|replied)|requestid|answer a shared request)\b/i,
    why:'A queued question waits for the original thread to check in. It starts no new turn.',
    figure:{file:'harbor-requests.png',caption:'One thread answered an earlier brief. Another question is still waiting for pickup.'},
    steps:[
      'Queued means the thread has yet to pick it up. Check Connected tools → Advanced connections and agent permissions → Set up an agent and ask the original thread to call my_context.',
      'Waiting for reply means the request reached the tool. Look for a reply before assuming work changed.',
      'Choose Review reply to check the evidence. If you see Earlier brief, compare the goal or choose Ask again. Requests expire after seven days.',
    ],
  },
  {
    topic:'coordinate', title:'Review a reply before updating AGENTS.md', path:'Project → Coordinate → History',
    match:/\b(?:agents\.md|copy (?:my |the |selected )?(?:decisions?|answers?|notes?)|clear selection|hidden by filters)\b/i,
    why:'A reply may apply only to one branch. Check its scope before reusing it.',
    steps:[
      'Choose Replies to questions to see replies sent through Nethos. Search for the question or branch.',
      'Open the thread to check the context. For a reusable principle, choose Share with project… and review the wording.',
      'Edit AGENTS.md in your editor if the principle belongs in the repository.',
    ],
  },
  {
    topic:'health', title:'Check what the reviewer can conclude', path:'Project → Health → Branch risks → Branch overlap',
    match:/\b(?:clean (?:git )?merge|compatibility (?:is |still )?unresolved|partial coverage|coverage gaps|git only|include shared project context|(?:brief|shared context).*(?:branch review|reviewer)|review both branches.*(?:brief|shared context))\b/i,
    why:'Git checks whether commits combine. A clean result cannot show that both behaviors survived.',
    steps:[
      'For a local preview, expand the file count and select a conflicting file. Under Preview review inputs, check both commits and linked excerpts. Git evidence only means this side has no thread excerpt.',
      'Include shared project context is optional. Choose Review file or the button showing the file range to share excerpts with the selected reviewer. Arrows move one file at a time.',
      'Partial evidence can leave compatibility unresolved. Check the gaps, ask the owners for missing intent and verify both behaviors on the combined revision. Check CI separately.',
    ],
  },
  {topic:'settings',title:'Watch two branches while you work',path:'Settings → Background checks',
    match:/\b(?:background (?:branch )?checks?|branch watch|follow new commits|prepare one local branch|(?:watch|monitor|check).*conflicts?.*(?:automatically|background)|(?:watch|monitor) (?:for )?(?:merge )?conflicts?)\b/i,
    steps:[
      'Select the project and both branches, then choose Check readiness. Review the Git result, commits and any blockers.',
      'Under Action, select Follow new commits or Watch these commits only. Start watching checks local data about every 3 minutes while the app is open. Changes trigger an in-app alert.',
      'For two finished commits with a clean Git result, Prepare one local branch → Allow once on next scan permits an isolated, untested checkout only if the inputs still match. No model calls, tests or pushes.',
      'Choose Stop watching here or in Plan → Merge order → Watch or test two branches. A read-only watch resumes on restart. New target commits stop it. One-time permissions expire after an hour or on restart.',
    ]},
  {topic:'settings',title:'Check on agents from your phone',path:'Sidebar → Settings → Away access',
    figure:{file:'away-access.png',caption:'The experimental companion starts with no selected projects. Sharing needs approval on the Mac.'},
    match:/\b(?:away access|nethos remote|remote access|phone (?:alerts|notifications|monitor)|(?:on|from) (?:my |your |a )?(?:i?phone|android)|pair (?:my |a )?phone)\b/i,
    steps:[
      'Open Settings → Away access on your Mac. Phone monitoring needs the separate Nethos Remote companion and a private Tailscale network with HTTPS enabled.',
      'Choose projects and a time limit. Names and alerts are optional. Read the notice and choose Pair phone if you accept. If you see Companion code instead, follow the manual setup in the companion README.',
      'Scan the QR code. For iPhone alerts, add the page to your Home Screen and open the icon first. Enter the eight digits, tap Check code and Create passkey. Approve on the Mac only if the six digits match.',
      'Unlock the monitor to check Needs you and Working. If allowed, turn on alerts on the phone. Replies and approvals stay in the original tools.',
      'Choose Sharing status → Stop sharing. Pair phone closes its own connection automatically. If you started Serve manually, stop it in Terminal.',
    ]},
  {topic:'inbox',title:'Read a conversation or draft a reply',path:'Project → Inbox',match:/\b(?:auto drafts?|draft (?:a )?reply|read (?:an? |the )?(?:mail|email|inbox message)|summari[sz]e (?:my |the )?inbox|track a message|open in outlook)\b/i,
    steps:['Open Inbox and select a message. Back returns to the list. Track adds it to Tracking. Open the original when a reader only has an excerpt.',
      'Summarize shares up to 20 visible excerpts with the displayed provider. Check the original before acting on a deadline.',
      'Choose Draft reply to prepare text from the saved excerpt. Include displayed text or Include shared project brief only if you want to share that context with the provider.',
      'Select Copy draft after editing. Send in your own app. Auto drafts off opens preferences for this project. Automatic suggestions use only the saved excerpt when you select a message.']},
  {topic:'inbox',title:'Follow a Slack channel or filter mail',path:'Project → Inbox',match:/\b(?:slack|filter (?:my )?(?:mail|email|gmail)|inbox sources?|mute (?:a )?thread|pin (?:an? )?inbox)\b/i,
    steps:['Choose the project, then Choose channels or Gmail or Outlook. For another source choose Manage sources → Add source.',
      'Check Read through. Only Direct Slack needs a Slack token. For Codex, find a joined channel with or without # or paste its ID. For Claude Code, choose Find read-only tools and specify what to watch.',
      'Direct Slack shares one Keychain token across projects. In Manage sources, choose Edit → Replace Slack token. Check and replace verifies the new value first.',
      'With Gmail via Codex, combine From, To or Cc and Subject. Body filters inspect plain text in a smaller sample. Check the coverage under Preview read before selecting Save source.',
      'Select the source to retry a failed read or pin it to Overview. Last 2 days filters saved results. Mute and Done change this local view only.']},
  {
    topic:'widgets', title:'Design a widget from a screenshot', path:'Ask for a widget → Design references',
    match:/\b(?:design references?|style notes|style guide|add screenshots?)\b|\b(?:use|from|attach|add|upload|import|inspired by|match)\b.*\b(?:screenshots?|reference images?)\b/i,
    steps:[
      'Describe the chart and the data it should use. Check the provider under Designer.',
      'Choose Add screenshots for up to three images. Remove private details first. Enter Style notes or import a .md or .txt file.',
      'Create preview shares these references with the selected designer for this request. Check Source data before saving. The images guide the layout only.',
    ],
  },
  {
    topic:'widgets', title:'Open a local table', path:'Ask for a widget → Open CSV or JSON',
    match:/\b(?:csv|local table|file snapshot|import new data|json (?:table|rows|data))\b|\b(?:open|load|import)\b(?!.*\b(?:configuration|recipe|widget json)\b).*\bjson\b(?!.*\bwidget\b)/i,
    steps:[
      'Leave the request empty. Choose Open CSV or JSON and select a table up to 500 rows and 64 KiB.',
      'Check the preview and save the snapshot on this device. Chat, sharing and scheduled refresh are unavailable for file snapshots.',
      'To replace the rows, choose Edit → Import new data. Check the preview before saving.',
    ],
  },
  {
    topic:'widgets', title:'Check a chart against its rows', path:'Expand widget → Chat → Ask',
    match:/\baudit\b.*\b(?:canvas|charts?|widgets?|dashboards?)\b|\b(?:canvas|charts?|widgets?)\b.*\baudit\b/i,
    steps:[
      'On an interactive canvas, choose Audit this chart to draft a question. In an existing chat, ask which rows support the totals.',
      'Open Inspect outgoing context. Chart selections do not filter the rows sent to the provider. Use the chat filter, then choose Send.',
      'Compare citations with Source data. A partial sample cannot verify the whole chart.',
    ],
  },
  {
    topic:'widgets', title:'Change when a widget refreshes', path:'Saved widget → Edit → Widget settings → Refresh',
    match:/\b(?:widget|chart|dashboard)s?\b.*\b(?:refresh\w*|schedule\w*|auto[ -]?update\w*)\b|\b(?:refresh\w*|schedule\w*)\b.*\b(?:widgets?|charts?|dashboards?)\b/i,
    steps:[
      'Choose manual refresh or an available interval. For supported local data, choose When source data changes.',
      'Save changes. Scheduled reads run while Nethos is open. Check the last update on the card when you return.',
      'Project activity and plugin summaries refresh manually. Mapped task counts need permission for scheduled reads. File snapshots only update when you import new data.',
    ],
  },
  {
    topic:'widgets', title:'What can a model read in a widget?', path:'Saved widget → Expand widget → Chat',
    match:/\b(?:widgets?|canvas|dashboards?|charts?)\b.*\b(?:model|llms?|data sources?|source rows|read|populate|send|privacy|access|outgoing)\b|\b(?:llms?|models?|populate|outgoing context|source rows|data sources?)\b.*\b(?:widgets?|dashboards?|canvas|charts?)\b/i,
    steps:[
      'Use local project data or describe the connected sources in Overview → Ask for a widget. For plugins, the designer can use read names and field information. Preview widget reads the selected sources.',
      'The designer gets your request, scope and any design references. In a new chat, Ask includes source rows by default. Edit view starts with rows off. File snapshots have no model chat.',
      'Open the provider row and choose Inspect outgoing context. A chart selection does not limit shared rows. Filter in chat, check recent turns and review any gaps before sending.',
      'Ask “Which branches need an answer? Cite the rows.” Compare the citations with Source data. The provider may process your request online.',
    ],
  },
  {
    topic:'widgets', title:'Build a small HTML app', path:'Project → Overview → Ask for a widget',
    match:/\b(?:html(?:5)?(?:[ -](?:canvas|apps?|widgets?))?|branch directory|canvas apps?|widget apps?|mini[ -]?apps?|custom canvas)\b/i,
    steps:[
      'Try Browse templates → Branch directory. Search for a branch. The total follows your search and shared commits can count on more than one branch.',
      'For a custom app, start a new widget. Try “Show open tickets by feature and status. When I select a feature, show its owners.” Check Designer, then choose Create preview.',
      'Nethos fills the HTML from your source. Chart & HTML supports a selectable canvas or plot, tables and expandable details. Scripts, external requests and writes to other apps are unavailable.',
      'Check Source data and Widget settings → Refresh. Choose Add to Overview to keep the view. Scheduled reads run while Nethos is open.',
    ],
  },
  {topic:'tools',title:'Connect a project account',path:'Sidebar → Connected tools → Advanced connections and agent permissions → Tools hub',figure:{file:'tools-hub.png',caption:'Choose a connection for the fictional Alpha project. Each saved read has its own permissions.'},match:/\b(?:tools? hub|add (?:a )?connection|connect (?:a |my )?(?:gmail|linear|mcp|account)|mailbox|pause (?:all )?reads|scheduled refresh)\b/i,
    steps:['Pick the project and choose Add connection. For Gmail, load your Google Desktop client JSON and continue with Google. For Linear, enter a personal read key. Claude Code and Codex can list existing reads. Custom MCP needs a trusted HTTPS endpoint.', 'Check the account. Only direct Gmail and Linear verify it. For an unverified tool, check the signed-in account in the host. Give each connection a distinct name and select one read.', 'Choose Save connection and try Read now. Open Permissions to allow Project widgets, Scheduled refresh or Pause all reads.', 'For a widget, open the project’s Overview → Ask for a widget → Use a connected tool → Task counts from a connected tool. Choose Tools hub, select a service and preview the counts.']},
  {topic:'coordinate',title:'Share a decision across threads',why:'Share a short, reviewed rule so connected threads can use it at their next check-in.',figure:{file:'harbor-context.png',caption:'Two approved decisions guide the Harbor release. Claude and Codex have each checked in with this version.'},path:'Project → Coordinate → Shared context',match:/\b(?:shared context|project brief|shar(?:e|ing) (?:a |project |my )?decisions?|ask a thread|review reply|shared memory|share context|share (?:a )?goal)\b/i,
    steps:['Choose Set goal and describe what must stay true. In History, choose Replies to questions and use Share with project to review a reply before sharing it.', 'Choose Ask a thread and queue one question for Claude Code or Codex. A connected thread can pick it up at its next named check-in. No new turn starts.', 'In Requests, choose Review reply. For Earlier brief, compare the reply with the latest goal or choose Ask again. Approve only verified wording. Brief & map shows check-ins. Use Stop sharing to retire a decision. Check Git and CI separately.']},
  {topic:'coordinate',title:'Prepare a review without starting an agent',figure:{file:'harbor-setup.png',caption:'Harbor keeps review with the developer and proposes an old-client baseline.'},path:'Project → Coordinate → Project loops → Workflow preview → Set up with me',match:/\b(?:guided setup|set up with me|separate agents|review workflow|baseline check|code with review)\b/i,
    steps:['Select Code with review to keep the decision with you. For a new tool open First time with this tool? and follow the official guide.', 'Describe what must still work. Enter a repeatable baseline check and select Apply to draft. Run it yourself before coding.', 'Review the goal, selected threads and reviewer. Choose Save without starting. A suggested command is unverified.']},
  {topic:'chats',title:'Choose the next question',path:'Project → Threads → Needs you',match:/\b(?:review next|review order|priority|prioriti[zs]e|confirm a dependency|set aside|restore (?:a |the )?question|needs you)\b/i,
    steps:['Open a question. In Context, choose Confirm a dependency only if the related thread needs this specific answer.', 'Choose More actions → Review next to prioritize the question. Unpin restores its normal order. Neither action sends an answer.', 'More actions → Set aside keeps loops from answering this prompt. Choose Threads → Set aside → Restore to bring it back. Already queued messages can still arrive.']},
  {topic:'coordinate',title:'See changes since a review',path:'Project → Coordinate → Workstreams',match:/\b(?:mark reviewed|last review|since (?:i|we) reviewed|review point)\b/i,
    steps:['Open a workstream and compare its visible evidence.', 'Choose Mark reviewed. Return after a scan to see which categories changed. Open the underlying work before deciding.']},
  {topic:'plan',planMode:'merge',title:'Check a disputed finding',figure:{file:'harbor-combined.png',caption:'The legacy client failed on a cleanly combined tree. The manual record applies to two steps.'},path:'Project → Plan → Merge order → Combined checks',match:/\b(?:counterexamples?|combined checks?|(?:older|old|legacy) and (?:newer|new) clients|refute|disprove|manual result)\b/i,
    steps:['If Decision reviews shows Try to disprove this, inspect its prediction. Save and check the branch order. Resolve any conflict before including that step.', 'In Combined checks, choose the last included step. Expand Verify checkout and match the full tree ID against your clean integration checkout. Run the same example on the base and combined version.', 'Enter both observations and choose Record manual result. If the evidence is incomplete, choose Unresolved. For an open finding, use Record rerun to reuse the input and baseline. Recheck earlier evidence on the new order and verify CI independently.']},
  {topic:'widgets',title:'Find blocked work or waiting branches',path:'Home or Overview → Ask for a widget',match:/\b(?:release blockers|agent workload|canvas widget|interactive dashboard)\b/i,
    steps:['Try Release blockers and select Blocked to find ticket owners. Choose Agent workload and select Waiting to find the branches that need a reply.', 'Choose Preview with my data on Home or Preview with project data on Overview. Check Source data and the refresh setting. Local CSV and JSON snapshots need manual reimport.', 'Save the view to Home or Overview. In Edit, use Chart & HTML to choose the default view.']},
  {topic:'widgets',title:'Ask about a saved widget',figure:{file:'harbor-widget-chat.png',caption:'The two cited rows show mobile ahead of api by two commits.'},path:'Saved widget → Expand widget → Chat',match:/\b(?:widget chat|chat (?:with|about) (?:a |my |this )?(?:widget|chart)|ask (?:about|a question about) (?:a |my |this )?(?:widget|chart)|edit view|preview undo|redesign (?:a |my |this )?widget)\b/i,
    steps:['Choose Ask. Open the provider row to inspect the outgoing context. Use the chat filter to limit rows. Check the answer against the cited values.', 'In Edit view, ask for a searchable list with a live total. Choose Preview and test the filter. Compare saved shows the original.', 'Choose Show preview, then Apply or Discard. Versions → Preview undo lets you review the previous design with current data.']},
  {topic:'widgets',title:'Adjust a widget in place',figure:{file:'harbor-appearance.png',caption:'Two hex colors and Glass apply to the live preview. September is the saved opening month.'},path:'Saved widget → Edit → Appearance & interaction',match:/\b(?:glass|opacity|colou?rs?|palette|opening month|linked bars)\b/i,
    steps:['Select Lagoon or enter two hex colors. In Thread activity cards, expand Status colors to set each group. Toggle Glass and check the labels.', 'For the Monthly commit explorer choose Open on to set an opening month. Select a bar to inspect the value.', 'Save changes or choose Save a copy where available. Match app resets the appearance.']},
  {topic:'widgets',title:'Review the queue locally',figure:{file:'harbor-checklist.png',caption:'One question has been read. Both still await answers.'},path:'Home → Ask for a widget → Browse templates → Review checklist',match:/\breview checklist\b/i,
    steps:['Choose Add to Home after checking the scope.', 'Tick items as you read them and use Hide reviewed. Checkmarks last only in this open view. An approval still needs your decision.']},
  {topic:'widgets',title:'Compare open work by feature',path:'Home → Ask for a widget → Browse templates',match:/\b(?:open tickets by feature|feature widget|branch readiness widget)\b/i,
    figure:{file:'harbor-epic.png',caption:'Two of the three sample tickets are still open. The completed ticket is excluded.'},
    steps:['Choose Open tickets by feature for the remaining ticket counts or Branch readiness to inspect missing checks.', 'Confirm the source and project. Check Plan → Trackers if ticket data is unavailable.', 'Open Breakdown and sort by count. Add the view to Home.']},
  {topic:'widgets',title:'Restore or delete a widget',path:'Home or project Overview → Ask for a widget → Removed widgets',match:/\b(?:restore|delete|remove|removed|recover)\b.*\bwidgets?\b|\bwidgets?\b.*\b(?:restore|delete|remove|removed|recover)\b/i,
    steps:['Choose Edit → Manage widget → Remove from dashboard to pause its refresh.', 'From the same dashboard open Ask for a widget → Removed widgets. Choose Restore to bring back the design and refresh settings.', 'To erase the local definition and its cached results, choose Delete… and confirm Delete permanently.']},
  {topic:'widgets',title:'Copy a chart as an image',path:'Widget or chart → Copy image',match:/\b(?:copy|paste|snapshot|screenshot|image|png)\b.*\b(?:chart|graph|widget|image|slack|email)\b|\b(?:chart|graph|widget)\b.*\b(?:snapshot|screenshot|image|png)\b/i,
    steps:['Set the chart filters or selection you want to share.', 'Choose Copy image where available. After Image copied, paste it into your message. For a custom canvas without that control, share the widget configuration if available.']},
  {topic:'widgets',title:'Share or import a widget',path:'Saved widget → Edit → Manage widget → Share saved widget',match:/\b(?:shar\w*|import\w*|export\w*|reus\w*)\b.*\b(?:widgets?|recipe|charts?)\b|\b(?:widgets?|recipe)\b.*\b(?:team|shar\w*|import\w*|export\w*)\b/i,
    steps:['Under Manage widget choose Share saved widget → Copy configuration. File snapshots stay on this device.', 'On the other Mac, open Home or the project’s Overview → Ask for a widget → Import widget. Paste the configuration and select Review configuration, or choose a JSON file.', 'Choose the local project and any required data source. Review the preview and add the widget to the dashboard.']},
  {topic:'widgets',title:'Chart commits by month',path:'Home or project Overview → Ask for a widget',match:/\bcommits?\b.*\b(?:month\w*|chart|graph|count|widget)\b|\b(?:chart|graph|widget|monthly)\b.*\bcommits?\b/i,
    steps:['Select Ask for a widget. Ask for monthly commit counts and name the repository and branch you want to track.', 'Choose Create preview. Check the branch and date window. Hover over a month to see the commit count. Click to pin it and use the arrow keys to compare months.', 'Choose Add to Overview for the project or Add to Home for your dashboard.']},
  {topic:'plan',planMode:'merge',title:'Test two branches without interrupting either agent',figure:{file:'integration-result.png',caption:'The fictional importer and uploader tests each ran once on their own branch and once on the same combined commit. CI still needs to run.'},path:'Project → Plan → Merge order → Watch or test two branches',match:/\b(?:intelligent integration|watch or test two branches|test two branches|combin(?:e|ing) (?:two |both )?(?:finished |completed )(?:branches|features)|auto[ -]?integrat\w*|watch (?:both|two) branches|build and test locally|integration candidate)\b/i,
    steps:['Choose Start from and Merge in. Select Check readiness to see both commits, linked threads and missing evidence. Start watching follows the pair until you stop it or the scope changes. Stop watching before starting a review.',
      'Review the two goals and what must still work together. Recommend requests one assessment. To test a combination, select Build and test locally, check one committed regression file per branch and choose Claude Code or Codex.',
      'Expand What the reviewer receives. Check the excerpts and confirm completion if required. Build and test locally can make two fresh review calls. It creates a separate checkout only for changes it can combine. A tradeoff needs your decision.',
      'To wait for new work, choose Run once → After a new commit and Allow one run after a new commit. Within one hour, a project scan must find a new commit and passing reports on both branches. New excerpts go to your reviewer. Changing the base, owners or tests stops the rule.',
      'Look for two source results and two combined results. Expand Run details and findings to read the independent challenge. Show in Finder opens the checkout. Recheck inputs after changes. Use Check combined CI when the exact commit is available on a configured remote. Preview draft request shows the host and target. Publishing requires confirmation and can start CI. Close drafts from Plan → Merge order. Only the host can merge.']},
  {topic:'health',title:'Review conflicting branches',path:'Project → Health → Branch risks → Merge conflicts',match:/\bconflict\w*\b|\b(?:branch overlap|review both branches|branch review|branch compatibility)\b/i,
    why:'The file count compares the two named branch tips. Use Plan → Merge order to check how each branch would land on the target.',
    steps:[
      'Choose Merge conflicts from All risks. Expand the pair and select a file to preview it locally. Shared files alone do not prove a conflict.',
      'Check Preview review inputs. Review both branches with Claude Code or Codex only if you want to share excerpts. Review with a named provider starts that review immediately.',
      'Read the finding beside the file. Use Next decision or Next unreviewed file to check what remains. When a branch changes, rescan and reopen the pair.',
      'Set up integration test… checks readiness. Confirm separately to create a candidate and test both behaviors. Check combined CI against the same commit.',
    ]},
  {topic:'plan',planMode:'roadmap',title:'Trace a feature dependency',path:'Project → Plan → Dependency graph',match:/\b(?:dependenc(?:y|ies)|blockers?)\b.*\b(?:graph|features?|jira|linear)\b|\b(?:graph|features?|jira|linear)\b.*\b(?:dependenc(?:y|ies)|blockers?)\b/i,
    steps:['Open Features or Sprint. Expand Planning lanes and dependencies if shown. Choose Dependency graph and select a feature to inspect its links.', 'Check the linked tickets and the direction of each dependency. Return to the feature overview to consider the full plan.']},
  {topic:'plan',planMode:'trackers',title:'Track a local ticket document',path:'Project → Plan → Trackers → Docs in the repo',match:/\b(?:markdown|ledgers?|local (?:jira|ticket|plan)|jira (?:doc|file)|design doc)\w*\b/i,
    steps:['Choose Add source or Edit scope, then Browse Markdown files. Select a committed file on the base branch.', 'Use a table with ID, Title, Story points and Status, or a heading such as ## Jira 1 — Add route with points and status beneath it. Link the design document in Markdown.', 'Choose Preview scope, expand a feature to check its tickets and files, then Apply to project. To stop tracking a file, deselect it or turn off this source.']},
  {topic:'plan',planMode:'trackers',title:'Track in Plan using Jira’s active sprints',path:'Project → Plan → Trackers → Add source → Jira',match:/\bsprints?\b|\b(?:track|select|choose|remove|exclude|follow|connect|discover|codex|claude)\w*\b.*\b(?:jira|epics?)\b|\bjira\b.*\b(?:track|select|choose|remove|exclude|follow|connect|discover|projects?|boards?|codex|claude)\w*\b/i,
    steps:['Choose Find projects in Codex to use your signed-in Atlassian connection for read-only tracking. Check the Jira project and choose a team board if needed.',
      'Check the issue count and choose Follow active sprints. Plan follows the next sprint automatically. Choose Refresh to check now.',
      'For multiple projects, pinned sprints or custom filters, choose Use Jira API → Find Jira projects → Browse epics, sprints & issues. Check Preview scope before Apply to project.']},
  {topic:'plan',planMode:'trackers',title:'Follow a Linear cycle or selected issues',path:'Project → Plan → Trackers',match:/\b(?:linear cycles?|current cycles?)\b|\b(?:track|select|choose|remove|exclude|follow)\w*\b.*\blinear\b|\blinear\b.*\b(?:track|select|choose|remove|exclude|follow|cycles?)\w*\b/i,
    steps:['Use Add source → Linear → Track in Plan or Edit scope on a saved tracker. Choose the project or team.', 'Choose Browse cycles & issues. Follow current cycles on refresh or pin specific ones. To omit a ticket choose All except these issues.', 'Choose Preview scope. Check a ticket and its estimate, then Apply to project.']},
  {topic:'plan',planMode:'trackers',title:'Choose which issues to track',path:'Project → Plan → Trackers',match:/\b(?:track|select|choose|remove|exclude|follow)\w*\b.*\bissues?\b/i,
    steps:['Open Edit scope on your Jira API or Linear connection. Choose Browse epics, sprints & issues for Jira or Browse cycles & issues for Linear.', 'Use Only these issues to keep a shortlist or All except these issues to hide exceptions. Choose Preview scope and check the result before Apply to project.']},
  {topic:'plan',planMode:'trackers',title:'Check an epic’s estimates',path:'Project → Plan → Trackers',match:/\b(?:estimat\w*|forecast|story points?|epic\w*)\b/i,
    steps:['Open Trackers. Check the Jira or Linear scope and the last successful refresh.', 'Choose Refresh trackers when available, then open the feature to check its stories, completed work and remaining scope.', 'Open Forecast to see the estimate for the selected scope. Check the observed history before using the date.']},
  {
    topic:'chats',title:'Check a reply before you send again',path:'Project → Threads → Select a conversation',
    match:/\b(?:queue|check-in|enable sending|send replies|send a (?:message|reply)|deliver a reply|reply to a (?:thread|chat)|queued in codex|waiting for pickup|status unconfirmed|turn requested|delivery history|returned at check-in|(?:my |the )?(?:reply|message) (?:arrive|deliver\w*|received|sent|picked up))\b/i,
    steps:[
      'Check the agent and branch. Enable sending applies to all projects. You can also turn on Send replies from Nethos under Coordinate → Rules → Reply settings.',
      'Turn requested means Nethos asked an idle session to start. For Codex, Waiting for pickup means the queue accepted your message. Received confirms it appeared in the chat. Working means Codex started the turn. Check the transcript before retrying.',
      'Queue for check-in cannot wake a session. Open Delivery history for the pickup record. Look for an agent response to confirm the outcome.',
      'Live in Claude sends to the open conversation. Wait for Reply recorded in Claude. If the inbox is unavailable, choose Send when available and keep the chat visible for up to five minutes. Handle approvals in the original app.',
    ],
  },
  {topic:'ask',title:'Ask for a diagram or table',path:'Project → Ask',match:/\b(?:system diagram|sequence diagram|diagram with|table with|sample pie)\b/i,
    steps:['Open Ask and check the indicated project or thread scope.', 'Describe the diagram, table or chart you want. For invented values, request a labeled example.', 'While the answer is running, the working guide appears. When the answer arrives, inspect the visual and use Copy image where offered.']},
  {topic:'plan',planMode:'merge',title:'Find help for merge order',path:'Project → Plan → Merge order → Info',figure:{file:'harbor-merge-help.png',caption:'Harbor puts the API branch first. Check the pipeline on main before landing the mobile update.'},match:/\b(?:merge order help|help (?:for|with) (?:the )?merge order)\b/i,
    steps:['In any project, select the info button at the right of the tabs. See the pipeline holding up the second branch. Expand How it works for instructions.', 'In Merge order, choose Plan at the top for the parent guide. Close the window or press Escape to continue.']},
  {topic:'ask',title:'Ask about the current merge order',path:'Project → Plan → Merge order → Ask about this plan',figure:{file:'harbor-plan-ask.png',caption:'The selected model receives the attached evidence only when you send the question. Expand Merge order to inspect the snapshot.'},match:/\b(?:ask about (?:the |this )?plan|plan snapshot|ask about (?:the )?merge order)\b/i,
    steps:['Choose Check now, then Ask about this plan. Inspect the branch order and the highlighted step.', 'Expand Merge order above the question. Edit the question and choose a provider. Remove snapshot returns to your regular draft.', 'If the plan has changed, go Back to merge order and check it again. Persistent sharing is separate and optional.']},
  {topic:'plan',title:'Track GitLab or GitHub issues',path:'Connected tools → Repositories → Manage',match:/\b(?:gitlab|github)\b.*\b(?:issues?|backlog|tickets?)\b/i,
    steps:['Choose the project and repository. Select Track issues in Plan. You can also use Plan → Trackers → Add source.',
      'Confirm the source beside the repository. Preview scope shows which issues count. If access fails, check issue permissions on that connection.',
      'Choose Apply to project. In Trackers, use Read again for GitHub through Claude or Codex and GitLab through Claude. Incomplete lists can leave forecasts unavailable.']},
  {topic:'plan',planMode:'merge',title:'Follow GitLab merge requests',path:'Project → Plan → Merge order',figure:{file:'harbor-merge-order.png',caption:'Example release in Harbor. The schema landed, the API needs approval and the dashboard is waiting for step 2.'},match:/\b(?:merge requests?|MRs?|merge train|post-merge pipeline|base CI)\b/i,
    steps:['The editor opens on first use. Return with Set up plan or Edit plan. Check the repository and saved connection under Compare using. Choose Change source to change it for this project.',
      'Select Find open MRs. Add the matching local branches and move prerequisites above dependent work. Forks and different revisions need review in GitLab.',
      'Enable Wait for base CI after each merge if the target branch runs push pipelines. Choose Save and check. Open Details for the branch tips and pipeline details.',
      'Open the MR for approval or merging in GitLab. Update your local base after a merge, then choose Check now. Direct and Codex support optional five-minute checks while Nethos is open. Claude checks run on request and can use multiple turns.',
      'Sharing is optional. Agents receive their step at check-in. Nethos does not merge, start sessions or enforce your order on GitLab.']},
  {topic:'plan',planMode:'merge',title:'Plan a landing order',path:'Project → Plan → Merge order',figure:{file:'harbor-navigation.png',caption:'Plan → Merge order shows the saved sequence. The highlighted step needs approval in GitLab.'},match:/\b(?:merge order|land(?:ing)? order|production branch|migration order)\b/i,
    steps:['Open Merge order → Set up plan, or Edit plan. Use Find open MRs after selecting a GitLab project, or add local branches. Production is optional.', 'Put prerequisites first using the arrows. Select Save and check. Expand Details at the first unresolved step to review migrations, overlap and CI.', 'Changing the base pauses the plan. Restore the original base or use Edit plan to confirm a new target. If trackers fail, Retry trackers keeps your draft.']},
  {topic:'coordinate',title:'Preview a workflow',path:'Project → Coordinate → Project loops → Workflow preview',match:/\b(?:workflow preview|preview a workflow|examples and tools|sample workflow|keep awake)\b/i,
    steps:['Expand Examples and tools to try a sample. For your project, choose Set up workflow manually. Enter the goal and completion check, then select the participating threads.', 'Choose a decision reviewer if you want model assistance. Start a preview and open Decision reviews to inspect the evidence.', 'For an overnight Mac preview, choose Keep this Mac awake during preview and set an end time. Keep the lid raised.']},
  {topic:'ask',title:'Review project memory',path:'Project → Ask → Context and notes',match:/\b(?:memory|pinned notes)\b/i,
    steps:['Open Context and notes → Review memory updates.', 'Check the dated evidence under Needs review. Compare it with your existing note before accepting an update.']},
  {topic:'settings',title:'Replay the walkthrough',path:'Sidebar → Guide → Take a walkthrough',match:/\b(?:walkthrough|welcome|intro|tour|robot)\b/i,
    steps:['Choose Guide → Take a walkthrough. If Guide is hidden, open Settings and choose Show guide.', 'With Codex selected, choose Try a sample reply. Edit the draft and choose Queue sample answer → Simulate check-in. No real agent receives it.', 'Choose Back to tour. Compare the two questions under Overnight loops, review Activity, then choose Jira → Open sample sprint. The circled i explains the current view.']},
];
const requestedDestination = (question:string) => question.match(/\bfrom (?:here|(?:the )?(?:home|overview|threads|chats|coordinate|inbox|plan|work|branches|health|ask|settings|connected tools)(?: tab| page)?)\s+to\s+(.+)/i)?.[1] ?? question;
export function guideTask(question:string, article?:GuideTopic) {
  const target = requestedDestination(question);
  return guideTasks.find(task => (!article || task.topic === article) && task.match.test(target));
}

const asksAboutCapabilities = (question:string) =>
  /\b(?:what (?:(?:all )?can (?:nethos|crossover|it|this app) do|does (?:nethos|crossover) do|can i do with (?:nethos|crossover))|why (?:would|should) (?:i|we) use (?:nethos|crossover))\b|^\s*what is (?:nethos|crossover)(?: for)?[?.!\s]*$/i.test(question);

/** Select references once, before a provider runs. The reader shows these same articles. */
export function handbookSources(question: string, screen: string, article?: GuideTopic): GuideTopic[] {
  if (!article && asksAboutCapabilities(question)) return ['chats','coordinate','work','plan','widgets'];
  const target = requestedDestination(question);
  const task = guideTask(question, article);
  if (task) return [task.topic];
  if (!article && /\b(?:usage|quota|allowance)\b|\b(?:claude|codex)\b.*\b(?:left|limit|reset)\b/i.test(target)) return ['usage'];
  const matches = findGuideTopics(target,screen);
  if (article) matches.unshift(article);
  if (!matches.length && /\b(this (page|screen)|here|what (can|does) (it|nethos)|what can i do)\b/i.test(question)) matches.push(pageTopic(screen));
  return [...new Set(matches)].slice(0,3);
}
export function articleText(id: GuideTopic, question?:string) {
  const focus = question && guideTask(question,id);
  const page = HANDBOOK[id];
  const tasks = focus ? [focus] : question && asksAboutCapabilities(question) ? [] : guideTasks.filter(task => task.topic === id);
  return [
    page.name, handbookPaths[id], page.summary,
    ...page.steps.map((step,i) => (i + 1) + '. ' + step),
    ...tasks.map(task => [task.title,task.why,task.path,...task.steps,task.figure?.caption].filter(Boolean).join('\n')),
    'Screenshot caption: ' + page.caption,
  ].join('\n');
}
export function handbookAnswer(question: string, screen: string, article?: GuideTopic) {
  const sources = handbookSources(question,screen,article);
  if (!article && asksAboutCapabilities(question)) {
    return { answer:[
      'Nethos brings Claude Code, Codex and Cursor together by project. Find the thread that needs your answer without reopening every app.',
      'Start in **Home → Waiting on you**. Open a question and check the thread and branch before replying.',
      '**Home → Loops** can collect draft answers overnight or send routine replies after review. Find the remaining questions in **Activity → Needs you**.',
      'In **Plan → Sprint**, follow the blocked story to its Jira issue. With write access, you can let the linked thread post verified progress comments.',
      'For a check you repeat, choose **Overview → Ask for a widget**. Save a dashboard or a small HTML app, such as a searchable branch directory.',
    ].join('\n\n'), sources };
  }
  const topic = sources[0];
  if (!topic) return { answer:'No matching handbook page found. Try a feature name, browse the handbook, or choose an answer provider.', sources };
  const page = HANDBOOK[topic];
  const task = guideTask(question,article);
  const steps = task?.steps ?? page.steps.slice(0,4);
  const answer = [
    task?.why ?? task?.title ?? page.summary,
    '**Where to go** · ' + (task?.path ?? handbookPaths[topic]),
    steps.map((s,i) => (i+1) + '. ' + s).join('\n'),
  ].join('\n\n');
  return { answer, destination:topic, sources };
}

// A project question about a failing branch should keep its engineering context.
// Attach directions only when someone asks how to use a named Nethos feature.
function askDirections(question:string, screen:string) {
  if (!/\b(?:how (?:do|can|to)|where (?:can|do|is|are)|show me (?:how|where)|take me to)\b/i.test(question)) return;
  const target = requestedDestination(question);
  const namedTab = target !== question && /^(?:the )?(?:home|overview|chats|threads|coordinate|inbox|plan|work|branches|health|ask|settings|connected tools)\b/i.test(target);
  const productFeature = /\b(?:nethos|crossover|agent guide|(?:daily|automatic) summar(?:y|ies)|shared context|share (?:a )?decision|ask a thread|guide and ask|copy decisions|local handbook|widgets?|handbook|tutorials?|walkthrough|project loop|thread loops?|overnight loops?|loop activity|loop rules?|collect answers|how replies work|auto[ -]?answer|reply by rule|jira updates?|notifications?|subscription (?:usage|allowance)|(?:claude|codex) (?:usage|limits?|balance)|review both branches|merge order|merge requests?|MRs?|merge train|post-merge pipeline|base CI|context and notes|connected tools|info icon|sprint tracking|follow (?:the |my |our )?(?:active |current )?(?:jira )?sprints?|filter (?:our |the |my )?(?:jira |sprint )issues)\b/i.test(question);
  if (namedTab || productFeature) return handbookAnswer(question,screen);
}

export function askGuideReference(question:string, screen:string) {
  return askDirections(question,screen)?.destination;
}

export function askGuideInstructions(question:string, screen:string) {
  const directions = askDirections(question,screen);
  if (!directions?.destination) return '';
  return '\n\nFor this Nethos navigation question, use the following local handbook directions. Give a starting path, numbered actions and bullets for choices. Keep the control labels exact. The app links the illustrated page.\n' + directions.answer;
}
