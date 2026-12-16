# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Walkthroughs for tracker writes, scoped questions and supervised project work."""
from layout import HERE, LEFT, W, WIDTH, foot, group, note, see, shot, start, step
from figures import release, sequence, status_table, RUST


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
              "Choose <b>Ask for a widget</b> on Home or Overview. Type a request or edit an example. Select <b>Create preview</b> and check the branch and dates. For connected tools, see " + see("tool-widget"))
    y = shot(y, HERE.parents[1] / "ui/public/handbook/widgets.jpg", "Harbor’s blocked tickets in a sample chart. Choose Preview with my data to check your own project.", width=415, x=(W-415)/2, max_height=211)
    note(y, "What leaves your Mac",
         "Scans are local. A question or written brief can send context to your model. To see what the digest contains, open <b>Ask → Context and notes → View the project digest</b>. Numeric widgets can refresh locally.")
    foot(page)


def run():
    page = "run"
    y = start(page, "Watch threads overnight",
              "Two agents are testing a billing change. You know which fixture to use, but only you can decide how long a renewal should wait. Start at <b>Home → Loops</b>.")
    left = shot(y, "loop-setup.png", "Harbor is set to watch two threads for eight hours. Monitor records questions locally.", width=272)
    x, w = LEFT+294, WIDTH-294
    t = group(y, "Choose who participates",
              "Enter a goal. Select threads, a whole project or <b>All projects</b>. Check the recipients in <b>Review loop</b>. New threads stay out of this run.", x, w)
    t = group(t, "Start with Monitor",
              "Choose a duration from five minutes to 12 hours. Keep Nethos running and your Mac awake with the lid open. Quitting pauses the run.", x, w)
    t = group(t, "Ask for advice",
              "<b>Suggest answers</b> sends the goal, branch and recent exchange to Codex or Claude Code. You decide what to send. Reviews use your account.", x, w)
    y = max(t, left) + 10
    y = group(y, "Write one answer for a routine question",
              "Enable <b>Coordinate → Rules → Send replies from Nethos</b>. In the loop, choose <b>Reply by rule</b>. Pair “Which fixture should I run?” with “Run the legacy retry fixture.” An exact match still needs the reviewer’s agreement. Permission requests and uncertain decisions stay with you.")
    y = group(y, "Require a test if it matters",
              "Select <b>Require a passing Docker test</b>. Supply a trusted local image pinned by digest, then enter the executable path and one argument per line. Nethos checks disk and memory, then runs one isolated test at a time against committed files without network access. A failed check holds the reply.")
    note(y, "Check the scope before starting",
         "Rules cover selected threads, including open questions. Loops skip questions you set aside. Choose <b>Review loop → Start automatic replies</b> only if the answer fits all of them. Each run allows up to 12 reviews and six reply attempts. A reply can resume work with the agent’s existing permissions.")
    foot(page)


def activity():
    page = "activity"
    y = start(page, "What happened while you were away?",
              "In <b>Home → Loops</b>, select the run and open <b>Activity</b>. Harbor’s retry check passed, but a renewal policy still needs a decision.")
    left = shot(y, HERE.parents[1] / "ui/public/handbook/loop-timeline.png",
                "Expand an event to inspect the original question, branch and commit.", width=255, inset=7, trim_right=7, trim_top=7, trim_bottom=7)
    x, w = LEFT+276, WIDTH-276
    t = group(y, "Start with the exception",
              "Select <b>Only decisions and errors</b>. Expand the renewal question. The current rule covers test fixtures. It says nothing about cancelling a customer’s renewal.", x, w)
    t = group(t, "Check the source",
              "Choose <b>Open thread</b> to read the full exchange. If the product policy is unclear, ask the owner before replying.", x, w)
    t = group(t, "Verify a delivery",
              "<b>Turn requested</b> or <b>Queued in Codex</b> records a handoff. <b>Reply visible in thread</b> means the new message appeared. Look for the agent’s answer or test result to verify the outcome.", x, w)
    y = max(t, left) + 10
    y = group(y, "Improve one rule for next time",
              "For a recurring, routine question, choose <b>Draft a rule for next time</b> and write the exact answer. To change a goal or test, choose <b>Use as template</b>. Check the recipients before starting a new run. <b>Pause loop</b> stops new actions but cannot recall a queued reply.")
    note(y, "Separate temporary updates from history",
         "Enable sharing for agents connected through Nethos MCP. Threads see project updates at check-in. Entries expire after four hours or when the loop ends. <b>Clear finished updates</b> removes completed entries. The activity timeline remains available locally.")
    foot(page)


def loop():
    page = "loop"
    y = start(page, "Preview a project workflow",
              "To inspect dependencies and branch evidence, choose <b>Coordinate → Project loop → Set up workflow manually</b>. For automatic replies, use <b>Open loops</b> instead. " + see("run"))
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
              "Check <b>Delivery history</b> for pickup before retrying. <b>Set aside</b> defers a question without cancelling queued messages. Choose <b>Coordinate → Review queue → Set aside → Restore to review</b> to return it. " + see("reply"))
    y = group(y, "An estimate looks wrong or has no date",
              "Refresh the feature’s tracker in <b>Plan</b>. Check the last complete read, included tickets and missing estimates. With little dated history, report the remaining work and target separately. " + see("estimate"))
    y = group(y, "The project is crowded with quiet threads",
              "Back in <b>Threads</b>, open <b>More actions</b> to keep a quiet thread in this project or stop tracking it. Restore it under <b>Stopped tracking</b>. Use <b>Coordinate → Review old threads</b> to review several together.")
    y = group(y, "Two threads are touching the same work",
              "Find both branches in <b>Coordinate → Workstreams</b>. Open a branch’s <b>Review packet</b> to check the agent’s handoff against merge, checkout and CI evidence. " + see("conflict-intent"))
    foot(page)

def workflow_map():
    page = "workflow-map"
    y = start(page, "Three agents, one release",
              "Open Coordinate → Project loop. In the fictional Harbor release, one team decision affects three tools. The map shows who needs that decision and where to review the work.")
    y = release(y)
    y = shot(y, "workflow-list",
             "List highlights the open question. Switch to Map to follow the same threads.", width=432, x=(W-432)/2)
    y = group(y, "Pin the decision from the meeting",
              "Choose <b>+ Meeting note</b>, enter a title and the agreed wording. Check the saved version. On an eligible thread, select <b>Review in Ask</b> to include the note as evidence.")
    y = group(y, "Inspect the evidence and brief one thread",
              "Select a thread in <b>Map</b> or <b>List</b>. Nethos saves the layout. For verified results, open <b>View branch evidence</b>. Choose <b>Prepare briefing</b>, check the recipient and checkout, then choose whether to include pinned meeting notes. Use <b>Copy briefing</b> and paste it in the intended chat.")
    note(y, "Read the workflow from a terminal",
         "In a mapped checkout, run <b>nethos workflow</b>. For structured output, run<br/><b>nethos workflow --project Harbor --json</b>. A paused loop shows its last review separately. Notes and proposed replies stay in the window.")
    foot(page)


def tool_widget():
    page = "tool-widget"
    y = start(page, "Build a task tracker",
              "Open the project’s Overview → Ask for a widget. Try “Track open and finished tasks from BugX” or choose Use a connected tool.")
    left = group(y, "Live read through Codex",
                 "Choose <b>Codex → Find tools</b>. Select a read-only listing tool, enter its project filter and choose <b>Read task fields</b>. "
                 "A compatible tool returns structured task rows.", LEFT, 248)
    right = group(y, "Import a snapshot",
                  "For Claude Code or Cursor, choose <b>Import tool result</b>. Enter the connection and tool names, then choose a JSON file "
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
