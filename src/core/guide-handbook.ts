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
    name:'Subscription usage', summary:'See how much of your Claude or Codex subscription allowance remains.',
    steps:['Expand Sources in the sidebar. Select the balance under Claude or Codex.', 'Check the reporting window, observation time and reset time. Last known identifies an older reading. A missing or expired reading has no current balance.', 'Choose Refresh usage for Codex. For Claude, open /usage in Claude Code and choose Reread snapshot in Nethos. Branch and chat badges show the same account-wide allowance.'],
    caption:'The allowance detail shows the provider, reporting windows and time of observation.',
  },
  notifications: {
    name:'Notifications', summary:'Find waiting work and choose how Nethos gets your attention.',
    steps:['Select the bell at the top of the sidebar. Choose a notification to inspect the associated work in Nethos.', 'For a waiting thread, opening its conversation marks the notification as read. Follow the destination label when opening a provider.', 'Select Notification preferences to change In-app pop-ups. New pop-ups last five seconds. Turning them off keeps the notification list available. On a Mac, background notifications can be enabled separately when available.'],
    caption:'Notification preferences let you change delivery while keeping the list accessible from the bell.',
  },
  home: {
    name:'Home', summary:'See what needs a decision across your projects.',
    steps:['Select the waiting count below the greeting or the Waiting on you card to jump to open questions in Needs you.', 'Open a project in Projects. Choose Customize to move sections, add one, or explore the sample workspace.', 'Use Ask for a widget to add a view you want to keep.'],
    caption:'Home shows waiting questions and the projects they belong to.',
  },
  projects: {
    name:'Project setup', summary:'Bring conversations from several coding tools or checkouts into one project.',
    steps:['Choose + New beside Projects and enter a name.', 'Select the folders that belong together. Include each checkout whose sessions should appear in this project.', 'Save the project, then open Chats to review the conversations Nethos matched.'],
    caption:'The New project window pairs a project name with its folders.',
  },
  overview: {
    name:'Overview', summary:'See the state of one project and keep its useful views close.',
    steps:['Choose a project in the sidebar and open Overview.', 'Waiting on you opens Threads. Merge order opens the landing plan. Select Filters to narrow the list, then Reset filters to show all tools.', 'Use Ask for a widget to preview a project-specific chart, list or number.'],
    caption:'Overview shows one project’s activity and its widget action.',
  },
  chats: {
    name:'Chats', summary:'Read and reply to a Claude Code, Codex or Cursor conversation in its project.',
    steps:['Open Chats and select a conversation under Needs you, Working or Recent. Open the suggested chat to read the latest request, or search to narrow the list.', 'Read the latest exchange. Expand earlier messages when you need their context.', 'Start the next turn in an eligible idle chat, or queue a message for check-in. When the main action opens a chat, app or checkout, follow its label and type in the original conversation.'],
    caption:'The chat list sits beside the selected conversation and its reply controls.',
  },
  coordinate: {
    name:'Coordinate', summary:'See which threads need decisions and how parallel work fits together.',
    steps:['For a quick reply, open Threads and select its question. In Project loop, expand the selected thread count to see the saved branches and conversations.',
      'Open Shared context to share a short goal or ask a connected Claude Code or Codex thread for an update. Review its reply before making it available to other threads.',
      'For a shared goal, choose Project loop → Set up with me for guidance or Set up workflow for manual setup. Give it a goal and a review check. Use Show threads to select a Plan feature or a checkout, review the matches, then save or start a preview.',
      'To review decisions automatically, choose Claude Code or Codex under Decision reviewer and start preview. Up to four read-only calls can use the goal, pinned notes, enrolled thread excerpts and committed code from overlapping branches. Expand Decision reviews → Supporting evidence to inspect the quotations. Pin your answer to a clarification so the next review can use it. Open Review both branches for a paired assessment or draft a question to the original thread.',
      'Open Intelligent integration to compare two feature branches. Check readiness before choosing Watch, Recommend or Auto-integrate. The decision reviewer and preview settings never start an integration run.',
      'For overnight observation in the Mac app, select Keep this Mac awake during preview and choose an end time. The display may turn off. Keep the lid raised and choose an automatic rescan interval for fresh observations.',
      'Use Map to trace a goal to its context and threads. List shows every enrolled thread. Current questions and approvals appear first during a connected preview. Select a thread in either view to inspect it.',
      'Under References and scope, choose a reviewed Git, Jira or Linear observation to pin its dated evidence. Save without starting keeps the map available for a handoff.',
      'For Scope changed, choose Review scope change. Compare Saved and Observed, choose Use observed scope, and save. Update any narrower goal or answer rule that lost its scope.'],
    caption:'Coordinate groups the decisions and threads that need attention.',
  },
  inbox: {
    name:'Inbox', summary:'Follow messages and tickets associated with one project.',
    steps:['Open Inbox. Choose a service, or use Manage sources → Add source. Check the project and Read through selection.',
      'For Slack via Codex, type release or #release and choose Find channels, or paste a channel ID. For Gmail via Codex, try a subject and a recipient. Each filled field must match.',
      'Choose Preview read. Check coverage and examples, then Save source. Select the source to Refresh, Edit or Pin to Overview.',
      'Select a message to read it. Track keeps it in Tracking. Back returns to your list. Summarize uses the visible excerpts. Draft reply creates editable text to copy into your own app.',
      'Done hides an item until a newer update arrives. Mute hides future updates too. Use Done and muted → Restore to bring one back.'],
    caption:'Harbor separates a Gmail release update from a Slack question. Select either source for its read status and controls.',
  },
  plan: {
    name:'Plan', summary:'Inspect features, check a merge order or estimate delivery.',
    steps:['Open Plan → Features. Without a source, enter a feature name and select Add feature. Assign the matching branches underneath.', 'Choose Trackers → Add source or Edit scope. For Jira and Linear, choose Track work for forecasts to select projects and filters. Set up an Inbox view follows recent activity separately.', 'Refresh the source when needed. Check the recorded freshness and available history before using the forecast.',
      'Open Merge order → Set up plan. Add local branches or select GitLab access → Find open MRs. Arrange prerequisites first. Save and check shows the next decision.',
      'Open Evidence for paths and pipeline results. Use the info button beside the project tabs for help. Local branches and suggested order shows a separate recommendation.'],
    caption:'Plan opens with Features, Merge order, Forecast and Trackers. Add a feature to group local branches.',
  },
  work: {
    name:'Work', summary:'Inspect branches, checkouts and their review evidence.',
    steps:['Open Work and locate a branch.', 'Open its detail view to review signals, changes and possible collisions.', 'Use Ask about this branch to take the branch context to Ask.'],
    caption:'Work lists project branches so you can open their details.',
  },
  health: {
    name:'Health', summary:'Review the base branch, recent landings and risks across open branches.',
    steps:['Open Health in a project with a Git repository.', 'Review local landings and reverts. Pipeline checks are optional. Check the host and repository under Pipelines before choosing Connect directly for pipeline checks.', 'Under Branch risks, choose Branch overlap. Each pair names both branches and their tools. Expand the file count to browse its repository tree. Select a conflicting file to compare Git’s marked regions or both committed patches. Original thread context shows a recorded request or file mention. Ask original thread opens its draft. Review both branches compares the two objectives, then Prepare integration checkout lets you reconcile them away from the source branches. Check combined CI looks up the exact combined commit.', 'For finished work, expand Intelligent integration → Check readiness. Verify both objectives and regression files before choosing Build and test locally. Inspect the separate branch and verify CI for that commit.', 'Check the comparison branch at the top of the project before interpreting the results.'],
    caption:'Health summarizes the selected base branch and its available evidence.',
  },
  ask: {
    name:'Ask', summary:'Ask a question about the work in a project.',
    steps:['Check the project, branch or thread shown in Ask. Type a question or choose an idea to draft one. You can edit it before you send.', 'Choose Quick for a digest or Deep to inspect more evidence. Review the provider controls.', 'Open Context and notes, then Review memory updates or Edit notes. Under Needs review, compare the dated change with your note. Refresh evidence checks connected trackers. Reviewed shows which observations can reach the next check-in.', 'Ask for a sample pie, a system diagram with a table, or a chart with a category selector. Copy image captures the current chart selection.', 'For a view that refreshes with project data, use the widget action and review the preview.'],
    caption:'The project Ask composer shows the question, scope and answer controls.',
  },
  widgets: {
    name:'Widgets', summary:'Turn an engineering question into a reusable dashboard view.',
    steps:['Choose Ask for a widget on Home or a project’s Overview.', 'Choose Designer to pick the model. Type a request or select an example to edit. Choose Create preview, or try Browse templates → Thread activity cards.', 'Hover over a chart to see its values. Click to pin a point, use the arrow keys to move and press Escape to dismiss.', 'Review the data, scope and refresh setting before saving. Expand widget fills the window. Choose Chat to ask a question or preview a new design. Full screen uses the display. Back to dashboard returns to your card.', 'Choose Edit → Appearance & interaction to refine a saved view, or share its configuration. The recipient maps their own sources.'],
    caption:'The widget builder shows a request for monthly commits on main, the designer selection and Create preview.',
  },
  tools: {
    name:'Connected tools', summary:'Review available connections and how they can contribute to a project.',
    steps:['Choose the project under Show for. Check again refreshes discovery. Search tools or choose Add a tool to see other services.',
      'Choose Set up for Home on a service. Check Read through, choose the scope and select Preview read. Save source reuses this read on Home.',
      'Open Advanced connections and agent permissions for Tools hub → Add connection and Permissions, or choose Set up an agent for a coding session.',
      'Use Inbox for project messages and Plan → Trackers for forecast scope.'],
    caption:'Harbor can read Slack through Codex or Claude. Gmail and Jira activity are available through Codex.',
  },
  settings: {
    name:'Settings', summary:'Choose appearance, scanning and answer-provider preferences.',
    steps:['Open Settings beside Rescan.', 'Under Appearance, choose a sky backdrop or Follow local time. Choose Off to restore the plain workspace. Light, dark and glass are separate controls.', 'Review scanning or agent preferences. Open Settings from a project for its own options.', 'Save configuration changes. Use Show guide to restore a hidden guide.'],
    caption:'Settings includes desktop guide controls, appearance and scanning preferences.',
  },
};
export const handbookOrder: GuideTopic[] = ['home','projects','overview','chats','coordinate','inbox','plan','work','health','ask','widgets','usage','notifications','tools','settings'];
export const pageTopic = (screen: string) => topicIds.find(id => GUIDE_TOPICS[id].anchor === screen) ?? 'home';
export const screenshotPath = (id: GuideTopic) => './handbook/' + id + '.jpg';

export const handbookPaths: Record<GuideTopic,string> = {
  home:'Sidebar → Home', projects:'Sidebar → Projects → + New', overview:'Project → Overview',
  chats:'Project → Chats', coordinate:'Project → Coordinate', plan:'Project → Plan', health:'Project → Health',
  work:'Project → Work', inbox:'Project → Inbox', ask:'Project → Ask', widgets:'Home or project Overview → Ask for a widget',
  usage:'Sidebar → Sources → Claude or Codex', notifications:'Sidebar → Notifications', tools:'Sidebar → Connected tools',
  settings:'Sidebar → Settings',
};

interface GuideTask { local?:'agent'|'ask'; why?:string; figure?:{file:string;caption:string}; topic:GuideTopic; title:string; path:string; match:RegExp; steps:string[] }
export const guideTasks: GuideTask[] = [
  {
    topic:'home', title:'Practice a task in a tutorial', path:'Guide → Tutorials',
    match:/\b(?:tutorials?|guided sample|practice (?:a|this) task)\b/i,
    why:'Try a task with fictional Harbor examples. The sample controls only change the lesson.',
    steps:[
      'In a project, select the info button beside the tabs for the current section. Or choose Guide → Tutorials and select a page and task.',
      'Choose Play to advance automatically. Use Next and Back at your own pace or select a sample step directly.',
      'Choose Reference for the full directions. Press Escape to return to your work.',
    ],
  },
  {
    topic:'home', title:'Try Nethos without connecting an account', path:'Home → Explore sample workspace',
    match:/\b(?:first steps?|getting started|get started|where (?:do|can|should) (?:i|we) (?:begin|start)|try (?:nethos|crossover)|sample workspace|without (?:connecting|an account|a provider)|harbor demo)\b/i,
    why:'Harbor lets you practice a release decision with fictional data.',
    steps:[
      'Choose Customize if the sample is hidden. In Harbor, choose Open waiting question.',
      'Choose Queue sample answer → Simulate check-in. Returned means the tool delivered the message. It does not confirm action. Choose Exit sample when done.',
      'For your own work, choose Projects → + New, map your checkout and verify the base branch. Tools and phone access are optional.',
    ],
  },
  {
    topic:'home', title:'Choose the first thing to unblock', path:'Home → Needs you',
    match:/\b(?:what (?:needs me|should (?:i|we) (?:check|do|review)) first|start my day|morning triage|first thing today)\b/i,
    why:'An answer that unblocks another thread can be more useful than clearing an old notification.',
    steps:[
      'Open the waiting item and check the latest question, project and branch.',
      'In Coordinate → Threads, inspect the priority reason and confirm any dependency before acting.',
      'Use Review next to change the order. To reply, open the actual conversation in Chats.',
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
    topic:'coordinate', title:'Copy selected decisions for a repository', path:'Project → Coordinate → Decisions',
    match:/\b(?:agents\.md|copy (?:my |the |selected )?(?:decisions?|answers?|notes?)|clear selection|hidden by filters)\b/i,
    why:'Copy makes a Markdown section for you to review before editing a file.',
    steps:[
      'Check the answers or unverified agent notes you want. Search and rescans preserve selection in this view. Check the count for hidden items.',
      'Choose Copy for AGENTS.md. With nothing checked, it copies up to 25 matching answers. If an item changed, clear the selection and choose again.',
      'Review what you paste. Use Share with project… instead to put a decision into the shared brief.',
    ],
  },
  {
    topic:'health', title:'Check what the reviewer can conclude', path:'Project → Health → Branch risks → Branch overlap',
    match:/\b(?:clean (?:git )?merge|compatibility (?:is |still )?unresolved|partial coverage|coverage gaps|git only|include shared project context|(?:brief|shared context).*(?:branch review|reviewer)|review both branches.*(?:brief|shared context))\b/i,
    why:'Git checks whether commits combine. A clean result cannot show that both behaviors survived.',
    steps:[
      'Choose Review both branches. Check both commit IDs, sampled paths and linked excerpts. Git only means this side has no thread excerpt.',
      'If a brief exists, choose Preview brief. Include shared project context is optional. Start review asks a fresh reviewer and leaves the original threads untouched.',
      'Partial evidence can leave compatibility unresolved. Check the gaps, ask the owners for missing intent and verify both behaviors on the combined revision. Check CI separately.',
    ],
  },
  {topic:'settings',title:'Watch two branches while you work',path:'Settings → Background checks',
    match:/\b(?:background (?:branch )?checks?|branch watch|follow new commits|prepare one local branch|(?:watch|monitor|check).*conflicts?.*(?:automatically|background)|(?:watch|monitor) (?:for )?(?:merge )?conflicts?)\b/i,
    steps:[
      'Select the project and both branches, then choose Check readiness. Review the Git result, commits and any blockers.',
      'Under Allow for this pair, choose Check these commits or Follow new commits, then Watch for 1 hour. With manual scanning, choose Rescan.',
      'For two finished commits with a clean Git result, Prepare one local branch → Allow once on next scan permits an isolated, untested checkout only if the inputs still match. No model calls, tests or pushes.',
      'Choose Stop watching here or in Coordinate → Project loop. Closing Settings leaves a watch active. Restarting Nethos stops it.',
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
      'With Gmail via Codex, combine From, To or Cc and Subject. Body filters inspect plain text in a smaller sample. Check the coverage under Preview read before selecting Save source.',
      'Select the source to retry a failed read or pin it to Overview. Last 2 days filters saved results. Mute and Done change this local view only.']},
  {topic:'tools',title:'Connect a project account',path:'Sidebar → Connected tools → Advanced connections and agent permissions → Tools hub',figure:{file:'tools-hub.png',caption:'Choose a connection for the fictional Alpha project. Each saved read has its own permissions.'},match:/\b(?:tools? hub|add (?:a )?connection|connect (?:a |my )?(?:gmail|linear|mcp|account)|mailbox|pause (?:all )?reads|scheduled refresh)\b/i,
    steps:['Pick the project and choose Add connection. For Gmail, load your Google Desktop client JSON and continue with Google. For Linear, enter a personal read key. Claude Code and Codex can list existing reads. Custom MCP needs a trusted HTTPS endpoint.', 'Check the account. Only direct Gmail and Linear verify it. For an unverified tool, check the signed-in account in the host. Give each connection a distinct name and select one read.', 'Choose Save connection and try Read now. Open Permissions to allow Project widgets, Scheduled refresh or Pause all reads.', 'For a widget, open the project’s Overview → Ask for a widget → Use a connected tool → Tools hub → Find tools. Choose a source and preview the counts.']},
  {topic:'coordinate',title:'Share a decision across threads',why:'Share a short, reviewed rule so connected threads can use it at their next check-in.',figure:{file:'harbor-context.png',caption:'Two approved decisions guide the Harbor release. Claude and Codex have each checked in with this version.'},path:'Project → Coordinate → Shared context',match:/\b(?:shared context|project brief|shar(?:e|ing) (?:a |project |my )?decisions?|ask a thread|review reply|shared memory|share context|share (?:a )?goal)\b/i,
    steps:['Choose Set goal and describe what must stay true. In Decisions, use Share with project to review a recorded answer before sharing it.', 'Choose Ask a thread and queue one question for Claude Code or Codex. A connected thread can pick it up at its next named check-in. No new turn starts.', 'In Requests, choose Review reply. For Earlier brief, compare the reply with the latest goal or choose Ask again. Approve only verified wording. Brief & map shows check-ins. Use Stop sharing to retire a decision. Check Git and CI separately.']},
  {topic:'coordinate',title:'Prepare a review without starting an agent',figure:{file:'harbor-setup.png',caption:'Harbor keeps review with the developer and proposes an old-client baseline.'},path:'Project → Coordinate → Project loop → Set up with me',match:/\b(?:guided setup|set up with me|separate agents|review workflow|baseline check|code with review)\b/i,
    steps:['Select Code with review to keep the decision with you. For a new tool open First time with this tool? and follow the official guide.', 'Describe what must still work. Enter a repeatable baseline check and select Apply to draft. Run it yourself before coding.', 'Review the goal, selected threads and reviewer. Choose Save without starting. A suggested command is unverified.']},
  {topic:'coordinate',title:'Choose the next question',figure:{file:'harbor-pin.png',caption:'A pinned question remains open. Unpin restores the normal review order.'},path:'Project → Coordinate → Threads',match:/\b(?:review next|review order|priority|prioriti[zs]e|confirm a dependency)\b/i,
    steps:['Read the reason. A feature link only establishes shared planning context.', 'If a related thread actually needs the answer, choose Confirm a dependency and select that thread.', 'Use Review next to move a question up or Unpin to restore its order. This never sends the answer.']},
  {topic:'coordinate',title:'See changes since a review',path:'Project → Coordinate → Workstreams',match:/\b(?:mark reviewed|last review|since (?:i|we) reviewed|review point)\b/i,
    steps:['Open a workstream and compare its visible evidence.', 'Choose Mark reviewed. Return after a scan to see which categories changed. Open the underlying work before deciding.']},
  {topic:'plan',title:'Check a disputed finding',figure:{file:'harbor-combined.png',caption:'The legacy client failed on a cleanly combined tree. The manual record applies to two steps.'},path:'Project → Plan → Merge order → Combined checks',match:/\b(?:counterexamples?|combined checks?|(?:older|old|legacy) and (?:newer|new) clients|refute|disprove|manual result)\b/i,
    steps:['If Decision reviews shows Try to disprove this, inspect its prediction. Save and check the branch order. Resolve any conflict before including that step.', 'In Combined checks, choose the last included step. Expand Verify checkout and match the full tree ID against your clean integration checkout. Run the same example on the base and combined version.', 'Enter both observations and choose Record manual result. If the evidence is incomplete, choose Unresolved. For an open finding, use Record rerun to reuse the input and baseline. Recheck earlier evidence on the new order and verify CI independently.']},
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
    steps:['Open Edit on the saved widget and choose Remove from dashboard to pause its refresh.', 'From the same dashboard open Ask for a widget → Removed widgets. Choose Restore to bring back the design and refresh settings.', 'To erase the local definition and its cached results, choose Delete… and confirm Delete permanently.']},
  {topic:'widgets',title:'Copy a chart as an image',path:'Widget or chart → Copy image',match:/\b(?:copy|paste|snapshot|screenshot|image|png)\b.*\b(?:chart|graph|widget|image|slack|email)\b|\b(?:chart|graph|widget)\b.*\b(?:snapshot|screenshot|image|png)\b/i,
    steps:['Set the chart filters or selection you want to share.', 'Select Copy image on the chart. When Image copied appears, paste it into your message. For a live widget others can refresh, share its configuration instead.']},
  {topic:'widgets',title:'Share or import a widget',path:'Saved widget → Edit → Share saved widget',match:/\b(?:shar\w*|import\w*|export\w*|reus\w*)\b.*\b(?:widgets?|recipe|charts?)\b|\b(?:widgets?|recipe)\b.*\b(?:team|shar\w*|import\w*|export\w*)\b/i,
    steps:['Open the saved widget’s editor, then select Share saved widget → Copy configuration.', 'On the other Mac, open Home or the project’s Overview → Ask for a widget → Import widget. Paste the configuration and select Review configuration, or choose a JSON file.', 'Choose the local project and any required data source. Review the preview and add the widget to the dashboard.']},
  {topic:'widgets',title:'Chart commits by month',path:'Home or project Overview → Ask for a widget',match:/\bcommits?\b.*\b(?:month\w*|chart|graph|count|widget)\b|\b(?:chart|graph|widget|monthly)\b.*\bcommits?\b/i,
    steps:['Select Ask for a widget. Ask for monthly commit counts and name the repository and branch you want to track.', 'Choose Create preview. Check the branch and date window. Hover over a month to see the commit count. Click to pin it and use the arrow keys to compare months.', 'Choose Add to Overview for the project or Add to Home for your dashboard.']},
  {topic:'coordinate',title:'Test two branches without interrupting either agent',figure:{file:'integration-result.png',caption:'The fictional importer and uploader tests each ran once on their own branch and once on the same combined commit. CI still needs to run.'},path:'Project → Coordinate → Project loop → Intelligent integration',match:/\b(?:intelligent integration|combin(?:e|ing) (?:two |both )?(?:finished |completed )(?:branches|features)|auto[ -]?integrat\w*|watch (?:both|two) branches|build and test locally|integration candidate)\b/i,
    steps:['Choose Start from and Merge in. Select Check readiness to see both commits, linked threads and missing evidence. Watch follows the pair for one hour on each project scan. Stop watching before starting a review.',
      'Review the two goals and what must still work together. Recommend requests one assessment. To test a combination, select Auto-integrate, check one committed regression file per branch and choose Claude Code or Codex.',
      'Expand What the reviewer receives. Check the excerpts and confirm completion if required. Build and test locally can make two fresh review calls. It creates a separate checkout only for changes it can combine. A tradeoff needs your decision.',
      'Look for two source results and two combined results. Expand Run details and findings to read the independent challenge. Show in Finder opens the checkout. Recheck inputs after changes. Use Check combined CI when the exact commit is available on a configured remote. Nethos never pushes it.']},
  {topic:'health',title:'Review conflicting branches',path:'Project → Health → Branch risks → Branch overlap',match:/\bconflict\w*\b|\b(?:branch overlap|review both branches|branch review|branch compatibility)\b/i,
    steps:['Under Branch risks choose Branch overlap, expand a branch pair and select a file in the tree.', 'Choose Review both branches. Check the sampled files and thread excerpts before sending them to Claude Code or Codex. Partial coverage leaves overall compatibility unresolved.', 'If the review fails, open Diagnostics. Copy diagnostics omits code and thread text. Retry review starts a new request. If evidence changed, refresh it first. If a branch moved, rescan and reopen the pair.', 'Use an integration checkout to reconcile the changes. Check combined CI against the exact combined commit before relying on the result.']},
  {topic:'plan',title:'Trace a feature dependency',path:'Project → Plan → Features → Dependency graph',match:/\b(?:dependenc(?:y|ies)|blockers?)\b.*\b(?:graph|features?|jira|linear)\b|\b(?:graph|features?|jira|linear)\b.*\b(?:dependenc(?:y|ies)|blockers?)\b/i,
    steps:['Open Plan → Features and select Dependency graph. Select a feature to inspect its links and their sources.', 'Check the linked tickets and the direction of each dependency. Return to the feature overview to consider the full plan.']},
  {topic:'plan',title:'Track a local ticket document',path:'Project → Plan → Trackers → Docs in the repo',match:/\b(?:markdown|ledgers?|local (?:jira|ticket|plan)|jira (?:doc|file)|design doc)\w*\b/i,
    steps:['Choose Add source or Edit scope, then Browse Markdown files. Select a committed file on the base branch.', 'Use a table with ID, Title, Story points and Status, or a heading such as ## Jira 1 — Add route with points and status beneath it. Link the design document in Markdown.', 'Choose Preview scope, expand a feature to check its tickets and files, then Apply to project. To stop tracking a file, deselect it or turn off this source.']},
  {topic:'plan',title:'Follow a sprint, cycle or selected issues',path:'Project → Plan → Trackers',match:/\b(?:sprints?|linear cycles?|current cycles?)\b|\b(?:track|select|choose|remove|exclude|follow)\w*\b.*\b(?:jira|linear|epics?|issues?)\b|\b(?:jira|linear)\b.*\b(?:track|select|choose|remove|exclude|follow|cycles?)\w*\b/i,
    steps:['Use Add source → Jira or Linear → Track work for forecasts, or Edit scope on a saved tracker. Track only supports read access. Find your projects and choose the project or team.', 'Choose Browse epics, sprints & issues in Jira or Browse cycles & issues in Linear. Follow active sprints or current cycles on refresh, or pin specific ones. To omit a ticket choose All except these issues.', 'Choose Preview scope. Check a ticket and its estimate, then Apply to project. Refresh trackers reads changes. Stop tracking removes the source from this plan and leaves the original issues intact.']},
  {topic:'plan',title:'Check an epic’s estimates',path:'Project → Plan → Trackers',match:/\b(?:estimat\w*|forecast|story points?|epic\w*)\b/i,
    steps:['Open Trackers. Check the Jira or Linear scope and the last successful refresh.', 'Choose Refresh trackers when available, then open the feature to check its stories, completed work and remaining scope.', 'Open Forecast to see the estimate for the selected scope. Check the observed history before using the date.']},
  {topic:'chats',title:'Deliver a reply to the right thread',path:'Project → Chats → Select a conversation',match:/\b(?:queue|check-in|deliver a reply|reply to a (?:thread|chat))\b/i,
    steps:['Check the tool, thread title and latest question.', 'Choose Start next turn when available. Queue for check-in leaves a message for the agent’s next check-in. A queued message does not wake a stopped agent.', 'If the action names an app or checkout, open it and select the conversation by title. Look for the agent’s next reply to confirm what it did.']},
  {topic:'ask',title:'Ask for a diagram or table',path:'Project → Ask',match:/\b(?:system diagram|sequence diagram|diagram with|table with|sample pie)\b/i,
    steps:['Open Ask and check the indicated project or thread scope.', 'Describe the diagram, table or chart you want. For invented values, request a labeled example.', 'While the answer is running, the working guide appears. When the answer arrives, inspect the visual and use Copy image where offered.']},
  {topic:'plan',title:'Find help for the current view',path:'Project → Plan → Merge order → Info',figure:{file:'harbor-merge-help.png',caption:'Merge order highlights Save and check in the Harbor tutorial. Select Plan at the top to go up one level.'},match:/\b(?:info button|where is help|merge order help|help with merge order)\b/i,
    steps:['In any project, select the info button at the right of the tabs. Choose Play or Next in Tutorial. Choose Reference for all the instructions.', 'In Merge order, choose Plan at the top for the parent guide. Close the window or press Escape to continue.']},
  {topic:'ask',title:'Ask about the current merge order',path:'Project → Plan → Merge order → Ask about this plan',figure:{file:'harbor-plan-ask.png',caption:'The selected model receives the attached evidence only when you send the question. Expand Merge order to inspect the snapshot.'},match:/\b(?:ask about (?:the |this )?plan|plan snapshot|ask about (?:the )?merge order)\b/i,
    steps:['Choose Check now, then Ask about this plan. Inspect the branch order and the highlighted step.', 'Expand Merge order above the question. Edit the question and choose a provider. Remove snapshot returns to your regular draft.', 'If the plan has changed, go Back to merge order and check it again. Persistent sharing is separate and optional.']},
  {topic:'plan',title:'Follow GitLab merge requests',path:'Project → Plan → Merge order',figure:{file:'harbor-merge-order.png',caption:'Example release in Harbor. The schema landed, the API needs approval and the dashboard is waiting for step 2.'},match:/\b(?:merge requests?|MRs?|merge train|post-merge pipeline|base CI)\b/i,
    steps:['Choose Set up plan the first time, or Edit plan. Select the GitLab project under GitLab access. For private repositories, configure read access in Health.',
      'Select Find open MRs. Add the matching local branches and move prerequisites above dependent work. Forks and different revisions need review in GitLab.',
      'Enable Wait for base CI after each merge if the target branch runs push pipelines. Choose Save and check. Open Evidence for the branch tips and pipeline details.',
      'Open the MR for approval or merging in GitLab. Update your local base after a merge, then choose Check now. An optional five-minute check runs while Nethos is open.',
      'Sharing is optional. Agents receive their step at check-in. Nethos does not merge, start sessions or enforce your order on GitLab.']},
  {topic:'plan',title:'Plan a landing order',path:'Project → Plan → Merge order',figure:{file:'harbor-navigation.png',caption:'Plan → Merge order shows the saved sequence. The highlighted step needs approval in GitLab.'},match:/\b(?:merge order|land(?:ing)? order|production branch|migration order)\b/i,
    steps:['Open Merge order → Set up plan, or Edit plan. Use Find open MRs after choosing GitLab access, or add local branches. Production is optional.', 'Put prerequisites first using the arrows. Select Save and check. Expand Evidence at the first unresolved step to review migrations, overlap and CI.', 'Changing the base pauses the plan. Restore the original base or use Edit plan to confirm a new target. If trackers fail, Retry trackers keeps your draft.']},
  {topic:'coordinate',title:'Set up a project loop',path:'Project → Coordinate → Project loop',match:/\b(?:loop|overnight|keep awake)\b/i,
    steps:['Choose Set up workflow. Enter the goal and completion check, then select the participating threads.', 'Choose a decision reviewer if you want model assistance. Start a preview and open Decision reviews to inspect the evidence.', 'For an overnight Mac preview, choose Keep this Mac awake during preview and set an end time. Keep the lid raised.']},
  {topic:'ask',title:'Review project memory',path:'Project → Ask → Context and notes',match:/\b(?:memory|pinned notes)\b/i,
    steps:['Open Context and notes → Review memory updates.', 'Check the dated evidence under Needs review. Compare it with your existing note before accepting an update.']},
  {topic:'settings',title:'Replay the walkthrough',path:'Sidebar → Guide → Take a walkthrough',match:/\b(?:walkthrough|welcome|intro|tour|robot)\b/i,
    steps:['On first launch, the colored threads form the guide while Nethos reads local sessions. Choose Skip intro to skip the animation. Later launches enter the workspace as soon as it is ready.', 'Choose Guide → Take a walkthrough to replay the chapters. Each chapter has an illustrated handbook reference.', 'If Guide is hidden, open Settings and choose Show guide.']},
];
const requestedDestination = (question:string) => question.match(/\bfrom\b.+?\bto\s+(.+)/i)?.[1] ?? question;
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
    return { answer:'Nethos (formerly CrossOver) groups Claude Code, Codex and Cursor sessions by project. It helps you see who needs an answer and what evidence is missing before a release.\n\n- **Chats** — Find conversations that need a reply.\n- **Coordinate** — Share a decision or check a thread’s reply.\n- **Work** — Inspect branches and their changes.\n- **Plan** — Track feature progress and forecasts.\n- **Widgets** — Save a view that refreshes with your project data.', sources };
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
  const namedTab = target !== question && /^(?:the )?(?:home|overview|chats|coordinate|inbox|plan|work|health|ask|settings|connected tools)\b/i.test(target);
  const productFeature = /\b(?:nethos|crossover|agent guide|shared context|share (?:a )?decision|ask a thread|guide and ask|copy decisions|local handbook|widgets?|handbook|tutorials?|walkthrough|project loop|notifications?|subscription (?:usage|allowance)|(?:claude|codex) (?:usage|limits?|balance)|review both branches|merge order|merge requests?|MRs?|merge train|post-merge pipeline|base CI|context and notes)\b/i.test(question);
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
