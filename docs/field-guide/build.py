# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

"""Rebuild with Python, ReportLab and Pillow. All screenshots depict fictional projects."""
from layout import (BOLD, HERE, LEFT, MONO, OUTPUT, W, WIDTH, foot, group, label, note,
                    para, pdf, shot, start, step)
from front import cover, contents
from figures import project, sequence, ledger


def mapping():
    t = start("map", "Set up your first project","A Nethos project gathers related checkouts and threads under a name your team recognizes. Start with one repository you know well.")
    t = project(t)
    t = shot(t,"new-project","Select a discovered folder or enter its full path. Harbor API is a fictional example.",width=410,x=(W-410)/2)
    t = step(t,1,"Open Nethos on your Mac","Install Node 22.12 or later and Git. Run <b>npm ci</b>, then <b>npm run demo</b> to try fictional data. Choose <b>Explore sample workspace</b> on Home. Quit and use <b>npm run app</b> for your own projects.")
    t = step(t,2,"Choose the primary checkout first","Choose <b>+ New</b> in the sidebar. Enter the project name and select its main repository. Add related folders by full path. Check the thread counts, folder transfers and repository named in the preview, then choose <b>Save</b>.")
    step(t,3,"Choose the comparison branch","Open the project. In the header beside <b>base</b>, choose your team’s local integration branch or keep <b>Automatic</b>. Nethos measures merged work against that branch. Choose <b>Rescan</b> for fresh activity. Use <b>Edit project</b> to move a folder between projects.")
    foot("map")


def reply():
    t = start("reply", "Answer the right question","Open Home’s waiting item, or choose the project, then Coordinate → Threads → Reply. Check the thread title, tool and current question before you type.")
    pic_bottom = shot(t,"thread-reply","The current exchange stays visible. Expand Previous messages when you need the history.",width=270)
    x = LEFT+290
    y = group(t,"Start next turn","When direct delivery is enabled and supported, this starts a turn for the selected thread. Check for its response afterward.",x,230)
    y = group(y,"Queue for check-in","The agent can collect your message on its next <b>my_context</b> or <b>inbox</b> call. Use this when the agent checks in regularly.",x,230)
    y = group(y,"Reply in the original chat","Use the destination named on the button. A chat link requests that conversation. For an app or checkout, select the chat by title and type there.",x,230)
    t = max(pic_bottom,y)+12
    t = sequence(t, [
        ("Queued", "The agent stays asleep."),
        ("Picked up", "The tool returned your message."),
        ("Replied", "Read the agent’s new answer."),
    ])
    t = note(t,"When two windows open the same question","A notice shows when another window is editing an observed question. Your draft stays in its window. If the conversation advances, review the new question before reusing the text.")
    group(t,"Enable check-ins when you need them","Under <b>Connected tools → Set up an agent</b>, copy and run the Claude Code or Codex command in Terminal. To request regular check-ins, add the displayed block to the project’s AGENTS.md or CLAUDE.md. <b>Seen from agents</b> confirms a call. Cursor setup and pickup are unverified.")
    foot("reply")


def sources():
    t = start("sources", "Bring an existing plan","Keep the format your team uses. Choose the matching reader under Plan → Trackers and inspect one familiar feature before relying on its totals.")
    t = group(t,"For a checklist already in Git","Turn on <b>Task lists in the repo</b>. The default reader recognizes files such as PLAN.md and ROADMAP.md with at least three checkboxes. A file becomes a feature. Choose one feature per heading if each section of a roadmap has its own owner.")
    t = ledger(t)
    t = group(t,"For a design document with a ticket ledger","Choose <b>Docs in the repo</b>. A file such as docs/compat/CLIENT_TICKETS.md can contain a Markdown table with <b>ID, Title, SP, Depends</b> and <b>Status</b> columns. Keep CLIENT_DESIGN.md beside it so the feature can surface the design. Point the file pattern at your ledger if its name differs.")
    t = group(t,"For teams using both docs and a live board","Open <b>Advanced mapping → Mirror ledger tickets</b>. Confirm the matching tracker for unique shared keys, or keep the work independent. Check the result on one known ticket. A story copied into a design ledger should count once in the release.")
    t = group(t,"For a team working from GitHub Issues","Set up <b>GitHub Issues</b> and choose milestones, labels with a common prefix, or parent issues as the feature level. The same Plan view can then show ticket progress alongside branch evidence.")
    note(t,"Reopen this guide","Choose Help → Nethos Field Guide in the Mac app for an offline copy. Home → Explore sample workspace lets a teammate practice these decisions with fictional projects.")
    foot("sources")


def linked_evidence():
    t = start("linked-evidence", "Trace a blocker across tools", "A Claude thread asks how to cache a result. A Cursor thread owns a related change. Follow the connection and review your earlier decision before answering.")
    t = shot(t, "linked-evidence.png", "In the fictional Alpha project, Ask shows the cache question, its dependency and a dated decision.", width=WIDTH * 0.79, x=LEFT + WIDTH * 0.105, inset=268, trim_top=42)
    t = step(t, 1, "Find the other work", "Open <b>Coordinate → Threads</b>. On the waiting item, expand <b>Show dependencies</b>. The source explains the feature link. A named thread opens its recorded conversation.")
    t = step(t, 2, "Prepare a decision", "Choose <b>Ask about this thread → Review linked evidence</b>. Check the source and read date. Choose <b>Use these sources in Ask</b> and edit the question. To reply to the agent, return to the thread.")
    step(t, 3, "Keep just one shared conversation", "In the destination project, expand <b>Coordinate → Threads → Linked threads</b>. Find the title and choose <b>Link</b>. Later, <b>Open original</b> returns to its conversation. Removing the link only removes the project reference.")
    foot("linked-evidence")


def shared_context():
    page = "shared-context"
    t = start(page, "Share a project decision", "In Harbor, Claude is protecting older clients while Codex updates billing. Give both threads the same release condition and check who received it.")
    width = 404
    t = shot(t, HERE.parents[1] / "ui/public/handbook/harbor-context.png",
             "The project brief links decisions on the left to thread check-ins on the right.",
             width=width, x=(W-width)/2)
    t = step(t, 1, "Name the behavior to protect", "Open <b>Coordinate → Shared context</b>. Choose <b>Set goal</b> or <b>Edit brief</b>. Record that older clients must still be able to sign in.")
    t = step(t, 2, "Share one verified answer", "In <b>Decisions</b>, choose <b>Share with project…</b> beside the answer. Check the project and branch before choosing <b>Share decision</b>.")
    t = step(t, 3, "Ask for the missing evidence", "Choose <b>Ask a thread</b> and ask which test covers the older client. Check <b>Requests</b> for a reply. Compare it with the test result before sharing it.")
    note(t, "What a check-in proves", "A check-in shows that Nethos returned this version of the brief. The thread still needs to act on it. Check the combined result before deciding to merge.")
    foot(page)


def guide_and_usage():
    page = "guide-and-usage"
    t = start(page, "Find the right control", "For directions about Nethos, choose <b>Guide → Ask a question</b>. The local handbook works offline and gives you a path you can follow in the app.")
    left = shot(t, "guide-answer", "A local handbook answer in a sample workspace. Show Sources points to the sidebar. The reference opens its illustrated page.", width=227)
    x, width = LEFT+252, WIDTH-252
    label(x,t+1,"SAMPLE QUESTION",8.6,font=MONO)
    y = para(x,t+20,width,"“Where is my weekly subscription usage?”",19,22,font=BOLD)
    y = group(y+22, "Find your subscription balance", "Follow <b>Sidebar → Sources</b> and select the balance under Claude or Codex. The detail shows its reporting window, observation time and reset time.", x, width)
    y = group(y, "Check the observation time", "For Codex, select <b>Refresh usage</b>. For Claude, open <b>/usage</b> in Claude Code and choose <b>Reread snapshot</b> in Nethos. A badge marked <b>Last known</b> can be out of date. Branch and thread badges use the same account balance.", x, width)
    y = group(y, "Quiet a notification", "Open the sidebar bell and select <b>Notification preferences</b>. Turn off <b>In-app pop-ups</b> to keep new items in the bell. A waiting-thread item opens its conversation.", x, width)
    t = max(y,left)+10
    note(t, "Give an agent the product guide", "Choose <b>Guide → Agent guide → Copy agent guide</b> to copy public instructions without project data. Replay the introduction under <b>Guide → Take a walkthrough</b>. If hidden, restore it with <b>Settings → Show guide</b>.")
    foot(page)


if __name__ == "__main__":
    from planning import scope, estimate
    from harbor import setup, queue, evidence, explorer
    from tasks import tickets, ask, loop, triage, workflow_map, tool_widget, conflict_intent
    for page in (cover, contents, mapping, reply, guide_and_usage, scope, estimate,
                 tickets, sources, loop, triage, workflow_map, linked_evidence, shared_context,
                 conflict_intent, ask, tool_widget, setup, queue, evidence, explorer):
        page()
    pdf.save()
    print(OUTPUT)
