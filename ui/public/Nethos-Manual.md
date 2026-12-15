# Nethos desktop manual

One Mac app that shows what Claude Code, Codex, and Cursor are doing across your git
branches and worktrees, plans the work at the feature level, forecasts it from the agents' real
pace, watches the base branch's health, flags drift, and answers questions about it.

Nethos scans each tool's **local** session store, maps every session to
the git checkout it ran in, and folds all worktrees of a repository into one project. So
`~/.claude/worktrees/x`, `~/.codex/worktrees/90a1/acme`, `~/.cursor/worktrees/acme/lf8e`
and the main checkout all show up under **acme**. When you ask a model a question or connect
a tracker, the selected provider receives the context or requests needed for that feature.

**Phone monitoring is optional.** The standard desktop install works without a phone or VPN. See [Away access](../../docs/away-access.md) for the separate experimental companion.

Threads, branches, checkouts, base health and cleanup need nothing but git and the tools
themselves. Planning (features, tickets, forecasts) reads whatever you already track work in:
checklists in a PLAN.md, GitHub Issues, Linear, Jira, or ticket ledgers in the repo. See
[Where features come from](#where-features-come-from).

[Try the Harbor walkthrough](../../docs/harbor-walkthrough.md) to set up an optional review, rank waiting questions, challenge a finding on two branches and save an interactive view. It uses fictional data and works with model review off.

The [illustrated field guide](Nethos-Field-Guide.pdf) walks through a fictional release, from mapping a checkout to replying to a thread and explaining a forecast. The desktop app includes the same guide under **Help → Nethos Field Guide**.

### Start with a connection you already have

In **Connected tools**, use **Show for** to choose a project. **Check again** refreshes the list after a sign-in. Select **Set up for Home**, check **Read through**, then choose **Preview read → Save source**. An available tool can still lack permission for one channel or mailbox. A saved view keeps matching summaries on this Mac. Reusing a saved view on Home does not run the read again.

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

## Run it

The source build needs macOS, Node 22.12 or later, and git. The packaged Mac app includes its runtime. Install at least one of Claude Code, Codex or Cursor to see local coding threads.

```bash
npm ci
npm run app        # build and open the desktop app
npm run package    # build and verify a locally signed Mac app in release/Nethos-darwin-<arch>/
npm run serve      # headless: prints a private localhost URL for a browser
npm run dev        # API on :4317 + hot-reloading UI on :5173
npm run scan       # one-off scan summary in the terminal
npm test           # fixture and integration tests
```

## Welcome and desktop guide

**What is Nethos?** Formerly CrossOver, it groups coding conversations by project and connects them with Git, decisions and checks. Start with a question that affects another person or thread. Check the evidence before sending a reply or acting on a recommendation.

**Which help should I use?** For directions, use **Guide → Ask a question → Local handbook**. For a live question such as “Which branch is blocking our rollout?”, check the project and use **Ask**. To collect an owner’s explanation, choose **Coordinate → Shared context → Ask a thread**. Only the last path queues a question for the original thread.

On first launch, the colored threads form the guide while Nethos reads local sessions. On return, the robot works at its laptop until the workspace is ready. **Skip intro** or **Escape** skips the animation. Reduce Motion shows a still guide.

New Home layouts put **Needs you** and **Projects** first. **Customize** reveals layout controls and the sample workspace. In a project, the **info** button at the right of the tabs explains the selected view. Choose **Guide → Browse the handbook** for examples with expandable screenshots. [See navigation](handbook/harbor-navigation.png) · [See contextual help](handbook/harbor-merge-help.png) · [See the handbook](../../docs/harbor-handbook.png)

**To practice the current task**, open **Info → Tutorial** beside the project tabs. From anywhere in the main workspace, choose **Guide → Tutorials**. Pick a page and, if a menu appears, a task. For instance, **Plan → Track a Jira epic in active sprints** shows how the filters combine. The Linear and Markdown examples use their own controls.

- Choose **Play** to follow the highlights automatically or **Next** and **Back** to step through them. Selecting a sample row pauses playback. With a row focused, use the left and right arrow keys.
- **Replay** starts the example again. **Reference** shows written instructions. In the handbook you can enlarge the example screenshots. **Escape** closes the tutorial.
- The controls inside the fictional Harbor example only change the lesson. They never send messages, change tracker settings or run a merge. To use the real controls, return to the workspace.

On first use, the walkthrough shows a fictional project. Jump between chapters or follow them in order through project setup, chats, shared context, a project loop, branch review, merge order, widgets, optional tools and usage. The **Read the … guide** link opens the illustrated page for that chapter. Close the handbook to return to the same step. On the final screen choose **Open workspace** or **Try sample workspace**.

- **For directions**, choose **Sidebar → Guide → Ask a question**. Local handbook answers run on your Mac. A how-to gives you a starting path and numbered steps. **Show** highlights the starting control. Under **Handbook references**, select a page for instructions and an expandable sample screenshot. Home and project Ask also offer a handbook reference for recognized Nethos how-to questions.
- **For a model answer**, choose **GPT · Codex** or **Claude · API key**. The provider receives your question, relevant guide text and screenshot captions, the view and the current project name. Including a selected chat’s title and reply excerpt is optional. **Claude Code · copy brief** prepares a handoff for you to review.
- **To browse or replay**, choose **Guide → Browse the handbook** or **Take a walkthrough**. The Mac **Help** menu also opens the handbook and the offline field guide. If you hide the launcher, restore it under **Settings → Show guide**.

| Try asking the guide | Where the answer takes you |
|---|---|
| Where do I start without connecting any accounts? | **Home → Explore sample workspace**. Choose **Customize** first if hidden. |
| How do I give this guide to an agent? | **Guide → Agent guide → Copy agent guide**. Review the text before pasting it into a chat. |
| How do I connect Claude Code to Nethos? | **Connected tools → Advanced connections and agent permissions → Set up an agent** shows the local setup command. |
| What should I check first today? | **Home → Needs you** leads to the waiting question. |
| How do I share a decision? | **Coordinate → Shared context**. Review an answer in **Decisions** before sharing. |
| Why is my request still queued? | **Shared context → Requests** distinguishes a pending check-in from a missing reply. |
| How do I copy decisions to AGENTS.md? | **Coordinate → Decisions**. Check the selection count, including items hidden by filters. |
| Does a clean Git merge mean I can ship? | **Health → Branch risks → Branch overlap**. Confirm both behaviors and combined CI. |
| What do I do after GitLab merges the first MR? | **Plan → Merge order**. Update your base, choose **Check now** and inspect the pipeline. |
| How much Claude or Codex usage is left? | **Sidebar → Sources → provider balance** for the account’s observation and reset times. |
| Can I watch for conflicts while I work? | **Settings → Background checks**. Choose a project and two branches, then **Check readiness → Follow new commits → Watch for 1 hour**. [See all three permissions](../../docs/intelligent-integration.md#background-checks). |
| Can I combine two finished features without interrupting their owners? | **Coordinate → Project loop → Intelligent integration**. Check the commits, confirm both goals and choose tests. [Try the walkthrough](../../docs/intelligent-integration.md#walkthrough). |
| How do I compare two conflicting branches? | **Project → Health → Branch risks → Branch overlap** for the file tree, patches and thread evidence. |
| How do I chart monthly commits on my base branch? | **Home or project Overview → Ask for a widget → Create preview** to verify branch and date scope. |
| How do I share this widget with a teammate? | **Saved widget → Edit → Share saved widget → Copy configuration**. The recipient chooses **Ask for a widget → Import widget**. |
| Where can I turn off notification pop-ups? | **Sidebar → Notifications → Notification preferences**. The bell keeps the list available. |
| Can I check my agents from a phone? | **Settings → Away access** pairs a separate, optional companion. Choose projects and a time limit. **Sharing status → Stop sharing** ends access. |

### Give an agent product knowledge

Choose **Guide → Agent guide** to preview the [standalone product reference](Nethos-Agent-Guide.md). **Copy agent guide** copies only public instructions to the clipboard. Paste it into the assistant you choose. It needs no project connection to explain Nethos. For example, ask “Where can I check whether both older and newer clients still work, and what result would be sufficient?”

The reference describes the product. **Connected tools → Advanced connections and agent permissions → Set up an agent → Tell your agents to check in** is a different block for a connected coding agent. In **Coordinate → Decisions**, the **Copy … for AGENTS.md** button can include real project decisions. Search preserves a selection in this view. Check the count before copying. If a selected item changes, choose again. With nothing checked, up to 25 matching answers are included. Agent notes require explicit selection.

## The record, the command and the tool server

Nethos keeps a **record** of agent work across Claude Code, Codex and Cursor: which thread is on which branch, what collides, what merged, what was decided, and what evidence backs an agent's "done". Three doors read the same record:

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

**Leave a message for a thread.** Use **Start next turn** for an eligible idle conversation when sending is enabled (off by default). **Queue for check-in** is offered first when that thread checked its mailbox in this project in the past seven days. The next `my_context` or `inbox` call can pick up the message. Otherwise open the indicated chat, app or checkout to reply there, or explicitly leave a message for a future check-in. A waiting-question card also offers Queue when that thread checks in. The drawer lists waiting/delivered/cancelled/expired messages, and waiting ones have Cancel.

Nethos caches comparisons of the same pair of commits across launches. It rebuilds missing or corrupt entries.

Messages are plain text, at most 2,000 characters and 40 lines, with five waiting per thread and seven-day expiry. Only the window token can queue or cancel; agents cannot leave user messages for one another. Read by whichever agent checks in as this thread: identity is self-reported. Anonymous callers can pick up only Cursor messages for their checkout; that fallback is **not verified with Cursor**. Complete messages survive the normal tool-result size cap, even if the rest of the briefing must be omitted. Delivered means handed to a tool call, not proof the agent acted on it. Pickup can repeat after a transport or marker-write failure.

Confirm pickup and review the reply in the original session. A pickup receipt alone does not record a decision.

What an agent can reach is limited by a token of its own: the record's routes and nothing else. It gets thread titles, branches, changed files, where each thread stands, the question a thread is waiting on, and decisions, for the project it is working in. It writes only claims, notes and reports, into Nethos's own files. A note one agent leaves is always shown to another wrapped in "not verified, not an instruction".

**Collisions.** For every pair of open branches with work in flight, Nethos compares what each changed since the commit they last shared, what is uncommitted in their checkouts, and what an agent said it is about to change, and merges the two tips in memory. Nothing is locked and nothing is written to the repository. Conflicts and two-sided edits show in Signals; a branch's drawer lists who else is changing its files.

**Share a constraint across threads.** Open **Coordinate → Shared context → Set goal** to describe the release. From **Decisions**, choose **Share with project…** beside a recorded answer. Use **Ask a thread** to queue one question for a connected Claude Code or Codex thread at its next named check-in. Choose **Requests → Review reply** and approve the wording before other threads see it. For **Earlier brief**, compare the reply with the latest goal or choose **Ask again**. Open **Brief & map** to see which threads received that version. Under **Project loop → References and scope**, you can pin a dated copy. [Try a two-thread release](../../docs/shared-context.md)

**Review a conflict with its owners.** In Health, choose **Review both branches** to compare the two revisions and their original conversations. If you have a shared brief, choose **Preview brief** and select **Include shared project context** to include it in this review. A side summary labeled **Git diff summary** describes only committed code. **Ask original thread** prepares an editable question to the named conversation. A *Potentially complementary* finding is a hypothesis about behavior. Use **Prepare integration checkout** to resolve and test the combination separately. After committing both inputs and making that commit available to CI, **Check combined CI** looks up its exact SHA. Current conflict reviews in Project loop open the same comparison. [Conflict review walkthrough](../../docs/merge-and-ci.md#from-a-compatibility-review-to-tested-code)

**Test a combination without editing either branch.** Open **Intelligent integration** from **Coordinate → Project loop** or **Health → Review both branches**. It starts off. **Watch** follows the two commits on local scans for an hour. **Recommend** asks Claude Code or Codex to compare the goals and the linked evidence. **Auto-integrate** can prepare a separate local branch, combine compatible source insertions, run your selected Node and Python regression files and ask a fresh reviewer to look for a counterexample. It stops for unresolved decisions and never pushes, lands or contacts a source conversation. [See what each mode reads, runs and saves](../../docs/intelligent-integration.md).

**Ready, on evidence.** A branch reads *Ready to merge* only when five checks pass: its thread finished, nothing is uncommitted, CI passes (or fails only where base does), it merges into base cleanly, and nothing in progress collides with it. Idle and clean but unproven reads *Idle, not verified* or *Idle, not ready*, with the reason. CI is only asked where you connected it. The branch drawer's **Review packet** puts what the agent says beside what is true and lists where they disagree; **Copy** gives it as Markdown.

## What you get

Use the **ⓘ** at the right of a project's tabs for a short guide to the view you are in. It follows the selected section in Coordinate, Plan and Work. In Project loop, the header names the project and shows whether a preview is running. Expand the selected thread count to see the saved conversations and branches.

In **Project loop → Set up workflow**, choose **Decision reviewer** to let Claude Code or Codex review a waiting question or conflicting branches against your goal. The review card names the branch revisions, quotes its evidence and gives you the answer, question or check to consider next. **Pin your answer** carries your decision into the next review. [Decision review walkthrough and design](../../docs/workflow-decision-review.md)

In **Health → Branch risks → Branch overlap**, each comparison names both branches. Open either one for its review or expand the file count for the paths behind the finding. A Git merge check examines the committed tips. Shared paths can also come from local edits or an agent's stated intent.

| Tab | Shows |
|---|---|
| **Home** | Every project at once, and where Nethos opens. Sections you pick, move and resize (*Customize*): the numbers, what needs you, project cards, code branches across projects, a timeline of the last week, and sections fed by one source (Slack threads that mention you, Jira, Google Drive, Gmail). The sidebar folds to a rail (`⌘\`). See [docs/inbox-and-home.md](../../docs/inbox-and-home.md). |
| **Tools hub** | Select a project and review which account can read on demand, supply widgets or refresh in the background. [Setup and examples](../../docs/tools-hub.md) |
| **Connected tools** | Find available services by project. Check which provider supplies a read. Advanced connections and agent permissions includes Tools hub and coding agent setup. |
| **Appearance** | Choose Light, Dark or Match the system from the sidebar or Settings. Light uses a warm paper surface and terracotta actions. Dark uses charcoal panels and indigo actions. Turn on *Glass* in either theme for translucent panels over a soft colour backdrop. In Settings → Appearance, choose a sky backdrop for the sidebar and header. Sunrise, Daylight, Blue hour and Aurora work with any display mode. Follow local time changes the sky at 5 am, 9 am, 5 pm and 9 pm. Off is the default. The sidebar is docked on the left and folds to a rail of icons (`⌘\`); `⌘K` searches projects. Kept in `data/appearance.json`. |
| **Overview** | What changed since you last looked, base-branch health, open threads and branches, what is ready to merge, tickets done this week, the Now+Next forecast, features in flight with their target health, and one lane per tool. Ask for a project-only widget under the numbers, or pin a question from Ask to Overview. |
| **Coordinate** | Threads waiting on you, with drafted replies; what each thread is doing; which feature waits on which; a timeline of what changed; and the decision log. See [Coordinate](#coordinate). |
| **Plan** | Velocity, a burn-up of progress over time, features by lane or by area with target health, the dependency graph, the merge order, a what-if forecaster, and the trackers features come from. See [Planning](#planning). |
| **Work** | Open branches or open threads, with state, tools, ahead/behind and uncommitted files. Close what you no longer want tracked. **Clean up** lists checkouts that can go and uncommitted work nobody is on; see [Clean up](#clean-up). |
| **Health** | Is the base branch healthy: CI pipelines, local sync, recent landings and reverts, and branch risks (drift). See [Base health](#base-health). |
| **Inbox** | Filter saved Slack, email or issue activity by source and time. Select a source to see its freshness, edit or pin it. |
| **Ask** | Chat with an agent about the project or one branch. *Edit notes* opens the project's memory note. |

Click any branch for its detail drawer: sessions (with their recent messages), each checkout
with uncommitted files and *Open in Cursor / Terminal / Finder*, commits not yet in base,
most-changed files, and an **Ask about this branch** button. Click any feature for its drawer:
progress, what's left (tickets, expected dates and their basis, trend, open follow-ups), the
ledger's resume pointer, dependencies, branches, ticket order and tickets.

**Since you last looked.** Coming back to a project after half an hour or more, Overview opens
with a strip of what changed while you were away: tickets done (and on which features), features
finished, branches landed on base, threads that handed back, and threads that asked you something
(and how many still wait). Each part opens the tab with the detail. It counts threads, not events,
and reaches back a week at most.

**A thread's branches, grouped.** A Claude thread starts on its own `claude/…` branch and often
cuts more as it goes: `feature/…`, `fix/…`, an `integrate/…-into-base` branch to land it, and its
subagents' `worktree-agent-…` branches. In Overview's Claude lane those show as one card under the
thread, with a count of what is not merged and what is merged into the base branch, the open
branches as a tree (each under the branch it was cut from), and the finished ones folded away
(*merged*, *no commits* for a branch the thread never committed to, *closed*, or *no longer in this
repo*). The family comes from the thread's own transcript: every record names the branch it was
written on, and git's output names each branch made (`Switched to a new branch`, `Preparing
worktree (new branch …)`). Transcripts are read once and then only what was added, kept in
`data/cache/claude-trails.json`; the first read of a large one happens in the background. The
lanes hold only work still going: a card shows while one of its branches is not merged, and a
thread whose branches have all landed moves to the recap.

**Merged this week.** Under the lanes, a table of what landed on the base branch in the last 7
days, by the thread it came from: each branch, how it landed (*merge commit*, *fast-forward*, or
*rebased copy* when its commits reached base as cherry-picked or rebased copies) and when. With
**Done** picked, the same table replaces the lanes and covers the whole window, closed branches
included. Landing times come from base's own history: each commit on its first-parent line, and
what each merge brought in, so a branch is dated by the base commit that took it in. The remote's
copy of base (`gitlab/main_stable`, `origin/main`) counts too, so a branch merged by a merge request
there and then synced is dated by the merge request; syncs between the two are not landings.
Merges of branches deleted since are listed by their merge commit's subject (`Merge branch 'x'`,
`land feature/x`, `… (claude/x) into base`). A branch with nothing of its own (made from base and
never committed to, or only fast-forwarded to base) is *no commits*, not merged: git's reflog says
so when it has one, and a branch whose head is a base commit it didn't make counts as one.

**Side chats.** A Claude desktop side chat ("Side chat", "btw: …") is its own transcript that
starts with a copy of its parent's; it is filed under its parent and hidden with the subagents,
so it doesn't stand in for the thread or claim its branches.

**Choose a base branch** in the project header or in **Settings → This project → Base branch**.
Select any existing local branch, such as `team/integration`, to measure ahead/behind counts,
merged work and drift against it. Linked worktrees share the choice. In a project that covers
several repositories, the menu applies to the primary repository shown in the header.
**Automatic** follows the main checkout's branch when available, then tries the remote default
and common local branch names. If a saved branch disappears, the menu shows the fallback and
remembers the choice in case the branch returns. Changing this preference leaves Git's checkout
and remote default in place.

**A thread, anywhere.** Click a thread's title wherever it shows (Overview's lanes and family
cards, *Merged this week*, Work → Threads, Coordinate, a branch's drawer) for its drawer: the phase
(working, asked you, finished, stopped), tool, the model and effort it is set to, turns, branch and
folder, its last message in full with its option buttons, your last message, the recent exchange
and any side chats. *Open this chat* requests a conversation by its recorded native ID. Some clients can open only an
app or checkout. The button names that destination so you know when to select the chat yourself.
In a reply box, ⌘↵ runs the primary delivery action. Work → Threads lists every thread with where it
stands and what it last said.

Filters on Overview and Work: tool chips (⌥-click to isolate one), **Open / Working / To merge /
Stalled / Done**, text search, and a toggle for subagents, reviewers, side chats and scripted runs (hidden
by default so 1,700 Codex subagent threads don't drown out the 20 conversations you started).

**Ask across projects, and widgets you ask for.** Home has a box that answers one question across
every project in a few seconds, from a digest of all of them, and *Pin to Home* keeps an answer as
a brief that rewrites itself.

**Design a widget.** Open **Ask for a widget** on Home or a project’s Overview. Type your own request
or select an example to edit, then choose **Create preview**. For example, ask “Show remaining estimated points by epic
for open tickets.” Open **Designer** to choose a Claude Code or Codex model for this widget. The initial selection comes from Settings.
Nethos validates the requested fields, filters and chart type, then calculates the preview from
the selected projects. The preview explains the calculation and flags missing evidence or
incompatible estimate scales.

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

To build a graph with its own interface, try **Ask for a widget → Browse templates → Monthly commit explorer**. Select a month on the chart or filter the rows to narrow the graph and its breakdown together. A custom layout can combine Vega-Lite layers, linked selections, tooltips and local controls with HTML details, meters and tables. Nethos supplies the rows from the configured source. The preview runs on this Mac, and the same saved definition renders new data after refresh.

**Edit → Remove from dashboard** pauses refresh and moves the widget to **Ask for a widget → Removed widgets** on that dashboard. **Restore** brings back its design, settings and cached brief or connector result. On Home it also restores the saved card size and position when space permits. To erase the local definition and cached result, choose **Delete… → Delete permanently** in Removed widgets. Source tickets, Git history and copies you exported are independent of the widget.

### Chat with an expanded widget

On **Home** or a project’s **Overview**, open a saved card with **Expand widget → Chat**. You can close the panel to give the view more room. Opening the panel makes no model request.

![Harbor branch chart alongside an answer citing mobile and api](handbook/harbor-widget-chat.png)

1. **Ask** a question. In this fictional Harbor example, try “Which branch is furthest ahead? Compare it with the next one.” Expand the citation count and check mobile (14) against api (12). A valid row reference can still support a mistaken conclusion. Commit counts alone cannot tell you which change is ready.
2. Choose **Edit view** and try “Keep the data. Build a searchable directory with expandable details and a live total of commits ahead.” Select **Preview**. Search for mobile and check that the total falls from 51 to 14. Ask for another change to refine the pending view. While a preview is visible, questions refer to it.
3. Use **Compare saved** and **Show preview**. Choose **Apply** to replace the saved view, or **Discard**. If the data changed, reload and review it again. **Versions → Preview undo → Apply** brings back the previous design with current data. Use the regular **Edit** button for project scope, tool connections and refresh settings.

**Check what goes to the model.** Open the provider row above the message box. Select a provider and model or use Settings, then choose **Inspect outgoing context**. The request includes your message, widget definition fields and column names. Ask includes source rows and the source note by default. Visual selections do not narrow those rows. Use the chat filter to narrow them or turn them off. If the panel shows partial data, narrow the request before drawing conclusions. Edit view includes the layout and defaults to omitting rows. Both modes can include up to six recent turns with that provider and model, which may quote earlier data. Row and history opt-outs on completed turns carry over. After a filtered request, reopening starts with row sharing off for that mode. Check the options before sending. A locally installed CLI can send data to its provider.

**What survives a restart?** The Mac stores up to 20 completed turns with cited excerpts, a pending preview definition and up to 10 earlier designs per widget. Reopening a preview recalculates it. Unsent text, running requests, search terms and open disclosures are temporary. **Clear chat** under the provider row clears the conversation. Remove and restore retain it. Permanent deletion removes the local widget and its history. Changing project scope or the connected source can reset history. Shared configurations omit the chat and versions. Review any text in the design itself before sharing.

The model can compose interactive plots, HTML and CSS around a widget’s available data. Nethos supplies search, sorting, summaries and local controls. A generated view cannot run its own scripts, call a tool or gain access to another project. To add a new source, use the widget builder and review its permissions.

### Share a widget with a teammate

For a picture of the current figures, choose **Copy image** (the picture icon on a saved card), then paste into Slack or an email. The PNG includes the title and capture time in the current theme. Use **Save PNG** if clipboard access is unavailable. Copying the dependency overview includes the entire map at a readable scale. Opening a feature first gives you a snapshot of its direct dependencies instead.

To share a reusable widget that updates on a teammate’s laptop, send its configuration. [Try a branch directory and review what the exported file contains](../../docs/sharing-widgets.md).

1. On a saved card, choose **Edit → Share saved widget**. Review the title, any brief prompt and the configuration. Choose **Download JSON** or **Copy configuration**. You can attach the file in Slack or paste its contents into a message.
2. On the receiving laptop, open the destination project’s **Overview → Ask for a widget → Import widget**. Home offers the same import for portfolio charts. Choose the file or paste the configuration. Map any project-specific filters to local values.
3. Choose **Preview widget**, then **Add to Overview** or **Add to Home**. The chart uses the recipient’s current work. A brief uses their configured provider and quick model when they choose **Preview with my model**. A connected-task widget asks them to select their own tool or snapshot, set its project and filters, and verify the open and finished values.

The export omits source rows, saved answers, chat history, earlier versions, provider accounts and connection credentials. Review the title, brief prompt, layout text, labels and field names for private wording before sending. The recipient owns their saved copy and its refresh schedule. Later edits on one laptop apply only there. [Tickets by status](../../docs/examples/tickets-by-status.nethos-widget.json) · [Waiting vs running agents](../../docs/examples/waiting-vs-running.nethos-widget.json).

## Projects

A project is what the sidebar lists and every tab is scoped to. By default each git repository
is one, with its worktrees and clones. **+ New** names a project of your own and maps folders to
it: every Claude, Codex and Cursor thread whose folder is inside one belongs to it, whatever each
tool calls its project. The picker lists the folders the tools work in, busiest first, with each
tool's thread count and the name Codex gives the folder; *Add another folder* takes any path.
**Map folders** on a repository makes it a project of yours, prefilled; **Edit project** renames,
remaps or removes one. *N threads in no project · Map them* opens the same picker.

- A folder is in one project only; picking it in another moves it.
- With a repository among its folders, the project is that repository's (the first one you
  picked): branches, plan, health and the coordinator's records come from it and keep their id,
  so mapping or renaming loses nothing. Threads from the other folders show alongside.
- With no repository it is just threads, grouped by folder; Health and the branch filters hide.
- Projects live in `myProjects` in `data/settings.json`. Removing one changes nothing in the tools.

## Open work only

Every branch gets one state. Only open states show by default; **Done** is one click away.

| State | Means |
|---|---|
| Working | A session is open on it now. |
| In progress | Unmerged commits or uncommitted files, and activity in the last few days. |
| Ready to merge | Has commits, clean, idle 2h+ (`work.readyIdleHours`). |
| Stalled | Unmerged and idle 5+ days (`work.stalledDays`). |
| Merged *(hidden)* | Nothing left to merge into the base branch, or the branch is gone. |
| Closed *(hidden)* | You closed it in Nethos. |

"Unmerged" means commits the base branch has no copy of. Work often lands rebased or cherry-picked, which
leaves the original branch ahead in git's eyes; a commit counts as landed when base has the same patch,
or a commit with the same author, author time and subject (rebase and cherry-pick keep all three).
Merge commits don't count, except on a branch that is nothing but a merge: its conflict resolution
may be the one thing base lacks. The `+N` beside a branch counts the same way.

**Closing** a thread or branch (row action, branch drawer, or *Close all stalled*) only stops
Nethos tracking it. Nothing changes in Claude Code, Codex, Cursor or git. New activity
brings it back on its own: a newer message in the thread, or a new commit on the branch.
Reopen from **Done**.

## Clean up

Agents leave checkouts behind: a busy repository collects hundreds. **Work → Clean up** checks every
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

## Project chats

Open a project and choose **Chats** to read or reply to its Claude Code, Codex and Cursor sessions. Chats awaiting a question or approval appear first. Search by title, branch, feature, tool or recorded client (for example, `codex terminal`). Search also includes related chats and automated runs. The selected conversation and its draft stay attached to that thread as you move between Chats and Coordinate in the same window.

Chats can display the same charts, cards, diagrams and tables described under [Asking](#asking) when the recorded reply includes their source.

Choose **View image** to preview a linked PNG, JPEG, GIF or WebP inside the project (up to 6 MB). Web images open on request. A diagram’s source stays available, including when a diagram uses unsupported syntax or a transcript is incomplete. Use **Open in Claude** or **Open in Codex** for provider-specific interactive output and native approvals.

## Coordinate

[See a message move through the queue and three agents work on one feature.](../../docs/thread-queue-and-project-coordination.md)

A coordinator looks at every open thread after each refresh (about every 90 seconds) and
reads where it stands from the end of its transcript and what the tool reports:

| Phase | Means |
|---|---|
| Working | The tool says it is busy, or its turn is still running. |
| Asked | Its turn ended on a question for you: one it posed with options (Claude's question tool, a Codex question, a Claude desktop next-step box), or a closing question or request for your decision. |
| Approval | The tool holds it for you: a permission prompt, a dialog, a plan to accept. Only counted while the tool has the thread open; Cursor leaves these flags on chats abandoned weeks ago. |
| Finished | Its turn ended and asks nothing. |
| Stopped | A turn was interrupted part way. |
| Quiet | Nothing in the lookback window (3 days by default). Not listed. |

**Waiting on you** lists each asked or approval thread as a card: the question, its options as
buttons, and an answer box. *Draft a reply* has the configured agent write the answer from your
rules, the feature's design docs (read from base), earlier decisions and what the other threads
are doing. The draft comes back with a confidence, its sources, and **Your call** when those
don't settle it (scope calls, anything destructive, conflicting decisions). Open the thread to see its available reply actions. Approvals are
answered in the tool itself.

**Decisions.** When a thread's next message shows you answered, the question and answer are
logged with the thread, branch, commit and feature, and whether the answer was typed in the
tool, drafted here, or sent from here. Answers you gave in the tools in the last few days are
picked up on first look. The log feeds the drafter and the Ask tab's digest, so "why did we
decide X" is answered from it.

**Project loop** is optional. Open Chats for a single conversation or Coordinate → Threads for the project queue. When several sessions share a deliverable, choose **Coordinate → Project loop → Set up workflow**. Enter a goal and a review check. Under **Show threads**, choose a feature from Plan or a branch and checkout, inspect the matches and select them together or individually. **Save without starting** keeps a draft workflow on this Mac. **Start preview** observes your selected sessions for the time you choose.

For an overnight workflow, open **Coordinate → Project loop → Start preview** in the Mac app. Choose an end time and select **Keep this Mac awake during preview**. The header shows **Keeping Mac awake** once the desktop holds the system's idle-sleep assertion. The display can sleep. Keep Nethos running and the laptop lid raised. Each project can opt in separately. Pausing or reaching the last participating preview’s deadline releases the assertion. Quitting also releases it. Reopening restores eligible previews and waking the Mac refreshes project observations. Claude Code, Codex and Cursor still run their own sessions and handle their own approvals.

During a preview, **Map** shows the goal, references and participants. **List** shows every enrolled session with current questions and approvals first. Both views open the same thread and review evidence. If a thread moves, choose **Review scope change**, compare the saved and observed locations, then **Use observed scope** and save. Review any affected scope-specific goals and answer rules. Approvals stay with the native coding tool.

**Who waits on whom** is the dependency graph cut down to features with threads and what they
depend on. The **timeline** records queued and picked-up messages, questions, answers, threads finishing or stopping, a
feature's last blocker finishing ("Checkout API is done, so PAY can go ahead"),
features completing and branches merging.

**Rules** holds your guidance for the drafter (*Always / Never / Defaults*), and switches for
drafting automatically when a thread asks (capped per hour) and for sending.

**Sending** is off by default. With it on, a reply to a Claude or Codex thread that no app has
open runs the thread's next turn in the background (`claude -p --resume`, `codex exec resume`):
the reply lands in the same thread and the thread carries on unattended. Codex runs with your
Codex sandbox and approval settings; Claude refuses any tool its settings don't already allow,
since no one is there to approve it. An open thread is never sent to, since the open window
would not see the reply; nor is Cursor, which takes no messages from outside.

The thread drawer shows the exact recipient, the last recorded reply and the message history.
Use *Start next turn* for eligible idle sessions, *Queue for check-in* to leave a message for
the thread's next check-in, or open the named destination and write directly in its conversation. A check-in receipt
means Nethos handed back the message. The next reply appears as the transcript is observed.
*Review old threads* in Coordinate lets you choose an age within the scanned period and see
which old threads have landed, which still have work, and which need a decision. Hiding an
eligible thread from tracking is reversible in the app and keeps the original session and branch.

In **Inbox**, choose **Choose channels**, **Gmail or Outlook** or **Jira or Linear**. For another view, open **Manage sources → Add source**. Check **Read through**. For Slack through Codex, use **Find channels** with or without `#` or paste a channel ID. For Gmail through Codex, try a subject, recipient alias or body phrase. **Preview read** shows coverage and examples. **Save source** keeps the view.

The first Slack view becomes **Primary**. **Channel** reuses it for a new view. Select another Slack source and choose **Make primary** to switch. Select a message to open the reader. Use **Back** on a small screen. **Track** keeps it in **Tracking** while the message is in the saved results. Gmail and Slack detail reads depend on the verified tools. **Read conversation** can include other mail in the same thread. Open the original when only an excerpt is available.

**Summarize** sends up to 20 visible excerpts to the displayed provider. **Draft reply** uses the selected excerpt. Include the displayed text or the shared brief only when appropriate. **Auto drafts off** opens the email and draft preferences. Automatic suggestions use quota on opening a message. Review and **Copy draft** before leaving the Inbox. Nethos has no send action here.

Select a saved source to **Refresh**, **Edit** or **Pin to Overview**. **Unpin** keeps the source. **Done** hides an item until newer activity is seen. **Mute** hides future updates too. Under **Done and muted**, use **Restore**. Shared sources use **Project matching rules**. **Home → Customize → Explore sample workspace** walks through a handoff, Plan
mappings and Ask with fictional projects and simulated replies.

## Planning

Nethos plans at the feature level. Features and their tickets come from **trackers**,
which all produce the same three levels, so planning, velocity, forecasts and merge order work
the same whatever the work is tracked in.

### Where features come from

| Tracker | Setup | Area | Feature | Ticket | Done on |
|---|---|---|---|---|---|
| **Task lists in the repo** | none; one click | the file's folder | a plan file (`PLAN.md`, `docs/specs/search.md`), or each `##` section | a checkbox | the commit that ticked it |
| **GitHub Issues** | repo (or its remote); a token only if private | the repository | a milestone, a label with a prefix, or an issue with sub-issues | an issue | the day it closed |
| **Linear** | API key | initiative memberships, team, or none | a project | an issue at the configured counting level | its completed date |
| **Jira** | site, project keys, token | parent initiative, Jira project, custom field, or none | an epic or configured work type; Other work per project | a story/task/bug, or lowest work item | its resolution/category-change date |
| **Docs in the repo** | none (on by default) | the folder under `docs/` | a ledger file (`BILLING_V1_JIRA_BREAKDOWN.md`) | a table row or `###` heading | the ledger's commit column, else the last commit naming it |

Turn trackers on and set them up under **Plan → Trackers**; more than one can be on at once.
Choose a provider, discover the projects or teams you can access, and preview the exact scope
before applying it. Until one finds something, Plan opens with *Where does your work live?*,
which shows what the zero-setup task lists would find before you turn them on. Plan shows when
it last read each connected source and offers an immediate refresh.

### Track just the work you need

Open **Plan → Trackers** and choose **Add source** or **Edit scope**. For Jira and Linear, choose **Track work for forecasts** to configure the direct connection. **Set up an Inbox view** follows recent activity separately. New Jira and Linear
connections start in **Track only**. Choose **Track and create tickets** if you want the
tracker to offer creation and your account can write. Existing enabled connections keep
their previous setting.

- **Jira** · Choose **Find Jira projects**, tick the projects, then **Browse epics, sprints & issues**.
  Pick an epic or a higher-level item. **Follow active sprints on refresh** includes work in
  any active sprint in those projects. Pick a named sprint instead to keep the same sprint after rollover.
  For nested work, check **Feature work types** and **Group features by** in **Advanced mapping**.
- **Linear** · Choose **Find projects and teams**, select projects or teams, then **Browse cycles & issues**.
  Follow current cycles or pick a cycle that has visible project issues. Issues without a Linear project
  are outside this tracker. An empty current cycle can legitimately return zero.
- **Docs in the repo** · Choose **Browse Markdown files** and pick a committed plan on the base branch.
  Use a table with ID, Title, Story points and Status, or a heading like `## Jira 1 — Add route`
  followed by `Story points: 3` and `Status: In progress` on separate lines. Add a Markdown link to your design file
  using a relative path such as `specs/route.md`. Explicit file choices take priority over automatic discovery.
  Commit changes to the tracked base before refreshing.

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

**GitHub Issues** (off until you set it up). Leave the repository empty to use the github.com
remote. *Features are* `milestones` (default), `label:<prefix>` (`label:epic/` makes each
`epic/…` label a feature), or `parents` (each issue with sub-issues). Closed as completed is done,
closed as not planned is dropped, and labels mark the rest (`in progress`, `review`, `blocked`;
`sp: 3` for points). Public repositories need no token (GitHub allows 60 requests an hour without
one); for private ones paste a fine-grained token with read-only Issues access. GitHub Enterprise
takes its API address.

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

**Jira** (off until you set it up). Give it the site address, the project keys, and for Jira
Cloud your account email; then paste an API token (Atlassian account → Security → API tokens),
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
and an optional capacity field for separate teams. Results are kept for 5 minutes; *Read again*
fetches now. An optional JQL fragment narrows features and Other work. Incomplete traversal,
pagination or history remains visible and withholds dates. `JIRA_API_TOKEN` in the environment also works.

For a setup walkthrough with a tested release, before-and-after estimates and screenshots of the
Plan and epic views, see [Track a Jira epic from scope to delivery](../../docs/jira-epic-tracking.md).

**Create and trace tickets.** With **Track and create tickets** enabled, open *Create ticket*
in Plan or a feature drawer to review the
destination project, type or team, optional parent, and Jira fix version or Linear project
milestone. The drawer keeps the tracker link, read-back status and verification time under
*Ticket activity*. New tickets need to match your filters before they count. Assign the sprint
or cycle at the source, or add the new key to your shortlist and refresh.
A request with unknown acceptance stays in activity for review. The feature
timeline shows tracker start/completion and observed git landings separately from its target date.
Use the Tracker API for Plan reads and ticket actions. After the scope is set up, *Vendor MCP
access* connects to the official Jira Cloud or Linear server for supported ticket creation and
status checks. You can reuse a suitable scoped Jira Cloud token or Linear API key. Nethos
uses the Tracker API to verify all submitted fields on the resulting issue.

**Features.** One per ledger, Linear project, Jira feature work item or Other work bucket, plus any you add. Each sits in a lane (Now / Next / Later /
Parked / Done) that you set, in an order you set with ↑/↓. **Areas** rolls progress up by area.
Branches attach to features by the ledger's branch line, ticket or epic keys in the branch name
(`feature/AE-12-login` → AE-12), the feature key, or ticket IDs in the branch's session titles;
*Add to feature…* fixes the rest by hand. A Jira feature is in flight when one of its issues is
In Progress or In Review; a docs feature when its tickets were committed to recently.

**Feature dependencies.** Open **Plan → Dependency graph** for Now and Next, or **Coordinate → Threads → Feature dependencies** for features around current threads. Select a card to see its direct prerequisites on the left and the features that require it on the right. Select a neighbor to follow the chain. **All features** or Escape returns to your place on the overview. **Ticket dependencies** expands the open tickets inside a feature. The +, − and Fit controls resize the overview.

An arrow runs from a prerequisite to the work that depends on it. Select the feature to read the ticket keys, tracker link, plan entry or stacked branches behind that arrow. The stage is its position among the visible links. Features or tickets that depend on one another through a chain appear together in a **Circular dependency** group. The link count opens the underlying relationships and their evidence. **After loop** identifies downstream work whose order depends on that group. A missing blocker is named in the focused view. Work in the first column can still have dependencies outside the graph.

Jira uses directed issue links. If story PAY-12 is blocked by API-4 in another epic, Nethos draws an arrow from the API epic to the payments epic while the work is open. Teams with custom link names can set **Custom blocker link types** under the Jira tracker's advanced settings. An entry such as `10040=inward` identifies which side points to the prerequisite. Linear uses its blocking issue relations and groups the issues by their Linear projects. Epic membership, initiatives, and related issues alone do not establish an order. [Jira link directions](https://support.atlassian.com/jira-cloud-administration/docs/configure-issue-linking/) · [Linear issue relations](https://linear.app/docs/issue-property)

**Local branches and suggested order.** Expand this section in **Plan → Merge order** for a proposed branch sequence. Dependencies come first: stacked
branches, feature dependencies, and tickets that need a ticket only another branch has done. Then
what merges cleanly into base, your feature order, fewest real conflicts with the other ready
branches, and longest waiting. Conflicts are found by merging in memory with `git merge-tree`
(git 2.38+), against base and between ready branches that share files. The objects it writes go
to a scratch folder, so the repository is never changed. Below the list, an **integration build**
merges base plus each ready branch in that order and gives you the commands to build it in a new
checkout. Each row also shows the pipeline on the branch's tip commit, with failures split into
*same as base* and *new on this branch*. See [docs/merge-and-ci.md](../../docs/merge-and-ci.md).

**Landing plan.** Open **Plan → Merge order** or **Coordinate → Workstreams → Review merge order**. Choose **Set up plan** or **Edit plan**. Add local branches, or select **GitLab access → Find open MRs** and add the matching branches. Put prerequisites first, then choose **Save and check**. The numbered plan shows the next decision. Use the info button beside the project tabs for a short walkthrough. The active base must match the saved plan. A change pauses the plan until you restore the original base or confirm the new one in **Edit plan**.

**Ask about this plan** opens an editable question with an inspectable snapshot. Review the selected model before sending. If the snapshot has expired, return to Merge order and choose **Check now**. Draft questions and plan edits stay in the current window while you change tabs. [See the Ask example](handbook/harbor-plan-ask.png).

Expand **Evidence** to compare revisions and pipeline results. **Wait for base CI after each merge** holds the next step for a successful push pipeline on the exact merged commit. Turn it off for projects without these pipelines. GitLab access is read-only. Nethos can check every five minutes while running and share a step at the agent’s next check-in. Both options are off by default. [Release walkthrough and limits](../../docs/merge-and-ci.md#track-a-release-across-agents-and-branches)

**Target dates and health.** Set a target date on a feature in its drawer; it is kept in your plan
file, not the ledger. Nethos replays the feature's own recent days 2,000 times and gives the share
of runs that finish by the date: **On track** at 85% or better, **At risk** at 50% or better, **Off
track** below that or once the date has passed with tickets left. A feature with no pace of its own yet
says so rather than guessing. Health shows on the feature row, the Now chips on Overview, and the
drawer, with the reason in words. A Now feature with nothing done and no branch is marked *not started*.

**Progress over time.** Plan opens with a burn-up: tickets done against tickets in scope, day by day,
for Now + Next or for every feature. Done is rebuilt for past days from when each ticket was finished;
scope can't be, so Nethos records it once a day (`data/history/<project>.json`, 400 days kept) and
the dashed scope line starts on the first recorded day. Scope growth then shows as the line rising,
instead of hiding inside a flat percentage.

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

Confirm **Compare against** in the project header. Local Git history and branch risks work without a pipeline. For CI, check the displayed host and namespace under **Health → Pipelines → Connect directly for pipeline checks**. An SSH port belongs to the SSH transport. Verify the web address separately. If access fails, check the project path, host, account and read permission before retrying. A connected repository can have no pipeline on this branch. A chat connector does not grant direct CI access.

| Check | From |
|---|---|
| Pipelines | GitLab (`/api/v4/projects/…/pipelines`) and GitHub Actions, for the base branch on each remote. Private repositories need a read-only token (GitLab `read_api`; GitHub fine-grained *Actions: read*), pasted into the card once and kept in the macOS Keychain. `GITLAB_TOKEN` / `GITHUB_TOKEN` also work for gitlab.com and github.com (never for other hosts). |
| Branches waiting to merge | The pipeline on each ready or in-progress branch's tip commit. Failures base also has are marked *same as base*. On GitLab, failing tests are compared when the pipeline publishes test reports; otherwise failing jobs are. |
| Local copy | Ahead/behind each remote, last fetch, the main checkout's branch and uncommitted files. |
| Landings | Merges into base in 7 days, direct commits in 7 days, reverts in 14 days. |
| Branch risks | The drift rules below, limited to open branches. |

A failing check takes priority over a running check. **No CI verdict** means Nethos lacks a conclusive check. Verify the branch and commit before relying on a result.

## Asking

A project's **Ask** tab and Home's ask box share one composer: a single box, with its controls along the bottom edge.

- **Left, what the question is about:** the project (pick another to move there), the branch to focus on or the whole project, and **Ideas**. Choose an idea to fill the composer, edit the question, then press Enter to ask. On an empty Ask page, **Find blockers**, **Review changes** and **Plan a merge** suggest questions for the selected project or branch.
- **Right, how it is answered:** Quick or Deep, then one button that names what is connected, for example "Claude Code · Opus 5.5 · High". It opens a panel to choose the provider (Claude Code, Codex, or the Anthropic API, with the reason when one is unavailable) and, for Deep, the model, effort and context window.
- Enter sends; Shift+Enter makes a new line; the round button becomes Stop while an answer is running.

On Home the project button chooses which projects a Deep question reads.

Ask can combine a system diagram, a table and an interactive chart in one reply. Try **“Show me a random pie chart”** for a labeled example, or **“Chart the observed ticket counts by status and include the figures in a table”** for project data. You can also ask for cards with expandable details. A chart can include a selector or a brush when the model supplies one. **Copy image** captures the chart’s current view.

The shared reply viewer displays Markdown, Mermaid, SVG, inline-data Vega-Lite charts (`vega-lite`) and self-contained HTML/CSS views (`html-preview`). HTML code samples offer **Preview HTML**. Source stays available when a preview cannot render. The isolated views support local controls and disclosures. Scripts, external data and provider-hosted apps require their original environment. Chat visuals show the data in the answer. For a tracker that refreshes, **Pin to Overview** starts a widget preview.

## A thread's context and tools

Open any thread and its drawer shows, under the title, how full its context window is, what it runs in and how many MCP servers it has; **Context and tools** has the detail. All of it is read from the tool's own files when the drawer opens. No model is asked and no agent is started.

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

To attach dated evidence to a workflow, open **Coordinate → Project loop → Set up workflow** (or **Edit workflow**), expand **References and scope**, select the observation, and choose **Save without starting**. Select the new node in the map to inspect the source and date. A pinned observation stays as it was when selected.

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
