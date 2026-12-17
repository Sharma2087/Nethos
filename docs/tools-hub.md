# Tools hub

## Choose a source once

Open **Connected tools** and choose the project under **Show for**. The label under a tool tells you where it reads from. **Available** means a provider was detected. A saved view has its own source, status and destination.

| What you need | Where to start |
| --- | --- |
| GitLab or GitHub | Under **Repositories**, confirm the host and path, then **Connect** or **Manage**. Choose **Use as default** when several repositories share a provider. Health, issue tracking and GitLab Merge order use that repository’s saved connection. [Review CI and MR permissions](merge-and-ci.md#how-nethos-talks-to-gitlab-and-github). |
| Issues in Plan | Choose **Track issues in Plan → Preview scope**. Check a familiar ticket and choose **Apply to project**. A working CI connection may need issue permissions. Use **Read again** for manual reads. |
| Jira and Linear | Open **Sprint tracking** or **Cycle tracking**. A matching Jira project in Codex can carry over between Plan and Inbox. Direct planning access stays in Plan. |
| Mail or Slack | **Set up for Home** or **New view** starts from an unambiguous saved source. Check the account and choose filters for this view. Different saved accounts require a choice. |
| Widgets | A new widget can suggest a single matching read already allowed for project widgets. A shared template still requires your own selection. Scheduled refresh needs its own grant. |

Changing a repository source pauses checks on an existing GitLab merge plan until you review and save it. Nethos keeps saved Inbox views and widgets on their original connections. Use their settings to change the account or filters.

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

Google documents the [list of messages](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list) and [metadata header selection](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get). The widget reader caps each list at ten pages or 5,000 messages. A changing mailbox can require a retry. This is a point-in-time estimate across two reads.

## Linear and custom MCP

- **Linear** uses a personal API key. Limit it to reads. Verify the returned email and workspace. Nethos checks the organization and user ID on each page of assigned issues. A widget can use the project name or team key. It reads up to 500 assigned issues using [Linear pagination](https://linear.app/developers/pagination). For a team-wide planning view, use **Plan → Trackers**.
- **Custom MCP** accepts a trusted Streamable HTTP endpoint over HTTPS with an optional bearer token. Keep tokens out of addresses, filters and labels. The server must advertise a compatible read operation and return structured data. Only use servers and credentials you trust with that read. The server controls its implementation. Local command launchers and interactive MCP OAuth are outside this flow.
- **Codex** and **Custom MCP** recheck the selected tool definition before use. If it changes, review the new definition and pair again. Supported page tokens are followed for up to ten pages within the widget limits. Incomplete reads report an error. A missing completeness signal is shown as unconfirmed.
- **Claude Code** uses a fresh restricted read through the existing Claude connector. Claude identifies candidate tools and interprets results. The host determines the account. Treat its filtered results as a summary. Coverage can be incomplete. No new tools are installed in a coding agent.

## Turn the read into a widget

1. In **Permissions**, enable **Project widgets**. Open the same project’s **Overview → Ask for a widget → Use a connected tool → Tools hub → Find tools**.
2. Choose the connection and **Read task fields**. The mapper suggests the inbox scope and read statuses for Gmail. For Linear, choose your team or project and match its actual statuses.
3. Choose **Preview task counts**. Review coverage and unmapped values before **Add to Overview**. A widget keeps the connection ID and mapping. The local cache keeps counts and timing. A recipient of a shared recipe must supply their own connection.
4. For automatic reads, enable **Scheduled refresh** in the connection and choose the widget interval. Nethos must be running. Scheduled access alone starts no work. A failed read leaves the last successful counts visible.
5. Use **Permissions → Pause all reads** to stop access. To disconnect, choose **Remove connection → Confirm removal**. Remove the connection before deleting or moving a project. Removal clears its local credential. Revoke the provider grant at the provider as well if you no longer need it. Delete the widget separately to remove its saved counts.

## Maintenance and limits

The local registry lives in `tools-hub/connections.json` under the app data directory. Each connection records its account display, identity when available, project and root binding, allowed operation, fixed filters, grants, revision and latest outcome. Protect this metadata and keep confidential text out of filters. Credentials for direct services use separate macOS Keychain entries. Pending setup is held briefly in memory. Agent history and service retention follow their own settings.

The server resolves an opaque connection ID, checks the project root and permission, then invokes an adapter. Revocation aborts pending calls and discards late responses. It cannot recall a request already delivered. Existing sign-ins, Inbox and Plan sources, and direct widget connections remain independent.

New adapters implement discovery and a bounded read in `src/core/tool-hub`. Future loops, local models and automations need their own explicit grants and tests before consuming connection data. The current hub grants no autonomous agent access or write operations.

Run `npm run typecheck` and `npm test`. The hub tests use dummy accounts, an in-memory credential store, a local OAuth callback and scripted HTTP responses. They do not certify live provider accounts.
