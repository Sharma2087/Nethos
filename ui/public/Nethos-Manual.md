# Nethos desktop manual

## Find the agent waiting for your answer

Nethos groups Claude Code, Codex and Cursor conversations by project on your Mac. In the Harbor example, Claude is testing an API change and Cursor has the migration guide ready. Codex needs one decision before it can finish the fix. Should older clients keep their original error format?

**First visit?** [Install Nethos](#install-and-open-nethos-on-a-mac) and choose **Try a sample reply**. [Follow Harbor](../../docs/harbor-walkthrough.md) without connecting an account.

1. **Find the question.** Home starts with **Waiting on you** when a request is open. Choose **Recent sessions** to pick up other work. In a project, open **Threads → Needs you**.
2. **Answer in context.** Check the tool, branch and linked issue. [Choose how to reply](#answer-a-question), then look for delivery in the thread.
3. **Hand off routine questions.** In [Home → Loops](#project-loops), choose threads and a deadline. Start with **Collect answers** to review drafts before sending anything.
4. **Review the night.** In the run’s **Activity**, open **Needs you** first. Select a question to see the evidence. Use **Open thread** to continue the conversation.
5. **Check what can move.** In [Plan](#planning), follow a blocked issue to the work it needs. See [what reached the target](#what-reached-the-target) before reporting a fix as merged.

[Choose a view](#choose-a-view-for-your-next-task) · [Connect a tool](#connect-a-tool) · [Illustrated field guide](Nethos-Field-Guide.pdf) · [Phone monitoring](../../docs/away-access.md)

## Install and open Nethos on a Mac

Download the [GitHub source](https://github.com/Sharma2087/Nethos) with **Code → Download ZIP**, unzip and open Terminal in the folder containing `package.json`. Use macOS 13 or later, Node 24 with npm (minimum Node 22.12), Git 2.38 or later for merge checks and the system `sqlite3`. The first install and build require an internet connection.

1. Run `npm ci` to install the locked dependencies.
2. Choose `npm run demo` for a temporary sample profile, or `npm start` to read your local projects. Both prepare **Nethos.app**. You can try the sample without accounts or an agent plugin.
3. Quit with **⌘Q**. To use your regular profile next time, open **Nethos.app** under `release/desktop/Nethos-darwin-arm64/` on Apple silicon or `release/desktop/Nethos-darwin-x64/` on Intel. Run `npm start` again to build updated source.

**What to allow.** Grant folder access only for projects you want to include. Notifications are optional. The regular app reads supported local sessions and Git history. Installed coding tools can contact their providers during connection discovery. Model requests, connected services and enabled background updates can send context to the selected services. Check the destination and scope before enabling them. Opening the sample in your regular profile leaves existing connections running. The separate demo profile disables session readers and startup service discovery.

**If launch fails.** Check `node -v`, `npm -v`, `git --version` and `sqlite3 --version`. Quit the old build before restarting. The local Mac build has an ad hoc signature. It lacks Apple notarization. Follow your organization’s app policy and keep system protections enabled. See [Security and privacy](../../SECURITY.md).

For developers, `npm run serve` prints a private localhost URL, `npm run dev` starts the development servers, `npm run scan` prints a one-time summary and `npm test` runs the fixture tests.

## Welcome and desktop guide

The opening tour follows a fictional Harbor release. Select a heading or use the left and right arrow keys. **Back to tour** ends practice and returns to the same example. **Skip tour** or **Finish tour** returns to your workspace. Replay from **Guide → Take a walkthrough** or **Help → Welcome tour**.

| Step | Try this |
| --- | --- |
| Threads | Choose **Try a sample reply** to open the Codex question on `feature/api-compat`. Edit the draft, then choose **Queue sample answer → Simulate check-in**. Selecting Claude or Cursor opens that sample thread with **Open sample thread**. |
| Overnight loops | Compare the saved reply about a test fixture with the decision about API behavior that only you can make. |
| Activity | Open the Codex question to see why it needs you. Select Claude’s reply to see the test result and delivery together. |
| Jira | Preview a comment, then choose **Open sample sprint**. Follow HARBOR-7 to HARBOR-8 and choose **Open Codex question**. |

The examples never send messages, start a real loop or write to Jira. [See the opening screen](../../docs/field-guide/images/first-look.png) or [follow the illustrated example](../../docs/harbor-walkthrough.md).

### Use the info button

The circled **i** opens a worked example for the current view. Start with the result, then use the action below it. Expand **How it works** for the steps. **Escape** takes you back to your work.

- **Plan → Sprint** shows why HARBOR-7 is waiting, even with its blocker outside the current filter. Follow **Blocked by** to read the comment on HARBOR-8.
- **Coordinate → Shared context** shows one decision shared with two agents. Codex received the brief. Claude still needs to check in. To verify implementation, check the test result.
- **Guide → Tutorials** lets you practice at your own pace. Choose **Plan → Find the blocker behind a sprint story**. Use **Next** and **Back**, or focus a step and press the left or right arrow. **Reference** gives written instructions. For real setup, see [Follow your Jira sprint](#follow-your-jira-sprint).

### Choose the right kind of help

| You need | Where to go | What happens |
|---|---|---|
| Instructions for a task | **Guide → Ask a question → Local handbook** | Nethos searches the guide on this Mac. Use the suggested shortcut to highlight a starting control. |
| More examples | **Guide → Browse the handbook** | Select a task and enlarge its sample screenshot. **Help → Nethos Field Guide** opens the offline PDF. |
| An answer about live work | **Project → Ask** | Review the provider and scope before asking about a branch or issue. |
| An explanation from a particular agent | **Coordinate → Shared context → Ask a thread** | You can queue a question for that thread’s next check-in. |

For a model-assisted guide answer, choose **GPT · Codex** or **Claude · API key**. That provider receives your question, relevant guide text and screenshot captions, the view and the current project name. You can opt in to include a selected chat’s title and reply excerpt. **Claude Code · copy brief** prepares a handoff for you to review.

Try “How do I test two branches?” in the local handbook. Choose **Show merge order** and select your project if prompted. In a Git project, open **Watch or test two branches**. You can check readiness before deciding whether to run tests.

Restore a hidden launcher under **Settings → Show guide**.

| Try asking the guide | Where the answer takes you |
|---|---|
| Where do I start without connecting any accounts? | **Guide → Try sample workspace**. |
| How do I give this guide to an agent? | **Guide → Agent guide → Copy agent guide**. Review the text before pasting it into a chat. |
| How do I connect Claude Code to Nethos? | **Connected tools → Advanced connections and agent permissions → Set up an agent** shows the local setup command. |
| What should I check first today? | **Home → Waiting on you** leads to the waiting question. |
| How do I share a decision? | **Coordinate → History → Replies to questions**. Expand an answer and choose **Share with project…**. |
| Why is my request still queued? | **Shared context → Requests** distinguishes a pending check-in from a missing reply. |
| How do I copy decisions to AGENTS.md? | **Coordinate → History → Replies to questions**. Review the answer before editing your repository instructions. |
| Does a clean Git merge mean I can ship? | **Health → Branch risks → Branch overlap**. Confirm both behaviors and combined CI. |
| What do I do after GitLab merges the first MR? | **Plan → Merge order**. Update your base, choose **Check now** and inspect the pipeline. |
| How much Claude or Codex usage is left? | **Sidebar → Sources → provider balance** for the account’s observation and reset times. |
| Can I watch for conflicts while I work? | **Settings → Background checks**. Choose a project and two branches, then **Check readiness → Follow new commits → Start watching**. [See all three permissions](../../docs/intelligent-integration.md#background-checks). |
| Can I combine two finished features without interrupting their owners? | **Plan → Merge order → Watch or test two branches**. Check the commits, confirm both goals and choose tests. [Try the walkthrough](../../docs/intelligent-integration.md#walkthrough). |
| How do I compare two conflicting branches? | **Project → Health → Branch risks → Merge conflicts** for the file tree, patches and thread evidence. |
| How do I chart monthly commits on my base branch? | **Home or project Overview → Ask for a widget → Create preview** to verify branch and date scope. |
| How do I share this widget with a teammate? | **Saved widget → Edit → Manage widget → Share saved widget → Copy configuration**. The recipient chooses **Ask for a widget → Import widget**. |
| Where can I turn off notification pop-ups? | **Sidebar → Notifications → Notification preferences**. The bell keeps the list available. |
| Can I check my agents from a phone? | **Settings → Away access** pairs a separate, optional companion. Choose projects and a time limit. **Sharing status → Stop sharing** ends access. |

### Give an agent product knowledge

Choose **Guide → Agent guide** to preview the [standalone product reference](Nethos-Agent-Guide.md). **Copy agent guide** copies only public instructions to the clipboard. Paste it into the assistant you choose. It needs no project connection to explain Nethos. For example, ask “Where can I check whether both older and newer clients still work, and what result would be sufficient?”

For optional check-in instructions, open **Connected tools → Advanced connections and agent permissions → Set up an agent → Tell your agents to check in**. Review the block before copying it. Project decisions are separate. Use **Coordinate → History → Replies to questions** to check answers sent through Nethos before editing `AGENTS.md` yourself.

## Choose a view for your next task

| I want to… | Open |
| --- | --- |
| Find a request across projects | [Home → Waiting on you](../../docs/inbox-and-home.md) |
| Resume work in one project | **Overview** for recent sessions or [Threads](#project-threads) for the full conversation |
| Watch agents overnight or review a past decision | [Coordinate → Project loops](#project-loops) or [Coordinate → History](#other-views) |
| Read a saved Slack thread, email or issue | [Inbox](#project-inbox) |
| Trace a blocker or rehearse a merge order | [Plan](#planning) |
| Inspect changes and linked conversations | [Branches](#what-reached-the-target) |
| Investigate a failed pipeline or conflicting branches | [Health](#base-health) |
| Ask about the project or save a recurring check | [Ask](#asking) or [Ask for a widget](#ask-across-projects-and-make-widgets) |
| Check which account can read a service | [Connected tools](#connect-a-tool) |

**Switch projects.** Hover over the sidebar button beside the window controls to see your projects. Move away to hide the sidebar or click the button to keep it open. Press `⌘\` to toggle the sidebar. The folder beside search shows your current project and recent ones. Choose **All projects** or press `⌘K` with the sidebar hidden to search by name or folder. Choose **New project** to group folders.

Nethos reads local session records and groups related Git checkouts. A repository’s worktrees can appear under a single project. Use **Projects → + New** to group folders yourself. Check the selected base branch beside the project name before interpreting Git results.

You can follow local threads and branches without a tracker. [Plan](#where-features-come-from) also supports Jira, Linear, GitHub Issues, GitLab Issues and committed task lists. Asking a model or connecting a source can send context or requests to the selected provider.

**Appearance.** Choose Light, Dark or Match the system from the sidebar or Settings. Light uses a warm paper surface and terracotta actions. Dark uses charcoal panels. Turn on *Glass* in either theme for translucent panels over a soft colour backdrop. In Settings → Appearance, choose a sky backdrop for the sidebar and header. Sunrise, Daylight, Blue hour and Aurora work with any display mode. Follow local time changes the sky at 5 am, 9 am, 5 pm and 9 pm. Off is the default. Appearance preferences are saved in `data/appearance.json`.

## Connect a tool

### Start with a connection you already have

At startup, Nethos checks the available Claude and Codex tool catalogs for Jira, Linear, Outlook, Gmail and Slack. This check reads connection information only. A detected tool may still need permission for a particular project or mailbox.

1. In **Connected tools → Show for**, choose the project. Check which account and provider you intend to use. After signing in elsewhere, choose **Check again**.
2. For a [Jira sprint](#follow-your-jira-sprint) or a [Linear cycle](#advanced-filters-and-other-sources), choose **Sprint tracking** or **Cycle tracking**. If already configured, choose **Manage in Plan**.
3. For a compatible Slack or email connection, choose **Set up for Home**. Check **Read through**, select a channel or mail rule and choose **Preview read**. Check the matches before **Save source**. Saved summaries stay on this Mac.

If you see **Set up read**, use the Tools hub to review the account and access. A saved source carries over when you reopen Nethos. Use **Open in Inbox**, **Add to Home** or **Show on Home** to reuse it. Choose **New view** only when the channel or filter needs to differ.

[Follow a Slack channel, filter a mailbox or check a failed read](../../docs/inbox-and-home.md#the-inbox).

### Approve a read for one project

Open **Connected tools → Advanced connections and agent permissions → Tools hub** and check the project. Choose **Add connection** to pair a Gmail mailbox, a Linear account, a trusted HTTPS MCP server or a compatible read available in Claude Code or Codex. Give each account a distinct name. Direct Gmail and Linear verify identity on every read. For agent and custom MCP connections, verify the signed-in account at the source.

Try **Read now** first. **Permissions** controls manual previews, project widgets and scheduled refreshes separately. Schedules start off. **Pause all reads** stops future hub reads for that connection. Existing Inbox, tracker, widget and agent permissions stay independent.

[Walk through setup, account selection, widgets and removal](../../docs/tools-hub.md). Direct Gmail requires a Google Desktop OAuth client with the Gmail API enabled. It reads inbox metadata. Linear uses a personal API key for your assigned issues. The hub supports read operations only.

### Track work from a tool your coding agent already uses

On a project's **Overview**, choose **Ask for a widget** and enter “Show open and finished BugX tasks from Codex.” You can also choose **Use a connected tool**. Choose the connection, task list, project identifier and status values, then preview the counts and select **Add to Overview**.

Codex can read a compatible connected MCP tool directly. Each refresh checks that the same read-only tool is available and that its inputs still match. Nethos follows supported page tokens for up to ten pages. A failed or incomplete read keeps the previous counts and successful read time. You can refresh on demand or choose a schedule while Nethos is open.

To use a saved hub read, select **Tools hub → Find tools** and choose the connection. Enable **Project widgets** in that connection’s permissions first.

For a Claude Code, Cursor or Codex tool without a compatible live read, choose **Import tool result** and paste or open its JSON export. **Import update** replaces the counts after review. For Gmail, select the label IDs that identify your project and its open and finished work. Unmapped or conflicting statuses appear separately. Each widget saves its mapping and counts across restarts.

## Check your subscription allowance

In **Sources**, click the weekly balance under Claude or Codex. The same account balance appears on related branches and threads and alongside subscription choices in Ask. A branch shared by both tools shows both accounts. The details show each reported window, when it resets in your time zone, and when the provider observed it. Codex can refresh directly. For Claude, open `/usage` in Claude Code and choose **Reread snapshot** in Nethos. Missing or expired readings show as unavailable. A balance marked **Last known** may have changed since the recorded time.

## Inspect a branch and its history

Click any branch for its detail drawer: sessions (with their recent messages), each checkout
with uncommitted files and *Open in Cursor / Terminal / Finder*, commits not yet in base,
most-changed files, and an **Ask about branch** button. Click any feature for its drawer:
progress, what's left (tickets, expected dates and their basis, trend, open follow-ups), the
ledger's resume pointer, dependencies, branches, ticket order and tickets.

**Read recent work.** On **Overview**, select a session to open it in Threads. Use the chevron beside the title to inspect details and **Subthreads** in place. Press **Escape** to collapse them. The local preview can quote the latest agent reply, a note, the task or your own request. **You asked** marks your words.

**Narrow the list.** The activity menu offers **Waiting for you**, **Running**, **Finished turns**, **Possible questions** and **All activity**. A possible question is an inference from wording. Verify it in the conversation. A finished turn tells you the agent handed back control. Check Git and tests separately.

**Filters** beside the project tabs narrows sessions by tool, branch state, text or subagent. Target history and the project’s Git conflict list keep their own scope. If you see **No matching threads**, check the activity menu and **Reset filters** before concluding the project is quiet.

**Quick summaries** is optional for each project. Enabling it sends short request and reply excerpts for visible threads to your configured quick model. Generated lines can be wrong. Read the original before acting. The local cache keeps a generated line and a fingerprint per thread. Only changed content or model settings require new generation. Turn summaries off to return to local previews.

**Check for conflicts.** Expand **Merge conflicts** for pairs that failed a Git merge check. **All branch risks** opens Health. A conflict between two features can involve different files from a conflict between either feature and the target. Read the two branch names and commit IDs before planning a fix.

**Since you last looked.** On return, Overview can show recent completions, landings and threads asking for input. Select a count to inspect the underlying work.

**A thread's branches, grouped.** A Claude thread starts on its own `claude/…` branch and often
cuts more as it goes: `feature/…`, `fix/…`, an `integrate/…-into-base` branch to land it, and its
subagents' `worktree-agent-…` branches. In Overview, expand the thread to see a count of what is not merged and what is merged into the base branch, the open
branches as a tree (each under the branch it was cut from), and the finished ones folded away
(*merged*, *no commits* for a branch the thread never committed to, *closed*, or *no longer in this
repo*). The family comes from the thread's own transcript: every record names the branch it was
written on, and git's output names each branch made (`Switched to a new branch`, `Preparing
worktree (new branch …)`). Transcripts are read once and then only what was added, kept in
`data/cache/claude-trails.json`; the first read of a large one happens in the background. A thread stays visible while one of its branches has open work. The recap shows landed branches.

### What reached the target?

Open **View history** on Overview or Health. Check the ref, revision, observation window and any gap between local and saved remote history.

- **Saved GitLab history** counts records in Git that identify a merge request for this project and target in the past ten days. A squash or custom message can omit that evidence. Use the host for current approvals, open requests and the latest remote state.
- A **merge commit** count uses first-parent history. It can include branch synchronizations and miss fast-forwards and squashes.
- **Branch activity by thread** covers seven days and follows the visible tool and text filters. For example, a Codex-only view can show zero matching branch records while project history shows several merge requests. **Overview → Filters → Done** opens the longer branch history. **Reset to recent sessions** returns to the default list.

### Choose a comparison branch

Click the branch beside the project name. Search local branches or pick one from the list. **This project** saves your choice across restarts and linked worktrees. **This session** changes the comparison in all Nethos windows until you quit. Choose **Use project setting** to end it sooner. You can also change the saved branch in **Settings → This project → Base branch**.

Nethos uses the selected branch for ahead and behind counts, merged work, drift and Health. In a project with multiple repositories the choice applies to the primary repository. Your Git checkout and remote default stay unchanged.

**Automatic** tries the default branch recorded for `origin` if it exists locally, then `main`, `master`, `develop`, `trunk`, the main checkout and finally another local branch. If there is no local `main`, Nethos introduces the choice once. Dismiss the suggestion if you only need chats. The branch menu stays available. If a chosen branch disappears, the header shows the effective fallback. The picker explains the missing branch.

**Find a lane.** Expand the arrow beside a thread to see the conversations it started and their branches. Search for a branch to reveal its parent. Claude lanes have separate drafts. Earlier transcripts stay under their current conversation when Claude records a link. A read-only subagent log has no reply box.

### Answer a question

If a composer is available, selecting a suggested answer fills the draft. Use **Something else** for your own answer. Check the recipient and primary action before pressing ⌘↵.

| Action | What to expect |
|---|---|
| **Enable sending** | Turns on Send for all projects. Your draft stays here until you choose Send. |
| **Send** · Direct reply | Requests a background turn in the verified idle Claude or Codex thread. |
| **Send** · Next turn in Codex | **Waiting for pickup** means the queue accepted your follow-up. **Received** appears when Codex records the message. **Working** means the turn has started. |
| **Send** · Live in Claude | Posts once to the verified inbox of the open Claude Code chat. **Reply recorded in Claude** means the transcript contains the reply. |
| **Send when available** | Keep this chat visible for up to five minutes. The reply goes once if the same chat becomes reachable or available to resume. Choose **Cancel wait** to stop. |
| **Queue for check-in** | Stores a message in Nethos for the named thread. Delivery depends on a future check-in. |
| Open the original tool | Handle an approval or an active prompt there. When only the app or checkout opens, confirm the thread by title. |

The open Codex reader follows the conversation automatically. If an earlier turn is still running, your follow-up keeps its own delivery status. **Status unconfirmed** means there has been no recent progress to verify. Check the original conversation before resending.

Availability updates automatically. Choosing an answer only fills the draft. Editing the draft, a changed question, hiding the window or leaving the thread cancels a wait. Claude may hold or refuse a live message. Check the conversation before retrying. Expand the delivery option for check-in details. A queued message leaves an existing provider prompt open.

**Open a thread.** Use **Open thread** on Overview or Coordinate, or choose a conversation in Threads. For a long request with one clear question, the reader brings that sentence forward. Expand **Full context** before deciding. This local preview uses the agent’s own words. No model call is required. Recent messages appear in order. Choose the earlier messages link for more history. Open **Context** to inspect related threads, the branch, folder, model and reported usage. Open **More actions** to ask about the thread or get a second opinion.

**Read the compact header.** Threads open with one line by default. Select the branch count to inspect conflicts. Choose **Show thread details** for the full branch name, parent and related conversations. **Hide thread details** folds it again. Nethos remembers your choice.

**Check the loop.** In a tracked main thread, choose **Loop off** to set one up. **Monitoring** records questions and **Collecting answers** prepares suggestions for you. **Loop on** means Auto-answer can send reviewed replies. Select the status to check **Activity** or pause the run.

**Focus thread** fills the Nethos window with this chat. Choose **Back** or press `Esc` to restore the previous layout with your draft intact. If a panel is open, `Esc` closes it first.

### Decide what merges first

In a thread with a verified branch, expand the conflict count to compare its committed tip with unmerged local branches active in the last 48 hours. An incomplete check leaves some comparisons open. For a broader review, open **Health → Branch risks**.

When available, **Merge first… → Mark first** gives the selected branch priority for the named target. Nethos holds the other branches’ merge readiness and informs connected agents when they check in. They can continue working. The setting cannot lock Git or stop an external merge. Use **Clear priority** if the order changes.

### Ask across projects and make widgets

Select **Ask across projects** in the Home toolbar to ask a question about your projects. *Pin to Home* keeps an answer as
a brief that rewrites itself.

**Try a dashboard.** Open **Ask for a widget** on Home or a project’s Overview. The info button shows a sample result. Expand **How it works** for instructions. In **Release blockers**, select **Blocked** to see owners. In **Agent workload**, choose **Waiting → Codex** to see three sample threads on `api/sessions`. Choose **Preview with my data** or **Preview with project data**, check **Source data**, then save.

### Build a small HTML app

In **Overview → Ask for a widget → Browse templates → Branch directory**, type part of a branch name. The list and total change together. Expand a row to see what “ahead” measures. The same commit can appear on multiple branches, so the sum can exceed the number of unique commits. This template runs locally without a model. Choose **Add to Overview** to keep it.

For a different app, start with a source and an interaction. Try “Group open Plan tickets by feature and status. Let me select a feature to see its owners and counts.” Check **Designer** and choose **Create preview**. In **Chart & HTML**, combine a selectable canvas or plot with expandable details, sorting or totals. A widget can explore data inside Nethos. It cannot run custom JavaScript, call an external API or change a ticket.

**Who supplies the data?** The designer receives the request, project scope, relevant branch names, any prior layout and references you attach. Nethos runs the approved query and fills the layout. Refreshing that chart reuses the design without asking the model again. Written briefs and [widget chat](#chat-with-an-expanded-widget) send their own context to the selected provider. Choosing a designer does not connect a new data source.

**Design your own.** Ask “Show remaining estimated points by epic for open tickets.” Check the model under **Designer**. For visual guidance, open **Design references** and add up to three screenshots or a short style guide. **Create preview** sends those references to the chosen designer. Crop private details first. Nethos checks the requested fields, filters and estimates against the selected sources.

**Work offline.** Leave the request empty and choose **Open CSV or JSON** for a table up to 500 rows and 64 KiB. Save it in your profile and use **Edit → Import new data** to update it. Snapshots stay out of model chat and shared templates.

- Try **“A pie chart of blocked versus running agents.”** Waiting means a main thread needs your input. The percentages use just waiting and running threads. The caption gives the number outside that comparison. **Data table** shows the counts. You can also find this pie in **Browse templates**.
- Ask for a donut, a scatterplot, a heatmap, a treemap of tickets by project and feature, panels by team or a trend with a target. For example, “Make it a donut, color waiting violet and use 75% opacity.” Review the proposed grouping and details before saving. Landings have dated events. Status comparisons use the current observation.
- Choose **Continue in background** to leave the designer. The notification bell offers **Review preview** in its original project or on Home. You can mute pop-ups and still find the draft there. If the app quits during design, the bell offers a retry. A finished preview becomes a dashboard card when you choose **Add**.
- Try **“Show monthly commits as bars with a line overlay and an interactive date range.”** The preview names the local branch and commit used for each project. A commit widget follows the configured base, or you can ask for a named local branch. It counts all commits reachable from that branch, including merges, by local committer date. Choose up to 36 calendar months. The current month includes work through the time of the read.
- Ask for **“A heatmap of commit count by month and weekday, with a weekday selector.”** Explore the graph in the preview or saved card. Reset the controls to see the full window. The data table contains the full source values.
- Custom charts and tables can count or sum supported fields across **commits, tickets, branches, threads, or landings**. Landings measure when branch work reached the base. Current ticket and thread states support snapshot comparisons.
- **Browse templates** offers built-in views such as daily ticket throughput or the questions waiting on you. A **written brief** summarizes the selected scope and calls the model again when it refreshes.
- For an interactive layout, try **“Show each thread phase as a fold-out card with its count inside.”** Or choose **Browse templates → Thread activity cards** to try it locally. The layout can use HTML, CSS, native controls and live data fields. Ask for a filter or sort control to explore the rows without another model call. Model-written JavaScript and remote resources are blocked.
- Hover over a chart to see exact values. On a trend, move across the plot to inspect the nearest date, including days with zero commits. Click to pin a value, use the arrow keys to move between points and press **Esc** to dismiss. **Copy image** leaves out the tooltip.
- Select **Expand widget** in a card header to work in the whole app window. **Full screen** uses the display. **Back to dashboard** or **Esc** returns to the same card. Use **Source data** to check the figures and **Refresh** to reread the configured source.
- **Designer** saves your local Claude Code or Codex choice for future refinements. The data source, scope and refresh schedule are separate settings. Written briefs use the saved provider and model when refreshed. With **Use my settings**, briefs follow the app’s quick-model setting. Sharing exports the layout. The recipient supplies their own projects, connection and model.
- Use **Refine this widget** to request changes, such as “Show that as a table.” Choose **Add to Overview** or **Add to Home** when the preview is ready. Later, choose **Edit** on the saved card to revise it in place.

Nethos saves the definition, project scope and refresh preference locally. Reopening the app
restores the card. A saved local chart can update when its source changes, on a schedule, or on demand. It uses the same design and colors each time. Data widgets recalculate locally on refresh. Briefs also keep their latest saved
text. Project Overview widgets stay with their project. The application data folder holds saved widget definitions and last brief or connector results in `widgets.json`. Pending design jobs live in `widget-drafts.json`. A portable widget configuration includes the reusable definition. Each laptop keeps its own model choice, project mapping and refresh schedule.

### Work with a saved widget

Choose **Edit → Widget settings → Refresh** to set the interval. Scheduled reads run while Nethos is open. For supported local data, choose **When source data changes**. A file snapshot updates only when you import new rows.

To build a graph with its own interface, try **Ask for a widget → Browse templates → Monthly commit explorer**. Select a month on the chart or filter the rows to narrow the graph and its breakdown together. A custom layout can combine Vega-Lite layers, linked selections, tooltips and local controls with HTML details, meters and tables. Nethos supplies the rows from the configured source. The preview runs on this Mac, and the same saved definition renders new data after refresh.

**Edit → Manage widget → Remove from dashboard** pauses refresh and moves the widget to **Ask for a widget → Removed widgets** on that dashboard. **Restore** brings back its design, settings and cached brief or connector result. On Home it also restores the saved card size and position when space permits. To erase the local definition and cached result, choose **Delete… → Delete permanently** in Removed widgets. Source tickets, Git history and copies you exported are independent of the widget.

### Chat with an expanded widget

On **Home** or a project’s **Overview**, open a saved card with **Expand widget → Chat**. You can close the panel to give the view more room. Opening the panel makes no model request. For an interactive canvas, **Audit this chart** drafts a first question about totals and missing coverage. Check the outgoing rows before sending. Selecting a bar on the chart does not restrict the rows included in chat.

![Harbor branch chart alongside an answer citing mobile and api](handbook/harbor-widget-chat.png)

1. **Ask** a question. In this fictional Harbor example, try “Which branch is furthest ahead? Compare it with the next one.” Expand the citation count and check mobile (14) against api (12). A valid row reference can still support a mistaken conclusion. Commit counts alone cannot tell you which change is ready.
2. Choose **Edit view** and try “Keep the data. Build a searchable directory with expandable details and a live total of commits ahead.” Select **Preview**. Search for mobile and check that the total falls from 51 to 14. Ask for another change to refine the pending view. While a preview is visible, questions refer to it.
3. Use **Compare saved** and **Show preview**. Choose **Apply** to replace the saved view, or **Discard**. If the data changed, reload and review it again. **Versions → Preview undo → Apply** brings back the previous design with current data. Use the regular **Edit** button for project scope, tool connections and refresh settings.

**Check what goes to the model.** Open the provider row above the message box. Select a provider and model or use Settings, then choose **Inspect outgoing context**. The request includes your message, widget definition fields and column names. Ask includes source rows and the source note by default. Visual selections do not narrow those rows. Use the chat filter to narrow them or turn them off. If the panel shows partial data, narrow the request before drawing conclusions. Edit view includes the layout and defaults to omitting rows. Both modes can include up to six recent turns with that provider and model, which may quote earlier data. Row and history opt-outs on completed turns carry over. After a filtered request, reopening starts with row sharing off for that mode. Check the options before sending. A locally installed CLI can send data to its provider.

**What survives a restart?** The Mac stores up to 20 completed turns with cited excerpts, a pending preview definition and up to 10 earlier designs per widget. Reopening a preview recalculates it. Unsent text, running requests, search terms and open disclosures are temporary. **Clear chat** under the provider row clears the conversation. Remove and restore retain it. Permanent deletion removes the local widget and its history. Changing project scope or the connected source can reset history. Shared configurations omit the chat and versions. Review any text in the design itself before sharing.

The model can compose interactive plots, HTML and CSS around a widget’s available data. Nethos supplies search, sorting, summaries and local controls. A generated view cannot run its own scripts, call a tool or gain access to another project. To add a new source, use the widget builder and review its permissions.

### Share a widget with a teammate

If the card offers **Copy image**, choose it and paste the picture into Slack or email. Some custom HTML layouts and canvases omit this control. The PNG includes the title and capture time in the current theme. Use **Save PNG** if clipboard access is unavailable. Copying the dependency overview includes the entire map at a readable scale. Opening a feature first gives you a snapshot of its direct dependencies instead.

To share a reusable widget that updates on a teammate’s laptop, send its configuration. [Try a branch directory and review what the exported file contains](../../docs/sharing-widgets.md).

1. On a saved card, choose **Edit → Manage widget → Share saved widget**. Review the title, any brief prompt and the configuration. Choose **Download JSON** or **Copy configuration**. You can attach the file in Slack or paste its contents into a message.
2. On the receiving laptop, open the destination project’s **Overview → Ask for a widget → Import widget**. Home offers the same import for portfolio charts. Choose the file or paste the configuration. Map any project-specific filters to local values.
3. Choose **Preview widget**, then **Add to Overview** or **Add to Home**. The chart uses the recipient’s current work. A brief uses their configured provider and quick model when they choose **Preview with my model**. A connected-task widget asks them to select their own tool or snapshot, set its project and filters, and verify the open and finished values.

The export omits source rows, saved answers, chat history, earlier versions, provider accounts and connection credentials. Review the title, brief prompt, layout text, labels and field names for private wording before sending. The recipient owns their saved copy and its refresh schedule. Later edits on one laptop apply only there. [Tickets by status](../../docs/examples/tickets-by-status.nethos-widget.json) · [Waiting vs running agents](../../docs/examples/waiting-vs-running.nethos-widget.json).

## Projects

A project is what the sidebar lists and every tab is scoped to. By default each git repository
is one, with its worktrees and clones. **+ New** names a project of your own and maps folders to
it: every Claude, Codex and Cursor thread whose folder is inside one belongs to it, whatever each
tool calls its project. The picker lists the folders the tools work in, busiest first, with each
tool's thread count and the name Codex gives the folder; *Add another folder* takes any path.
Under **Project actions** (…), **Map folders** creates a project from a repository. **Edit project** renames,
remaps or removes one. *N threads in no project · Map them* opens the same picker.

- A folder is in one project only; picking it in another moves it.
- With a repository among its folders, the project is that repository's (the first one you
  picked): branches, plan, health and the coordinator's records come from it and keep their id,
  so mapping or renaming loses nothing. Threads from the other folders show alongside.
- With no repository it is just threads, grouped by folder; Health and the branch filters hide.
- Projects live in `myProjects` in `data/settings.json`. Removing one changes nothing in the tools.

## Open work only

Open **Branches** to compare local work with the selected target. The default list focuses on active work. Choose **In** followed by the target name for branches whose committed tips are already in that target. **Hidden or unavailable** lists branches hidden here and local branches the scan could not find.

| Evidence | How to read it |
|---|---|
| **All commits in** or **Merged into** | Git can reach the branch tip through the local target’s history. This includes commits brought in through another integration branch. Check for later reverts, local edits and ongoing work. |
| **Files match** or **patches match** | The content matches despite different commit IDs. This can follow a squash, rebase or cherry-pick. Compare the changes before merging again. |
| **No separate commits** | The tip is already on the target line. The branch may never have had work of its own. |
| **Comparison unavailable** | Check the local branch and target. Choose **Rescan** before drawing a conclusion. |

**Idle candidates** still need evidence. Open the branch to check its working tree, tests and conflicts. The default thresholds are two idle hours for candidates and five inactive days for stalled branches.

**Hide** on a branch pauses tracking until new activity. Use **Hidden or unavailable → Restore** to bring it back sooner. Stopping a thread has its own [tracking controls](#project-threads). Both choices leave the checkout intact.

## Clean up

Agents leave checkouts behind: a busy repository collects hundreds. **Branches → Clean up** checks every
checkout of the project (not only the ones on screen) and sorts out three kinds. Nethos never
removes anything; each row has the command to copy and run yourself.

| List | What qualifies | What you get |
|---|---|---|
| Safe to remove | Clean (nothing staged, modified or untracked), everything on it is already on base (counted as for *Merged*, so rebased and cherry-picked copies count), and nothing moved in it for a day. A checkout with no branch qualifies only when it holds no commits of its own, since removing it would lose them. | `git -C <repo> worktree remove <path>`, one per row or *Copy all*, filtered by who made the checkout (Claude, Codex, Cursor, by hand, agent scratch). The branch stays, and git refuses if files changed since the check. |
| Uncommitted work nobody is on | Uncommitted files, no thread there, and no change for 3 days. | The file counts and names, with *Cursor / Terminal / Finder*. No command: commit or discard is your call. |
| Missing checkouts | The folder is gone but git still lists it, which blocks checking its branch out elsewhere. | `git -C <repo> worktree prune`. |

"Moved" means the checkout's own HEAD log (every commit, checkout, reset or rebase in it), the times
of its uncommitted files, and any thread in it, including the thread whose scratchpad holds an agent's
scratch checkout. A checkout made today from an old commit therefore counts as new. The check runs
git in every checkout, so the first look takes a few seconds per hundred; it is reused for two
minutes, and *Recheck* runs it again.

<a id="project-chats"></a>

## Project threads

If scanning is off or unavailable, choose **Review sources** to open **Settings → Scanning**. Check which readers are enabled and the last scan result. After saving, let the scan finish before judging what needs attention.

Open **Threads** to see work grouped by conversation. Start under **Needs you**. Expand a parent to inspect its children. From a child, **Show thread details → Parent thread** returns to the broader discussion. A recorded link identifies the parent. Claude side chats appear beneath their parent when that link is available. Similar titles alone cannot establish the relationship.

<details>
<summary>How Nethos reads thread status</summary>

After each refresh, Nethos checks the latest recorded turn and the tool’s activity.

| Phase | What it means |
| --- | --- |
| Working | The tool reports work in progress or the turn is running. |
| Asked | The latest turn ended with a question or a request for a decision. |
| Approval | The open session needs permission or plan approval in the original tool. |
| Finished | The turn ended without a question. This alone does not verify the work. |
| Stopped | The turn ended early. |
| Quiet | No recent activity within the workstream window, three days by default. |

</details>

**Prioritize a question.** Inspect **Context** before confirming a dependency. **More actions → Review next** pins the question. **Unpin** restores its normal order. To defer this prompt, choose **More actions → Set aside**. Loops skip it, but later questions can still appear. Choose **Threads → Set aside → Restore** to bring it back. Check **Delivery history** separately for earlier messages.

**Draft a reply** uses project rules, design documents and earlier decisions. Check the sources and the recipient. If you see **Your call**, read the original question before deciding. Handle permission prompts in the original tool.

**Find a quiet thread.** Search by title, tool, branch or recorded client. Search covers the current scan and kept threads. In a main thread, choose **More actions → Keep in** followed by the project name. Use **Use automatic tracking** to let it age out again.

**Stop tracking a conversation.** Choose **More actions → Stop tracking**. The thread stays in its original tool and queued messages may still arrive. Choose **Undo** or open **Stopped tracking → Restore** to bring it back. To compare inactive conversations, use **Coordinate → Inspect threads**.

Threads can display the same charts, cards, diagrams and tables described under [Asking](#asking) when the recorded reply includes their source.

Choose **View image** to preview a linked PNG, JPEG, GIF or WebP inside the project (up to 6 MB). Web images open on request. A diagram’s source stays available, including when a diagram uses unsupported syntax or a transcript is incomplete. Use **Open in Claude** or **Open in Codex** for provider-specific interactive output and native approvals.

## Coordinate

Use [Threads](#project-threads) to answer an individual question. Use Coordinate to manage how several threads work together.

### Project loops

**Check an existing loop.** Select a run to see the goal, recipients and **Activity**. Choose **Needs you** to see open decisions. Open a question to check its context and evidence. Choose **Back to activity** to return to the list. **Draft ready** lets you **Copy reply** for review. **Reply confirmed** means the message appeared in the thread. **Earlier loops** holds older runs. **Pause loop** stops new replies. An agent can still pick up a message already sent.

**Set one up.** Choose **New loop** for this project, **Loop off** from a tracked main thread, or **Home → Loops** for several projects. Set a goal and deadline. Select **Choose threads**, **Choose branches** or **Whole project**. **Review loop** shows the exact recipients. A branch or project selection takes a snapshot of current main threads. Later conversations stay out.

| Mode | What happens |
| --- | --- |
| Monitor | Records questions locally. |
| Collect answers | The reviewer prepares drafts in Activity. You decide what to send. |
| Auto-answer | The reviewer checks a routine decision against your goal and rules. A match can send your written reply after any required test. A question already waiting at the end of a turn can qualify. |

**What can resume automatically?** The agent must have finished its turn and left a clear question in the conversation. Use the original tool for live input menus and permission prompts. A queued reply can still be waiting for pickup.

**Let a familiar answer through.** Enable **Coordinate → Rules → Reply settings → Send replies from Nethos**. This applies across projects. Choose **Auto-answer → Add rule**. Give an example question and the reply to send. Under **Rule matching**, choose **By meaning** for paraphrases or **Exact words only** for fixed wording. The default 90% confidence for written rules is a model estimate and can be wrong.

**Let the goal guide a new decision.** Under **By meaning**, enable **Allow replies based on the goal** if you want the reviewer to choose a routine local step when no rule applies. Suppose your goal requires audit evidence for every retry. The reviewer can choose a local report with each result even if the agent recommends a summary.

Open **How replies work → See an example decision** to preview the choice. For a list of options, the reviewer must pick the same answer twice. The second review cannot see the first pick. For a free-form reply, the second review checks the proposed text. Each review must reach at least 90% confidence, independent of your rule setting. Exact matching or a required Docker test disables this option. Conflicting rules, permission prompts, destructive changes and unclear choices stay with you.

**Review loop** shows who can receive replies. Keep Nethos open and the Mac awake with its lid raised. Quitting pauses the run. Each run allows up to 12 reviews and six reply attempts. [See a worked example and delivery limits](../../docs/loop-runs.md).

**Review a decision.** Open a question in **Activity** to see the options, the reply and why the reviewer chose it or stopped. Choose **Open thread** to follow the result.

**Save an answer for another night.** Choose **Add rule** or **Refine rule**. Check the proposed question and reply before saving. Choose **Dismiss suggestion** to skip it. Saving or dismissing changes no active loop. In a new loop for the same project, choose **Saved rules → Use rule** to include it.

### Workflow preview

Expand **Project loops → Workflow preview** to check dependencies and conflicts without sending replies. Try the sample under **Examples and tools**. For your own project, choose **Set up with me** or **Set up workflow manually**. Add a goal and a repeatable check. Under **Show threads**, verify the conversations and their branches. **Save without starting** keeps a draft. **Start preview** observes the selected sessions.

In **Project loops → Workflow preview → Set up workflow manually**, choose **Decision reviewer** to let Claude Code or Codex review a waiting question or conflicting branches against your goal. The review card names the branch revisions, quotes its evidence and gives you the answer, question or check to consider next. **Pin your answer** carries your decision into the next review. [Decision review walkthrough and design](../../docs/workflow-decision-review.md)

**Map** shows the goal, references and participants. **List** puts current questions and approvals first. If a thread moves, choose **Review scope change**. Compare the saved and observed locations, then **Use observed scope** and save. Review affected goals and rules.

For a timed Mac preview, choose **Keep this Mac awake during preview** and leave the lid raised. **Keeping Mac awake** confirms the request. The display can sleep. Quitting releases the request. Reopening restores eligible previews.

### Other views

- **Workstreams** groups branches and threads by feature. **Feature dependencies** shows which features rely on each other. Use **Mark reviewed** to check what changes before your next visit.
- **History → Replies to questions** shows answers sent through Nethos. Open the conversation, then use **Share with project…** to review the wording and audience.
- **Rules** opens on saved guidance. Choose **Add new rule**, fill in **When** and **Then**, and choose **Save rule**. Choose **Use template** to start a draft or **Edit rules** to revise existing guidance. These rules guide drafts. To send automatic replies, review and start a separate loop in **Project loops**.
- **Inspect threads** filters by inactivity within the scan window. Check a conversation before acting. **Stop tracking → Confirm stop** hides it in Nethos even if activity resumes. Choose **Undo** or **Threads → Stopped tracking → Restore**. For a temporary hide, expand a landed row and choose **Hide until active**. The original chat and branch stay intact.

## Project inbox

**Direct Slack** uses one saved token across projects. In **Manage sources → Edit**, choose **Replace Slack token**, enter the new value and choose **Check and replace**. Nethos checks it before replacing the saved token. **Source details → Remove Slack token** stops direct reads across projects after confirmation. A connection through Codex or Claude uses its own sign-in.

In an empty **Inbox**, select **Choose channels**, **Gmail or Outlook** or **Jira or Linear**. If a project already has a source, open **Manage sources** first. Choose **Add source** for another project view. **Back to Inbox** returns to your conversation. A shared inbox can be connected and have zero matches. Check **Project matching rules** for names, ticket keys and keywords. Check **Read through**. For Slack through Codex, use **Find channels** with or without `#` or paste a channel ID. For Gmail through Codex, try a subject, recipient alias or body phrase. **Preview read** shows coverage and examples. **Save source** keeps the view.

The first Slack view becomes **Primary**. **Channel** reuses it for a new view. Use **Manage sources → Source details → Make primary** to switch. Select a message to open the reader. Use **Back** on a small screen. **Track** keeps it in **Tracking** while the message is in the saved results. Gmail and Slack detail reads depend on the verified tools. **Read conversation** can include other mail in the same thread. Open the original when only an excerpt is available.

**Summarize** sends up to 20 visible excerpts to the displayed provider. **Draft reply** uses the selected excerpt. Include the displayed text or the shared brief only when appropriate. **Auto drafts off** opens the email and draft preferences. Automatic suggestions use quota on opening a message. Review and **Copy draft** before leaving the Inbox. Nethos has no send action here.

Select a source to refresh it. Under **Manage sources**, choose **Edit** to change it or **Source details → Pin to Overview** to keep it visible. **Unpin** keeps the source. **Done** hides an item until newer activity is seen. **Mute** hides future updates too. Under **Done and muted**, use **Restore**. Shared sources use **Project matching rules**. **Home → Customize → Explore sample workspace** walks through a handoff, Plan
mappings and Ask with fictional projects and simulated replies.

## Planning

Start with the source your team already maintains. Follow a Jira sprint, a Linear cycle or a committed checklist. Plan uses the selected work to group related branches and estimate delivery when the history supports it.

### Where features come from

| Tracker | Setup | Area | Feature | Ticket | Done on |
|---|---|---|---|---|---|
| **Task lists in the repo** | none; one click | the file's folder | a plan file (`PLAN.md`, `docs/specs/search.md`), or each `##` section | a checkbox | the commit that ticked it |
| **GitHub Issues** | saved connection with issue access | the repository | repository or label, plus milestones or parent issues on Direct | an issue | recorded closure date |
| **GitLab Issues** | saved connection with issue access | the repository | repository | an issue | recorded closure date |
| **Linear** | API key | initiative memberships, team, or none | a project | an issue at the configured counting level | its completed date |
| **Jira** | Codex for active sprints or Jira API for advanced tracking | Jira project, with more grouping options via API | epic or Other work, with custom types via API | story, task or bug, with lowest work items available via API | its resolution/category-change date |
| **Docs in the repo** | none (on by default) | the folder under `docs/` | a ledger file (`BILLING_V1_JIRA_BREAKDOWN.md`) | a table row or `###` heading | the ledger's commit column, else the last commit naming it |

In an empty plan, choose **Plan by feature → Choose a tracker**. If Nethos finds checklists,
you can also choose **Use repository checklists**. Use **Plan → Trackers** to add more sources
and check the last complete read. Preview the selected projects and teams before applying the scope.

The first tab is **Sprint** when you track Jira sprints and **Features** otherwise. In **Sprint**,
look below the issues for the feature list. Expand **Planning lanes and dependencies** if shown.

### Track just the work you need

Open **Plan → Trackers** and choose **Add source**. Use **Edit scope** to change a saved selection.

#### Follow your Jira sprint

1. Choose **Jira → Find projects in Codex** to use the Atlassian connector signed in through Codex. This gives Plan read-only access to one Jira Cloud project without entering a token in Nethos.
2. Check the site and project. Nethos can suggest the only visible project or a unique match for the local project’s name. Select a team board under **Follow active sprints from** if needed.
3. Review the sprint and issue count. Choose **Follow active sprints** once. Plan follows the next sprint automatically.

In **Plan → Sprint**, choose **To do**, **In progress** or **Done**. Choose **Filters** to search or narrow the list by dependency, flag, issue type, assignee or custom workflow status when available. The progress line keeps the totals for the selected sprint. Active sprint work goes into **Now** unless you set a lane yourself. Jira’s **To Do** status stays intact.

Open an issue to read its description and up to five recent comments when Jira provides them. Follow a blocker and choose **Back** to return to your filtered list. Look for linked branches that mention the issue key. Check **Filters → Dependencies & flags → Blocking others** to see which work can unblock another issue in the sprint. In an epic, select a ticket title for the same description and comments.

While the sprint view is visible, Nethos usually checks Jira every five to six minutes. Choose **Refresh** to check sooner. Between sprints, the view stays empty. Backlog issues and repository documents stay out of sprint totals. If Jira cannot verify the scope, check the warning and last complete read.

If several sprints are active, use the sprint selector to inspect one. Filtering by status, assignee or dependency keeps that sprint’s totals intact. The default scope covers the project’s active sprints across boards. Selecting a board counts the project’s issues in that board’s active sprints. Jira’s custom board filters can show a different list. **Inbox** follows recent activity separately. Claude can summarize Jira activity there.

#### Update Jira from a thread

1. In **Plan → Trackers**, edit the direct Jira API connection. Under **Ticket actions** choose **Create and update tickets**. Preview the scope and apply it. The Codex sprint connection stays read-only. Local ticket documents stay local.
2. Open a tracked conversation on a feature branch. Choose **… → Jira updates**. For `feature/PAY-42-retry`, check that PAY-42, the site and the issue title match your work. If there’s no unique key, choose an issue in the current scope. Open the key to check it in Jira.
3. Choose **Post comment** for the exact preview. For future updates, turn on **Automatic comments** for this thread. Enabling it skips milestones already visible. It posts once per new milestone type for that branch and issue while Nethos is running. Additional commits and pipeline reruns stay quiet. Turn it off here at any time.

For example, Nethos can report a GitLab merge request and its passing pipeline when a recent merge-order check matches the branch tip. A recorded merge-order review is distinct from a teammate’s approval. A local commit alone establishes neither test results nor a remote push. Comments contain the verified events and short commit IDs. Thread text and code stay out of the comment.

**Finish the issue.** Choose **Stop tracking**. Leave the box clear to stop locally and pause automatic comments. To finish in Jira too, check **Move PAY-42 to Done** and confirm the named action. This does not merge code. Nethos verifies the new Jira status before stopping tracking. Restoring tracking does not undo a Jira transition. If you chose a key by hand, you can also start from **Jira updates → Finish in Jira**.

A changed branch or account requires a fresh check. Finish active work and review uncommitted changes first. If the workflow has several possible destinations or requires a form, finish in Jira. If Nethos cannot confirm a write, check the issue in Jira before doing anything else. After checking, choose **I checked Jira · Skip this update** to allow future milestones. This leaves the disputed update unconfirmed and prevents a repeat.

#### Advanced filters and other sources

- **Jira** · Choose **Use Jira API** for multiple projects, pinned sprints, release filters, custom grouping or ticket creation. Enter project keys or choose **Find Jira projects**. New setups have **Follow active sprints on refresh** selected. Saved filters stay as configured. Use **Browse epics, sprints & issues** to narrow the scope. Leave the epic filter empty to include standalone bugs and tasks.
- **Linear** · Choose **Track in Plan → Find projects and teams**, select projects or teams, then **Browse cycles & issues**.
  Follow current cycles or pick a cycle that has visible project issues. Issues without a Linear project
  are outside this tracker. An empty current cycle can legitimately return zero.
- **Docs in the repo** · Choose **Browse Markdown files** and pick a committed plan on the base branch.
  Use a table with ID, Title, Story points and Status, or a heading like `## Jira 1 — Add route`
  followed by `Story points: 3` and `Status: In progress` on separate lines. Add a Markdown link to your design file
  using a relative path such as `specs/route.md`. Explicit file choices take priority over automatic discovery.
  Commit changes to the tracked base before refreshing.

New Jira and Linear API connections start in **Track only**. Choose **Track and create tickets** to enable creation if your account can write.

In longer lists, search by name or ID, then use **View selected** to review the full selection.
Use **Only these issues** to keep a shortlist or **All except these issues** to hide exceptions.
Filters combine, so an issue outside the selected sprint stays out even when picked by key.
**Preview scope** shows totals, examples and any gaps. Check a familiar issue and its points.
Use **Apply to project** to save. Check the scope in **Overview** and **Plan**.

Choose **Refresh trackers** after changing a status or estimate in the source. To stop following
one ticket, edit the selection and preview again. **Turn off** stops tracking that source while
retaining setup. Neither action deletes issues, edits the plan file or removes stored credentials.

**Task lists in the repo** (off until you turn it on). The lightest way in, and the format agents
already write plans in. Files matching the pattern (default: `PLAN*.md`, `TODO*.md`, `TASKS*.md`,
`ROADMAP*.md`, and anything under `plans/`, `specs/`, `roadmap/` or `tasks/`) with at least three
checkboxes become features: `- [ ]` to do, `- [x]` done, `- [/]` in progress, `- [-]` or
`~~struck~~` dropped, and "blocked" in the text marks it blocked. Headings become phases; set *One
feature per* to `heading` to make each `##` section its own feature (a ROADMAP.md that lists many).
Story points are optional, as `(3 SP)` after the task. A box ticked on an open branch counts as done
"on <branch>" before it lands, like ledgers. Files holding ticket tables are left to the ledger
tracker, so the two can be on together.

**GitLab and GitHub Issues** are off until you enable them. Open **Connected tools → Repositories → Manage → Track issues in Plan**, or choose **Plan → Trackers → Add source**. Check the repository and source, use **Preview scope** and choose **Apply to project**. CI access alone cannot verify issue access.

- **GitLab** groups issues under the repository. Direct and Codex read up to 1,000 issues. A Claude read covers up to 100.
- **GitHub** through Claude or Codex reads up to 100 issues by request. It groups by repository or by a label prefix such as `label:epic/`. Direct also supports `milestones` and `parents`. Use **Connection details** for a separate Issues token or GitHub Enterprise API address.
- **Read again** requests a fresh list through the saved connection. Claude reads use a model turn. Incomplete lists stay marked. A closed issue with no closing date cannot establish delivery pace.

**Linear** (off until you set it up). Paste a personal API key (Settings → Security & access).
Every matching Linear project becomes one feature. Narrow by team keys, project IDs/names or
initiative IDs/names. Team filters apply to issues too, including projects shared by several teams.
Group by initiative memberships or team; several memberships do not multiply project scope. Issue
states map by type (started, completed, canceled; a started state named "…Review" is review),
and "blocked by" relations become dependencies. Estimates keep their team’s scale. Advanced mapping
chooses top-level issues or lowest work items so parents and sub-issues are not added together.

**Docs in the repo** (on by default). Any file matching the ledger pattern (default
`*JIRA_BREAKDOWN*.md`, `*BACKLOG*.md`, `*TICKETS*.md`) is parsed: Markdown tables with ID /
Title / SP / Depends / Status columns, or one heading per ticket with `**Story Points**:` and
`**Status:**` lines. Its *Resume Pointer*, *Recommended order* and `**Branch:**` lines are
picked up too, and design docs in the same folder (`*DESIGN*`, `*SPEC*`, `*PLAN*`…) are linked
from the feature. Each ledger is read from base and from every open branch; the most advanced
status wins and shows "on <branch>" until it lands.

**Jira API setup.** Enter the site address, project keys and, for Jira Cloud, your account email.
Then paste an API token (Atlassian account → Security → API tokens),
which is kept in the Keychain. Choose *API token with scopes* to verify the site and use
Atlassian's API gateway. Classic tokens use the direct site. Jira Data Center takes a personal
access token and no email. *Preview scope* signs in and checks each project.
Statuses map by status category (*Won't Do* and similar resolutions count as dropped), story
points come from the site's story-points field, the done date from the resolution date, and
*blocks* / *depends on* links become dependencies. Several Jira project keys can feed one local
project. Use fix versions to scope each mapped Jira project to its releases. Feature types and
grouping are configurable: native hierarchy, legacy Epic Link/Parent Link, parent initiative,
project, or a custom grouping field. Other work includes unparented
standard items by default. Advanced mapping controls counting level, estimate fields per project,
and an optional capacity field for separate teams. An optional JQL fragment narrows features and Other work. Incomplete traversal,
pagination or history remains visible and withholds dates. `JIRA_API_TOKEN` in the environment also works.

For a setup walkthrough with a tested release, before-and-after estimates and screenshots of the
Plan and epic views, see [Track a Jira epic from scope to delivery](../../docs/jira-epic-tracking.md).

**Create and trace tickets.** With **Track and create tickets** or Jira’s **Create and update tickets** enabled, open *Create ticket*
in Plan or a feature drawer to review the
destination project, type or team, optional parent, and Jira fix version or Linear project
milestone. The drawer keeps the tracker link, read-back status and verification time under
*Ticket activity*. New tickets need to match your filters before they count. Assign the sprint
or cycle at the source, or add the new key to your shortlist and refresh.
A request with unknown acceptance stays in activity for review. The feature
timeline shows tracker start/completion and observed git landings separately from its target date.
After you set up an API connection for ticket actions, *Vendor MCP
access* connects to the official Jira Cloud or Linear server for supported ticket creation and
status checks. You can reuse a suitable scoped Jira Cloud token or Linear API key. Nethos
uses the Tracker API to verify all submitted fields on the resulting issue.

**Features.** One per ledger, Linear project, Jira feature work item or Other work bucket, plus any you add. Each sits in a lane (Now / Next / Later /
Parked / Done) that you set, in an order you set with ↑/↓. **Areas** rolls progress up by area.
Branches attach to features by the ledger's branch line, ticket or epic keys in the branch name
(`feature/AE-12-login` → AE-12), the feature key, or ticket IDs in the branch's session titles;
*Add to feature…* fixes the rest by hand. A Jira feature is in flight when one of its issues is
In Progress or In Review; a docs feature when its tickets were committed to recently.

**Feature dependencies.** In **Plan**, open **Features** or **Sprint**. Expand **Planning lanes and dependencies** if shown. Choose **Dependency graph** for Now and Next, or **Coordinate → Workstreams → Feature dependencies** for features around current threads. Select a card to see its direct prerequisites on the left and the features that require it on the right. Select a neighbor to follow the chain. **All features** or Escape returns to your place on the overview. **Ticket dependencies** expands the open tickets inside a feature. The +, − and Fit controls resize the overview.

An arrow runs from a prerequisite to the work that depends on it. Select the feature to read the ticket keys, tracker link, plan entry or stacked branches behind that arrow. The stage is its position among the visible links. Features or tickets that depend on one another through a chain appear together in a **Circular dependency** group. The link count opens the underlying relationships and their evidence. **After loop** identifies downstream work whose order depends on that group. A missing blocker is named in the focused view. Work in the first column can still have dependencies outside the graph.

Jira uses directed issue links. If story PAY-12 is blocked by API-4 in another epic, Nethos draws an arrow from the API epic to the payments epic while the work is open. Teams with custom link names can set **Custom blocker link types** under the Jira tracker's advanced settings. An entry such as `10040=inward` identifies which side points to the prerequisite. Linear uses its blocking issue relations and groups the issues by their Linear projects. Epic membership, initiatives, and related issues alone do not establish an order. [Jira link directions](https://support.atlassian.com/jira-cloud-administration/docs/configure-issue-linking/) · [Linear issue relations](https://linear.app/docs/issue-property)

**Local candidates.** Expand this section in **Plan → Merge order** for a proposed branch sequence. Dependencies come first: stacked
branches, feature dependencies, and tickets that need a ticket only another branch has done. Then
what merges cleanly into base, your feature order, fewest real conflicts with the other ready
branches, and longest waiting. Conflicts are found by merging in memory with `git merge-tree`
(git 2.38+), against base and between ready branches that share files. The objects it writes go
to a scratch folder, so the repository is never changed. Below the list, **Local trial commands**
merges base plus each ready branch in that order and gives you the commands to build it in a new
checkout. Each row also shows the pipeline on the branch's tip commit, with failures split into
*same as base* and *new on this branch*. See [docs/merge-and-ci.md](../../docs/merge-and-ci.md).

**Landing plan.** Open **Plan → Merge order** or **Coordinate → Workstreams → Review merge order**. The editor opens on first use. Return with **Set up plan** or **Edit plan**. Add local branches, or check the selected GitLab repository and source in **Compare using** and choose **Find open MRs** and add the matching branches. Put prerequisites first, then choose **Save and check**. The numbered plan shows the next decision. Use the info button beside the project tabs for a short walkthrough. The active base must match the saved plan. A change pauses the plan until you restore the original base or confirm the new one in **Edit plan**.

**Ask about this plan** opens an editable question with an inspectable snapshot. Review the selected model before sending. If the snapshot has expired, return to Merge order and choose **Check now**. Draft questions and plan edits stay in the current window while you change tabs. [See the Ask example](handbook/harbor-plan-ask.png).

Expand **Details** to compare revisions and pipeline results. **Review** opens a conflicting pair. **Preview this order** lets you check a suggested change before saving. **Wait for base CI after each merge** holds the next step for a successful push pipeline on the exact merged commit. Turn it off for projects without these pipelines. GitLab access is read-only. Optional five-minute checks work with Direct or Codex while Nethos is open. Claude checks run on request and may use multiple turns. Changing source pauses the saved plan until you confirm it in **Edit plan**. Sharing a step at the agent’s next check-in is optional. [Release walkthrough and limits](../../docs/merge-and-ci.md#track-a-release-across-agents-and-branches)

**Target dates and health.** Set a target date on a feature in its drawer; it is kept in your plan
file, not the ledger. Nethos replays the feature's own recent days 2,000 times and gives the share
of runs that finish by the date: **On track** at 85% or better, **At risk** at 50% or better, **Off
track** below that or once the date has passed with tickets left. A feature with no pace of its own yet
says so rather than guessing. Health shows on the feature row, the Now chips on Overview, and the
drawer, with the reason in words. A Now feature with nothing done and no branch is marked *not started*.

**Progress over time.** In **Plan → Forecast**, the **Progress** chart compares completed tickets with tickets in scope, day by day,
for Now + Next or for every feature. Nethos rebuilds past totals from ticket completion dates.
It records scope once a day in `data/history/<project>.json` and keeps 400 days. The dashed line
starts on the first recorded day and rises when more tickets enter scope.

**Velocity and forecast.** Counts and completion history use the same unique tickets in the
selected scope. Now+Next and a selected-feature what-if use that scope’s capacity, rather than
borrowing unrelated teams’ output. Separate capacity groups replay the same sampled calendar days;
the range finishes when every group finishes. Parents, repeated initiative memberships and confirmed
ledger mirrors do not multiply work. Missing estimates remain unknown; zero is valid, and incompatible
team scales are never summed or converted into hours.

The model replays up to 28 complete recent days, 2,000 times, once every unfinished capacity group
has at least three dated completions across three full days. The reported dates mean 50% or 85%
of those replays finished by then; they are conditional scenarios, not calibrated delivery promises.
Incomplete/stale scope, missing dates, conflicting status, fully blocked capacity or an unfinished
external dependency withhold a date and explain why. Reopened/canceled work is not historical output,
and simulations that exceed the horizon stay unknown. Holidays, new scope and future staffing changes
are not modeled. See [forecast scope and grouping](../../docs/forecast-scope-and-grouping.md) for setup,
examples and verification limits. Commits are attributed to a tool by their `Co-Authored-By` trailer.

**Ticket status** is read from the ledger's Status column: `NOT DONE …` is not done (blocked when
it says blocked or waits), and a status that starts with `SUPERSEDED`/`DROPPED` is dropped even if
it mentions the replacement closing. A ledger with one heading per ticket is read in this order,
most explicit first:
1. the end of the heading (`### AB-12: Title ✅ DONE`, `(shipped)`);
2. a status line under it (`**Status:** DONE`, `**Implementation Status**: [x] Done at commit …`,
   `**Delivery Status**: In progress …`), or a note that names its ticket wherever it sits
   (`> **AB-12 status (branch x)**: DONE @ abc`);
3. a status line for the whole `##` phase the ticket is in;
4. its checkboxes: all ticked is done, some ticked is in progress.

Lines inside code blocks are skipped. A heading counts as a ticket only when it starts with the ID,
not when it just mentions one (`### Coordination with AB-12`). Tables with a Finding or Severity column are **follow-ups**
(review findings, deferrals): counted by severity in the drawer, and kept out of the ticket counts
and the forecast.

## Base health

In **Health → Branch risks**, choose **All risks → Merge conflicts** to see pairs that Git confirmed conflict. **Branch overlap** also includes shared files that may merge cleanly. Each comparison names both branches. Select a branch name to open its details. Choose the chevron or file count to expand the paths. Expanding another row closes the first. Choose **Review** to compare the commits, then **Back** to return to the list. A Git merge check examines the committed tips. Shared paths can also come from local edits or an agent's stated intent.

Confirm the branch beside the project name. In **Health**, expand a repository to see its full address and sources. **Connected tools → Repositories → Manage** opens the same source selector. With several repositories from one provider, **Use as default** sets the target for new plans and trackers. Check the host and full path, especially for self-managed GitLab. A port in an SSH URL belongs to SSH.

- **Claude** uses an existing MCP connection. Choose **Sign in** if needed. Each explicit check uses one Claude turn and shares the repository path and branch with Claude.
- **Codex** uses a compatible read-only pipeline tool. A connector can support issues without supporting pipelines.
- **Direct** uses the provider API. For private access choose **Add token** and **Verify and save**. The token is stored in Keychain for the host. GitLab needs read_api and GitHub needs Actions read access.
- **Use local Git only** turns off remote CI, issue and MR checks for this repository. You can change the source later.

Expand **Permissions** under a repository to see what the last check verified. Your account, MCP server, plugin or token can allow metadata reads while restricting pipelines, Actions or job details. Health uses read access only. A failed check stays with the selected source. Check access there before retrying.

Publishing requires Git push access and permission to create a draft with the GitLab or GitHub CLI. That CLI can use a different account. You confirm publishing or closing a draft separately. Nethos never merges the draft.

**Check again** refreshes selected sources. Results from Claude and Codex stay in memory for up to 15 minutes for this branch and revision. Open the run link to inspect a failure. Expand a row for recent runs and a link to requests targeting your branch. The GitLab landing plan and combined CI checks use the saved source. Automatic branch checks use Direct. With Claude or Codex, expand **Check another branch** to check a single branch on demand.

| Check | From |
|---|---|
| Repository rows | GitLab pipelines or GitHub Actions for the selected branch. Only a run matching the local commit contributes to its result. |
| Open branch checks | Direct API checks for branches waiting to merge. Failures also seen on base are identified when job or test details are available. |
| Local copy | Ahead/behind each remote, last fetch, the main checkout's branch and uncommitted files. |
| View history | Target history over ten days, a seven-day summary and local non-merge commits, plus revert messages from the past 14 days when available. |
| Branch risks | The drift rules below, limited to open branches. |

A failing check takes priority over a running check. A missing CI result leaves the local history available. It does not establish that a check passed. Verify the branch and commit before relying on a result.

## Asking

In **Ask**, start with **Which decisions need my input?** or choose **Ideas** to draft a question. Edit the draft before sending.

- **Choose the scope.** In a Git project, open **Whole project** to pick a branch. Search by name in longer lists. You can also open a branch in **Branches** and choose **Ask about branch**. On Home, the project button selects the projects for a Deep question.
- **Choose the model.** Select **Quick** or **Deep**, then open the provider button to see available connections. For Deep, you can choose the model, effort and context window when supported.
- **Send with Enter.** Shift+Enter adds a line. The send button becomes **Stop** while the answer runs.

Ask can combine a system diagram, a table and an interactive chart in one reply. Try **“Show me a random pie chart”** for a labeled example, or **“Chart the observed ticket counts by status and include the figures in a table”** for project data. You can also ask for cards with expandable details. A chart can include a selector or a brush when the model supplies one. **Copy image** captures the chart’s current view.

The shared reply viewer displays Markdown, Mermaid, SVG, inline-data Vega-Lite charts (`vega-lite`) and self-contained HTML/CSS views (`html-preview`). HTML code samples offer **Preview HTML**. Source stays available when a preview cannot render. The isolated views support local controls and disclosures. Scripts, external data and provider-hosted apps require their original environment. Chat visuals show the data in the answer. For a tracker that refreshes, **Pin to Overview** starts a widget preview.

## A thread's context and tools

In a thread, expand **Context and tools** for context window usage, the runner and MCP servers. All of it is read from the tool's own files when the drawer opens. No model is asked and no agent is started.

| | Claude Code | Codex | Cursor |
|---|---|---|---|
| Context in use | Tokens its last request sent (fresh input plus cache) | Its own count for the last request | A percentage only |
| Window size | Known for catalogued models; inferred when the thread already holds more than 200K; otherwise the usual 200K, marked as assumed | Written down by Codex | Not recorded |
| Also shown | Last reply's size, times summarised, where it was started, version | The same, plus the session's running total and its sandbox and approval settings | Its mode |
| MCP servers in the thread | The servers its session was given tools from, how many, how often it called them, and any that need sign-in or cannot connect | The servers it called | Not read |
| Set up in the tool | From the last listing on the Connected tools page | Section names in Codex's config | Keys in Cursor's `mcp.json` |

The section also says whether the thread calls Nethos's own tool server, and what Nethos reads for the project directly (git, trackers, Slack) or through Claude Code. Set-up lists carry names only, never what is configured inside them. Long transcripts are read at their start and end, and the section says how much was read.

## Where the data comes from

| Tool | Read from | Gives |
|---|---|---|
| Claude Code | `~/.claude/projects/*/*.jsonl` (head and tail only), `~/.claude/sessions/<pid>.json` | cwd, git branch per message, custom title, last prompt, model; open/working from the live process |
| Codex | `~/.codex/state_*.sqlite` → `threads`, `projects`; `thread-writer-locks/` | cwd, title, parent thread (subagents/reviews), tokens; open from the lock |
| Cursor | `…/Cursor/User/globalStorage/state.vscdb` → `composerHeaders` only | chat name, workspace, tracked branch, lines changed; transcripts from `~/.cursor/projects/*/agent-transcripts` |
| git | `git worktree list`, `for-each-ref`, `status`, `rev-list`, `name-rev` | branches, checkouts, dirty state, ahead/behind base |

These stores are internal to their tools and can change shape in any release. Each reader
counts what it found against what it could read: when entries are there and none can be read,
or far fewer than a moment ago, the source is marked "The format may have changed" in the
sidebar, in Settings and on Home, instead of quietly showing fewer threads. The readers are
tested on hand-written fixtures (`test/fixtures/sources/`). Settings can also turn on a second
signal for Claude Code: its own documented list of running sessions (`claude agents --json`).

The **notification bell** at the top of the sidebar shows approvals, questions, plans and sign-in requests from threads that need your input. Select an item to open its exact conversation in Nethos. For a thread whose status Nethos cannot determine, open **Health → Reader diagnostics**. Opening a thread also marks its notifications as read. The bell keeps unread items across launches.

Use the sliders in the bell to change delivery. In-app pop-ups fade after five seconds. You can turn them off and continue checking the list manually. On macOS, optional silent system notifications appear while Nethos is in the background. Their previews omit project names, thread titles and messages. macOS permissions and Focus control their delivery.

All SQLite reads go through the system `sqlite3` CLI in read-only mode (no native Node
modules). Cursor's database can exceed 100 GB, so only the small indexed `composerHeaders`
table is queried.

**Branch resolution.** A recent session's branch is the checkout's current `HEAD`; an older
session keeps the branch it recorded. Codex works on detached HEADs, so those appear as
`(detached abc12345)` with the nearest branch from `git name-rev`.

## Drift rules

| Rule | Fires when |
|---|---|
| `shared-branch` | 2+ sessions touched one branch in 24h. *Risk* if they span tools, checkouts, or the base branch. |
| `behind-base` | An active branch is ≥40 commits behind base (configurable). |
| `branch-moved` | A session recorded branch X but its checkout is now on Y. |
| `stale-dirty` | Uncommitted changes with no session for ≥3 days (configurable). |
| `missing-checkout` | A recent session's folder was deleted. |
| `unpushed` | An idle branch has commits with no remote branch, or ahead of upstream. |
| `merged-leftover` | A branch has nothing left to merge and a clean checkout: cleanup candidate. |
| `overlap` | Two branches with work in flight change the same files. *Risk* when merging them conflicts or both are editing the same file now. |

## The agent

The agent gets a **digest** of the project (~5k tokens for a busy repo: base health, velocity,
Now/Next features, merge order, open branches and sessions, signals, saved notes) and digs
deeper only when needed. Closed and merged work is left out. "Show what the agent sees" in the Ask
tab prints the exact digest.

| Provider | Auth | Notes |
|---|---|---|
| Claude Code (subscription) | your Claude sign-in | `claude -p` with read-only tools (Read/Grep/Glob, `git log/show/diff/status`), `--no-session-persistence` so it leaves no transcript. Found on PATH or inside the Claude desktop app. The CLI must be signed in on its own (`claude auth login`, with the full path when it's the Claude app's copy): the Claude app's sign-in only reaches the CLIs the app itself starts. Nethos checks `claude auth status` and marks the provider unavailable, with that command, while it is signed out. |
| Codex (subscription) | your ChatGPT sign-in | `codex exec --sandbox read-only --ephemeral`. |
| Anthropic API (key) | `ANTHROPIC_API_KEY` or Keychain (Settings) | Claude Opus 5.5 at low effort by default, digest in a cached system prefix, three read-only tools (`branch_detail`, `session_excerpt`, `search_sessions`), server-side refusal fallback enabled. |

For weekly balances, observation times and resets, see [Check your subscription allowance](#check-your-subscription-allowance).

**Quick and Deep.** Ask answers two ways. *Quick* runs the small model (Haiku by default) on the
digest alone, at low effort, with no tools, no MCP servers and an empty folder to start in, and
streams as it writes: a few seconds and a fraction of a cent. *Deep* is the agent above, with
read-only tools; it streams too. *Dig deeper* re-asks a quick answer in Deep.

**Home conversation.** Continue below the latest answer with **Ask a follow-up**. Earlier exchanges are collapsed, and the window retains the four most recent exchanges. Triage answers can link directly to a recorded waiting thread with **Open thread**. Asking a follow-up stays in Home. **Actions** holds pin, copy and journal. **Answer details** shows timing and any usage the provider reported.

**Home Deep.** Home’s ask box can read across the eight most recently active visible projects,
or a narrowed selection. Claude Code gets file-reading tools, prepared local git history and bounded
thread excerpts, with no MCP servers or shell tools. API mode has prepared facts/history/excerpts,
without arbitrary code-file access. The conversation survives navigation, and Stop cancels only this
request. Codex across-project Deep is disabled until its CLI can reliably disable configured MCP
servers for a single run; per-project Ask is unchanged.

**Models and effort.** In Deep Ask, Settings → Agent and a thread's reply options, the model
menu shows the provider's name and passes its exact ID. Codex uses the local CLI catalog and
its per-model reasoning levels. When only the Desktop catalog is available, the menu identifies
it. Claude Code groups versioned account offers and exact versions previously seen in local
threads. A past run is evidence of past use. The provider checks current access when you ask.
If local metadata has no exact version, choose **Provider default**. Existing saved aliases keep
working and the exact models remain available to select individually.

Reopening Deep or returning to the window rereads local model metadata. The default follows
the selected provider. A thread reply keeps its own model and effort unless you choose others.
Settings → Agent also sets the Claude model for Quick answers and Inbox checks.

**Context size in Deep Ask.** Choose a model to see its supported sizes. For Codex,
**Context window** sets the token budget for that run. For Claude Code, **Auto-compact
window** sets when Claude summarizes older messages within the model’s native window.
For example, a 1M-capable Claude model can start summarizing around a 400K window.
Nethos remembers your selection for each provider. **Provider default** uses the tool’s
own settings. A model change clears a size the new model cannot use. [Claude Code context
settings](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window) ·
[Codex configuration reference](https://developers.openai.com/codex/config-reference/)

## Memory and the ledger

New installs keep settings, project memory and widgets in `~/Library/Application Support/Nethos/data/`. Both the desktop app and the CLI use the same profile. Set `NETHOS_DATA` to choose a different directory.

### Upgrading from CrossOver

Quit the old app before opening Nethos so only one process writes your project records. An existing Nethos profile takes precedence. Otherwise Nethos uses the recognized profile in `~/CrossOver/data/` or `~/Library/Application Support/CrossOver/data/` in place. The old Keychain service stays attached to the previous profile. Leave an existing `CROSSOVER_DATA` override in place to keep that association. Nethos accepts both environment variable prefixes. New names take priority, and either no-secrets flag can disable access.

Existing widget exports still import. New files use `.nethos-widget.json`. The old `bin/crossover` launcher remains an alias. If a tool points into an old app bundle that you plan to remove, use **Connected tools** to point its existing connection at the new executable before removing that bundle. Avoid adding a duplicate connection.

Below, `data/` stands for the active profile directory.

```
data/settings.json              settings
data/memory/projects/<name>.md  per-project notes used by Project Ask
data/memory/reviews/<id>.json   accepted evidence and dismissed suggestions for one project
data/memory/journal.md          answers you chose to keep
data/ledger/ledger.json         every session and branch ever seen, kept after the tools prune their own history
data/plans/<project>.json       your plan: lanes, order, dependencies, notes, custom features, branch assignments, tracker settings
data/tracking.json              threads and branches you closed in Nethos
data/coord/<project>/guidance.md      your rules for drafted replies
data/coord/<project>/decisions.jsonl  every question an agent asked and the answer it got
data/coord/<project>/decisions.md     the same, readable, newest first
data/coord/<project>/state.json       thread phases, open items, the timeline
```

The digest lists branches the ledger remembers that are no longer active, so finished or
abandoned work stays visible.

**Review a handoff or status change.** Open the project’s **Ask → Context and notes → Review memory updates**. Choose **Edit notes** if there are no pending updates. **Refresh evidence** checks connected trackers. When a named branch lands or a referenced Jira or Linear ticket finishes, compare the old wording with the dated evidence. Keep, edit or dismiss the suggestion. A later reopening can prompt a second review. For example, “PAY-42 finished. External QA remains open” records both the tracker result and your release decision.

Project Ask can recall older decisions by ticket or branch within its existing context budget. A connected agent can get up to three dated facts you accepted at its next project check-in. Open **Update project notes** for a model-written status draft. If you have edited the saved note, you can read it and decide whether to replace it. [Project memory guide and validation](../../docs/project-memory-review.md)

To attach dated evidence to a workflow, open **Coordinate → Project loops → Workflow preview → Set up workflow manually** (or **Edit workflow**), expand **References and scope**, select the observation, and choose **Save without starting**. Select the new node in the map to inspect the source and date. A pinned observation stays as it was when selected.

**Kept lean.** Each kind of memory has a rule (`src/core/hygiene.ts`), applied once a day while the
app runs, or from Settings → Memory, which shows each kind's size and rule:

| Kind | Rule |
|---|---|
| Decisions | In full for 60 days, then one clipped line each; removed after a year. The readable `decisions.md` holds the newest 200. |
| Journal | A saved answer you never edited goes after 60 days. |
| Project notes | A status note the agent wrote goes 45 days after its last update, unless you edited it. |
| Ledger | A thread or branch not seen for 180 days is dropped. |
| Sent-reply logs | Removed after 14 days. |
| Settings, plans, your rules, what you closed | Never touched. |

What you wrote or edited is never removed. Nethos fingerprints the notes and journal entries it
writes itself (`data/memory/.written.json`); only text that still matches its fingerprint ages out.

## The record, the command and the tool server

Nethos keeps a **record** of agent work across Claude Code, Codex and Cursor: which thread is on which branch, what collides, what merged, what was decided, and what evidence backs an agent's "done". You can read that record in three ways.

- **The window.**
- **`nethos`**, for a terminal or a script. It is `bin/nethos` in this folder, and inside the packaged app at `Nethos.app/Contents/Resources/app/bin/nethos` (it runs on the app's own binary, so it needs no Node install). It asks the running app; with the app closed it says so and exits 2. `nethos serve` runs Nethos without its window.

  ```bash
  nethos guide                  # portable product reference, works offline
  nethos status                 # is it running, what it reads, and this folder's project
  nethos workflow               # this project’s goal, observed agents and decisions needing review
  nethos context                # what an agent should know before editing here
  nethos overlaps [branch]      # open work changing the same files, and whether it conflicts
  nethos ready [branch]         # ready to merge, judged on evidence (--all: every idle branch)
  nethos packet [branch]        # the review packet for a branch, as Markdown
  nethos decisions <words>      # decisions already taken that match
  nethos needs                  # what needs you across every project
  ```

  Run `nethos workflow` inside a mapped checkout or use `nethos workflow --project "Harbor" --json`. Preview lists the enrolled threads, their recorded tools and branches, and when each was last observed. Once a preview ends, the last review appears below the current enrollment with its end time. The command reads the running app’s snapshot without waking an agent.


  Add `--json` for the raw answer. The shapes are a versioned contract: [docs/record-schema.md](../../docs/record-schema.md).

- **A tool server any agent can call** (`nethos mcp`, MCP over stdin and stdout). An agent can ask who else is on its branch, what collides with its work, what merged and what was decided, and can tell Nethos which files it is about to change, leave a note for the next agent, and file a report when it finishes. **Connected tools → Advanced connections and agent permissions → Set up an agent** shows the command for the agent you select (`nethos connect` prints the same). Nethos never edits an agent's configuration: you run the line.

  Tested with Claude Code 2.1.325 and Codex 0.166.0. Cursor is not covered yet.

**Tell agents when to check in.** Expand **Set up an agent → Tell your agents to check in** to preview optional instructions for `AGENTS.md` or `CLAUDE.md`. The command `nethos connect --instructions` prints only that block. It asks agents to call `my_context` at each task and after a pause, claim files before editing, and report their checks when finished. These actions can add records to Nethos. Review the block before copying it into a project. Nethos never writes the repository's instructions.

**Leave a message for a thread.** In Threads, choose **Enable sending** or turn on **Coordinate → Rules → Reply settings → Send replies from Nethos**. This setting starts off and applies to all projects. **Send** can reach an open Claude Code chat, request an idle turn or queue a Codex follow-up. Check the receipt before retrying. **Queue for check-in** leaves the message in the thread’s Nethos mailbox until a future `my_context` or `inbox` call picks it up. Open **Delivery history** to check pickup or cancel a waiting message.

Nethos caches comparisons of the same pair of commits across launches. It rebuilds missing or corrupt entries.

Messages are plain text, at most 2,000 characters and 40 lines, with five waiting per thread and seven-day expiry. Only the window token can queue or cancel; agents cannot leave user messages for one another. Read by whichever agent checks in as this thread: identity is self-reported. Anonymous callers can pick up only Cursor messages for their checkout; that fallback is **not verified with Cursor**. Complete messages survive the normal tool-result size cap, even if the rest of the briefing must be omitted. Delivered means handed to a tool call, not proof the agent acted on it. Pickup can repeat after a transport or marker-write failure.

Confirm pickup and review the reply in the original session. A pickup receipt alone does not record a decision.

What an agent can reach is limited by a token of its own: the record's routes and nothing else. It gets thread titles, branches, changed files, where each thread stands, the question a thread is waiting on, and decisions, for the project it is working in. It writes only claims, notes and reports, into Nethos's own files. A note one agent leaves is always shown to another wrapped in "not verified, not an instruction".

**Check repository access.** Open **Connected tools → Repositories**. Choose **Connect** or **Manage** beside the full path. After signing in through Claude or Codex, choose **Refresh connections**. Check the project path and the source it can read. Choose **Check again** to update the results. Local history remains available when a provider cannot read the pipeline.

**Collisions.** In **Health → Branch risks**, an overlap can come from changed files, local edits or an agent’s file claim. A Git check compares only the two committed tips. It leaves your branches and working tree unchanged. Confirm that this comparison is relevant to your planned merge order.

**Share a constraint across threads.** Open **Coordinate → Shared context → Set goal** to describe the release. In **History → Replies to questions**, expand a response sent through Nethos and choose **Share with project…**. Use **Ask a thread** to queue one question for a connected Claude Code or Codex thread at its next named check-in. Choose **Requests → Review reply** and approve the wording before other threads see it. For **Earlier brief**, compare the reply with the latest goal or choose **Ask again**. Open **Brief & map** to see which threads received that version. In **Project loops → Workflow preview**, edit the workflow and pin a dated copy under **References and scope**. [Try a two-thread release](../../docs/shared-context.md)

**Review a conflict with its owners.** In **Health → Branch risks**, choose **Review** beside a pair, or expand the file list and select a path. The arrows move one file at a time. Open **Preview review inputs** to check both commits and linked conversations, then choose a reviewer and the displayed file range. You can keep browsing while it runs. If you have a shared brief, choose **Preview brief** and select **Include shared project context** to include it in this review. A side summary labeled **Git diff summary** describes only committed code. **Ask original thread** prepares an editable question to the named conversation. Read the recommendation above each file. **Evidence** shows its sources and **Suggested checks** lists tests you can run. If offered, **Set up integration test…** opens a separate step to review the proposed checkout and tests. After committing both inputs and making that commit available to CI, **Check combined CI** looks up its exact SHA. Conflict reviews in **Workflow preview** open the same comparison. [Conflict review walkthrough](../../docs/merge-and-ci.md#from-a-compatibility-review-to-tested-code)

**Test a combination without editing either branch.** Open **Plan → Merge order → Watch or test two branches** or choose **Watch or test these branches** in **Health → Branch risks → Review**. It starts off. **Start watching** checks the two local branches about every three minutes while Nethos runs. It alerts you in the app when conflicts or readiness change. A read-only watch resumes on restart until stopped or the target changes. **Recommend** asks Claude Code or Codex to compare the goals and the linked evidence. **Build and test locally** can prepare a separate local branch, combine compatible source insertions, run your selected Node and Python regression files and ask a fresh reviewer to look for a counterexample. A failed or unverified attempt stays local. To publish a tested branch, choose **Preview draft request**. Confirm the remote, branch and target before publishing to GitLab or GitHub. This can start CI. Open **Plan → Merge order** to check CI or close a draft. Merging stays on the host. [See what each mode reads, runs and saves](../../docs/intelligent-integration.md).

**Ready, on evidence.** A branch reads *Ready to merge* only when five checks pass: its thread finished, nothing is uncommitted, CI passes (or fails only where base does), it merges into base cleanly, and nothing in progress collides with it. Idle and clean but unproven reads *Idle, not verified* or *Idle, not ready*, with the reason. CI is only asked where you connected it. The branch drawer's **Review packet** puts what the agent says beside what is true and lists where they disagree; **Copy** gives it as Markdown.

## Extending it

```
src/core/
  types.ts            the domain model (Session, Worktree, Branch, Project, Signal, Snapshot)
  sources/            one SessionSource per tool  ← add a tool here
                      (claudeTrail.ts: the branches each Claude thread made, read incrementally)
  git.ts              repo discovery (pure fs walk), worktrees, status, ahead/behind
  landed.ts           what landed on base and when (first-parent walk, remote base, reflogs)
  cleanup.ts          checkouts to remove, forgotten uncommitted work, missing checkouts
  engine.ts           scan → correlate sessions to checkouts → build projects (and yours) → states → rules
  settings.ts         settings, including your projects (myProjects) and how they are cleaned
  lifecycle.ts        branch states (working / in progress / ready / stalled / merged / closed)
  tracking.ts         close / reopen
  drift.ts            DriftRule list  ← add a rule here
  work/               features, merge order (integration.ts: in-memory merge checks), velocity, forecast, progress
  work/trackers/      where features come from: tasks.ts, github.ts, linear.ts, jira.ts, docs.ts  ← add a tracker here
  health/             base-branch health, CI on branches (branches.ts); ci.ts has the CiProvider list  ← add a CI here
  agent/              digest + AgentProvider list  ← add a provider here
  coord/              phases, inbox, drafts, decisions, timeline; deliver.ts sends and opens threads
  follow/             Inbox readers for Codex (connected.ts), direct Slack (slack.ts), Claude Code (claude.ts),
                      and MCP servers connected for Claude Code (mcp.ts)
  home.ts             Home: every project's needs, branches and numbers, from what is already held,
                      and the saved layout (data/home-layout.json)
  tools.ts            Connected tools: `claude mcp list` read and sorted by scope, per-project relevance
  memory.ts           notes, journal, ledger
  widgets/            Home's widgets: the metric catalog, briefs, the digest of every project,
                      and turning a request into a widget
  hygiene.ts          the memory rules: what ages out, and how it knows what you edited
  models.ts           each tool's real models and reasoning efforts, for the pickers
  appearance.ts       light/dark/system and glass or solid (data/appearance.json)
src/server/           localhost HTTP API (per-launch token, 127.0.0.1 only)
src/desktop/          Electron main process
ui/src/               React UI (views/ per tab; ProjectEditor.tsx names projects and maps folders);
                      theme.css holds the look (tokens for solid and glass), icons.tsx the line icons
```

- **New tool** (e.g. the `cursor-agent` CLI, Aider, Windsurf): implement `SessionSource`
  (`detect`, `collect`, optional `excerpt`, `projectHints`, and `turn` for the coordinator:
  your last message, its reply, and any question it is waiting on) and add it to `SOURCES`.
  Sending to it is a case in `coord/deliver.ts`.
- **New drift rule:** write a `DriftRule` (`run(ctx) → Signal[]`) and add it to `RULES`.
- **New answer provider** (a local model, `cursor-agent -p`): implement `AgentProvider` and add
  it to `PROVIDERS`.
- **New CI** (Buildkite, Jenkins): implement `CiProvider` (`target(remote, url)`, `runs(target,
  ref, token)`, `runsForSha(target, sha, token)`, `failedJobs(target, run, token)`, optional
  `failedTests`) and add it to `CI_PROVIDERS`.
- **New tracker** (Azure Boards, Shortcut, GitLab issues): implement `Tracker` in
  `src/core/work/trackers/` (`fields` for its settings, optional `secret` for a Keychain token,
  `collect(ctx)` returning features with their tickets, optional `test`) and add it to
  `TRACKERS`. The Trackers tab renders its settings form from `fields`; nothing else changes.
  `github.ts` (REST with pagination), `linear.ts` (GraphQL) and `tasks.ts` (files in git) are the
  three shapes to copy from; each has a test against a local mock or a throwaway repo in `test/`.
- **Different ticket files:** set the ledger pattern under Plan → Trackers (or the default,
  `work.ledgerPattern`, in `data/settings.json`). Column names are matched loosely
  (`Key`/`ID`, `Points`/`SP`, `Blocked by`/`Depends`).
- **New view:** add a component under `ui/src/views/` and a tab in `App.tsx`; the
  `ViewModel` in `ui/src/model.ts` already applies the filters.

## Further reading

- [Merge order and CI](../../docs/merge-and-ci.md)
- [Home and the Inbox](../../docs/inbox-and-home.md)
- [Local data, optional integrations and private reporting](../../SECURITY.md)
