# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Rebuild with Python, ReportLab and Pillow. All screenshots depict fictional projects."""
from layout import (BOLD, LEFT, MONO, OUTPUT, W, WIDTH, foot, group, label, note,
                    para, pdf, see, shot, start, step)
from front import cover, contents
from figures import choice_table, info_icon, project, sequence, ledger


def launch():
    page = "launch"
    t = start(page, "Run Nethos on your Mac",
              "Try the sample in a temporary profile or bring your own coding sessions together. You can start without a Nethos account.")
    t = group(t, "Before you start",
              "Use macOS 13 or later, Node.js 24 with npm, Git 2.38 or later for merge checks and the system sqlite3 command. Installation and the first build need internet access.")
    t = step(t, 1, "Download the source",
             "At <link href='https://github.com/Sharma2087/Nethos' color='#156553'><b>github.com/Sharma2087/Nethos ↗</b></link>, choose <b>Code → Download ZIP</b>. Unzip it. In Terminal type <b>cd</b> and a space, drag in the extracted folder and press Return. Check that it contains package.json. Review the source before continuing.")
    t = step(t, 2, "Install the dependencies",
             "Run <b>npm ci</b> once. Wait for it to finish, then choose one of the commands below. Both build a local Nethos.app. This build has a local signature and no Apple notarization.")
    t = choice_table(t, ("Run in Terminal", "Which workspace opens"), [
        ("npm run demo", "Try the fictional release with local readers and tool discovery off. Quit Nethos to discard the temporary profile before switching to your own projects. " + see("sample")),
        ("npm start", "Open your regular profile. Nethos looks for local Claude Code, Codex and Cursor histories and Git checkouts. Allow access only to folders you want to inspect. " + see("map")),
    ])
    t = group(t, "Know what stays on the Mac",
              "Settings, drafts and activity stay in a local profile. Keep the data folder and launch URL private. Opening the sample inside your regular workspace still leaves that profile running.")
    note(t, "What can leave your Mac",
         "On regular launch, installed coding tools may contact their providers during discovery. Model requests and connected services can send project context or issue updates. Check the account and scope before allowing access. Notifications are optional.")
    foot(page)


def sample():
    page = "sample"
    t = start(page, "Find the thread that needs you",
              "Claude is testing an API change and Cursor has the guide ready. Only Codex needs an answer. Find the question, branch, and ticket without reopening three apps.")
    left = shot(t, "first-look.png", "Find the Codex question while Claude continues the contract tests.", width=252, max_height=233)
    x, w = LEFT+274, WIDTH-274
    y = group(t, "Go straight to the question",
              "With Codex selected, choose <b>Try a sample reply</b>. Check the branch <b>feature/api-compat</b> and the issue HARBOR-8.",x,w)
    y = group(y, "Edit the draft",
              "Keep the original error format unless the request includes the API v2 header. Ask Codex to test both cases.",x,w)
    y = group(y, "Check for pickup",
              "Choose <b>Queue sample answer</b>, then <b>Simulate check-in</b>. Pickup tells you the reply reached the agent. You still need a test result.",x,w)
    t = max(y,left)+10
    t = step(t,1,"Compare the two overnight questions",
             "Choose <b>Back to tour → See overnight rules</b>. A saved rule answers Claude’s question about the test fixture. Only you can decide which error format the API should return. In <b>Activity</b>, check why Nethos held the Codex reply.")
    t = step(t,2,"Find the rollout that depends on your answer",
             "In <b>Jira</b>, preview the comment for HARBOR-8. Choose <b>Open sample sprint</b> and expand HARBOR-7. Follow <b>Blocked by</b> to HARBOR-8. Choose <b>Open Codex question</b> to return to the conversation.")
    t = group(t, "Practice at your own pace",
              "Choose <b>Guide → Try sample workspace</b> to start from Home. The sample uses fictional projects. No real agent receives your reply and no Jira issue changes.")
    note(t, "Try it in your project",
         "Watch selected threads " + see("run") + "   ·   Review replies " + see("activity") + "   ·   Update Jira " + see("jira-updates"))
    foot(page)


def info():
    page = "info"
    t = start(page, "Get help where you are",
              "In a project, choose the circled <b>i</b> beside the tabs. It follows the view you’re using, so you can learn one task without leaving your place.")
    left = shot(t, "guide-info.png", "The tutorial uses a fictional example. Follow the highlight one step at a time.", width=252, max_height=324)
    x, w = LEFT+276, WIDTH-276
    y = group(t, "For a quick explanation",
              "Choose <b>Reference</b>. Read what the view covers or review the selected tutorial as written steps.",x,w)
    y = group(y, "To see the steps",
              "Choose <b>Tutorial</b>. If a list appears, pick a task. Choose <b>Play</b> to watch or <b>Next</b> to move at your own pace.",x,w)
    y = group(y, "To inspect one step",
              "Select a sample row to pause. With the row focused, press the left or right arrow to move. Use <b>Back</b> to revisit a step.",x,w)
    y = group(y, "To try it for real",
              "Close help. Check the project and branch again before acting. Practicing in the tutorial changes only the example.",x,w)
    t = max(y,left)+12
    info_icon(LEFT, t-1)
    t = group(t, "Try it on a blocked story",
              "In the opening tour, choose <b>Jira</b>. Select the circled <b>i</b> beside <b>Plan → Sprint</b>. Follow HARBOR-7 to its blocker. Then choose <b>Post a verified milestone to Jira</b> from the tutorial list. The example sends nothing to Jira. " + see("jira-updates"), LEFT+34, WIDTH-34)
    note(t, "If you don’t have a project yet",
         "Choose <b>Guide → Tutorials</b> from the main window. For a specific how-to question, choose <b>Guide → Ask a question → Local handbook</b>. " + see("guide-and-usage"))
    foot(page)


def mapping():
    t = start("map", "Set up your first project","A Nethos project gathers related checkouts and threads under a name your team recognizes. Start with one repository you know well.")
    t = project(t)
    t = shot(t,"new-project","Select a discovered folder or enter its full path. Harbor API is a fictional example.",width=410,x=(W-410)/2)
    t = step(t,1,"Open Nethos on your Mac","Use a checkout you already opened in Claude Code, Codex or Cursor. A repository can bring in its linked worktrees. If you prefer to practice first, open the sample. " + see("sample"))
    t = step(t,2,"Choose the primary checkout first","Choose <b>+ New</b> in the sidebar. Enter the project name and select its main repository. Add related folders by full path. Check the thread counts, folder transfers and repository named in the preview, then choose <b>Save</b>.")
    step(t,3,"Choose the comparison branch","In the project header, confirm the local branch your team integrates into. <b>Automatic</b> follows the detected base. Choose <b>Rescan</b> to reread local activity. Check <b>Health</b> for differences between this checkout and the last fetched remote.")
    foot("map")


def reply():
    page = "reply"
    t = start(page, "Reply to the right thread",
              "Open a request on Home or choose <b>Threads → Needs you</b> in a project. Confirm the tool and branch. An inferred question may just be a suggestion, so read the latest exchange first.")
    t = group(t, "Find the conversation that owns the decision",
              "Expand the parent thread to inspect a subthread. <b>Background and history</b> holds extra logs. Use <b>Parent thread</b> to return from a child. If the child is read-only, check the parent for the active conversation.")
    t = group(t, "Read the action beside your draft",
              "Choose <b>Enable sending</b> once for all projects. Check the delivery option beside <b>Send</b>. Enabling this setting leaves the draft unsent.")
    t = choice_table(t, ("If the button says", "What happens"), [
        ("Send", "<b>Turn requested</b> starts a background turn. <b>Queued in Codex</b> means Codex accepted the follow-up. Check the transcript before retrying."),
        ("Check again", "Checks whether Send is available. If Claude has the chat open, reply there or close the chat before checking again."),
        ("Queue for check-in", "Holds the message locally for up to seven days. The agent must call <b>my_context</b> or <b>inbox</b>. Check <b>Delivery history</b> for a receipt or cancel a waiting message."),
    ])
    t = sequence(t, [
        ("Waiting for check-in", "The queue won’t wake an agent."),
        ("Returned at check-in", "The tool returned the text."),
        ("Check the outcome", "Read the agent’s new answer."),
    ])
    t = note(t, "An approval is still open",
             "Handle the approval in the original tool. If the link opens only the app or checkout, find the conversation by title and verify the branch before replying.")
    group(t,"Enable check-ins when useful",
          "Open <b>Connected tools → Advanced connections and agent permissions → Set up an agent</b>. Review the setup command and the suggested check-in instructions for your project before using them.")
    foot(page)


def sources():
    t = start("sources", "Bring an existing plan","Keep the format your team uses. Choose the matching reader under Plan → Trackers and inspect one familiar feature before relying on its totals.")
    t = group(t,"For a checklist already in Git","Turn on <b>Task lists in the repo</b>. The default reader recognizes files such as PLAN.md and ROADMAP.md with at least three checkboxes. A file becomes a feature. Choose one feature per heading if each section of a roadmap has its own owner.")
    t = ledger(t)
    t = group(t,"For a design document with a ticket ledger","Choose <b>Docs in the repo</b>. A file such as docs/compat/CLIENT_TICKETS.md can contain a Markdown table with <b>ID, Title, SP, Depends</b> and <b>Status</b> columns. Keep CLIENT_DESIGN.md beside it so the feature can surface the design. Point the file pattern at your ledger if its name differs.")
    t = group(t,"For teams using both docs and a live board","Open <b>Advanced mapping → Mirror ledger tickets</b>. Confirm the matching tracker for unique shared keys, or keep the work independent. Check the result on one known ticket. A story copied into a design ledger should count once in the release.")
    t = group(t,"For a team working from GitHub Issues","Set up <b>GitHub Issues</b> and choose milestones, labels with a common prefix, or parent issues as the feature level. The same Plan view can then show ticket progress alongside branch evidence.")
    note(t,"Reopen this guide","Choose Help → Nethos Field Guide in the Mac app for an offline copy. Choose Guide → Try sample workspace to practice with fictional projects.")
    foot("sources")


def linked_evidence():
    t = start("linked-evidence", "Trace a blocker across tools", "A Claude thread asks how to cache a result. A Cursor thread owns a related change. Follow the connection and review your earlier decision before answering.")
    t = shot(t, "linked-evidence.png", "In the fictional Alpha project, Ask shows the cache question, its dependency and a dated decision.", width=WIDTH * 0.79, x=LEFT + WIDTH * 0.105, inset=268, trim_top=42)
    t = step(t, 1, "Find the other work", "In <b>Coordinate → Review queue</b>, expand the waiting item, then <b>Show dependencies</b>. Check the feature link. Select a thread to read the original conversation.")
    t = step(t, 2, "Prepare a decision", "Choose <b>Ask about this thread → Review linked evidence</b>. Check the source and read date. Choose <b>Use these sources in Ask</b> and edit the question. To reply to the agent, return to the thread.")
    step(t, 3, "Keep just one shared conversation", "In the destination project, expand <b>Threads → Linked threads</b>. Find the title and choose <b>Link</b>. Later, <b>Open original</b> returns to its conversation. Removing the link only removes the project reference.")
    foot("linked-evidence")


def shared_context():
    page = "shared-context"
    t = start(page, "Share a project decision", "Codex has the compatibility rule. Claude needs it for the tests and Cursor needs it for the client guide. Share it once, then check who received it.")
    t = step(t, 1, "Name the behavior to protect", "Open <b>Coordinate → Shared context</b>. Choose <b>Set goal</b> or <b>Edit brief</b>. In Harbor, the goal is to ship API v2 while preserving the error format for older clients.")
    t = step(t, 2, "Share one verified answer", "In <b>Coordinate → History</b>, filter by <b>Replies to questions</b>. Open an answer, choose <b>Share with project…</b>, check the wording, then choose <b>Share decision</b>.")
    t = note(t, "Harbor’s decision", "“Send the new format only when the request includes the API v2 header. Without the header, return the original error format. Test both requests before rollout.”")
    t = step(t, 3, "See who picked it up", "Open <b>Check-ins</b> in <b>Shared context</b>. Look for the current version of the brief. Here is how to read three different outcomes in Harbor.")
    t = choice_table(t, ("Thread", "Evidence and next step"), [
        ("Codex · Migration", "Received this version. Check that both paths exist in the change before reviewing the release."),
        ("Claude · Tests", "Last checked in before this decision. Ask for test results once the new brief reaches the thread."),
        ("Cursor · Guide", "No check-in recorded. Read the guide changes directly to see which response format they describe."),
    ])
    group(t, "Ask for the missing evidence", "In <b>Shared context</b>, choose <b>Ask a thread</b> and ask which test covers the older client. The request waits for the named thread’s next check-in. Open <b>Requests → Review reply</b> and compare it with the test result before sharing.")
    foot(page)


def widget_app():
    page = "widget-app"
    t = start(page, "Build an interactive HTML app",
              "Which branches need a reply? Open <b>Home → Ask for a widget → Agent workload</b>. Choose <b>Waiting</b>, then <b>Codex</b>. The info button opens the tutorial.")
    left = shot(t, "widget-canvas.png", "Three of the six waiting threads are in Codex. All three report the same branch.", width=278)
    x = LEFT + 298
    y = group(t, "Try your own data",
              "Choose <b>Preview with my data</b>. In <b>Source data</b>, check the projects and counts before choosing <b>Add to Home</b>.", x, 222)
    y = group(y, "Build without a model",
              "In a project, open <b>Overview → Ask for a widget → Browse templates → Branch directory</b>. Search by name. The total follows your search. Shared commits can count on several branches.", x, 222)
    t = max(y, left) + 5
    t = step(t, 1, "Describe one interaction",
             "For a custom app, start a new widget. Try “Group open Plan tickets by feature and status. When I select a feature, show ticket counts by owner.” Check <b>Designer</b>, then choose <b>Create preview</b>.")
    t = step(t, 2, "Check the source and save",
             "The model designs the view. Nethos supplies the rows. Use <b>Chart &amp; HTML</b> to change the layout. Set <b>Widget settings → Refresh</b> and choose <b>Add to Overview</b>. The design survives restart. Schedules run while Nethos is open.")
    t = step(t, 3, "Ask about a number",
             "Choose <b>Expand widget → Chat → Ask</b>. Open the provider row and <b>Inspect outgoing context</b>. A chart selection leaves the outgoing rows unchanged. Filter them in chat, review recent turns and check the answer against the cited rows.")
    note(t, "What the app can do",
         "Combine search, sorting, expandable details and a chart. Scripts and external requests are disabled. File snapshots stay out of model chat. For connected task counts, see " + see("tool-widget") + ".")
    foot(page)


def guide_and_usage():
    page = "guide-and-usage"
    t = start(page, "Find the right control", "For directions about Nethos, choose <b>Guide → Ask a question</b>. The local handbook works offline and gives you a path you can follow in the app.")
    left = shot(t, "guide-answer", "A local handbook answer in a sample workspace. Show Sources points to the sidebar. The reference opens its illustrated page.", width=227)
    x, width = LEFT+252, WIDTH-252
    label(x,t+1,"Sample question",9.5,font=MONO)
    y = para(x,t+20,width,"“Where is my weekly subscription usage?”",19,22,font=BOLD)
    y = group(y+22, "Find your subscription balance", "Follow <b>Sidebar → Sources</b> and select the balance under Claude or Codex. The detail shows its reporting window, observation time and reset time.", x, width)
    y = group(y, "Check the observation time", "For Codex, select <b>Refresh usage</b>. For Claude, open <b>/usage</b> in Claude Code and choose <b>Reread snapshot</b> in Nethos. A badge marked <b>Last known</b> can be out of date. Branch and thread badges use the same account balance.", x, width)
    y = group(y, "Quiet a notification", "Open the sidebar bell and select <b>Notification preferences</b>. Turn off <b>In-app pop-ups</b> to keep new items in the bell. A waiting-thread item opens its conversation.", x, width)
    t = max(y,left)+10
    note(t, "Give an agent the product guide", "Choose <b>Guide → Agent guide → Copy agent guide</b> to copy public instructions without project data. If Guide is hidden, restore it with <b>Settings → Show guide</b>. To replay the tour directly on a Mac, choose <b>Help → Welcome tour</b>.")
    foot(page)


if __name__ == "__main__":
    from planning import sprint, jira_updates, scope, estimate
    from harbor import setup, queue, evidence, explorer
    from tasks import tickets, ask, run, activity, loop, triage, workflow_map, tool_widget, conflict_intent
    for page in (cover, contents, launch, sample, info, mapping, reply, guide_and_usage,
                 run, activity, sprint, jira_updates, scope, estimate,
                 tickets, sources, loop, triage, workflow_map, linked_evidence, shared_context,
                 conflict_intent, ask, widget_app, tool_widget, setup, queue, evidence, explorer):
        page()
    pdf.save()
    print(OUTPUT)
