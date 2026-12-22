# Home and the Inbox

Use **Home** to decide what needs your attention across projects. Open a project’s [Inbox](#the-inbox) for mail, Slack and tracker conversations. A saved Inbox view can also appear on Home.

## Home

### Find the next decision

On a new layout, **Activity** opens **Waiting on you** when a request is pending. Otherwise it starts with **Recent sessions** when available. A filter you select stays active through refreshes while it has results. If you added a separate **Needs you** section, the request shortcuts take you there.

1. Check the agent, project and branch. **Thread reported** comes from the conversation. **Checkout** comes from the last worktree scan. If they differ, Home shows both. **Last seen on** is older evidence from the request.
2. Press **Enter** or click the row. If you see **Opens project Threads**, choose the exact conversation there. When **Compare branches** is available, follow the branch that should receive your answer.
3. Use the reply controls offered for that request. For a plan, permission request or multi-select form, follow the handoff to the original tool. To defer a decision, choose **Set aside**. Return to **Threads → Set aside → Restore** to bring it back.

### Catch up after a break

Open **Daily summary**. After 30 minutes away, **Since your visit** starts when you left Home, up to seven days back. Each project keeps its own visit time. The summary stays collapsed until opened and keeps your chosen period through refreshes.

Review pending decisions first, then unresolved failures and blockers. Open **Activity** to check the sequence or a gap in history. An agent’s report that tests passed is evidence from the conversation. Open **Health** to check the recorded result for the branch. **Possible questions** in the notification bell are inferred from replies and stay separate from the unread count.

### Arrange Home

New layouts start with **Activity**, followed by **Projects** and **Timeline**. An empty timeline stays out of the way when there are other sections. Existing saved layouts keep their order.

Nethos looks for work in the local session records of enabled tools. Linked Git worktrees share one project. Outside Git, threads in an existing work folder stay together. A named Codex workspace can also gather threads from its subfolders. You can assign threads from your home directory, temporary workspaces and missing folders by hand.

When no projects have recent activity or saved settings that put them on Home, **Projects** offers shortcuts to detected workspaces. Choose **⌘K** to browse the full list. These shortcuts leave the scope of **Ask across projects** and automatic recaps unchanged.

Choose **Customize** in the top right to see **Add section**, layout controls and **Explore sample workspace**. With no projects, the sample is available directly on Home. **Ask for a widget** stays in the toolbar. You can still drag a section or resize it without opening Customize. Choose **Done** to leave customization. Changes save to `data/home-layout.json`.

Select **Ask across projects** in the toolbar to ask a question. Your draft stays in this window as you move between tabs. Drafts are cleared when the window reloads or closes.

- Drag the handle beside a section title or use the up and down arrows to move it.
- Drag the right edge for a precise width or choose ⅓, ½, ⅔ or Full.
- Drag the bottom edge to limit the height. Double-click it or choose **Auto height** to fit the content again.
- Remove a section with the close button in its bar. **Add section** brings it back.
- Below about 980 px wide, every section takes the full width.

### Available sections

| Section | What it shows |
|---|---|
| **Activity** | Choose **Waiting on you**, **Recent sessions**, **Messages**, **Working**, **Merge candidates** or **Checks** to see the matching items. Empty categories stay hidden. Checks distinguish running, passed and failed results. |
| **Needs you** | The highest priority requests come first. **Messages** includes all matching open conversations, newest first. When both sections are present, the Activity shortcuts take you here. |
| **Projects** | Select a project to open it or expand its waiting questions in place. |
| **Timeline** | What happened across your projects and sources in the last week, newest first, by day: agents asking, finishing, stopping and working again, features done, merges, sends, and messages from the sources you follow. *Agents* and *Messages* narrow it. Select a message to read that conversation. Select an agent event to open its project. |
| **Code branches** | Every open branch across the projects on Home: ready to merge first, then working, in progress and stalled, with tools, ahead/behind, uncommitted files and last activity. A branch opens its drawer in the project. Meant for leads and engineering managers. |
| **Direct Slack · Waiting on your reply** | Threads from the last 30 days that mention you, where you haven't answered or someone asked after your reply. |
| **Direct Slack · Mentions** | The same search, every open thread. |
| **Jira** | Recent issues through Codex or selected Atlassian reads in Claude Code. |
| **Google Drive**, **Gmail**, **Outlook** | Claude Code connectors or, for Gmail, a compatible Codex connection. |
| **Another source** | Any source: Slack channels, or anything Claude Code can read. |

A source section that isn't set up yet shows how to set it up. *Set it up* opens the follow
form with the starting values for that service.
Sources made from Home belong to no single project ("All projects"): Claude Code runs in your
home folder for them, and their items show on Home with no project tag. If you already follow a
fitting source, the section offers to show that one instead.

Use *Engineering lead*, *Messages first* or *The default* as a starting layout.

**Pinned conversations** show the latest matching activity from the last successful check. **Check now** refreshes that saved view. **Details** shows the connection’s limits and filters. If a check fails, saved results stay visible with their previous timestamp. A waiting-only filter stays in effect until you edit the view. When Slack supplies only a newer reply time, Home identifies the preview as the original post. Open the conversation to see available replies.

**The same thread twice.** If a channel you follow and the mentions search both find one thread,
the combined list counts the latest copy once. Each source's own section still
lists it. *Done* marks every copy.

Home only reads what the scanner, the coordinator and the followers already hold. It never
starts a scan or a CI check of its own (`src/core/home.ts`).

## Connected tools

Pick **Show for → Harbor** to scope setup to one project. **All projects** creates shared views. Use **Check again** after signing in to Codex or Claude Code. **Search tools** and **Add a tool** also find services outside the available list. The **×** button (**Hide suggestion**) keeps an unused service out of the default list for this scope. Select **Add a tool → Show suggestion** to bring it back. This preference leaves connections and permissions unchanged.

![Fictional Harbor connections](../ui/public/handbook/tools.jpg)

Select **Set up for Home** on the service. Review **Read through**, choose the scope and select **Preview read**. Check examples and coverage before **Save source**. The names below a tool show which connections are available. When more than one is available, the saved view names the one it uses alongside the last successful read. Select **Open in Inbox** for that project view, **Add to Home** to pin it, or **Show on Home** to find it again. **New view** sets up a different filter. **Home → Customize** lets you remove a section without removing the source. **Advanced connections and agent permissions** contains [Tools hub](tools-hub.md), custom connections and coding agent setup.

An available connection means Nethos found a compatible route. A preview verifies the requested read. **Claude Code connections → Show the list** gives more detail about Claude access.

- **Slack direct:** whether a token is saved. No MCP server or model is involved.
- **Each MCP server and claude.ai connector**, from `claude mcp list` (which checks every one):
  - *Connected*, *Needs sign-in*, *Can't connect* (with Claude Code's reason) or *Waiting for
    approval*.
  - Where it is set up: a claude.ai connector, a Claude Code plugin, yours in every folder (user
    scope), one project only (local scope), or the repository's `.mcp.json`.
  - Which sources use it.
- **Sign in** runs `claude mcp login`; your browser opens and the page updates when it's done.
  claude.ai connectors are signed in at claude.ai → Settings → Connectors.
- **Show for a project** lists what that project can reach. **Relevant to <project>** is a
  checkbox per tool. A tool you turn off stays out of that project's tool picker in the Inbox,
  and the setting is kept in `data/tools.json`. Nothing changes in Claude Code itself.
- **+ Connect a tool** adds a server for *All projects* (Claude Code's user scope) or for one
  project (its local scope, never written to the repository). The forms are the ones described
  under "Connecting MCP servers" below.

Claude listings and Codex reads refresh separately. A Codex catalog can be reused for up to a minute. **Check again** requests a fresh listing.

**Hide the sidebar** with the button beside the window controls or `⌘\`.
Hover over that button to preview the sidebar without moving your work. Move away or
press Escape to dismiss it. Click the button to keep the sidebar open.
The folder beside search lists up to four projects, starting with the current one.
Choose **All projects** or press `⌘K` while the sidebar is hidden to search by name or folder.
Choose **New project** to group folders. The guide and Settings are at the bottom.
Nethos remembers the layout.

**Settings** opens with *Connected tools* and *Customize Home*. A project's own settings (name,
base branch, hide) show only when Settings is opened from that project.

The desktop app now asks for the same local port (4319) each launch, and any free port if that
one is taken. The page keeps its origin, so what it remembers in the browser (the last project,
filters) survives a restart.

## The Inbox

Start in the project’s **Inbox**. Pick **Choose channels**, **Gmail or Outlook**, **Jira or Linear** or **Other source**. Already following something? Open **Manage sources → Add source**. Choose **Read through** to see which account or client will handle this read.

### Try the Harbor release

1. For Slack through Codex, enter `release` or `#release`. Choose **Find channels**, then pick a joined channel. You can also paste its ID. The lookup shows up to 50 matches in your default workspace. If available, **Choose workspace** lists up to 50 workspaces. Select one before searching, then choose a channel from its results. The saved view checks that workspace on refresh. A private channel needs membership and permission to read history. Only **Direct Slack** asks for a Slack token.
2. Set **Look back (days)** to 2 and select **Preview read**. Codex shows up to 50 recent channel posts. Select a post to read available replies. A newer reply can bring back a done item when the connector supplies its timestamp and the post is in range.
3. Check the sample and select **Save source** within five minutes. A successful empty preview is valid. Return to **Manage sources → Add source** and choose Gmail. For Codex, try `releases@example.invalid` under **To or Cc, including aliases** and `release` under **Subject**. Replace the example with your actual alias.
4. Each filled field must appear in its corresponding text. Matching ignores case. Nethos filters up to 50 recent Inbox messages locally, then keeps the latest matching message per thread. **First two lines** and **Anywhere in the body** narrow the scan to 10 messages and require a plain-text read for matching headers. Full bodies are not saved as part of the view. Check the mailbox and coverage before saving.
5. Select a source to **Refresh**, **Edit** or **Pin to Overview**. **Last 2 days** filters saved results. **Unpin** keeps the source. Under **Manage sources**, **Remove** stops following it and removes that project source’s saved items. It never deletes mail or Slack posts.

![The Harbor Inbox with the selected message beside the list](../ui/public/handbook/inbox.jpg)

### Change Direct Slack access

Nethos uses one Keychain token for Direct Slack across projects. Open **Manage sources → Edit → Replace Slack token**. Enter the new token and choose **Check and replace**. Cancelling or failing the check leaves the existing token in place. **Source details → Remove Slack token** asks before removing access across projects. If you use `SLACK_USER_TOKEN`, that environment setting takes precedence. Slack through Claude Code or Codex keeps its own sign-in.

### Read, track and reply

The first Slack view in a project becomes **Primary**. **Channel** starts another view with that connection and, for Codex, the selected workspace. Choose a different Slack source and select **Make primary** to change it. In **Connected tools**, a saved project view has **Open in Inbox** and **Add to Home** or **Show on Home**.

1. Select a message from Home, a pinned Overview view or Inbox. In a pinned view, **Open in Inbox** opens the whole list. The list stays alongside the conversation in a wide window. In a narrow window choose **Back** to return to the list. Shared messages on Home open there.
2. **Track** keeps a conversation in **Tracking** while it is in the saved results. **Done** clears it until newer activity arrives. **Mute** hides later activity too. Restore either under **Done and muted**. These actions affect only Nethos.
3. A supported Codex Gmail view reads the selected plain-text email. **Read conversation** requests up to 20 recent messages, which may include replies outside the saved filters. Supported Slack readers show up to 50 messages from the selected conversation. Full text is temporary. HTML-only email, attachments, missing permissions and Claude Code views can leave only the saved excerpt. Use **Open in Gmail**, **Open in Outlook** or **Open in Slack** when the original link is available. For an older view, edit and preview it again to verify the detail tools.
4. **Summarize** sends up to 20 filtered saved excerpts, including sender, source and time, to the named answer provider. Check suggested deadlines against the original.
5. **Draft reply** uses one saved excerpt. To add context, explicitly choose **Include displayed text** or **Include shared project brief** when available. Displayed text is available for five minutes and up to 16,000 characters. **Copy draft** copies your edits. You decide what to send in your own app. No reply is posted and no draft is created in your mailbox.

**Auto drafts off** opens reading preferences. Choose Nethos or open linked mail in Gmail or Outlook. This choice applies to this project’s messages on Home, Overview and Inbox. Automatic drafts start off. Enabling them for this project sends the saved excerpt to the displayed answer provider when you select a Slack or mail message here. This can use model quota. It does not send whole bodies or the project brief automatically. Use **Auto drafts on → Turn off** to stop. Drafts are held in memory while this Inbox is open. Copy any edits before leaving.

![A draft in the narrow Inbox reader](inbox-reader-narrow.jpg)

### Other sources and troubleshooting

- **Jira via Atlassian in Codex** uses your Jira Cloud site and project key. Follow all issues, active sprints, or up to eight specific sprints. Optionally choose epics to see those epics and their direct children within that selection. Search by name, enter an epic key, or enter a numeric sprint ID. New views include older issues by default. Use **Updated** to narrow the window. Preview and refresh read up to 50 recent issues per selected sprint, or 50 total for active or all. A carried issue appears once, favoring the active sprint. Forecasts remain separate under **Plan → Trackers**.
  - In a Jira Inbox, **No estimate** filters to confirmed empty story points. Zero is a valid estimate. **SP unavailable** means Jira didn’t provide enough information.
  - Open an issue to add missing points or assign an unassigned issue to yourself. Actions appear when supported by your saved Codex connection and the issue’s field permissions. Confirm each change in Nethos to update Jira. Preview, saving a view and refresh never change an issue. For an older view, edit and preview again to pick up new capabilities.
- **Claude Code** can use approved reads for Outlook, Linear, Drive, Slack and other services. Choose **Find read-only tools**, select the appropriate reads and describe what to watch. Each check uses Claude and can send matching content to it. Inspect the preview. Exact Gmail field rules belong to the Codex route.
- **Check access** marks a failed read. Select that source, inspect the last successful read and confirm membership, provider and account. Use **Retry read** after restoring access. A successful listing alone cannot establish channel access. Previous results can be stale. Switching providers requires a fresh preview.
- **Ask → Inbox** inserts a selected saved title and reference into your draft. Review the destination and wording before sending. **Overview → Ask for a widget** can pin a saved Inbox view without another read. A custom connected-tool widget has separate permissions.
- Under **Shared across projects**, use **Set up email** for shared mail. Expand **Project matching rules** to review the terms that route shared items to this project.

**Routed to projects.** Items read for everything (Slack mentions, mail) also show in the Inbox of
each project they name, with *matches "…"* on the row. The match uses no model: the project's
name and folder, feature and ticket keys from its plan (`PAY`, `BILL-176`), feature titles of
two words or more, and words you add under *Project matching rules* in that Inbox (kept in
`data/follow/<project>.json`). A bare key counts only in capitals; a key with a ticket number in
any case. Marking a shared item done inside a project affects that project’s view.

A project follows any number of **sources**. Each source has its own check interval and look-back.

| Source | How it reads | Where the credentials live | What a model sees |
|---|---|---|---|
| **Codex** | Selected Slack, Gmail or Jira operation through Codex, on demand. | The connected Codex client manages access. | No chat prompt for this read. Requests go through the client and provider. |
| **Direct Slack** | The Slack Web API, read methods only: `auth.test`, `conversations.list`, `conversations.history`, `conversations.replies`, `users.info`, and `search.messages` for mentions. | A user token (`xoxp-`) from your own Slack app, in the macOS Keychain (account `slack:user-token`) or `SLACK_USER_TOKEN`. Scopes: `channels:history`, `groups:history`, `channels:read`, `groups:read`, `users:read`, and `search:read` for mentions anywhere. | Nothing. No model is involved. |
| **Through Claude Code** | `claude -p` in the project's folder, allowed only the MCP tools you picked (Gmail, Outlook, Jira, Linear, an internal tracker: anything Claude Code can reach). | Claude Code holds them: its MCP config, the project's `.mcp.json`, and claude.ai connectors. Nethos never sees them. | The messages it reads. That is how the check works, so each check is a Claude run. |

A Direct Slack source reads either **channels** you name or **mentions of you anywhere**. Mentions
searches the workspace for messages with your @-name in the look-back (up to 30 days), takes
the newest 60 threads they belong to, and judges each one the way a followed channel's threads
are judged.

**What counts as needing you (Direct Slack):**

- The last message in the thread is yours: nothing to do.
- Someone mentions you after your last message: **waiting on you** ("mentions you").
- You replied and someone then asked a question: **waiting on you** ("asked after your reply").
- You replied and someone wrote something that isn't a question: **unanswered** ("new reply after yours").
- A thread you didn't start and never answered: **unanswered**.

Bots and join messages never count. Claude Code sources get the same rules in the prompt.

**Done** hides an item until something new happens in that thread. Then it comes back.

**Mute** hides future updates in the same view too. Use **Done and muted → Restore** to undo either action. These actions are local.

**Frequency.** New views refresh on demand. When you opt into **Check automatically** for a supported source, the following intervals apply.
- Direct Slack is checked every 10 minutes by default (2 at least).
- Claude Code sources are checked every 30 minutes by default (5 at least), since each check is a Claude run.
- Both look back 3 days by default (1 to 30).
- Sources are checked one at a time, and you can *Pause* one.

Everything lives in `data/follow/<project>.json`: the sources, the last items found, and your
done marks. Tokens are never written there.

### How the Claude Code path is locked down

Each check runs:

```
claude -p --output-format json --json-schema <list schema>
  --tools '' --permission-mode dontAsk
  --allowedTools=<the tools you picked> --disallowedTools=<every other tool it has>
  --settings=<a PreToolUse hook: the gate>
  "<prompt>"
```

- **No built-in tools.** `--tools ''` turns off files, shell and web.
- **The gate.** A small hook, written for this one run and deleted after it, sees every tool
  call before it happens and refuses anything that isn't one of the tools you picked. A hook's
  refusal stands whatever your own or the project's Claude Code settings allow, so even a
  settings file that allows a whole Gmail server can't let a check send mail. A call that names a
  second tool in its input is refused as unclear.
  One tool always passes: `StructuredOutput`, Claude Code's own way of handing the JSON answer
  back for `--json-schema`. It reaches nothing outside the run. (Until 2026-11-04 the gate refused
  it too, so *Find read-only tools* and every check ended with "Claude Code didn't return the
  list".)
- ***Find read-only tools*** asks Haiku, the small model, since it only reads out tool names
  (about 15 seconds). It falls back to your default model if Haiku can't be used. The checks
  themselves use your default model.
- **Only reading tools can be picked.** A tool's name must read (get, list, search, read…) and
  not write (send, create, update, label, move, replace, insert, approve…). Tools that can reach
  any address (`fetch`, `*_url`, `http_*`, `browse`) are never allowed, since they could carry
  what was read elsewhere. Claude, asked separately, must also agree the tool can't change
  anything. The server checks again on save and on every check. Names work in any style:
  `search_threads`, `getJiraIssue`, `list-mail-messages`.
- **`dontAsk`** refuses rather than asks, and overrides a `bypassPermissions` default.
- **`--disallowedTools`** names every other tool *Find read-only tools* turned up, a second wall
  behind the gate.
- **No Nethos secrets in the run.** Its environment has Nethos's own tokens (Slack, CI,
  trackers) removed, so neither hooks nor local MCP servers can see them.
- The prompt tells it to read only, and never to send, reply, label, move or archive.

Choosing Claude Code for Slack sends the matching posts through Claude. To follow a channel without a model prompt, select a compatible Codex connection or use **Direct Slack**. Only the direct option needs a separate Slack user token.

Tested for real against a stand-in MCP server with a read tool and a write tool, both allowed by
`--allowedTools`: the gate refused the write tool before it reached the server, and the read tool
ran.

Found while building this: both list flags take many values. Written as `--allowedTools a,b
"prompt"`, the flag swallowed the prompt and every check failed. They now go as
`--allowedTools=a,b`, and a test pins it.

## Connecting MCP servers from Nethos

In **Inbox**, open **Manage sources** if the list is hidden. Choose **More connections** to add a server to Claude Code for that project's folder (`claude mcp
add-json --scope local`): private to you, never written to the repository. Starting points:

| You want | What to do |
|---|---|
| Gmail, Calendar, Drive | Select **Open connectors** to enable the service on your Claude account. |
| Jira and Confluence | **Set up Atlassian** fills in the server address. The Inbox requests the flat list so you can choose individual read tools. [Atlassian setup guide](https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/) |
| Slack | **Choose channels** lets you choose the reader. **Set up Slack MCP** opens the separate Claude Code connection form. [Slack’s Claude setup guide](https://docs.slack.dev/ai/slack-mcp-server/connect-to-harnesses/) |
| A company tool | Choose **Add server** and enter its address or the command that runs it on your Mac. |

How each kind of sign-in is kept:

- **Browser (OAuth):** *Sign in* runs `claude mcp login`; your browser opens; Claude Code keeps
  the tokens.
- **Token:** saved in the macOS Keychain (account `mcp:<project>:<name>`). Claude Code's config
  gets only the path of a small script (`headersHelper`) that reads the Keychain each time it
  connects. The token is never in a config file, Nethos's data, a log or a prompt. Claude Code
  runs that script only in folders you have trusted (opened Claude Code in once); the form says
  so when this one isn't.
- **A command with a secret:** the same kind of script puts the secret in the environment
  variable you name and starts the command.

*Check* asks Claude Code to connect (`claude mcp get`). *Remove* takes the server out of Claude
Code and deletes its Keychain entry and script. Only servers added from Nethos can be edited or
removed here. Servers you added another way (`claude mcp add`, a project's `.mcp.json`, claude.ai)
work too: they show up when you pick tools.

Tested end to end with a stand-in server that only answers with the right token: it connected,
and the token appeared in none of Claude Code's config, Nethos's data, the helper or the log.

## Which setup should I use?

Use the connection that supports the task. For a project-specific read, try Inbox first. Direct Slack supports channel history and mentions. Tools hub controls its own manual, scheduled and widget permissions. A saved Inbox view, a tracker and a hub permission can each be removed independently. Always check the named account, project and operation.

## Sources

- Slack MCP: [docs.slack.dev: connect to Claude](https://docs.slack.dev/ai/slack-mcp-server/connect-to-claude), [claude-code issue 30564](https://github.com/anthropics/claude-code/issues/30564), [developersdigest.tech/mcp-servers/slack](https://www.developersdigest.tech/mcp-servers/slack)
- Gmail MCP: [developersdigest.tech Gmail](https://www.developersdigest.tech/mcp-servers/google-workspace-gmail), [rhodelabs Gmail MCP](https://rhodelabs-site.pages.dev/mcp/gmail/)
- Outlook / Microsoft 365: [scalekit.com Outlook MCP vs API](https://www.scalekit.com/blog/outlook-mcp-vs-api), [activepieces Outlook MCP setup 2026](https://www.activepieces.com/blog/outlook-mcp-server-setup-for-ai-agents-2026), [pypi graph-mcp](https://pypi.org/project/graph-mcp/)
- Atlassian: [support.atlassian.com: getting started](https://support.atlassian.com/rovo/docs/getting-started-with-the-atlassian-remote-mcp-server/), [developer.atlassian.com Rovo MCP](https://developer.atlassian.com/cloud/rovo-mcp/guides/getting-started/)
- GitLab: [developersdigest.tech/mcp-servers/gitlab](https://www.developersdigest.tech/mcp-servers/gitlab)
