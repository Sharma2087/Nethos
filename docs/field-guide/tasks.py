# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Walkthroughs for tracker writes, scoped questions and supervised project work."""
from layout import HERE, LEFT, W, foot, group, note, see, shot, start, step
from figures import release, sequence, status_table, RUST


def tickets():
    page = "ticket"
    y = start(page, "Trace a ticket from Nethos",
              "Create the follow-up in your team’s tracker and keep the receipt in the project.")
    y = step(y, 1, "Choose where the work belongs",
             "In <b>Plan → Features</b> or an open feature, choose <b>Create ticket</b>. Select the destination project. "
             "For Jira, choose a work type and enter the parent epic key if applicable. For Linear, choose the team. "
             "Select the fix version or milestone when the work belongs to a release.")
    y = step(y, 2, "Create once, then verify",
             "Enter a title, check the destination and choose <b>Create in Jira</b> or <b>Create in Linear</b>. "
             "Open <b>Ticket activity</b>. The issue key opens the external record. <b>Verified in tracker</b> means Nethos read the ticket back.")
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
         "In the project’s <b>Inbox</b>, choose <b>Set up shared email</b>. Configure a shared Gmail or Outlook read once. "
         "Set matching rules for each project, using a distinctive name or ticket prefix, then check which cached messages appear.")
    foot(page)


def ask():
    page = "ask"
    y = start(page, "Ask at the right scope",
              "Ask about a single decision or save a view you can check each morning.")
    y = step(y, 1, "Ask about one conversation",
             "Choose <b>Ask about this thread</b>. Check the title and tool, then ask “What decision is holding this up?” Choose <b>Back to thread</b> to reply in that conversation.")
    y = step(y, 2, "Choose how much to inspect",
             "In <b>Ask</b>, choose a branch and select <b>Find blockers</b> to draft a question. Edit before sending. "
             "<b>Quick</b> uses the digest and notes. <b>Deep</b> can read history and transcripts with a supported provider. On Home, select Deep to choose individual projects.")
    y = group(y, "Keep a recurring question on your dashboard",
              "Choose <b>Ask for a widget</b> on Home or Overview. Type a request or edit an example. Select <b>Create preview</b> and check the branch and dates. For connected tools, see " + see("tool-widget"))
    y = shot(y, HERE.parents[1] / "ui/public/handbook/widgets.jpg", "The request specifies the branch, time interval and chart layers.", width=415, x=(W-415)/2)
    note(y, "What leaves your Mac",
         "Scans are local. A question or written brief can send context to your model. To see what the digest contains, open <b>Ask → Context and notes → View the project digest</b>. Numeric widgets can refresh locally.")
    foot(page)


def loop():
    page = "loop"
    y = start(page, "Set up a project loop",
              "Use Chats to answer one agent. When sessions from several tools share a deliverable, open Coordinate → Project loop → Set up workflow.")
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
              "Choose <b>Check for response</b> in the thread. Pickup happens at check-in. A newer reply confirms the agent responded. " + see("reply"))
    y = group(y, "An estimate looks wrong or has no date",
              "Refresh the feature’s tracker in <b>Plan</b>. Check the last complete read, included tickets and missing estimates. With little dated history, report the remaining work and target separately. " + see("estimate"))
    y = group(y, "The project is crowded with quiet threads",
              "In <b>Coordinate → Review old threads</b>, check <b>Recorded branches landed</b> before choosing <b>Hide from tracking</b>. New activity or <b>Undo last hide</b> restores it. For missing items, shorten the inactivity period or extend the scan window and rescan.")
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
    y = start(page, "Review a branch conflict",
              "Two agents add a route. Git flags the same file. Can both handlers survive, and what should happen to requests without a route type?")
    y = shot(y, "conflict-intent.png",
             "In the fictional Harbor project, both threads selected a default. The reviewer proposes dispatching on request type. The owner still needs to decide the fallback.")
    y = group(y, "Identify the requirements",
              "In <b>Health → Branch risks</b>, open a file and choose <b>Review both branches</b>. Expand the citations to read the code and the original conversations. Check each branch’s goal against the owner’s request.")
    y = group(y, "Ask the person or agent with context",
              "Choose <b>Ask original thread</b> to draft a question about the fallback. Refresh the evidence after the reply. Use <b>Prepare integration checkout</b> for a manual resolution.")
    y = group(y, "Test the proposed combination",
              "Open <b>Intelligent integration → Check readiness</b>. Watch unfinished branches. Once both goals are met, choose <b>Auto-integrate</b>. Check the goals and one test file for each branch, then choose <b>Build and test locally</b>.")
    note(y, "What earns a green check",
         "Inspect both source and combined results. Read the independent review. Nethos never pushes. Use <b>Check combined CI</b> once the exact candidate commit is available on the remote.")
    foot(page)
