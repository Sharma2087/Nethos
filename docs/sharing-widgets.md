# Use and share interactive widgets

Open **Home → Ask for a widget** across projects or **Overview → Ask for a widget** for one project. The info button shows a release chart on Home and a searchable branch list on Overview. Expand **How it works** for the steps. Both dashboard examples work with sample data before you connect a tool or choose a model.

## Use a project connection

In **Overview → Ask for a widget**, describe the result. Include a time window and what you want to do with the figures. For a fictional booking plugin called AtlasDesk, try this.

> Group AtlasDesk bookings at North by stage for the last seven days. Let me select a stage to see its count.

1. **Review sources** checks the project’s saved Codex and Claude Code tool lists. The designer gets the request, read names and fields. Choose a connection if several match. Check that the location is North and the window is seven days. Use **Fields and filters** for corrections.
2. **Preview widget** reads the selected sources. Check the period, source and coverage before relying on the totals. **Returned records only** means the source did not establish completeness. A Claude Code read uses a model turn.
3. Select a stage. If two of four bookings are confirmed, selecting **Confirmed** should show 2 and 50% of the total. **Clear** restores the full view. **Chart & HTML → Use original view** restores the standard presentation without another read.
4. In **Show on**, choose **Overview** or **Plan**. Git projects also offer **Branches** and **Health**. Add the widget to the selected page. Use **Arrange** to move it later within the project.

The general tool designer can count records, group by category, show daily counts, sum or average a numeric field, or match two lists by an exact key. It needs compatible read-only operations and structured results. The layout receives calculated values and labels. It cannot send a message or update a record.

If the tool is missing, connect it for this project in Codex or Claude Code and choose **Check again** in the open request. [Check a connection or changed tool](tools-hub.md#use-a-plugin-in-a-project-widget).

## Try a dashboard

| Question | Try it in the app |
| --- | --- |
| Which feature needs help? | In [Release blockers](examples/release-blockers.nethos-widget.json), choose **Blocked**. Nine tickets span three features. Select **Billing** to see who owns four of them. |
| Which branch needs a reply? | In [Agent workload](examples/agent-workload.nethos-widget.json), choose **Waiting**, then **Codex**. Three threads report `api/sessions`. |

1. Compare sizes in **Bars** or counts in **Matrix**. Sort by the total. **Clear** removes the selection.
2. Choose **Preview with my data** or **Preview with project data**. Check **Source data**. Release blockers excludes done and dropped Plan tickets. Agent workload counts open main threads. **Unknown** means the status is unconfirmed.
3. Choose **Add to Home** or **Add to Overview**. Reopen Nethos with the same local profile to find your saved layout and settings.

Selections and sorting are temporary. Switching Bars or Matrix in the editor changes the saved default when you save. Switching on the dashboard is temporary. Set the grouping, sum, breakdown and **Default view** under **Edit → Chart & HTML**, then **Save changes**.

## Choose how data updates

Check **Edit → Widget settings** for the update options available to that source. Schedules run while Nethos is open.

| Source | Update |
| --- | --- |
| Project data | Refresh manually, on a schedule or when source data changes. |
| Project activity or plugin widget | **Refresh** repeats the reviewed reads. A seven-day window includes today and the six previous local dates. The comparison uses the seven days immediately before them. |
| Connected task counts | In Overview, choose **Use a connected tool**. Check the project, task ID and status mapping. Supported reads can repeat every 15 minutes or longer with scheduled access. Failed reads show a warning alongside the last successful result. |
| Local file | **Open CSV or JSON** saves a copy on this device after review. Use **Edit → Import new data** to replace it. File snapshots have no automatic reads, model chat or sharing. |
| Written brief | Each refresh sends a project digest and prompt to the configured model. Automatic intervals start at one hour. |

Use CSV with headers or a JSON array of objects with matching keys. Files support up to 64 KiB, 500 rows and 2–16 columns. Include a numeric column. Bars and matrices sum nonnegative numbers. Tables also support signed values.

## Build a small HTML app

For a working example, choose **Overview → Ask for a widget → Browse templates → Branch directory**. Type part of a branch name. The matching branches and sum of commits ahead update together. Expand a row for details. Choose **Add to Overview** to keep it. This template needs no model.

For your own layout, give the designer a source and an interaction. Try “Build a canvas of open Plan tickets by feature and status. When I pick a feature, show ticket counts by owner.” Nethos fills the design from the selected source. Check the live preview against **Source data**. A saved app can filter and compare rows locally. It cannot execute custom JavaScript, contact external APIs or write to another tool.

Describe your question and source. Check **Designer**. Add up to three PNG, JPEG or WebP screenshots and 2,000 characters of style notes under **Design references**. Notes can come from `.md` or `.txt` files. Crop private details first. **Create preview** sends these references to the selected designer for that request. Figures come from the selected source.

For direct editing, try **Chart & HTML → Edit HTML → Preview layout** on Release blockers.

```html
<widget-canvas group="feature" measure="count" split="status" view="matrix"/>
<p>Tickets in selection · {{sum.count}}</p>
<widget-rows><p>{{row.feature}} · {{row.assignee}} · {{row.count}}</p></widget-rows>
```

The total and rows follow the selection. Layouts support local CSS, controls and one interactive canvas or plot. Scripts and external resources are disabled.

## Check a chart with a model

Expand a saved widget that offers **Chat → Ask**. A new canvas conversation offers **Audit this chart**. It drafts a question about grouping, double counting and gaps. It waits for **Send** or Enter. Project activity and plugin summaries have manual refresh and no widget chat or recipe export.

Open the provider row → **Inspect outgoing context**. Ask initially includes source rows and the note. Chart selections **do not narrow what you send**. Filter rows in chat or turn them off. Recent turns can quote earlier data. Check citations against **Source data**. [Chat and privacy controls](../ui/public/Nethos-Manual.md#chat-with-an-expanded-widget)

### Try a branch directory

The [Branch directory configuration](examples/branch-directory.nethos-widget.json) is the same design as the project template. Search for mobile. In the Harbor example, the total drops from 51 to 14 commits ahead. Shared commits can count twice. Check [merge order and CI](merge-and-ci.md) before shipping.

![Harbor branch comparison with two source rows cited in chat](../ui/public/handbook/harbor-widget-chat.png)

In **Edit view**, ask for a meter beside each branch. Choose **Preview → Compare saved → Show preview → Apply**. **Discard** keeps the original. **Versions → Preview undo → Apply** restores an earlier design with current data.

## Share a widget

### Export a saved design

Choose **Edit → Manage widget → Share saved widget**. Check **Review configuration** for private titles, prompts, field names and literal HTML text. Select **Download JSON** or **Copy configuration**. Exports omit rows, results, chat, credentials, permissions and schedules. Keep the profile’s `widgets.json` private.

### Import a teammate’s design

Choose **Ask for a widget → Import widget → Choose JSON file**, or paste the configuration. **Review configuration**, map local filters and **Preview widget**. For connected counts, use **Map task source** in Overview. For briefs, check the prompt before **Preview with my model**.

Each copy starts with manual refresh. Import `nethos.widget` versions 1–3 or compatible `crossover.widget` files up to 24 KiB. Standalone HTML lacks a source definition.

**Edit → Manage widget → Remove from dashboard** pauses refresh. **Removed widgets** lets you restore the widget or delete its local history permanently.

More examples · [Tickets by status](examples/tickets-by-status.nethos-widget.json) · [Waiting vs running agents](examples/waiting-vs-running.nethos-widget.json)
