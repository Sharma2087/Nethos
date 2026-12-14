# Use and share interactive widgets

A saved widget pairs a view with a data source. You can ask about the current results, redesign the view and send a teammate a configuration they can use with their own projects.

[Try a branch directory](#try-a-branch-directory) · [Export a saved design](#export-a-saved-design) · [Import a teammate’s design](#import-a-teammates-design)

## Try a branch directory

You are picking up a release after a few days away. A chart shows several active branches. You want to find the mobile work, see how far it has moved and decide which branch to inspect first.

1. Download [Branch directory](examples/branch-directory.nethos-widget.json) or copy its JSON. Pick a project with a Git checkout and at least one local branch besides its base.
2. Open **Project → Overview → Ask for a widget → Import widget**. Select **Choose JSON file**. If you pasted the JSON instead, choose **Review configuration**.
3. Check the project and expand **Chart and source settings**. Select **Preview widget**. Search for a branch, sort the matches and expand a row. Compare the figures with **Source data**. Clear the search to see the full total.
4. Choose **Add to Overview**. Expand the saved widget and open **Chat**. In **Ask**, try “Which two branches are furthest ahead? Cite the counts and explain what else I should check before merging.”
5. In **Edit view**, try “Keep the search and totals. Add a second section with a meter for each branch relative to the largest value.” Choose **Preview**. Check the controls, then **Compare saved → Show preview → Apply**. Use **Discard** to keep the original or **Versions → Preview undo → Apply** to restore it later.

![A fictional Harbor chart with a question, a comparison and the two source rows cited in the answer](../ui/public/handbook/harbor-widget-chat.png)

In the fictional Harbor example, six branches sum to 51 commits ahead. Filtering to mobile leaves 14. Two branches can share commits, so 51 measures the sum of the branch differences. Use a commit history widget to count distinct commits on a named branch. Check [merge order and CI](merge-and-ci.md) before deciding what can ship.

**Before sending a question**, open the provider row above the message box and select **Inspect outgoing context**. The directory search only changes the display. Use the chat filter separately to limit the rows sent. Ask includes rows and the source note by default. Edit view omits rows by default. Earlier turns can quote data. A provider may process requests online. [Review the chat controls and retention limits](../ui/public/Nethos-Manual.md#chat-with-an-expanded-widget).

## Share a widget

Choose **Copy image** when someone needs to see the current figures. An image can reveal those figures. Choose **Share saved widget** when someone wants to use the same design with their own work.

### Export a saved design

1. Apply any pending changes you want to include. On the saved card, choose **Edit → Share saved widget**.
2. Review **Shared title** and, for a brief, **Prompt included in the file**. Expand **Review configuration** and read the entire JSON. Replace sensitive wording before sharing. A literal name in custom HTML can travel with the design.
3. Choose **Download JSON** for a `.nethos-widget.json` file or **Copy configuration** for text. Share only the reviewed configuration. Keep the profile’s `widgets.json` private.

| Part of the widget | What the recipient gets |
| --- | --- |
| Design | Title, query or metric, layout, chart, colors and any brief prompt. Check labels, literal text and field names yourself. |
| Project and filters | A scope choice. Project-specific filter values and color mappings that need a local match use `null` placeholders. |
| Connected tasks | Field paths and recognized status labels where available. The recipient selects their own connection or snapshot and maps local values. |
| Private state | Source rows, cached results, generated brief answers, chat, cited excerpts, pending edits, previous designs, credentials, tool arguments and permission grants are omitted from the export. |
| Refresh and models | The imported copy starts with manual refresh. The recipient chooses local settings and a provider when needed. |

### Import a teammate’s design

Open **Home** for a view across projects or the destination project’s **Overview** for one project. Choose **Ask for a widget → Import widget**. Review the file and the selected projects before previewing. On Home, a portfolio template can start with **All projects** selected.

| Try this | What to verify |
| --- | --- |
| [Tickets by status](examples/tickets-by-status.nethos-widget.json) | Choose **Preview widget** and compare totals with the tickets visible in Plan. |
| [Waiting vs running agents](examples/waiting-vs-running.nethos-widget.json) | Check the project selection and the two status categories. Other thread states are outside this comparison. |
| [Branch directory](examples/branch-directory.nethos-widget.json) | Use one project to avoid grouping identically named branches together. Verify that filtering updates the totals. |
| Written brief | Read the prompt before selecting **Preview with my model**. This sends the prompt and selected project digest to your configured provider. |
| Connected task counts | Start in project Overview. Choose **Map task source**, select a local source and check which statuses count as open or done. |

Choose **Add to Home** or **Add to Overview** after checking the result. Each person owns an independent copy. Changes on one Mac do not update a teammate’s copy. **Edit → Remove from dashboard** pauses refresh and keeps the widget in **Removed widgets**. **Restore** brings it back. **Delete permanently** erases the local copy and history. Files already shared remain separate.

The importer accepts `nethos.widget` versions 1–3 and compatible legacy `crossover.widget` files up to 24 KiB. Version 1 covers basic configurations, version 2 adds a chart definition and version 3 carries a validated HTML layout with an optional chart. If validation fails, check the format, size and missing local values. To import a custom layout, use an exported version 3 configuration with its data definition. A standalone HTML file lacks that definition.
