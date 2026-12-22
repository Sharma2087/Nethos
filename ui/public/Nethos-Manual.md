# Nethos desktop manual

## Find the agent waiting for your answer

Start on **Home**. **Waiting on you** brings together open requests from Claude Code, Codex and Cursor. If two threads ask the same question, use the project and branch to tell them apart.

**First visit?** [Install Nethos](#install-and-open-nethos-on-a-mac) and choose **Try a sample reply**. In [Harbor](../../docs/harbor-walkthrough.md), Codex needs to know whether older clients should keep the original error format. You can practice a reply without connecting an account.

1. Open the question. If the row says **Opens project Threads**, choose the conversation from the list. Inside a project, **Threads → Needs you** shows current requests.
2. Check the recipient, branch and **Full context**. [Choose how to reply](#answer-a-question) and check delivery in the thread. To defer the decision, choose **More actions → Set aside**, then press `Esc` to return to Home.
3. Open [Daily summary](#daily-summary) to catch up. After 30 minutes away, **Since your visit** puts open decisions from that period first, followed by unresolved problems. Use **Recent sessions** to resume other work.

For a repeated question, start a [loop](#project-loops) from the thread. For a check you repeat every week, [ask for a project widget](#use-another-plugin-or-mcp-server). Before reporting a fix as merged, [verify what reached the target](#what-reached-the-target).

[Choose a view](#choose-a-view-for-your-next-task) · [Connect a tool](#connect-a-tool) · [Illustrated field guide](Nethos-Field-Guide.pdf) · [Phone monitoring](../../docs/away-access.md)

## Install and open Nethos on a Mac

Download the [GitHub source](https://github.com/Sharma2087/Nethos) with **Code → Download ZIP**, unzip and open Terminal in the folder containing `package.json`. Use macOS 13 or later, Node 24 with npm (minimum Node 22.12), Git 2.38 or later for merge checks and the system `sqlite3`. The first install and build require an internet connection.

1. Run `npm ci` to install the locked dependencies.
2. Choose `npm run demo` for a temporary sample profile, or `npm start` to read your local projects. Both prepare **Nethos.app**. You can try the sample without accounts or an agent plugin.
3. Quit with **⌘Q**. To use your regular profile next time, open **Nethos.app** under `release/desktop/Nethos-darwin-arm64/` on Apple silicon or `release/desktop/Nethos-darwin-x64/` on Intel. Run `npm start` again to build updated source.

**Blocked folders.** If some paths are unreadable, expand **Review folder access** below the toolbar. Choose a project folder or open the system settings for Nethos, then select **Check access again**. Press `Esc` to close the notice.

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
| Where can I turn off notification pop-ups? | **Sidebar → Notifications → Notification preferences**. The [bell](#notifications) keeps the list available. |
| Can I check my agents from a phone? | **Settings → Away access** pairs a separate, optional companion. Choose projects and a time limit. **Sharing status → Stop sharing** ends access. |

### Give an agent product knowledge

Choose **Guide → Agent guide** to preview the [standalone product reference](Nethos-Agent-Guide.md). **Copy agent guide** copies only public instructions to the clipboard. Paste it into the assistant you choose. It needs no project connection to explain Nethos. For example, ask “Where can I check whether both older and newer clients still work, and what result would be sufficient?”

For optional check-in instructions, open **Connected tools → Advanced connections and agent permissions → Set up an agent → Tell your agents to check in**. Review the block before copying it. Project decisions are separate. Use **Coordinate → History → Replies to questions** to check answers sent through Nethos before editing `AGENTS.md` yourself.

## Choose a view for your next task

| I want to… | Open |
| --- | --- |
| Find a request across projects | [Home → Waiting on you](../../docs/inbox-and-home.md) |
| See what changed overnight | [Daily summary](#daily-summary) on **Home** or a project’s **Overview** |
| Resume work in one project | **Overview** for recent sessions or [Threads](#project-threads) for the full conversation |
| Keep agents working while you’re away or review a past decision | [Coordinate → Project loops](#project-loops) or [Coordinate → History](#other-views) |
| Read a saved Slack thread, email or issue | [Inbox](#project-inbox) |
| Trace a blocker or rehearse a merge order | [Plan](#planning) |
| Inspect changes and linked conversations | [Branches](#what-reached-the-target) |
| Investigate a failed pipeline or conflicting branches | [Health](#base-health) |
| Ask about the project or save a recurring check | [Ask](#asking) or [Ask for a widget](#ask-across-projects-and-make-widgets) |
| Check which account can read a service | [Connected tools](#connect-a-tool) |

**Switch projects.** Press `⌘K` or choose **Search projects** to find a project by name or folder. If several match, check the folder and select the right one. The folder icon shows recent projects, **All projects** and **New project**. Hover over the sidebar button beside the window controls to preview the sidebar. Click it or press `⌘\` to keep it open or hide it.

Nethos groups local threads by repository or work folder, including folders outside Git. A repository’s worktrees can appear under a single project. Use **Projects → + New** to group folders yourself. Check the selected base branch beside the project name before interpreting Git results.

**Add individual conversations.** Open the destination project and choose **Threads → Add threads**. Browse recent conversations, filter by **Unassigned** or **Stopped tracking**, and select as many as you need. Check **Selected** before adding them. This moves the selected threads into the project and keeps them tracked in Nethos. The original tools and files stay unchanged. To return one to its folder, open its actions and choose **Use automatic tracking**. To leave it in its original project and add a shortcut, use **Linked threads** instead.

**Missing a tool?** Open **Settings → Scanning → Sources**. Nethos can read local threads without a command-line tool. For Ask or replies, check the detected installation or set its full path. Nethos won’t install a tool or edit your shell settings.

You can follow local threads and branches without a tracker. [Plan](#where-features-come-from) also supports Jira, Linear, GitHub Issues, GitLab Issues and committed task lists. Asking a model or connecting a source can send context or requests to the selected provider.

**Appearance.** Nethos starts in Light, even on a Mac in Dark Mode. To change it, choose Dark or Match the system in the sidebar or Settings. Nethos remembers your choice. Turn on *Glass* in either theme for translucent panels over a soft colour backdrop. In Settings → Appearance, choose a sky backdrop for the sidebar and header. Sunrise, Daylight, Blue hour and Aurora work with any display mode. Follow local time changes the sky at 5 am, 9 am, 5 pm and 9 pm. Off is the default. Appearance preferences are saved in `data/appearance.json`.

## Connect a tool

**Building a widget?** Start in **Overview → Ask for a widget** and describe the result. Nethos checks this project’s available connections. Try a [merge request comparison](#compare-merge-requests-in-one-project), [calendar and email match](#combine-project-sources) or [interactive view from a plugin](#use-another-plugin-or-mcp-server).

### Start with a connection you already have

Open your project. Nethos matches its Git remote to GitLab or GitHub and checks for a compatible connection. Codex can verify access automatically without a model turn. For Claude Code, choose **Check GitLab** or **Check GitHub**. You can use either connection without entering a separate token in Nethos.

On **Overview**, select the open merge request count to review the list or the pipeline status to see the run in **Health**. A **+** after the count means the list is partial. [Check the repository connection](#check-the-repository-connection) to manage access or turn on repeat checks.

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

### Compare merge requests in one project

From **Overview → Ask for a widget**, try “Compare my GitLab MRs over the last seven days with the previous seven.” Nethos suggests the project’s preferred repository or its only connected GitLab repository. If several match, choose one. If none is ready, check the project’s GitLab remote and **Connected tools → Repositories**.

Review **Date created** or **Date merged**. For “my” requests, Nethos uses the account verified by the selected GitLab API, Codex, or Claude Code connection. Enter a username only if the connection cannot verify your account or you want a specific author. The filter matches the author even when someone else merged the request. **Preview comparison** reads the repository. Claude Code reads use model turns. The chart keeps counts, the source and your filters. A partial history leaves the previous result in place.

**Refresh** reads the latest data. A seven-day window includes today so far and the six previous local dates. The comparison covers the seven dates immediately before that. You can choose 1–90 days. The same comparison is available for Gmail and Slack reads with complete dated results. Current task status alone cannot reconstruct historical counts.

### Combine project sources

In **Ask for a widget**, try “How many calendar events had a guest who emailed me in the last week?” **Review sources** checks this project’s saved reads, trackers and enabled Codex and Claude Code connections. The designer sees your request and the kinds of reads available. Choose an account if several fit. For Jira and Linear you can look up a project or team when the connection supports it.

**Preview widget** reads the selected sources. Claude Code reads use model turns. Calendar and Gmail can match by sender or by exact event title and email subject, ignoring case and extra spaces. Each event counts once within the same rolling window. Nethos computes the match locally and saves counts and filters. A shared address or title alone cannot establish that a message is about an event.

You can also show separate totals, for example “Jira project OPS issues and Slack posts in #delivery over the last 14 days.” Jira and Linear show current counts. Dated activity updates when you refresh. A failed or incomplete read keeps the last successful result. A changed source may require a new preview.

### Use another plugin or MCP server

Suppose your project has a warehouse plugin. In **Overview → Ask for a widget**, try “Show parcel counts by stage for the last 7 days using the warehouse plugin. Let me select a stage to see its count.”

1. **Review sources.** The designer uses your request, tool names and field information from this project’s Codex and Claude Code catalogs. Nethos checks the proposed calculation before reading records. Pick a connection if several match and fill in any missing filter. You can also start from **Use a connected tool → Describe a widget from your connected tools**.
2. **Preview widget.** This reads the selected sources. Each Claude Code read uses a model turn. Check the period, counts and coverage. **Fields and filters** lets you correct a list or field name before previewing again.
3. **Show on.** [Choose a project page](#place-widgets-on-project-pages) and add the widget. The custom view uses calculated figures and group labels. **Chart & HTML → Use original view** restores the standard display without another read.
4. **Refresh.** The saved widget repeats the same reads on demand. A seven-day window moves forward to include today and the previous six dates. The saved calculation and filters stay in place. Nethos stores the summarized results without the source records or individual match keys.

This works with any plugin that exposes a compatible read-only operation with verifiable inputs and structured results. You can count, sum, average, group, compare daily counts or match two lists by an exact key. A rolling window needs a date field or a supported start time.

| What you see | Next step |
| --- | --- |
| A connection is missing | Connect it in Codex or Claude Code for this project. Leave the request open and choose **Check again**. |
| Nethos couldn’t verify a connection | Check sign-in and the active account in that provider, then choose **Check again**. Some providers omit account identity. |
| A listed connection has no matching read | Check its permissions or choose **Edit request** to change the calculation. **Refresh tools** updates a tool list after a change. |
| **Returned records only** | Check the scope before treating the count as a total. The source didn’t confirm full coverage. If it explicitly reports a partial result on refresh, the last successful chart stays visible. |

### Place widgets on project pages

In the preview, choose **Show on** to add a widget to **Overview** or **Plan**. Git projects also offer **Branches** and **Health**. Use **Arrange** to change pages or move widgets earlier or later on a page. Saving the layout keeps the data and filters in this project. Home has its own layout.

### Chart daily messages

Ask for a widget on a project’s **Overview**. Try “Show daily Gmail from ava@example.test to ops@example.test with subject ‘Release’ for the last two weeks” or “Graph Slack posts in #releases per day”. Choose **Review filters → Preview chart**. Check coverage and choose **Add to Overview**. Refresh when you want new counts.

**Connected tools → Show for** separates saved tools from services available through Codex or Claude. If you have more than one account, set **Widget default** once for this project. For a single source, open **Options** to change its default. The selection applies to new widgets. Existing charts keep their original source.

[Review which messages are counted and when results may be partial](../../docs/tools-hub.md#daily-email-and-slack-charts).

### Track work from a tool your coding agent already uses

When you name a service, Nethos looks for a saved project default or a single matching read. **Change source** lets you pick another. For less specific requests the configured widget designer can suggest a source for review. A suggestion grants no access. Choose the account yourself when several match.

On a project's **Overview**, choose **Ask for a widget** and enter “Show open and finished BugX tasks from Codex.” You can also choose **Use a connected tool**. Choose the connection, task list, project identifier and status values, then preview the counts and select **Add to Overview**.

Codex can read a compatible connected MCP tool directly. Each refresh checks that the same read-only tool is available and that its inputs still match. Nethos follows supported page tokens for up to ten pages. A failed or incomplete read keeps the previous counts and successful read time. You can refresh on demand or choose a schedule while Nethos is open.

Choose **Use a connected tool → Task counts from a connected tool**. Pick a connection, then a service such as **GitHub**. Search by service or action to narrow the list. Choose a **Read tool**, enter the project filter and select **Read task fields**.

Nethos checks each provider the first time you open it for this project. The list and field hints stay on this Mac across restarts. Choose **Refresh tools** after adding a connection, signing in again or changing a tool’s fields. Refreshing this list does not run the tools or update saved widget counts.

To use a saved read, choose **Tools hub** as the connection. Enable **Project widgets** in that connection’s permissions first. The picker checks these permissions each time you open it.

In the task status mapper, **Claude Code** and **Cursor** support importing a JSON result. Select a listed connection, check the service and enter the tool name, then paste or open the export. For a Codex tool without a compatible live read, choose **Import tool result**. **Import update** replaces the counts after review. For Gmail, select the label IDs that identify your project and its open and finished work. Unmapped or conflicting statuses appear separately. Each widget saves its mapping and counts across restarts.

## Check your subscription allowance

In **Sources**, click the weekly balance under Claude or Codex. The same account balance appears on related branches and threads and alongside subscription choices in Ask. A branch shared by both tools shows both accounts. The details show each reported window, when it resets in your time zone, and when the provider observed it. Codex can refresh directly. For Claude, open `/usage` in Claude Code and choose **Reread snapshot** in Nethos. Missing or expired readings show as unavailable. A balance marked **Last known** may have changed since the recorded time.

## Daily summary

Open **Daily summary** on **Home** for changes grouped by project, or on **Overview** for one project. After at least 30 minutes away, **Since your visit** starts when you left Home. Each project keeps its own visit time. Without a saved visit or after a shorter break, Home starts with **Last 24 hours**. You can also choose **Today** or **Yesterday**. Refreshing keeps the period you chose.

Home shows up to two points per project. Still-open decisions from the selected period come first, in the same order as **Waiting on you**. When the same question has matching choices on different branches, select a branch to open its thread. Plan approvals stay in the provider. **Waiting on you** includes older requests outside the selected period.

After decisions, the local summary puts reported failures, timeouts and blockers ahead of routine successes. A recovery reported in the same thread clears that priority. Open the linked thread to check the details.

After more than seven days away, Home shows the last seven days and tells you when the available period starts. A warning identifies gaps in recorded activity. Use **Review sources** when agent scanning is unavailable or **Refresh projects** if a project is missing.

**Overview** opens with up to three points about the selected period. A handoff might read

- Decide whether to keep the old CSV format.
- Merge request !14 landed on `main`.
- Claude reported that local tests passed. Staging still needs verification.

Select a linked point to check its source. Expand **Activity** for the full timeline. **Seen** marks when Nethos detected a change, which may be later than the event itself. Open **Recent sessions** below the summary to browse conversations. Applying a project filter shows matching sessions immediately.

**Possible question** means the wording of a reply suggested a request, or an older record lacks evidence of an explicit prompt. Open the thread to check. Only confirmed requests appear in **Waiting on you**. A finished turn means the agent stopped working on that turn. When an agent reports that checks passed, use **Health** to verify the result for the relevant revision.

A merge order check tests a sequence. Look for a separate merge record to confirm what landed. A confirmed loop reply means the message reached the thread. Follow the link to check whether work resumed.

An overnight question may already have an answer. **Overview → Needs you** opens Threads filtered to current requests. A single verified request opens directly. Choose **All threads** to leave the filtered list.

### Get a written recap

On Home, **Since your visit** puts pending decisions first. A reported failure keeps its branch link even when a saved recap covers the same work. If you shared the report excerpt and there’s room, the recap can suggest one check. Open the branch to see the original report.

**Local summary** uses recorded events. For a single recap of the selected period, open **Overview → Daily summary → Summary options** and choose a model under **One recap with short excerpts**. This shares event details and up to eight short question or reply excerpts with that provider. Opening Activity uses no model calls.

If a recap fails, local highlights stay visible. When another supported command-line app is installed, you can try it once beside **Activity**. The button shows whether the request includes excerpts. Open **Summary options** to see the reason or retry the original model. These actions leave your default model unchanged. Check sign-in under **Agent settings**.

For ongoing recaps, turn on **Automatic summaries** in **Summary options**. Nethos checks for changes every two minutes while the app runs. Recaps cover calendar days, starting today. When your selected period covers only part of a day, Nethos uses local highlights for changes outside a matching recap.

**Backup model** defaults to **None**. Choose an installed Claude Code or Codex client to let it try the same event details if the first model fails. A provider policy refusal stops the request. Without a backup, a command-line model can retry an unusable reply once in a simpler format. Each recap gets at most two attempts. The footer names the source of the visible recap.

Calls use your account and can include event labels, tool and thread names, branches, merge subjects and ticket IDs. **Include short question and reply excerpts** applies to both models. Changing the quick model pauses automatic recaps until you enable them again. Unchecking **Automatic summaries** stops future automatic calls and removes this project’s saved recaps.

### Check what Nethos used

Look for **Daily summary**, **Branch comparison** and **Loop goal** to see which model handled each task.

Open **Settings → Agent → Nethos usage** and pick a month. Each row groups Nethos requests by task, provider and model. Input and output tokens and USD costs appear when the provider reports them. A dash means the value was unavailable. Partial totals show how many calls reported figures. Check the provider account for actual charges, subscription allowances and work outside Nethos.

Nethos keeps one small local file per month in `model-usage/YYYY-MM.json` under its data folder. It updates totals as requests finish. The file contains no prompts or replies. Tracking starts with this version. Queuing a message alone does not establish that a model ran. **Clear month… → Clear local statistics** deletes only that month’s totals on this device. It leaves your threads and provider bill unchanged.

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

- **Local Git history** counts records in Git that identify a merge request for this project and target. **Overview** covers the last seven local calendar days including today. **Health** covers the last ten. A squash or custom message can omit that evidence. The open MR count comes from a separate GitLab check.
- A **merge commit** count uses first-parent history. It can include branch synchronizations and miss fast-forwards and squashes.
- **Branch activity by thread** covers seven days and follows the visible tool and text filters. For example, a Codex-only view can show zero matching branch records while project history shows several merge requests. **Overview → Filters → Done** opens the longer branch history. **Reset to recent sessions** returns to the default list.

### Choose a comparison branch

Click the branch beside the project name. Search local branches or pick one from the list. **This project** saves your choice across restarts and linked worktrees. **This session** changes the comparison in all Nethos windows until you quit. Choose **Use project setting** to end it sooner. You can also change the saved branch in **Settings → This project → Base branch**.

Nethos uses the selected branch for ahead and behind counts, merged work, drift and Health. In a project with multiple repositories the choice applies to the primary repository. Your Git checkout and remote default stay unchanged.

**Automatic** tries the default branch recorded for `origin` if it exists locally, then `main`, `master`, `develop`, `trunk`, the main checkout and finally another local branch. If there is no local `main`, Nethos introduces the choice once. Dismiss the suggestion if you only need chats. The branch menu stays available. If a chosen branch disappears, the header shows the effective fallback. The picker explains the missing branch.

**Find a lane.** Expand the arrow beside a thread to see the conversations it started and their branches. Search for a branch to reveal its parent. Claude lanes have separate drafts. Earlier transcripts stay under their current conversation when Claude records a link. A read-only subagent log has no reply box.

### Answer a question

Check the branch beside the thread title. Open **Full context** to read the exchange. If the thread offers answers, selecting one fills a draft. Use **Something else** to write your own. Check the recipient and delivery action before pressing `⌘↵`.

If the question allows multiple answers or the list is incomplete, choose in the original chat. Handle plans, permissions and active forms there too.

| Action | What to expect |
|---|---|
| **Enable sending** | Turns on Send for all projects. Your draft stays here until you choose Send. |
| **Send** · Direct reply | Requests a background turn in the verified idle Claude or Codex thread. |
| **Send** · Next turn in Codex | **Waiting for pickup** means the queue accepted your follow-up. **Received** appears when Codex records the message. **Working** means the turn has started. |
| **Send** · Live in Claude | **Sent to inbox** means Nethos wrote to the open chat. **Received** means Claude recorded your message. **Working** appears when the turn starts. |
| **Send when available** | Keep this chat visible for up to five minutes. The reply goes once if the same chat becomes reachable or available to resume. Choose **Cancel wait** to stop. |
| **Queue for check-in** | Stores a message in Nethos for the named thread. Delivery depends on a future check-in. |
| Open the original tool | Handle an approval or an active prompt there. When only the app or checkout opens, confirm the thread by title. |

The open reader follows Claude and Codex automatically. Steps such as **Reading files** or **Running a command** come from the conversation. **Thread active** means there’s activity in Claude but receipt of your message is still unconfirmed. If an earlier turn is running in Codex, your follow-up keeps its own delivery status. **Status unconfirmed** means there has been no recent progress to verify. Check the original conversation before resending.

Availability updates automatically. Editing the draft, a changed question, hiding the window or leaving the thread cancels a wait. Claude may hold or refuse a live message. Check the conversation before retrying. Expand the delivery option for check-in details. A queued message leaves an existing provider prompt open.

**Open a thread.** Use **Open thread** on Overview or Coordinate, or choose a conversation in Threads. For a long request with one clear question, the reader brings that sentence forward. Expand **Full context** before deciding. This local preview uses the agent’s own words. No model call is required. Recent messages appear in order. Choose the earlier messages link for more history. Open **Context** to inspect related threads, the branch, folder, model and reported usage. Open **More actions** to ask about the thread or get a second opinion.

**Check the branch.** The compact header keeps the title and branch together. When **Thread reported** and **Checkout** differ, check the original conversation before acting. **Checkout** reflects the last scan. Select the branch count to inspect conflicts. **Show thread details** reveals the parent and related conversations. Nethos remembers your choice.

**Compare branches.** When the same question appears on separate checkouts, choose **Compare branches** in Home’s daily summary or the thread’s **More actions** menu. **Compare** shares short excerpts, saved project guidance and relevant earlier answers with the named quick model. Expand a source to check the wording. Open a branch to answer that thread separately.

**Review a plan.** Choose **Open this chat in Claude** beside the request. If the button says **Open Claude**, choose the conversation by title in the app. For a terminal session, respond in the original terminal. Opening the checkout starts a separate session. The decision stays in Claude.

**Check the loop.** Choose **Loop** in the header of a tracked main thread. Setup starts with **This thread** and **Monitor** selected. **Monitoring** records questions and **Collecting answers** prepares drafts. **Loop on** means Auto-answer can send reviewed replies. **Loop · Pending** means Nethos is waiting for the reply to appear in the conversation. Select the status for **This thread**, a branch or **All threads** in a shared run.

With **This thread** selected, type a goal or choose **Suggest goal** to share a short exchange with the named quick model. Edit the draft before choosing **Review loop**. Suggestions leave the recipients and reply settings alone. Starting the loop requires a separate confirmation.

**Focus thread** fills the Nethos window with this chat. Choose **Back** or press `Esc` to restore the previous layout with your draft intact. If a panel is open, `Esc` closes it first.

### Check thread storage

In a thread, open **Context → Storage**. The total includes the conversation file and any measured Nethos files. A 40 MiB conversation might have only 180 bytes of disposable cache. The conversation stays intact.

For several threads, choose the drive icon beside **Find a thread**. Filter by **Can clear** or **14+ days or closed** within the current scan. Changing the filter or search clears your selection. Select individual threads or eligible threads on the page, then choose **Review cleanup**.

- **Release memory** drops Nethos lookups and keeps cached summaries. The review lists only threads with memory entries. A later scan can rebuild them. The operating system controls when RAM returns.
- **Clear cache** removes the reviewed summary files and abandoned summary writes older than two days. When memory entries are also available, select **Also clear disk cache** to include files. Regenerating summaries may use model credits.

The result shows what changed and which threads were skipped. Nethos measures active Thread Ask files and leaves them in place.

Sizes are file lengths. Shared databases, untracked scratch folders and agent process memory cannot be reliably assigned to one conversation. Nethos leaves these alone, along with worktrees, saved reviews and reply logs. A missing size is unknown. If a thread is in use or its files change, check it again when idle.

### Decide what merges first

In a thread with a verified branch, expand the conflict count to compare its committed tip with unmerged local branches active in the last 48 hours. An incomplete check leaves some comparisons open. For a broader review, open **Health → Branch risks**.

When available, **Merge first… → Mark first** gives the selected branch priority for the named target. Nethos holds the other branches’ merge readiness and informs connected agents when they check in. They can continue working. The setting cannot lock Git or stop an external merge. Use **Clear priority** if the order changes.

### Ask across projects and make widgets

Choose **Ask across projects** on Home for a one-time answer. **Pin to Home** saves a written brief that sends a new request to the selected model each time it refreshes.

For a reusable view, choose **Ask for a widget**. Start on **Home** for work across projects, or **Overview** for one project. Start in the project when [using a plugin or MCP server](#use-another-plugin-or-mcp-server).

**Try a dashboard.** The info button shows a sample result. Expand **How it works** for instructions. In **Release blockers**, select **Blocked** to see owners. In **Agent workload**, choose **Waiting → Codex** to see three sample threads on `api/sessions`. Choose **Preview with my data** or **Preview with project data**, check **Source data**, then save.

### Build a small HTML app

Try **Overview → Ask for a widget → Browse templates → Branch directory**. Type part of a branch name. The list and total change together. Expand a row to see what “ahead” measures. The same commit can appear on multiple branches, so the sum can exceed the number of unique commits. This template runs locally without a model. Choose **Add to Overview** to keep it.

**Design a view from local work**

1. Name the source and interaction. Try “Group open Plan tickets by feature and status. Let me select a feature to see its owners and counts.”
2. Check **Designer**. For visual guidance, **Design references** accepts up to three screenshots or a short style guide. Crop private details first.
3. Choose **Create preview**. The designer receives your request, project scope, relevant branch names, any previous layout and the references you attached. Nethos checks the proposed fields, filters and estimates, then runs the query locally.
4. Check **Source data** against a familiar result. Use **Refine this widget** to request changes such as “Show that as a table.” In **Chart & HTML**, combine a selectable canvas or plot with expandable details, sorting or filtered totals.
5. Choose **Add to Home** or [select a project page](#place-widgets-on-project-pages). To leave a design in progress, choose **Continue in background**. Reopen it from the bell with **Review preview**, even if you muted pop-ups. If the app quits during design, the bell offers a retry.

A custom layout can use HTML, CSS, native controls and live data fields. Filtering or sorting the displayed rows needs no new model call. A generated view cannot run custom JavaScript, call an external API or change a ticket.

**Choose a useful comparison**

| Try asking for | What to check |
| --- | --- |
| “A pie chart of blocked versus running agents.” | Waiting means a main thread needs your input. Percentages cover waiting and running threads only. The caption shows exclusions. **Data table** gives counts. This pie is also under **Browse templates**. |
| “Show monthly commits as bars with a line overlay and an interactive date range.” | Verify the branch and commit in the preview. Nethos counts reachable commits, including merges, by local committer date. Choose the configured base or a named local branch and up to 36 calendar months. The current month runs through the last read. |
| “A heatmap of commits by month and weekday, with a weekday selector.” | Reset the selector to see the full window. Check the data table for underlying values. |
| “Show each thread phase as a fold-out card with its count inside.” | Try **Browse templates → Thread activity cards** locally. Current thread and ticket states describe a snapshot. Landings show when work reached the base. |

Charts and tables can count or sum supported fields across commits, tickets, branches, threads or landings. Other options include donuts, scatterplots, treemaps, panels by team and trends with targets. Check the grouping before changing colors or opacity. **Browse templates** also includes daily ticket throughput and waiting questions.

**Work offline.** Leave the request empty and choose **Open CSV or JSON** for a table up to 500 rows and 64 KiB. Save it in your profile and use **Edit → Import new data** to update it. File snapshots stay out of model chat and shared templates.

### Work with a saved widget

Select **Expand widget** to use the whole app window. **Full screen** uses the display. **Back to dashboard** or `Esc` returns to the same card. On a trend, hover for exact values, click to pin a date, use the arrow keys to move between points and press `Esc` to dismiss. **Copy image** leaves out the tooltip.

**Refresh** updates the data using the saved design. Choose **Edit** to revise a card. Check **Widget settings** for available update options.

| Widget | How it updates |
| --- | --- |
| Local chart | Recalculates locally on demand, at the selected interval or, when supported, **When source data changes**. |
| Project activity or plugin summary | Updates only when you refresh. Use **Edit filters** to review the source. Each Claude Code read uses a model turn. |
| Connected task status mapping | Supports manual reads and, where permitted, **Edit → Widget settings → Refresh** for scheduled reads while Nethos is open. Imported results require **Import update**. |
| Written brief | Each refresh sends a digest to the saved provider and model. **Use my settings** follows the app’s quick-model setting. |

Nethos restores saved widgets on this Mac after restart. The application data folder holds definitions and the latest saved brief or connector results in `widgets.json`. Pending design jobs live in `widget-drafts.json`. Each laptop keeps its own model choice, project mapping and refresh schedule.

To build a graph with its own interface, try **Ask for a widget → Browse templates → Monthly commit explorer**. Select a month on the chart or filter the rows to narrow the graph and its breakdown together. A custom layout can combine Vega-Lite layers, linked selections, tooltips and local controls with HTML details, meters and tables. Nethos supplies the rows from the configured source. The preview runs on this Mac, and the same saved definition renders new data after refresh.

**Edit → Manage widget → Remove from dashboard** pauses refresh and moves the widget to **Ask for a widget → Removed widgets** on that dashboard. **Restore** brings back its design, settings and cached brief or connector result. On Home it also restores the saved card size and position when space permits. To erase the local definition and cached result, choose **Delete… → Delete permanently** in Removed widgets. Source tickets, Git history and copies you exported are independent of the widget.

### Chat with an expanded widget

Open **Expand widget → Chat** on a saved local chart, brief or connected task widget. Project activity charts, plugin summaries and local file snapshots omit Chat.

Opening the panel makes no model request. For an interactive canvas, **Audit this chart** drafts a first question about totals and missing coverage. Check the outgoing rows before sending. Selecting a bar on the chart does not restrict the rows included in chat.

![Harbor branch chart alongside an answer citing mobile and api](handbook/harbor-widget-chat.png)

1. **Ask** a question. In this fictional Harbor example, try “Which branch is furthest ahead? Compare it with the next one.” Expand the citation count and check mobile (14) against api (12). A valid row reference can still support a mistaken conclusion. Commit counts alone cannot tell you which change is ready.
2. Choose **Edit view** and try “Keep the data. Build a searchable directory with expandable details and a live total of commits ahead.” Select **Preview**. Search for mobile and check that the total falls from 51 to 14. Ask for another change to refine the pending view. While a preview is visible, questions refer to it.
3. Use **Compare saved** and **Show preview**. Choose **Apply** to replace the saved view, or **Discard**. If the data changed, reload and review it again. **Versions → Preview undo → Apply** brings back the previous design with current data. Use the regular **Edit** button for project scope, tool connections and refresh settings.

**Check what goes to the model.** Open the provider row above the message box. Select a provider and model or use Settings, then choose **Inspect outgoing context**. The request includes your message, widget definition fields and column names. Ask includes source rows and the source note by default. Visual selections do not narrow those rows. Use the chat filter to narrow them or turn them off. If the panel shows partial data, narrow the request before drawing conclusions. Edit view includes the layout and defaults to omitting rows. Both modes can include up to six recent turns with that provider and model, which may quote earlier data. Row and history opt-outs on completed turns carry over. After a filtered request, reopening starts with row sharing off for that mode. Check the options before sending. A locally installed CLI can send data to its provider.

**What survives a restart?** The Mac stores up to 20 completed turns with cited excerpts, a pending preview definition and up to 10 earlier designs per widget. Reopening a preview recalculates it. Unsent text, running requests, search terms and open disclosures are temporary. **Clear chat** under the provider row clears the conversation. Remove and restore retain it. Permanent deletion removes the local widget and its history. Changing project scope or the connected source can reset history. Shared configurations omit the chat and versions. Review any text in the design itself before sharing.

The model can compose interactive plots, HTML and CSS around a widget’s available data. Nethos supplies search, sorting, summaries and local controls. A generated view cannot run its own scripts, call a tool or gain access to another project. To add a new source, use the widget builder and review its permissions.

### Share a widget with a teammate

If the card offers **Copy image**, choose it and paste the picture into Slack or email. Some custom HTML layouts and canvases omit this control. The PNG includes the title and capture time in the current theme. Use **Save PNG** if clipboard access is unavailable. Copying the dependency overview includes the entire map at a readable scale. Opening a feature first gives you a snapshot of its direct dependencies instead.

If **Share saved widget** is available, send a configuration your teammate can reuse with their own data. Project activity charts, plugin summaries and local file snapshots omit this option. [Try a branch directory and review what the exported file contains](../../docs/sharing-widgets.md).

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

**Which branches conflict?** Select **Conflicts with…** under a branch name to see just its active peers. Expand a peer to see the conflicting paths. The count at the top of **Branches** opens all confirmed pairs for this project. A file can appear in several pairs. Expand **files in multiple pairs** to see which ones recur. **Hide summary** and **Show summary** control the local summary for this project. File counts use the recorded Git checks and require no model calls.

Select the branch name for **Review**. **Merge into** checks the selected target separately. Each failed check counts as one blocker, even if several branches are involved. **Other branch comparisons** includes idle peers and shared files. Sharing a file alone does not establish a conflict.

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

## Notifications

Select a request in the **sidebar bell** to open its conversation. When titles match, check the branch name to choose the right thread. Hover over a row or focus it with Tab to see **Open thread**. Review plans and permissions in the named tool.

Opening a conversation marks its notices as read and leaves the decision open. **Mark all as read** also leaves decisions open. A cleared request can still be unread.

**Find a question in a reply.** Expand **Possible questions** below the unread count to see threads where the wording suggests a request. Select one to check the original reply, even after the thread leaves **Recent sessions**. These entries stay out of the unread count and never trigger a pop-up or a Mac alert.

**When alerts appear.** Before alerting you, Nethos checks that the same question, plan, approval or sign-in prompt is still open. Reading the notice or setting the request aside cancels a pending alert. A later question in that thread can still alert you. Unread notices stay in the bell across launches without triggering another alert.

**Change delivery.** Open **Notification preferences** in the bell. In-app pop-ups fade after five seconds. You can turn them off and check the list manually. Optional silent macOS notifications appear while Nethos is in the background. Their previews omit project names, thread titles and messages. macOS permissions and Focus control delivery.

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

**Check the byline.** **Possible question** marks a request inferred from a reply. **Set aside** marks a deferred request. You can still edit your draft. Where drafting is available, look under **More actions → Draft a reply** for these threads.

**Continue by keyboard.** After **Set aside**, press **Escape** to return to Home. Focus moves to the next request in the same section, or the previous one if you were at the end. When the list clears, focus returns to the heading. Press **Enter** on a focused request to open it.

**Draft a reply** uses project rules, design documents and earlier decisions. Check the sources and the recipient. If you see **Your call**, read the original question before deciding. Handle permission prompts in the original tool.

**Find a quiet thread.** Open **Threads** and browse **Recent**, or filter by title, tool, branch or client. The list covers the current scan and kept threads. In a main thread, choose **More actions → Keep in** followed by the project name. Choose **Use automatic tracking** to let it age out again.

**Stop tracking a conversation.** Choose **More actions → Stop tracking**. The thread stays in its original tool and queued messages may still arrive. Choose **Undo** or open **Stopped tracking → Restore** to bring it back. To compare inactive conversations, use **Coordinate → Inspect threads**.

Threads can display the same charts, cards, diagrams and tables described under [Asking](#asking) when the recorded reply includes their source.

Choose **View image** to preview a linked PNG, JPEG, GIF or WebP inside the project (up to 6 MB). Web images open on request. A diagram’s source stays available, including when a diagram uses unsupported syntax or a transcript is incomplete. Use **Open in Claude** or **Open in Codex** for provider-specific interactive output and native approvals.

## Coordinate

Use [Threads](#project-threads) to answer an individual question. Use Coordinate to manage how several threads work together.

### Project loops

A loop can keep agents moving while you’re in a meeting or away overnight. For example, Claude can get the local test fixture you picked and continue testing while Codex waits for you to decide a policy change.

**Set one up.** Choose **New loop** for this project, **Loop** in a tracked main thread’s header, or **Home → Loops** for several projects. Set a goal and deadline. Select **Choose threads**, **Choose branches** or **Whole project**. **Review loop** shows the exact recipients. A branch or project selection takes a snapshot of current main threads. Later conversations stay out.

| Mode | What happens |
| --- | --- |
| Monitor | Records questions locally without calling a model or sending replies. |
| Collect answers | The reviewer prepares drafts in Activity. You decide what to send. |
| Auto-answer | A matching rule can send your reply after review and any required test. If no rule applies, you can opt in to let the goal guide a routine choice. |

**Preview the decisions.** Open **How loops work → Example run**. Select a question to see when a rule applies, when the goal can guide a reply and when the decision stays with you. This sample sends nothing.

**What can resume automatically?** The agent must have finished its turn and left a clear question. Check for questions already waiting in **Review loop**. Use the original tool for live input menus and permission prompts.

**Let a familiar answer through.** Enable **Coordinate → Rules → Reply settings → Send replies from Nethos**. This applies across projects. Choose **Auto-answer → Add rule**. Give an example question and the reply to send. Under **Rule matching**, choose **By meaning** for paraphrases or **Exact words only** for fixed wording. The default 90% confidence for written rules is a model estimate and can be wrong.

**Keep a decision for yourself.** Under **Auto-answer → Always ask me**, enter up to six topics, one per line. “Changes to log retention periods” can hold a question about expiring logs even if a rule or goal fits. A direct match stops the reply. The reviewer checks paraphrases and must clear every topic. Use agent permissions for hard limits. A model can miss a paraphrase.

**Let the goal guide a new decision.** Under **By meaning**, enable **Allow replies based on the goal** if you want the reviewer to choose a routine local step when no rule applies. Suppose your goal requires audit evidence for every retry. The reviewer can choose a local report with each result even if the agent recommends a summary.

For a list of options, the reviewer must pick the same answer twice. The second review cannot see the first pick. For a free-form reply, the second review checks the proposed text. Each review must reach at least 90% confidence, independent of your rule setting. Exact matching or a required Docker test disables this option. Conflicting rules, permission prompts, destructive changes and unclear choices stay with you.

**Review loop** shows who can receive replies. Keep Nethos open and the Mac awake with its lid raised. Quitting pauses the run. Each run allows up to 12 reviews and six reply attempts. [See a worked example and delivery limits](../../docs/loop-runs.md).

**Review a run.** Select the loop status in a chat or choose a run in **Project loops**. **Earlier loops** holds past runs. In **Activity**, open a question to see the options, the reply and why the reviewer chose it or stopped. Expand **Review history** for the confidence scores and delivery record. A follow-up review can use the previous decision when the last message matches the confirmed reply in that thread. It checks the goal and rules again. **Pause loop** stops new replies. An agent can still pick up a message already sent.

- **Needs you** shows open decisions. For **Draft ready**, choose **Copy reply** to review the answer in the conversation.
- **Reply confirmed** means the message appeared in the thread. Choose **Open thread** to see whether the agent continued. If delivery is unconfirmed, check before retrying.

**Reuse an answer.** Choose **Add rule** or **Refine rule**. Check the proposed question and reply before saving. Choose **Dismiss suggestion** to skip it. Saving or dismissing changes no active loop. In a new loop for the same project, choose **Saved rules → Use rule** to include it.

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

1. Choose **Plan → Trackers → Add source → Jira**. On first setup, Nethos looks for a compatible Atlassian connection in Codex. It can read one Jira Cloud project without a separate token.
2. Check the site and project. Nethos can suggest a verified Inbox project or a unique match to the local project name or key. If the match is unclear, choose the project yourself. Select a team board under **Follow active sprints from** if needed.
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

**Landing plan.** Open the MR count on **Overview**, **Plan → Merge order** or **Coordinate → Workstreams → Review merge order**. The editor opens on first use. Return with **Set up plan** or **Edit plan**. Add local branches or check the GitLab repository in **Compare using**. The plan reuses the latest verified list for that target. Choose **Refresh open MRs** to update it or **Find open MRs** to load it. Add matching branches, put prerequisites first and choose **Save and check**. The numbered plan shows the next decision. A change to the active base pauses the plan until you restore the original base or confirm the new one in **Edit plan**.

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

### Did the checks run on this commit?

Open **Branches → select a branch → Review → Automated checks**. Continuous integration (CI) runs builds and tests. Nethos reads the result for the reviewed commit. **Refresh automated checks** asks for current results without starting a pipeline or reopening the conversation.

- **Choose source** or **Change source** opens the repository connection. Choose **Check with Claude** or **Check with Codex** to read one published revision. **Direct** supports automatic scans across branches. Local Git history cannot verify a pipeline.
- **No matching remote commit** means the last fetched branch does not match the local commit. Check whether it was pushed and fetch the branch again. A push can start CI.
- **View run** opens the provider’s evidence. A newly failing job or test blocks readiness. If the same failures also occur on the base, the run still failed, but this check found no new failure. The host decides whether a merge is allowed.
- **Loop** identifies a Docker command that Nethos ran for this revision. **Agent reported** counts checks filed for this branch and commit. A Docker job inside GitLab or GitHub Actions counts through that provider. Independent commands stay separate and cannot verify a hosted run.

### Check the repository connection

In **Health → Branch risks**, choose **All risks → Merge conflicts** to see pairs that Git confirmed conflict. **Branch overlap** also includes shared files that may merge cleanly. Each comparison names both branches. Select a branch name to open its details. Choose the chevron or file count to expand the paths. Expanding another row closes the first. Choose **Review** to compare the commits, then **Back** to return to the list. A Git merge check examines the committed tips. Shared paths can also come from local edits or an agent's stated intent.

Confirm the branch beside the project name. Nethos uses a saved repository, a single matching Git remote or the base branch’s upstream. If the repository or account is unclear, open **Connected tools → Repositories → Manage** and check the full path. **Use as default** sets the target for new plans and trackers.

- **Codex** checks the selected base through compatible read-only tools. When the match is clear, Nethos remembers the connection after a successful read.
- **Claude Code** uses the repository path and the inputs needed for each read. A project check can use up to three Claude turns for GitLab or one for GitHub Actions. **Refresh on open** is optional and uses your Claude allowance. You can turn it off under **Manage**.
- **Direct** uses the provider API. For private access choose **Add token** and **Verify and save**. The token is stored in Keychain for the host. GitLab needs read_api and GitHub needs Actions read access.
- **Use local Git only** turns off remote CI, issue and MR checks for this repository. You can change the source later.

Expand **Permissions** under a repository to see what the last check verified. Your account, MCP server, plugin or token can allow metadata reads while restricting pipelines, Actions or job details. Health uses read access only. A failed check stays with the selected source. Check access there before retrying.

Publishing requires Git push access and permission to create a draft with the GitLab or GitHub CLI. That CLI can use a different account. You confirm publishing or closing a draft separately. Nethos never merges the draft.

**If Find open MRs returns 404**, check the project path in **Compare using**. GitLab can hide private projects from accounts without access. **View MRs in GitLab** opens the same target branch in your browser. Choose an available connection to retry the lookup, or open **Change source** for sign-in and Direct token options. Your browser and Git credentials are separate from Direct.

Nethos respects your saved choice across Overview, Health, branch reviews and Plan. A failed read never switches accounts. If an existing merge plan uses a different connection, review it before resuming checks.

**Check again** refreshes selected sources. Nethos keeps agent results in memory for up to 15 minutes. MR lists apply to the selected target branch. Pipeline results also require the same commit. Open the run link to inspect a failure. To check another published revision, choose **Check another branch** in Health or open its branch review.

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

For a thread whose status Nethos cannot determine, open **Health → Reader diagnostics**.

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

**Check repository access.** Open **Connected tools → Repositories**. Check the full path and the separate MR and CI access results. Choose **Manage** to change the connection or **Review sign-in** if prompted. After signing in through Claude or Codex, choose **Check again**. Local history remains available when a provider cannot read the pipeline.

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
