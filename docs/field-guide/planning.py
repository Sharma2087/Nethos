# Copyright (c) 2026 Rahul Sharma and Nethos contributors
# SPDX-License-Identifier: MIT

from figures import epic, progress
from layout import foot, group, note, shot, start


def scope():
    page = "scope"
    y = start(page, "Choose what counts",
        "Open a project, then Plan → Trackers. Choose Set up for a new source or Edit scope for an existing one.",
    )
    y = group(
        y, "Connect the project’s source",
        "For Jira, enter the site, account details and API token. For Linear, enter the API key. "
        "Choose Find projects and teams. One local project can cover several Jira project keys on one site, or several Linear projects in one workspace.",
    )
    y = group(
        y, "Match the way the team plans",
        "In Jira, select the projects that own both the epics and their stories. Narrow by fix version for a release. "
        "In Linear, select projects and teams, then an initiative if needed. For a Markdown ticket ledger, choose Docs in the repo and match its files on the base branch.",
    )
    y = epic(y)
    y = shot(
        y, "scope-preview",
        "Harbor’s release preview includes three stories. WORK-102 has no estimate yet.",
    )
    note(
        y, "Verify before saving",
        "Choose Preview scope and expand a familiar feature. Check its ticket IDs and statuses against the source. "
        "Here, one ticket is done and two are open. The known estimates are 3 points done and 5 open. Choose Apply to project when the selection matches.",
    )
    foot(page)


def estimate():
    page = "estimate"
    y = start(page, "Read a forecast",
        "In Plan → Features, open an epic. Its Activity timeline shows when a ticket was completed in the tracker and when linked work landed in Git.",
    )
    y = shot(
        y, "feature-estimate",
        "A later read of the same fictional epic includes the third estimate and a second completed story.",
    )
    y = group(
        y, "Refresh and compare",
        "Choose <b>Refresh Jira</b> or <b>Refresh Linear</b>. A partial or failed read leaves <b>Last complete read</b> unchanged. "
        "<b>Latest ticket change</b> is the most recent update to a counted ticket.",
    )
    y = progress(y)
    y = group(
        y, "Read the work remaining",
        "The last story accounts for 40% of the estimated work. Compare each team’s scale separately and flag any missing estimates.",
    )
    note(
        y, "What a date means",
        "Target is your chosen date. A forecast needs at least three full days and three dated ticket completions for each group with work left. "
        "P50 and P85 are the dates by which 50% and 85% of 2,000 replays of the observed daily pace finish, assuming the same scope and capacity.",
    )
    foot(page)
