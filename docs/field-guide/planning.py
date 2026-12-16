# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

from figures import choice_table, epic, progress
from layout import foot, group, note, see, shot, start, step


def sprint():
    page = "sprint"
    y = start(page, "Follow the current sprint",
              "In Harbor, a rollout is waiting on a bug. Follow the blocker even while filtering by <b>To do</b>. The progress line still covers the whole sprint.")
    y = shot(y, "jira-sprint.png", "One of three issues is done. HARBOR-8 is in progress and blocks HARBOR-7.", max_height=232)
    y = step(y, 1, "Find the waiting work",
             "In the sample, choose <b>Plan → Jira → To do</b>. Open HARBOR-7 and follow <b>Blocked by</b> to HARBOR-8. Read Rae’s comment about the older client test, then choose <b>Back to HARBOR-7</b>.")
    y = step(y, 2, "Find the decision behind the blocker",
             "Choose <b>All</b>, then <b>Filters → Dependencies &amp; flags → Blocking others</b>. HARBOR-8 appears because it holds up the rollout. Expand it and choose <b>Open Codex question</b> to see the decision.")
    y = step(y, 3, "Connect your own project",
             "Choose <b>Plan → Trackers → Add source → Jira → Find projects in Codex</b>. Check the site, project, team board and issue count. Choose <b>Follow active sprints</b>, then open <b>Plan → Sprint</b>.")
    note(y, "When the sprint changes",
         "Nethos checks for the next active sprint automatically. Use <b>Refresh</b> after a board change. For release filters or other trackers, see " + see("scope"))
    foot(page)


def scope():
    page = "scope"
    y = start(page, "Choose what counts",
        "In <b>Plan → Trackers</b>, choose <b>Add source</b> or <b>Edit scope</b>. Preview a familiar epic before you rely on its totals.",
    )
    y = group(
        y, "Decide which source to follow",
        "At startup, Nethos looks for Jira, Linear, Slack, Gmail and Outlook in Claude and Codex. Check <b>Connected tools</b> for available connections. A listed tool still needs access to your project. Choose <b>Check again</b> after signing in.",
    )
    y = group(
        y, "Match the way the team plans",
        "For a Jira release across projects, choose <b>Use Jira API</b>. Select the keys that own the epics and their stories. Clear the active sprint filter for a release across sprints. In Linear, choose <b>Track in Plan</b> and use the API connection to select teams and projects.",
    )
    y = epic(y)
    y = shot(
        y, "scope-preview",
        "Harbor’s release preview includes three stories. WORK-102 has no estimate yet.",
    )
    note(
        y, "Verify before saving",
        "Choose Preview scope and expand a familiar feature. Check its ticket IDs and statuses against the source. "
        "Here, one ticket is done and two are open. Known estimates cover 3 points done and 5 open. Choose <b>Apply to project</b> when they match.",
    )
    foot(page)


def estimate():
    page = "estimate"
    y = start(page, "Read a forecast",
        "Open an epic in <b>Plan → Features</b>. Check <b>Where it stands</b> for remaining work. Expand <b>Activity</b> to compare tracker completions with Git history.",
    )
    y = group(y, "Compare stories with points",
              "The team has now estimated WORK-102 at 4.5 points and marked it done. Expand <b>Schedule</b> to inspect the estimates. Here is the revised scope for the compatibility rollout.")
    y = choice_table(y, ("Ticket", "What changed"), [
        ("WORK-101", "The team finished the header documentation. Its 3 points count toward completed work."),
        ("WORK-102", "Client verification now contributes 4.5 completed points. It previously had no estimate."),
        ("WORK-103", "The 5-point rollout is still open. It represents one story out of three and 40% of the estimated work."),
    ])
    y = progress(y) + 16
    y = group(
        y, "Refresh and compare",
        "Choose <b>Refresh Jira</b> or <b>Refresh Linear</b>. A partial or failed read leaves <b>Last complete read</b> unchanged. "
        "Choose a Jira ticket title for its description and up to five recent comments.",
    )
    y = group(
        y, "Read the work remaining",
        "If one team has no reliable completion history, report the remaining stories. Keep teams’ point scales separate. A date based on another team’s pace can mislead the release owner.",
    )
    note(
        y, "What a date means",
        "Target is your chosen date. A forecast needs at least three full days and three dated ticket completions for each group with work left. "
        "P50 and P85 are the dates by which 50% and 85% of 2,000 replays of the observed daily pace finish, assuming the same scope and capacity.",
    )
    foot(page)
