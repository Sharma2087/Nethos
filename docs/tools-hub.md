# Tools hub

## Choose a source once

Open **Connected tools** and choose the project under **Show for**. The label under a tool tells you where it reads from. **Available** means a provider was detected. A saved view has its own source, status and destination.

| What you need | Where to start |
| --- | --- |
| GitLab or GitHub | Under **Repositories**, confirm the host and path, then **Connect** or **Manage**. Choose **Use as default** when several repositories share a provider. Health, issue tracking and GitLab Merge order use that repository’s saved connection. [Review CI and MR permissions](merge-and-ci.md#how-nethos-talks-to-gitlab-and-github). |
| Issues in Plan | Choose **Track issues in Plan → Preview scope**. Check a familiar ticket and choose **Apply to project**. A working CI connection may need issue permissions. Use **Read again** for manual reads. |
| Jira and Linear | Open **Sprint tracking** or **Cycle tracking**. A matching Jira project in Codex can carry over between Plan and Inbox. Direct planning access stays in Plan. |
| Mail or Slack | **Set up for Home** or **New view** starts from an unambiguous saved source. Check the account and choose filters for this view. Different saved accounts require a choice. |
| Widgets | Describe the result in **Overview → Ask for a widget**. For a daily Gmail or Slack chart, choose a **Widget default** here if several accounts match. Shared task templates still require a local connection. |

Changing a repository source pauses checks on an existing GitLab merge plan until you review and save it. Nethos keeps saved Inbox views and widgets on their original connections. Use their settings to change the account or filters.

## Use a plugin in a project widget

Start with [what you want to see](sharing-widgets.md#use-a-project-connection). Nethos can use a compatible read from the project’s Codex or Claude Code tools without a separate Tools hub setup. A service name alone cannot confirm that it offers the data you requested.

| What you see | What to do |
| --- | --- |
| One matching read | Check the source, filters and date range. Choose **Preview widget** to read the results. |
| Several connections | Choose the host or account for this project. Check sign-in in that host if the account is unclear. |
| Missing connection | Connect the service in Codex or Claude Code for this project. Return to the open request and choose **Check again**. |
| Couldn’t verify the host | Check sign-in and any pending approval in the host, then retry. A failed check leaves the connection status unknown. |
| No matching read | Check access to the requested data. Use **Refresh tools** after the host adds or changes a read, or **Edit request** to change the calculation. |

**Refresh tools** checks the available operations. **Refresh** on a saved widget reads the current figures using the reviewed source. A changed definition needs review before reuse.

## Daily email and Slack charts

In **Connected tools**, select a project under **Show for**. **Your tools** groups saved sources. **Available through Codex or Claude** shows services detected in the project. A detected service can still require a sign-in, account check or a specific read operation.

1. Open **Overview → Ask for a widget**. Try “Graph emails per day from ava@example.test to releases@example.test with subject ‘build failed’ for the last 14 days” or “Count daily Slack posts in #releases from @sam over the last seven days.”
2. Choose **Review filters**. Check the proposed source, range and filters. For a distribution list use its address in **To**. Use the Slack channel ID if several workspaces have the same channel name. Choose **Preview chart** to read. You can also start with **Use a connected tool** to pick the chart or reuse a saved Inbox view.
3. Check the dates and coverage, then choose **Add to Overview**. **Refresh** reads again. **Edit filters** lets you change the range or review the current project source. The chart keeps its source when a default changes. If a verified mailbox or channel changes, the previous counts remain visible and you must review the source again.

**Automatic** first looks for one compatible saved read with widget access. When several saved accounts match, choose the project’s **Widget default**. Otherwise Nethos prefers Codex when both hosts are available for message charts. Open **Options** to pin a single source. Choosing a default neither changes grants nor starts a read. The default applies to new widgets in this project folder. Task setups can also preselect a matching saved read or host. Other MCP tools may still require you to identify the project field and task statuses.

The chart counts unique messages by local day, including today, for 1–90 days. All filters apply together. The subject matches a literal phrase, ignoring case. **To** excludes Cc. The chart saves the reviewed filters and daily totals locally. Message bodies, individual message IDs and raw search results stay out of the widget file. Message charts have manual refresh, with no widget chat or recipe export.

| Source | What the chart can count |
| --- | --- |
| Codex | Incoming Gmail including archived messages, or Slack channel posts. Up to ten pages of 50 when the host supports paging. |
| Claude | One page of up to 50. Claude processes the read. Gmail requires a profile and individual message results. A thread summary cannot establish a message count. |
| Direct Gmail | Metadata for up to 100 Inbox messages using the existing grant. Other folders fall outside this source. |
| Saved message read | Only returned messages that match the saved filters and have IDs, dates and the requested fields. The chart cannot expand the saved read. |

**Partial results** means the source returned a sample, reached a limit or omitted required fields. A zero on a partial chart means no match was observed in the returned messages. A failed refresh preserves the last successful chart with its timestamp.

## Plan and boundaries

Start with one approved read in one project. A client names a saved connection. The server chooses the provider and checks the permission for the actual operation. Adding another provider should require an adapter, without adding a new credential path to a widget or agent.

| Stage | Evidence and decision | Verification |
| --- | --- | --- |
| Identify | [Google profile](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile) and [Linear viewer](https://linear.app/developers/graphql) supply identity. Agent catalogs and generic tool names do not prove which mailbox is active. | Two accounts stay distinct. Recheck identity on use. Never use a nickname as verification. |
| Connect | Use the [desktop Google OAuth flow](https://developers.google.com/identity/protocols/oauth2/native-app), the existing Keychain service and explicit pairing. | Cancel, expire, save, restart and remove. No credential or result bodies in the connection history. |
| Authorize | Use [MCP tool discovery](https://modelcontextprotocol.io/specification/latest/server/tools). Treat annotations as hints. Require an explicit tool, compatible read schema, filters and a trusted source. | Deny new or altered tools, project changes, unavailable accounts and unauthorized uses. Never substitute another provider. |
| Use | Start with manual reads. Enable project widgets separately. Require opt-in for scheduled reads. | Check the same route for samples, previews and refreshes. Revocation interrupts pending work and rejects late output. Retain the last successful widget counts on failure. |
| Preserve | Existing Claude MCP setup, Inbox, trackers, widgets and imports keep their current configuration. | Exercise new and existing paths in isolated profiles. Update the guide and verify the desktop flow. |


## A first read with an existing host

1. Open **Connected tools → Advanced connections and agent permissions → Tools hub**. Check the project name. The hub starts with your active project when available.
2. Choose **Add connection**. If Codex is already connected to a tracker, choose **Codex → Find Codex tools**. For an existing Claude connector, choose **Claude Code → Find Claude tools**. Discovery in Claude uses the model.
3. Check the account in the host. **Account unverified** means the host controls the sign-in. A label such as “Work mail” will stay the same even if the account changes in the host. Use a direct connection when you need account matching.
4. Select the allowed read. For Codex, review the required tool arguments. For Claude, write a narrow watch instruction such as “Find unanswered requests in the release channel.” Claude looks back seven days and receives the instruction and selected tool results. These reads consume model usage. The watch is a model instruction, so choose a tool whose underlying access you trust.
5. Leave **Read now** selected and choose **Save connection**. Try **Read now** to preview up to eight rows. Dismiss to clear them from the panel. A result without recognized display fields may only show a completion message.

![Tools hub setup in the fictional Alpha project](../ui/public/handbook/tools-hub.png)

## Two mailboxes, one project

Suppose Harbor uses personal mail for support and a shared account for releases. To verify exactly which mailbox is being read, add two direct connections.

1. Enable Gmail API in your own Google Cloud project and create an [OAuth client for a desktop app](https://developers.google.com/identity/protocols/oauth2/native-app). Your Google workspace or test-user settings must allow the requested permission.
2. In **Gmail**, choose **Load Desktop JSON** or enter the client ID and client secret. The file picker extracts these fields locally. Choose **Continue with Google**. The system browser handles sign-in and returns to the app over a temporary loopback listener.
3. Check the returned email address. Name the first connection “Support inbox”. Repeat with the other account and name it “Release inbox”. Give only the latter **Project widgets** permission. Pairing expires after five minutes.
4. Choose **Read now** on either row. The direct adapter asks for Gmail metadata and previews sender, subject and read status. Counts use message IDs and labels. It does not fetch bodies or attachments. The fixed scope covers the entire inbox, independent of Inbox matching rules. A project determines where the read is available. It does not narrow which messages are in the mailbox.
5. Change the signed-in identity or revoke access and the next verified read stops. To change accounts, pair again and review each dependent widget.

## When a host works elsewhere but not here

Choose the project under **Show for** before checking tools. Account connections and project-local MCP servers can have different scopes. Connected tools includes quiet detected projects, even when Home has no recent activity for them. After a failed Claude check, previously known connections remain visible as **Not verified** until **Check again** succeeds.

Codex reads use its [app-server interface](https://learn.chatgpt.com/docs/app-server), in Nethos's own temporary read-only session for that project. They do not resume an existing coding conversation. Nethos checks managed requirements and uses a supported approval policy without changing workspace configuration. A host request for approval, sign-in or interactive input stops the check; Nethos does not approve it automatically. Resolve the required step in the host, then retry. Some interactive requests cannot be completed through an unattended Nethos read.

If no CLI is on the desktop launcher's PATH, Nethos also looks for the native Codex runtime bundled with Codex.app or ChatGPT.app. An explicitly selected CLI path keeps priority. Discovery waits up to twenty seconds for MCP startup within the overall request deadline. A catalog still starting is marked incomplete and is checked again on the next request rather than cached as an empty result. Compatible reads from ready connections retain their normal schema and permission checks.

Claude server listing and approved reads now use the same connector authentication environment. An incidental API key no longer makes listing use the Claude account while reads use API-key authentication. Explicit gateways and cloud-provider authentication remain supported. Nethos does not copy credentials from another app or change agent configuration. See [Claude's MCP scopes and authentication](https://code.claude.com/docs/en/mcp).

Google documents the [list of messages](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) and [metadata header selection](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get). The widget reader caps each list at ten pages or 5,000 messages. A changing mailbox can require a retry. This is a point-in-time estimate across two reads.

## Linear and custom MCP

- **Linear** uses a personal API key. Limit it to reads. Verify the returned email and workspace. Nethos checks the organization and user ID on each page of assigned issues. A widget can use the project name or team key. It reads up to 500 assigned issues using [Linear pagination](https://linear.app/developers/pagination). For a team-wide planning view, use **Plan → Trackers**.
- **Custom MCP** accepts a trusted Streamable HTTP endpoint over HTTPS with an optional bearer token. Keep tokens out of addresses, filters and labels. The server must advertise a compatible read operation and return structured data. Only use servers and credentials you trust with that read. The server controls its implementation. Local command launchers and interactive MCP OAuth are outside this flow.
- **Codex** and **Custom MCP** recheck the selected tool definition before use. If it changes, review the new definition and pair again. Supported page tokens are followed for up to ten pages within the widget limits. Incomplete reads report an error. A missing completeness signal is shown as unconfirmed.
- **Claude Code** uses a fresh restricted read through the existing Claude connector. Claude identifies candidate tools and interprets results. The host determines the account. Treat its filtered results as a summary. Coverage can be incomplete. No new tools are installed in a coding agent.

## Turn the read into a widget

1. In **Permissions**, enable **Project widgets**. Open the same project’s **Overview → Ask for a widget → Use a connected tool → Task counts from a connected tool**. Choose **Tools hub** to see the services available to this project.
2. Choose the connection and **Read task fields**. The mapper suggests the inbox scope and read statuses for Gmail. For Linear, choose your team or project and match its actual statuses.
3. Choose **Preview task counts**. Review coverage and unmapped values before **Add to Overview**. A widget keeps the connection ID and mapping. The local cache keeps counts and timing. A recipient of a shared recipe must supply their own connection.
4. For automatic reads, enable **Scheduled refresh** in the connection and choose the widget interval. Nethos must be running. Scheduled access alone starts no work. A failed read leaves the last successful counts visible.
5. Use **Permissions → Pause all reads** to stop access. To disconnect, choose **Remove connection → Confirm removal**. Remove the connection before deleting or moving a project. Removal clears its local credential. Revoke the provider grant at the provider as well if you no longer need it. Delete the widget separately to remove its saved counts.

## Maintenance and limits

The local registry lives in `tools-hub/connections.json` under the app data directory. Each connection records its account display, identity when available, project and root binding, allowed operation, fixed filters, grants, revision and latest outcome. Protect this metadata and keep confidential text out of filters. Credentials for direct services use separate macOS Keychain entries. Pending setup is held briefly in memory. Agent history and service retention follow their own settings.

The server resolves an opaque connection ID, checks the project root and permission, then invokes an adapter. Revocation aborts pending calls and discards late responses. It cannot recall a request already delivered. Existing sign-ins, Inbox and Plan sources, and direct widget connections remain independent.

New adapters implement discovery and a bounded read in `src/core/tool-hub`. Future loops, local models and automations need their own explicit grants and tests before consuming connection data. The current hub grants no autonomous agent access or write operations.

Run `npm run typecheck` and `npm test`. The hub tests use dummy accounts, an in-memory credential store, a local OAuth callback and scripted HTTP responses. They do not certify live provider accounts.
