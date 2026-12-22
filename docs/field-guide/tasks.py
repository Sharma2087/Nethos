# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Walkthroughs for tracker writes, scoped questions and supervised project work."""
from layout import HERE, LEFT, W, WIDTH, foot, group, note, see, shot, start, step
from figures import bookings, overnight, release, sequence, status_table, RUST


def tickets():
    page = "ticket"
    y = start(page, "Trace a ticket from Nethos",
              "Use a Jira or Linear API connection with ticket creation enabled. The Codex sprint connection is read-only.")
    y = step(y, 1, "Choose where the work belongs",
             "In <b>Plan → Features</b> or an open feature, choose <b>Create ticket</b>. Select the destination project. "
             "For Jira, choose a work type and enter the parent epic key if applicable. For Linear, choose the team. "
             "Select the fix version or milestone when the work belongs to a release.")
    y = step(y, 2, "Create once, then verify",
             "Enter a title, check the destination and choose <b>Create in Jira</b> or <b>Create in Linear</b>. "
             "Open <b>Activity</b> in the feature or <b>Ticket activity</b> in the project. The key opens the issue. <b>Verified in tracker</b> means Nethos read the ticket back.")
    y = shot(y, "ticket-activity", "A receipt records when the ticket was submitted and when its details were last verified.")
    left = group(y, "Created · verification pending",
                 "Select <b>Verify</b> on the existing receipt. Check the issue key before doing anything else.", LEFT, 248)
    right = group(y, "Create not confirmed",
                  "Search the destination tracker for your title before trying again. The ticket may exist.", LEFT+272, 248)
    y = max(left, right) + 4
    y = group(y, "When your team uses vendor MCP",
              "In <b>Trackers → Vendor MCP access</b>, test the connection and save it. Choose <b>Vendor MCP</b> in the ticket form. "
              "Planning, discovery and full verification still use the tracker API connection.")
    note(y, "Bring relevant mail into the project",
         "In <b>Inbox → Manage sources</b>, choose <b>Set up email</b> under <b>Shared across projects</b>. "
         "Set matching rules for each project, using a distinctive name or ticket prefix, then check which cached messages appear.")
    foot(page)


def ask():
    page = "ask"
    y = start(page, "Ask at the right scope",
              "Ask about a single decision or save a view you can check each morning.")
    y = step(y, 1, "Ask about one conversation",
             "Choose <b>Ask about this thread</b>. Check the title and tool, then ask “What decision is holding this up?” Choose <b>Back to thread</b> to reply in that conversation.")
    y = step(y, 2, "Choose how much to inspect",
             "In <b>Ask</b>, open <b>Whole project</b> and choose a branch. Search by name in longer lists. Use <b>Ideas</b> to draft a question. "
             "<b>Quick</b> uses the digest and notes. <b>Deep</b> can read history and transcripts with a supported provider. On Home, select Deep to choose individual projects.")
    y = group(y, "Keep a recurring question on your dashboard",
              "Use <b>Home → Ask for a widget</b> to compare projects. For one project, start on <b>Overview</b>. Try a local chart on " + see("widget-app") + " or use a connected tool on " + see("project-widget") + ".")
    y = shot(y, HERE.parents[1] / "ui/public/handbook/widgets.jpg", "Harbor’s blocked tickets in a sample chart. Choose Preview with my data to check your own project.", width=415, x=(W-415)/2, max_height=211)
    note(y, "What leaves your Mac",
         "Scans are local. A question or written brief can send context to your model. To see what the digest contains, open <b>Ask → Context and notes → View the project digest</b>. Numeric widgets can refresh locally.")
    foot(page)


def run():
    page = "run"
    y = start(page, "Watch threads overnight",
              "Two agents are testing a billing change. You know which fixture to use, but only you can decide how long a renewal should wait. Start at <b>Home → Loops</b>.")
    left = shot(y, "loop-setup.png", "Harbor is set to watch two threads for eight hours. Monitor records questions locally.", width=272, max_height=242)
    x, w = LEFT+294, WIDTH-294
    t = group(y, "Choose who participates",
              "Select threads or branches. For one conversation, choose <b>Loop → This thread</b> in its header. Check the goal and recipients in <b>Review loop</b>.", x, w)
    t = group(t, "Start with Monitor",
              "Set 5 minutes to 12 hours. Leave Nethos open and your Mac awake with its lid raised. Quitting pauses the run.", x, w)
    t = group(t, "Ask for advice",
              "<b>Collect answers</b> asks Codex or Claude Code to suggest replies. Reviews use your account. You decide what to send.", x, w)
    y = max(t, left) + 10
    y = group(y, "Write one answer for a routine question",
              "Enable <b>Coordinate → Rules → Reply settings → Send replies from Nethos</b>. In <b>Auto-answer</b>, pair “Which fixture covers retries?” with “Run the legacy retry fixture.” Under <b>Rule matching</b>, choose <b>By meaning</b> for paraphrases or <b>Exact words only</b> for fixed wording.")
    y = group(y, "Decide what happens without a matching rule",
              "Turn on <b>Allow replies based on the goal</b>. A goal to record every retry can favor the full report over a recommended summary. Two reviews must independently pick the same option at 90% confidence or higher. Exact matching or a required Docker test disables goal replies.")
    note(y, "Check the scope before starting",
         "Check waiting questions in <b>Review loop</b> before <b>Start automatic replies</b>. A loop can reply after a turn ends. Live prompts and permissions stay with you. Each run allows 12 reviews and six reply attempts.")
    foot(page)


def activity():
    page = "activity"
    y = start(page, "What happened while you were away?",
              "In <b>Home → Loops</b>, select a run and find <b>Activity</b>. In this example, two questions got replies. One still needs a decision.")
    y = overnight(y)
    y = group(y, "Start with the question that needs you",
              "Choose <b>Needs you</b> and open the renewal question. Select <b>Open thread</b> to check the exchange before you decide how long a renewal can wait.")
    y = group(y, "See why the reviewer chose the report",
              "Choose <b>Back to activity</b>, clear the filter and open the 12:41 AM question. Compare <b>Goal</b> with <b>Other options</b>. Both reviews chose the full report.")
    y = group(y, "Verify a delivery",
              "<b>Awaiting confirmation</b> or <b>Queued in Codex</b> means a handoff. <b>Reply confirmed</b> means the message appeared in the thread. Check the next turn for results.")
    y = group(y, "Improve one rule for next time",
              "Choose <b>Add rule</b> or <b>Refine rule</b>. Review the question and reply before saving. That project can reuse the answer in a new loop under <b>Saved rules → Use rule</b>. The current loop stays unchanged. <b>Pause loop</b> cannot recall a queued reply.")
    note(y, "Separate temporary updates from history",
         "With sharing on, connected agents see updates at check-in through Nethos MCP. Updates expire after four hours or when the loop ends. Activity stays on this Mac.")
    foot(page)


def loop():
    page = "loop"
    y = start(page, "Preview a project workflow",
              "Open <b>Coordinate → Project loops → Workflow preview → Set up workflow manually</b>. To answer routine questions instead, choose <b>New loop</b>. " + see("run"))
    y = sequence(y, [
        ("Define the goal", "Name the acceptance check."),
        ("Select the threads", "Check each tool and branch."),
        ("Preview decisions", "Inspect the reviewer’s evidence."),
    ], RUST)
    y = group(y, "Describe what counts as done",
              "Enter the goal and a condition under <b>Ready for review when</b>. Choose <b>Use recorded branch checks</b> to have Nethos look for evidence at the branch’s current commit.")
    y = shot(y, "workflow-selection", "Alpha groups 28 sessions by feature. Each thread can be selected independently.")
    y = group(y, "Select the sessions you want to follow",
              "Under <b>Show threads</b>, choose a feature or checkout. Filter by name and review the tools and branches. Selecting a group adds visible matches to your earlier selections.")
    y = group(y, "Choose a decision reviewer",
              "Select <b>Claude Code</b> or <b>Codex</b> to review new questions and branch conflicts against the goal, pinned decisions and committed changes. <b>Start preview</b> allows up to four read-only reviews. Leave it off for ordinary thread observation.")
    note(y, "When a thread moves",
         "Choose <b>Review scope change</b> to compare the saved and observed locations. <b>Use observed scope</b> stages the change. Review any affected goal or answer rule, then save. A later move requires a fresh review.")
    foot(page)


def triage():
    page = "triage"
    y = start(page, "Where should you start?",
              "Start with the question holding someone up. Then check changed scope and clear completed work from your view.")
    y = group(y, "A workflow needs a judgment call",
              "Expand <b>Supporting evidence</b> for the goal, thread excerpts and Git changes. Choose <b>Pin your answer</b> to inform the next review, or <b>Open thread</b> to follow up. " + see("loop"))
    y = shot(y, "loop-decision.png", "In the fictional Harbor project, two branches change the default route. The reviewer asks which behavior to preserve.")
    y = group(y, "A queued message has no reply",
              "Check <b>Delivery history</b> for pickup before retrying. <b>Set aside</b> defers a question without cancelling queued messages. Choose <b>Threads → Set aside → Restore</b> to return it. " + see("reply"))
    y = group(y, "An estimate looks wrong or has no date",
              "Refresh the feature’s tracker in <b>Plan</b>. Check the last complete read, included tickets and missing estimates. With little dated history, report the remaining work and target separately. " + see("estimate"))
    y = group(y, "The project is crowded with quiet threads",
              "Back in <b>Threads</b>, open <b>More actions</b> to keep a quiet thread in this project or stop tracking it. Restore it under <b>Stopped tracking</b>. Use <b>Coordinate → Inspect threads</b> to review several together.")
    y = group(y, "Two threads are touching the same work",
              "Find both branches in <b>Coordinate → Workstreams</b>. Open a branch’s <b>Review packet</b> to check the agent’s handoff against merge, checkout and CI evidence. " + see("conflict-intent"))
    foot(page)

def workflow_map():
    page = "workflow-map"
    y = start(page, "Three agents, one release",
              "Open Coordinate → Project loops → Workflow preview. Follow the Harbor release decision across three tools and see who needs it next.")
    y = release(y)
    y = shot(y, "workflow-list",
             "List highlights the open question. Switch to Map to follow the same threads.", width=432, x=(W-432)/2)
    y = group(y, "Pin the decision from the meeting",
              "Choose <b>+ Meeting note</b>, enter a title and the agreed wording. Check the saved version. On an eligible thread, select <b>Review in Ask</b> to include the note as evidence.")
    y = group(y, "Inspect the evidence and brief one thread",
              "Select a thread in <b>Map</b> or <b>List</b>. Nethos saves the layout. For verified results, open <b>View branch evidence</b>. Choose <b>Prepare briefing</b>, check the recipient and checkout, then choose whether to include pinned meeting notes. Use <b>Copy briefing</b> and paste it in the intended chat.")
    note(y, "Read the workflow from a terminal",
         "In a mapped checkout, run <b>nethos workflow</b> or <b>nethos workflow --project Harbor --json</b>. A paused loop shows its last review separately. Notes and proposed replies stay in the window.")
    foot(page)


def project_widget():
    page = "project-widget"
    y = start(page, "Track data from a connected tool",
              "Open <b>Overview → Ask for a widget</b>. AtlasDesk is a fictional booking plugin. Replace it with your tool and name the records you want to count.")
    y = group(y, "Try this request",
              "“Use the AtlasDesk plugin to group the last 7 days of bookings at North by stage. Let me select a stage to see its share.”")
    y = bookings(y+3)
    y = step(y, 1, "Check the source",
             "Choose <b>Review sources</b>. The designer uses your request and the project’s saved list of tools and fields from Codex and Claude Code. Check the location and date range. Choose an account if several match. To correct a field, open <b>Fields and filters</b>.")
    y = step(y, 2, "Verify one number",
             "Choose <b>Preview widget</b> to read the selected source. Each Claude Code read uses a model turn. Select <b>Confirmed</b>. Check the count against <b>Source data</b>. <b>Returned records only</b> means the source could have more results.")
    y = step(y, 3, "Keep it on the page you use",
             "Choose <b>Show on → Plan</b>, then <b>Add to Plan</b>. Use <b>Arrange</b> to move it later. <b>Refresh</b> reads the latest seven days. Changing the chart or selecting a stage uses the figures already on screen.")
    y = group(y, "If the connection is missing",
              "Connect the plugin in Codex or Claude Code for this project. Choose <b>Check again</b> to continue with the same request. If Nethos couldn’t verify a connection, check sign-in and read access first.")
    note(y, "When a tool changes",
         "Choose <b>Refresh tools</b> to check for new fields or permissions. If the selected tool changed, review its filters and preview again before saving.")
    foot(page)


def tool_widget():
    page = "tool-widget"
    y = start(page, "Map task statuses for a tracker",
              "In <b>Overview → Ask for a widget</b>, choose <b>Use a connected tool</b>. Select <b>Task counts from a connected tool</b> to define which tasks count as finished.")
    left = group(y, "Live read through Codex",
                 "Choose <b>Codex</b>, a service and a read tool. Enter the project filter and choose <b>Read task fields</b>. "
                 "Use <b>Refresh tools</b> to find new tools or changed fields.", LEFT, 248)
    right = group(y, "Import a snapshot",
                  "In Claude Code or Cursor, select a listed connection. Enter the tool name, then choose a JSON file "
                  "or paste the result (up to 256 KiB). Select <b>Check imported fields</b>.", LEFT + 272, 248)
    y = max(left, right) + 2
    y = group(y, "Map the project and its statuses",
              "Choose the task list, a unique ID and the field that holds the status or labels. "
              "Select the project field and enter its exact key or label. For a live read, a project-specific tool input can also supply the scope. "
              "Enter the values that mean open and finished, one per line.")
    y = status_table(y)
    y = group(y, "Preview, then save",
              "Choose <b>Preview task counts</b>. For this example, expect one open, one finished and one unmapped task. "
              "<b>Completeness unconfirmed</b> means the source gave no evidence that every matching row was returned. "
              "Choose <b>Add to Overview</b> to keep the mapping and counts across launches.")
    y = group(y, "Know when the numbers changed",
              "For a live widget, choose <b>Refresh</b> or set a schedule in <b>Widget settings</b>. "
              "Hover over the time for the last successful read. A failed refresh keeps those counts and explains the error. "
              "For an imported snapshot, choose <b>Import update</b>, preview a new result and save it.")
    note(y, "Counting work from Gmail",
         "Use a project label and explicit workflow labels such as To do and Done. Map the label IDs returned by the tool. "
         "Read and unread describe mail state. A task needs its own completion label.")
    foot(page)



def conflict_intent():
    page = "conflict-intent"
    y = start(page, "Which branches conflict?",
              "Two agents change how the API handles a missing header. Before asking either one to rewrite code, check what Git compared and which behavior the release needs.")
    y = sequence(y, [
        ("Against base", "Can this change land alone?"),
        ("Between branches", "Can these two tips combine?"),
        ("Integration test", "Do both behaviors still work?"),
    ], RUST)
    y = group(y, "Start with the target",
              "Open the branch and check the local target commit. <b>All commits in</b> confirms the target contains that history, even through another branch. <b>Files match</b> or a matching patch can reflect a squash or cherry-pick. Check for uncommitted edits and compare the latest remote before deciding.")
    y = group(y, "Read the pair separately",
              "In a thread, expand the comparison for unmerged local branches active in the last 48 hours. Its file count describes the two committed tips. Both branches may merge cleanly into the base on their own and still conflict with each other.")
    y = group(y, "Check the proposed behavior",
              "In <b>Health → Branch risks</b>, expand the file count and choose a path. Compare both sides. A reviewer can receive code and thread excerpts. If you start a review, read the finding above each file and open <b>Evidence</b>. For Harbor, check both header values and the missing-header case.")
    y = group(y, "Test a candidate separately",
              "Where offered, <b>Set up integration test…</b> opens the setup. Review the goals and test files before confirming <b>Build and test locally</b>. Publishing a draft is a separate choice that can trigger remote CI. " + see("combined-checks"))
    note(y, "When one branch must land first",
         "Choose <b>Merge first…</b> in the thread and confirm the target. Other lanes can keep working. Connected agents see the hold at check-in. Git still allows external merges. Use <b>Clear priority</b> if the plan changes.")
    foot(page)
