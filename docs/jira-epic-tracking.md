# Track a Jira epic from scope to delivery

Choose the Jira project once. Nethos asks Jira which sprints are active on each refresh, so you can keep the same setup when the next sprint starts.

## Set up the scope once

1. Open **Plan → Trackers → Add source → Jira → Find projects in Codex**. This uses the signed-in Atlassian connector in Codex for read-only access to one Jira Cloud project.
2. Check the site and project. Nethos can suggest the only visible project or an exact match. If several teams share the project, choose your board under **Follow active sprints from**.
3. Check the sprint and issue counts in the preview, then choose **Follow active sprints**. Plan includes standalone bugs and tasks in the sprint. A backlog story stays out even if it shares an epic with a sprint issue.

**What happens at rollover?** While the sprint view is visible, Nethos usually checks Jira every five to six minutes. Choose **Refresh** to check sooner. Between sprints the selection stays empty until Jira reports matching work. A failed read shows a warning and keeps the last complete results when available.

**Which issues count?** With no board selected, Plan includes active sprints across the project. Choosing a board limits the project’s issues to that board’s active sprints. Custom board filters can make Jira’s visible list differ.

**Already connected through Claude?** Claude can summarize Jira activity in Inbox. Plan needs Codex or the Jira API to verify sprint membership.

## Review the work

In **Plan → Sprint**, select a sprint if several are active. The progress line covers the selected sprint. **To do**, **In progress** and **Done** narrow the issue list. Open **Filters** to search by key or title and refine by type, assignee or workflow status when available. These filters leave your saved project and board choices intact.

For example, a story in **To do** can depend on a bug in **In progress**. Open the story, select the bug under **Blocked by**, then use **Back** to return to the story. **Blocking others** finds work holding up another issue in this sprint. **Flagged in Jira** shows Jira’s own flags. A dependency outside the view has unknown status.

Select a title in the sprint or epic to read the description and up to five recent comments. **Open in Jira** takes you to the full discussion. A missing field or an incomplete read can leave details unavailable.

## Use the Jira API for advanced tracking

Choose this route for multiple projects on one site, a pinned sprint, release filters or ticket creation. Existing connections keep their saved scope. Use **Edit scope** to change it.

1. Under **Plan → Trackers → Add source → Jira**, choose **Use Jira API**. For Jira Cloud, enter the site, account email and API token. Select the token type you created. New setups start with **Track only** and **Follow active sprints on refresh**. Clear the sprint filter to review a whole epic or release across sprints. [Connection and ticket setup](../ui/public/Nethos-Manual.md#where-features-come-from) · [Atlassian API tokens](https://support.atlassian.com/atlassian-account/docs/manage-api-tokens-for-your-atlassian-account/)
2. Choose **Find Jira projects** and select the projects containing the epics and their tickets. Choose **Browse epics, sprints & issues** and pick the epics or higher-level work you want to follow. Keep **Feature work types** on automatic for an ordinary epic → story/task/bug hierarchy. Under **Work without a feature**, choose whether unparented tickets should appear under **Other work**. The default count uses stories, tasks and bugs. Choose **Lowest work items** only if your team tracks delivery at the subtask level.
3. If you review by release, select the **fix versions** for each Jira project in scope. Set the fix version on each counted story, task or bug in Jira. A version on the epic alone does not include its stories. Once you select versions, a Jira project with no selected version contributes no tickets. In a team-managed Jira project, an administrator can enable **Releases** if the field is unavailable. [Atlassian’s release setup](https://support.atlassian.com/jira-software-cloud/docs/enable-releases-and-versions/)
4. Select the estimate field your team actually fills in. Leave automatic discovery on when the choice is unambiguous. A blank estimate remains unknown. Teams using different fields can select one per Jira project. If teams deliver independently within a project, **Team capacity field ID** lets you use a single-valued team field for their separate delivery histories.
5. Choose **Preview scope**. Check a familiar epic, a story inside it and a ticket you expect to be excluded. Then choose **Apply to project**. For a single epic, pick it by name or key in the browser. **Advanced mapping** offers a JQL feature filter for more complex rules.

### Follow a sprint or make a short list

- Keep **Follow active sprints on refresh** selected for a rolling scope. When tracking one project, you can narrow the selection to a team board. To pin a named sprint, clear the checkbox and choose a sprint. Each counted issue must belong to the sprint, even if its epic is already there.
- Choose **Only these issues** or **All except these issues** for exceptions. Project, hierarchy, sprint, release and issue filters all apply. Picking specific roots excludes unparented work. Select a parent with its descendants when you need their full scope, then check the counting level to avoid treating both a parent and its children as delivered work.
- The browser lists up to 300 feature candidates and 1,000 issues. Sprint discovery looks for active and future sprints across up to eight selected projects and twelve boards. Board access can differ from issue access. Check the warnings and use IDs in **Advanced mapping** for missing choices. The preview reads the configured scope separately.
- To change the list, choose **Edit scope → Preview scope → Apply to project**. **Turn off** keeps the configuration. Removing a selection or turning off tracking leaves Jira unchanged.

**Ticket creation** uses **Track and create tickets** or **Create and update tickets** on the API connection. The optional **Vendor MCP access** setting for ticket actions uses token authentication, subject to your organization’s MCP settings and the token’s scopes. Following active sprints through Codex requires no separate token in Nethos. [Atlassian MCP setup](https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/) · [MCP authentication options](https://support.atlassian.com/atlassian-ai-gateway/docs/authentication-and-authorization/)

**Progress from a branch** is opt-in. With **Create and update tickets**, open a feature thread and choose **… → Jira updates**. Check the issue, preview a comment and choose whether to share future milestones. Closing the window leaves Jira alone. **Stop tracking** offers a separate checkbox for an eligible completion transition. [Update Jira from a thread](../ui/public/Nethos-Manual.md#update-jira-from-a-thread)

In the sample Payments project, branch `feature/PAY-42-retry` points to PAY-42. A passing pipeline supports a progress comment. Two commits are still outside the local target, so the engineer can leave Jira in progress until the work lands.

| Check the comment | Confirm completion when ready |
| --- | --- |
| [![Verified GitLab progress on the sample PAY-42 issue](field-guide/images/jira-progress-preview.png)](field-guide/images/jira-progress-preview.png) | [![Optional Done transition selected with two commits still outside main](field-guide/images/jira-progress-finish.png)](field-guide/images/jira-progress-finish.png) |

These two dialogs use simulated Jira records. **Move PAY-42 to Done** starts unchecked.

## Fit Jira’s hierarchy to your product

| How the team organizes work | How to represent it in Plan |
| --- | --- |
| A product contains several epics | Keep epics as features and select **Group features by → Jira project**. Each epic opens to its own tickets. |
| An Initiative or another parent contains epics | Keep epics as features and select **Parent work item**. The automatic grouping uses the parent when available and otherwise uses the Jira project. Maintain the actual parent link in Jira. |
| The team calls a parent “Motive” or “Objective” | Check one epic in Jira. If the value appears as its parent, use parent grouping. If it is a custom field on the epic, select **A Jira field** and enter its field ID. If it is a Jira label, a feature filter such as `labels = checkout` can narrow scope. |
| A custom work type itself represents a feature | In **Feature work types**, select that work type by name or ID. Preview its descendant tickets and counting level. |

Jira’s default hierarchy includes epics, standard work items and subtasks. Additional hierarchy levels above epic are available for company-managed projects on eligible Premium and Enterprise plans. Teams using the default hierarchy can track epics without changing any site-wide settings. [Atlassian’s work type hierarchy](https://support.atlassian.com/jira-cloud-administration/docs/configure-the-issue-type-hierarchy/)

## Use the view during the week

- **Engineer.** Open an epic to see outstanding tickets. Change a ticket’s estimate, status, parent or fix version in Jira, then choose **Refresh Jira** in the epic. Check **Last complete read** and the revised ticket row. To create work from Nethos, review the destination, work type, parent and fix version in **Create ticket**. Use **Ticket activity** to inspect the result and follow its Jira link, especially if submission is uncertain.
- **Reviewer.** Turn on **Show done and dropped** to include closed work. Use the Jira link for the source workflow and resolution. The ticket list keeps Jira’s workflow name. Gray means To do, blue means In progress and green means Done. A custom state such as “In QA” follows its configured category. Nethos can separately mark completed-category work as dropped, for example a duplicate. The status chart groups equivalent delivery states across trackers. Check **Landed on base** separately for Git evidence. A story can be Done while its code still awaits merge.
- **Engineering manager.** Use **Now + Next** for the chosen delivery lanes or **All features** for a wider review. Read completed and remaining *tickets* first. Open the epic for known points and missing estimates. A target is a date you set. A forecast uses observed ticket completions from the selected capacity groups. A new group needs at least three completions in the usable history and at least three full days of evidence before a forecast can appear. Partial reads or incomplete history can also withhold the date. [How Nethos calculates a forecast](forecast-scope-and-grouping.md)

**When the counts look stale.** Compare the most recent ticket change in Jira with **Last complete read** in Nethos. Choose **Refresh Jira** for the epic or **Refresh trackers** in Plan. A failed read can leave the previous complete values on screen with a warning. Check the connection and retry before reporting those values as current. If the refresh succeeds but a story is missing, check its parent, project key, fix version and counting level. If only points are missing, check the selected estimate field.

![A sample review showing In QA in blue, Done in green, and To Do in gray](field-guide/images/jira-workflow-colors.jpg)

## Share this view as a chart

Import the **Tickets by status** configuration from **Overview → Ask for a widget → Import widget**, preview it against this project, then save it. Each teammate can scope their own Plan to a different release. [Example widget file](examples/tickets-by-status.nethos-widget.json) · [Share a widget](../ui/public/Nethos-Manual.md#share-a-widget-with-a-teammate)

![The imported status chart running against the recipient’s project after restart](field-guide/images/shared-status-widget.jpg)

## Worked example from the QA project

The **Release progress dashboard** epic had four stories in the **Dashboard QA** release. A second epic had one story in a different release, **Future QA**. That story stayed outside the selected release throughout the test.

| Observed change | Stories done | Known points done | Known points remaining | Open stories missing an estimate |
| --- | ---: | ---: | ---: | ---: |
| Four stories created with 2, 3, 5 and blank points | 0 of 4 | 0 | 10 | 1 |
| The 3-point story moved through In Progress to Done | 1 of 4 | 3 | 7 | 1 |
| An open story was re-estimated from 5 to 8 points | 1 of 4 | 3 | 10 | 1 |

![Nethos Plan showing one of four tickets done, three remaining and the reason a forecast is unavailable](field-guide/images/jira-epic-plan.jpg)

The epic drawer shows which story accounts for each number. In this example, XOVERQA-4 is Done, XOVERQA-5 has the revised eight points and XOVERQA-6 still needs an estimate.

![Nethos epic drawer showing the four test stories, estimates and statuses with completed tickets included](field-guide/images/jira-epic-review.jpg)

The issues, transitions, point change and release membership were verified in live Jira through the Atlassian connector. The screenshots preserve the original test project name and the app branding at the time of verification. They show an isolated build reading snapshots of those same records. Its refresh, scope selection, response to a failed read and subsequent recovery were checked there. Direct authenticated creation and refresh from Nethos against the live site, and forecast accuracy over a real delivery period, remain unverified.
