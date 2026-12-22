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
             "Choose <b>Back to tour → See overnight rules</b>. A rule answers Claude’s fixture question. The API decision stays with you. In <b>Activity</b>, select Claude’s reply to see the test result and delivery together.")
    t = step(t,2,"Find the rollout that depends on your answer",
             "In <b>Jira</b>, preview the comment for HARBOR-8. Choose <b>Open sample sprint</b> and expand HARBOR-7. Follow <b>Blocked by</b> to HARBOR-8. Choose <b>Open Codex question</b> to return to the conversation.")
    t = group(t, "Practice at your own pace",
              "Choose <b>Guide → Try sample workspace</b> to start from Home. The sample uses fictional projects. No real agent receives your reply and no Jira issue changes.")
    note(t, "Try it in your project",
         "Watch selected threads " + see("run") + "   ·   Review replies " + see("activity") + "   ·   Update Jira " + see("jira-updates"))
    foot(page)


def info():
    page = "info"
    t = start(page, "See why a story is waiting",
              "In <b>Plan → Sprint</b>, choose the circled <b>i</b>. The example shows a blocker outside the current filter. You can see the reason without switching boards.")
    left = shot(t, "guide-info.png", "HARBOR-7 is waiting for HARBOR-8. The latest comment explains which client needs the old response.", width=274)
    x, w = LEFT+294, WIDTH-294
    y = group(t, "Follow the blocker",
              "Open the story and choose <b>Blocked by</b>. Read the latest comment before asking someone for an update.",x,w)
    y = group(y, "See the steps",
              "Expand <b>How it works</b>. Use the menu to choose another task, such as <b>Post a verified milestone to Jira</b>.",x,w)
    y = group(y, "Return to work",
              "Press <b>Escape</b>. Your place in the sprint stays the same.",x,w)
    t = max(y,left)+14
    info_icon(LEFT, t-1)
    t = group(t, "The example follows the view",
              "In <b>Coordinate → Shared context</b>, the same button shows which agent received a decision. On <b>Home → Ask for a widget</b>, it shows which feature has the most blocked tickets.", LEFT+34, WIDTH-34)
    t = group(t, "Practice with a sample",
              "Choose <b>Guide → Tutorials → Plan</b> and select <b>Find the blocker behind a sprint story</b>. Use <b>Next</b> and <b>Back</b> at your own pace. Choose <b>Reference</b> for written instructions.")
    note(t, "Before you connect anything",
         "The examples use fictional projects. You can explore them without a Jira account. For a real issue update, check the destination and the proposed comment first. " + see("jira-updates"))
    foot(page)


def mapping():
    t = start("map", "Set up your first project","A Nethos project gathers related checkouts and threads under a name your team recognizes. Start with one repository you know well.")
    t = project(t)
    t = shot(t,"new-project","Select a discovered folder or enter its full path. Harbor API is a fictional example.",width=410,x=(W-410)/2)
    t = step(t,1,"Open Nethos on your Mac","Use a checkout you opened in Claude Code, Codex or Cursor. If scanning is off, choose <b>Review sources</b> to enable the readers you use. To practice, open the sample. " + see("sample"))
    t = step(t,2,"Choose the primary checkout first","Choose <b>+ New</b> in the sidebar. Enter the project name and select its main repository. Add related folders by full path. Check the thread counts, folder transfers and repository named in the preview, then choose <b>Save</b>.")
    step(t,3,"Choose the comparison branch","In the project header, confirm the local branch your team integrates into. <b>Automatic</b> follows the detected base. Choose <b>Rescan</b> to reread local activity. Check <b>Health</b> for differences between this checkout and the last fetched remote.")
    foot("map")


def reply():
    page = "reply"
    t = start(page, "Answer a request from Home",
              "In <b>Waiting on you</b>, click a question or press <b>Enter</b> to open its thread. If nothing needs an answer, resume work in <b>Recent sessions</b>.")
    t = group(t, "Catch up after a break",
              "After 30 minutes away, open <b>Daily summary → Since your visit</b>. Decisions come first, then reported failures and blockers. Follow a link to check the evidence.")
    t = group(t, "Check the branch and prepare your answer",
              "<b>Thread reported</b> names the branch in the conversation. <b>Checkout</b> shows the branch at the last scan. For a read-only child, open <b>Parent thread</b>. Choose an option or <b>Something else</b> to draft a reply. <b>Enable sending</b> applies to all projects and leaves the draft unsent.")
    t = choice_table(t, ("If the button says", "What happens"), [
        ("Send", "<b>Turn requested</b> starts a background turn. In Codex, <b>Received</b> confirms the message. <b>Working</b> confirms the turn started."),
        ("Live in Claude", "<b>Sent to inbox</b> means Nethos wrote to the chat. <b>Received</b> confirms the message appears in Claude. <b>Working</b> shows activity."),
        ("Queue for check-in", "Waits up to seven days for the agent to call <b>my_context</b> or <b>inbox</b>. Check <b>Delivery history</b> for a receipt or cancel a waiting message."),
    ])
    t = sequence(t, [
        ("Waiting for check-in", "The queue won’t wake an agent."),
        ("Returned at check-in", "The tool returned the text."),
        ("Check the outcome", "Read the agent’s new answer."),
    ])
    t = note(t, "Plans, permissions and multiple selections",
             "Open the original chat to approve a plan, grant permission or select several answers. If the link opens only the app, find the conversation by title and verify its branch.")
    group(t,"Leave a question for later",
          "Choose <b>More actions → Set aside</b>. Press <b>Escape</b> to return to the queue on Home. To bring back a deferred question, choose <b>Threads → Set aside → Restore</b>.")
    foot(page)


def sources():
    t = start("sources", "Connect an existing plan","Keep the format your team uses. Choose the matching reader under Plan → Trackers and inspect one familiar feature before relying on its totals.")
    t = group(t,"For a checklist already in Git","Turn on <b>Task lists in the repo</b>. The default reader recognizes files such as PLAN.md and ROADMAP.md with at least three checkboxes. A file becomes a feature. Choose one feature per heading if each section of a roadmap has its own owner.")
    t = ledger(t)
    t = group(t,"For a design document with a ticket ledger","Choose <b>Docs in the repo</b>. A file such as docs/compat/CLIENT_TICKETS.md can contain a Markdown table with <b>ID, Title, SP, Depends</b> and <b>Status</b> columns. Keep CLIENT_DESIGN.md beside it so the feature can surface the design. Point the file pattern at your ledger if its name differs.")
    t = group(t,"For teams using both docs and a live board","Open <b>Advanced mapping → Mirror ledger tickets</b>. Confirm the matching tracker for unique shared keys, or keep the work independent. Check the result on one known ticket. A story copied into a design ledger should count once in the release.")
    t = group(t,"For GitLab or GitHub Issues","Open <b>Connected tools → Repositories → Manage</b>. Confirm the repository and source. Choose <b>Track issues in Plan</b> and preview a familiar ticket before applying. CI and issue access can differ.")
    note(t,"Reopen this guide","Choose Help → Nethos Field Guide in the Mac app for an offline copy. Choose Guide → Try sample workspace to practice with fictional projects.")
    foot("sources")


def linked_evidence():
    t = start("linked-evidence", "Trace a blocker across tools", "A Claude thread asks how to cache a result. A Cursor thread owns a related change. Follow the connection and review your earlier decision before answering.")
    t = choice_table(t, ("Source", "Alpha project   /   Example"), [
        ("Claude", "<b>Make the cache faster</b><br/>Should I keep results in memory or write them to disk?"),
        ("Project plan", "<b>Cache release</b> depends on <b>Date library</b>, which is still open.<br/>Cursor is working on “Choose a date library.”"),
        ("Your decision", "<b>Cache policy · June 8</b><br/>Wait for the API review."),
    ])
    t = note(t, "What still needs an answer?",
             "The plan says which work is open. It doesn’t say whether the API review happened. Ask “Did the review settle whether we can store results on disk?”")
    t = step(t, 1, "Find the other work", "In <b>Threads → Needs you</b>, select a question. Open <b>Context → Show dependencies</b> to check which work this thread depends on.")
    t = step(t, 2, "Prepare a decision", "Choose <b>Ask about this thread → Review linked evidence</b>. Check the source and read date. Choose <b>Use these sources in Ask</b> and edit the question. To reply to the agent, return to the thread.")
    step(t, 3, "Keep just one shared conversation", "In the destination project, expand <b>Threads → Linked threads</b>. Find the title and choose <b>Link</b>. Later, <b>Open original</b> returns to its conversation. Removing the link only removes the project reference.")
    foot("linked-evidence")


def shared_context():
    page = "shared-context"
    t = start(page, "Share a project decision", "Codex has the compatibility rule. Claude needs it for the tests and Cursor needs it for the client guide. Share it once, then check who received it.")
    t = step(t, 1, "Name the behavior to protect", "Open <b>Coordinate → Shared context</b>. Choose <b>Set goal</b> or <b>Edit brief</b>. In Harbor, the goal is to ship API v2 while preserving the error format for older clients.")
    t = step(t, 2, "Share one verified answer", "In <b>Coordinate → History</b>, filter by <b>Replies to questions</b>. Open an answer, choose <b>Share with project…</b>, check the wording, then choose <b>Share decision</b>.")
    t = step(t, 3, "See who picked it up", "Open <b>Shared context</b> and check who received this version. The circled <b>i</b> shows an example.")
    left = shot(t, "context-help.png", "Only Codex has received this version.", width=276)
    x, w = LEFT+296, WIDTH-296
    y = group(t, "Codex received it", "Check that requests with the API v2 header get the new format. Older clients still need the original response.",x,w)
    y = group(y, "Claude is waiting", "Use <b>Ask a thread</b> to request the legacy test result. The question waits for Claude’s next check-in.",x,w)
    t = max(y,left)+12
    t = group(t, "Verify the outcome", "In <b>Requests → Review reply</b>, compare the reply with the test output. If a thread has never checked in, inspect its changes directly before relying on them.")
    note(t, "Enable check-ins", "Open <b>Connected tools → Advanced connections and agent permissions → Set up an agent</b>. Review the command and check-in instructions before use.")
    foot(page)


def widget_app():
    page = "widget-app"
    t = start(page, "Design an interactive widget",
              "Which branches need a reply? Open <b>Home → Ask for a widget → Agent workload</b>. Choose <b>Waiting</b>, then <b>Codex</b>. The info button shows a worked example.")
    left = shot(t, "widget-canvas.png", "Three of the six waiting threads are in Codex. All three report the same branch.", width=278)
    x = LEFT + 298
    y = group(t, "Try your own data",
              "Choose <b>Preview with my data</b>. Check the projects and counts in <b>Source data</b> before choosing <b>Add to Home</b>.", x, 222)
    y = group(y, "Build without a model",
              "In a project, open <b>Overview → Ask for a widget → Browse templates → Branch directory</b>. Search by name. The total follows your search. Shared commits can count on several branches.", x, 222)
    t = max(y, left) + 5
    t = step(t, 1, "Describe one interaction",
             "Try “Group open Plan tickets by feature and status. When I select a feature, show ticket counts by owner.” Check <b>Designer</b>, then choose <b>Create preview</b>.")
    t = step(t, 2, "Check the source and save",
             "The model designs the view. Nethos supplies the rows. Use <b>Chart &amp; HTML</b> to change the layout. Set <b>Widget settings → Refresh</b> and choose <b>Add to Overview</b>. The design survives restart. Schedules run while Nethos is open.")
    t = step(t, 3, "Ask about a number",
             "Choose <b>Expand widget → Chat → Ask</b>. Open the provider row and <b>Inspect outgoing context</b>. A chart selection leaves the outgoing rows unchanged. Filter them in chat, review recent turns and check the answer against the cited rows.")
    note(t, "What the app can do",
         "Combine search, sorting and charts. Scripts and external requests are disabled. File snapshots stay out of model chat. For connected tools, see " + see("project-widget") + ".")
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
    from tasks import tickets, ask, run, activity, loop, triage, workflow_map, project_widget, tool_widget, conflict_intent
    for page in (cover, contents, launch, sample, info, mapping, reply, guide_and_usage,
                 run, activity, sprint, jira_updates, scope, estimate,
                 tickets, sources, loop, triage, workflow_map, linked_evidence, shared_context,
                 conflict_intent, ask, widget_app, project_widget, tool_widget, setup, queue, evidence, explorer):
        page()
    pdf.save()
    print(OUTPUT)
