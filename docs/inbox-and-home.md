# Home and the Inbox

Home is where Nethos opens. It shows every project at once. Each project's **Inbox** tab
follows the conversations around that project outside the coding threads: Slack channels,
email, a bug tracker. What needs your reply shows in the Inbox and on Home.

## Home

New layouts start with **Needs you** beside **Projects**, followed by **Timeline** and **Numbers**. An empty timeline stays out of the way when there are other sections. Existing saved layouts keep their order.

Choose **Customize** in the top right to see **Add section**, layout controls and **Explore sample workspace**. With no projects, the sample is available directly on Home. **Ask for a widget** stays in the toolbar. You can still drag a section or resize it without opening Customize. Choose **Done** to leave customization. Changes save to `data/home-layout.json`.

A Home question stays in this window as you move between tabs. Drafts are cleared when the window reloads or closes.

- **Move:** drag a section by its ⠿ handle (left of its title), or use ↑ and ↓ in its bar.
- **Width:** drag its right edge (it snaps to twelfths of the page), or pick ⅓, ½, ⅔ or Full.
- **Height:** drag its bottom edge; the section then scrolls inside. *Auto height* (or a
  double-click on the edge) lets it grow with its content again.
- **Remove:** ✕ in its bar. *+ Add section* brings any section back.
- Below about 980 px wide, every section takes the full width.

**Sections you can add:**

| Section | What it shows |
|---|---|
| **Numbers** | Waiting on you (agent questions plus messages asking you), unanswered threads, agents working, merge candidates, base CI. Base CI shows "–" until a project's CI has been checked; it never claims green without a check. |
| **Needs you** | Agent questions and message threads together, asks first (longest wait on top), then unanswered threads, newest first. Filters: *All*, *Waiting on you*, *Unanswered*. |
| **Projects** | A card per project; each number opens the tab behind it, and the chevron opens its top four items in place. Wide, the cards sit side by side. |
| **Timeline** | What happened across your projects and sources in the last week, newest first, by day: agents asking, finishing, stopping and working again, features done, merges, sends, and messages from the sources you follow. *Agents* and *Messages* narrow it. A message opens in its app, an agent event opens its project. |
| **Code branches** | Every open branch across the projects on Home: ready to merge first, then working, in progress and stalled, with tools, ahead/behind, uncommitted files and last activity. A branch opens its drawer in the project. Meant for leads and engineering managers. |
| **Slack: waiting on your reply** | Threads from the last 30 days that mention you, where you haven't answered or someone asked after your reply. |
| **Slack: threads that mention you** | The same search, every open thread. |
| **Jira** | Issues assigned to you and issues or comments that mention you, through Atlassian's MCP server in Claude Code. |
| **Google Drive**, **Gmail** | Through the claude.ai connectors in Claude Code. |
| **Another source** | Any source: Slack channels, or anything Claude Code can read. |

A source section that isn't set up yet shows how to set it up. *Set it up* opens the follow
form with the right starting values (for Jira, *Connect Jira* first adds Atlassian's server).
Sources made from Home belong to no single project ("All projects"): Claude Code runs in your
home folder for them, and their items show on Home with no project tag. If you already follow a
fitting source, the section offers to show that one instead.

There are also three starting layouts: *Engineering lead* (numbers, needs you beside code
branches, then projects), *Messages first* (the two Slack sections first) and *The default*.

**The same thread twice.** If a channel you follow and the mentions search both find one thread,
the merged list and the counts show it once, under its project. Each source's own section still
lists it. *Done* marks every copy.

Home only reads what the scanner, the coordinator and the followers already hold. It never
starts a scan or a CI check of its own (`src/core/home.ts`).

## Connected tools

*Connected tools* (in the sidebar under Home, on Home's top right, and in Settings) opens with
**Set up** cards for email, Slack, Jira and Confluence, Google Drive and your company's own
tools. Each says whether it is set up yet, what to do (for Gmail and Drive: turn the connector on
at claude.ai → Settings → Connectors), and has *Add … to Home* and *Connect …* buttons. Below
them it lists what Claude Code can reach for the Inbox and Home:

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

The list is read again at most every five minutes, or when you press *Check again*.

**The sidebar folds.** « at its top (or `⌘\`) folds it to a rail of icons: Home with its count,
Connected tools, a button per project with its initials, Rescan and Settings. » or `⌘\` opens it
again. The choice is remembered.

**Settings** opens with *Connected tools* and *Customize Home*. A project's own settings (name,
base branch, hide) show only when Settings is opened from that project.

The desktop app now asks for the same local port (4319) each launch, and any free port if that
one is taken. The page keeps its origin, so what it remembers in the browser (the last project,
filters) survives a restart.

**One card per service (2026-11-13).** The page now opens with a card each for Slack, Gmail,
Outlook and Microsoft 365, Jira and Confluence, Linear, Notion, Google Drive and your company's
tools. A card finds the route this Mac already has (the vendor's own server, a claude.ai
connector, a Claude Code plugin) and offers the one next step: *Sign in to …*, *Turn on at
claude.ai*, *Connect …* (adds the vendor's official address for every project, then signs in
through the browser) or *Add to Home*. The page shows at once from the last listing and refreshes
behind it; the full list of servers is folded under *Everything Claude Code can reach*.

## The Inbox

Open **Inbox → Inbox sources** to choose what a project follows. When conversations are already
coming in, **Manage sources** opens the same controls.

- In **For this project**, **Choose channels** opens the direct Slack reader. Enter the channel
  names, check the Slack token if needed, then select **Follow channels**. For a tracker such
  as Jira or Linear, **Choose tools** opens the read-only tool picker.
- **Shared across projects** lists shared sources and their last successful read. **Set up
  email** appears when there is no shared email source. **Check now** and **Edit** apply to the
  named shared source. Expand **Project matching rules** to adjust which messages appear here.
- **Connect tools** opens service setup. Connecting a server and following a particular
  source are separate actions. Each setup form shows the project or shared scope it affects.

**Routed to projects.** Items read for everything (Slack mentions, mail) also show in the Inbox of
each project they name, with *matches "…"* on the row. The match uses no model: the project's
name and folder, feature and ticket keys from its plan (`PAY`, `BILL-176`), feature titles of
two words or more, and words you add under *Project matching rules* in that Inbox (kept in
`data/follow/<project>.json`). A bare key counts only in capitals; a key with a ticket number in
any case. Marking such an item done marks it done on Home too.

A project follows any number of **sources**. Each source has its own check interval and look-back.

| Source | How it reads | Where the credentials live | What a model sees |
|---|---|---|---|
| **Slack** | The Slack Web API, read methods only: `auth.test`, `conversations.list`, `conversations.history`, `conversations.replies`, `users.info`, and `search.messages` for mentions. | A user token (`xoxp-`) from your own Slack app, in the macOS Keychain (account `slack:user-token`) or `SLACK_USER_TOKEN`. Scopes: `channels:history`, `groups:history`, `channels:read`, `groups:read`, `users:read`, and `search:read` for mentions anywhere. | Nothing. No model is involved. |
| **Through Claude Code** | `claude -p` in the project's folder, allowed only the MCP tools you picked (Gmail, Outlook, Jira, Linear, an internal tracker: anything Claude Code can reach). | Claude Code holds them: its MCP config, the project's `.mcp.json`, and claude.ai connectors. Nethos never sees them. | The messages it reads. That is how the check works, so each check is a Claude run. |

A Slack source reads either **channels** you name or **mentions of you anywhere**. Mentions
searches the workspace for messages with your @-name in the look-back (up to 30 days), takes
the newest 60 threads they belong to, and judges each one the way a followed channel's threads
are judged.

**What counts as needing you (Slack):**

- The last message in the thread is yours: nothing to do.
- Someone mentions you after your last message: **waiting on you** ("mentions you").
- You replied and someone then asked a question: **waiting on you** ("asked after your reply").
- You replied and someone wrote something that isn't a question: **unanswered** ("new reply after yours").
- A thread you didn't start and never answered: **unanswered**.

Bots and join messages never count. Claude Code sources get the same rules in the prompt.

**Done** hides an item until something new happens in that thread. Then it comes back.

**Frequency.**
- Slack is checked every 10 minutes by default (2 at least).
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

What remains: what it reads goes through the model. That is how this path works, which is why
Slack is read directly instead.

Tested for real against a stand-in MCP server with a read tool and a write tool, both allowed by
`--allowedTools`: the gate refused the write tool before it reached the server, and the read tool
ran.

Found while building this: both list flags take many values. Written as `--allowedTools a,b
"prompt"`, the flag swallowed the prompt and every check failed. They now go as
`--allowedTools=a,b`, and a test pins it.

## Connecting MCP servers from Nethos

Inbox → **Connect tools** adds a server to Claude Code for that project's folder (`claude mcp
add-json --scope local`): private to you, never written to the repository. Starting points:

| You want | What to do |
|---|---|
| Gmail, Calendar, Drive | Select **Open connectors** to enable the service on your Claude account. |
| Jira and Confluence | **Set up Atlassian** fills in the server address. The Inbox requests the flat list so you can choose individual read tools. [Atlassian setup guide](https://support.atlassian.com/atlassian-ai-gateway/docs/get-started-with-the-atlassian-remote-mcp-server/) |
| Slack | **Choose channels** opens the direct Slack reader. **Set up Slack MCP** opens the separate Claude Code connection form. [Slack’s Claude setup guide](https://docs.slack.dev/ai/slack-mcp-server/connect-to-harnesses/) |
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

## MCP servers: what exists (checked 2026-11-04)

| Service | Official MCP server | Notes |
|---|---|---|
| **Slack** | Yes. Slack hosts it at `https://mcp.slack.com/mcp` (OAuth, streamable HTTP). | Search, read channels and read threads; it can also send. It needs a Slack app's client id (it doesn't support automatic client registration) and a workspace admin's approval; Slack's Claude Code plugin sets it up. |
| **Gmail** | Yes, in developer preview. Google hosts it at `https://gmailmcp.googleapis.com/mcp/v1` (OAuth). | It reads threads and messages, lists labels and drafts, creates drafts and changes labels. It does not send. Setup needs the Workspace Developer Preview Program and an OAuth client marked for AI agents. The claude.ai Gmail connector you already have works through Claude Code today. |
| **Outlook / Microsoft 365** | In preview: Microsoft's *Work IQ Mail* and *Work IQ Calendar* servers under Agent 365. | They need a Microsoft 365 Copilot license and an admin to register the app in Entra ID, and they don't support personal accounts. An earlier Microsoft 365 Mail MCP is marked legacy. Otherwise there are community servers on Microsoft Graph. Your IT team decides which one you get. These details come from third-party pages, so check Microsoft Learn before relying on them. |
| **Jira / Confluence** | Yes, the Atlassian Rovo MCP server (`https://mcp.atlassian.com/v1/mcp/authv2`, OAuth), in beta. | Tool names are camelCase (`getJiraIssue`, `searchJiraIssuesUsingJql`); the read-only check handles them. |
| **GitLab / GitHub** | GitLab has one built in (`/api/v4/mcp`); GitHub has `github-mcp-server`. | Nethos reads both directly instead; see [merge-and-ci.md](merge-and-ci.md). |
| **Company tools** | Whatever MCP servers your company runs, often only on its network or VPN. | If your Mac can reach one, Claude Code can, and Nethos runs Claude Code on your Mac. |

## Answers to the questions behind this

**Is it easy to add these MCP servers?** Yes. Inbox → *Connect tools* adds one to Claude Code
for that project (or use `claude mcp add`, a claude.ai connector, or your company's `.mcp.json`).
Then *Find read-only tools* lists what that project's Claude Code can reach, and you tick the
tools that read. Sign-ins and token refresh stay with Claude Code; tokens you paste go to the
Keychain.

**Should Nethos talk to MCP servers itself?** Not now; it configures Claude Code instead.
- Being an MCP client means a registered OAuth app and token handling for each vendor (Slack,
  Google, Microsoft, Atlassian), and Microsoft also needs an Entra admin.
- Without a model, the results still need mapping tool by tool, which costs as much as calling
  the vendor's API directly, and the API is steadier.
- Claude Code already holds those sign-ins, including your company's internal servers.

**Where each source should go:**
- **Slack:** direct, through the API. It is exact, it's free to run every few minutes, and nothing goes through a model.
- **Email, bug trackers and internal tools:** through Claude Code.

**Is it secure and robust?**
- Slack: the token is read from the Keychain at the moment of each request and sent only to
  slack.com. Requests never follow a redirect, and only read methods are called.
- Claude Code: the run is locked down as above, with the gate in front of every tool call.
- Tokens for MCP servers: in the Keychain, read by a helper at connect time, never in a file.
- Errors show on the source and on Home ("source error") instead of failing silently.

## Sources

- Slack MCP: [docs.slack.dev: connect to Claude](https://docs.slack.dev/ai/slack-mcp-server/connect-to-claude), [claude-code issue 30564](https://github.com/anthropics/claude-code/issues/30564), [developersdigest.tech/mcp-servers/slack](https://www.developersdigest.tech/mcp-servers/slack)
- Gmail MCP: [developersdigest.tech Gmail](https://www.developersdigest.tech/mcp-servers/google-workspace-gmail), [rhodelabs Gmail MCP](https://rhodelabs-site.pages.dev/mcp/gmail/)
- Outlook / Microsoft 365: [scalekit.com Outlook MCP vs API](https://www.scalekit.com/blog/outlook-mcp-vs-api), [activepieces Outlook MCP setup 2026](https://www.activepieces.com/blog/outlook-mcp-server-setup-for-ai-agents-2026), [pypi graph-mcp](https://pypi.org/project/graph-mcp/)
- Atlassian: [support.atlassian.com: getting started](https://support.atlassian.com/rovo/docs/getting-started-with-the-atlassian-remote-mcp-server/), [developer.atlassian.com Rovo MCP](https://developer.atlassian.com/cloud/rovo-mcp/guides/getting-started/)
- GitLab: [developersdigest.tech/mcp-servers/gitlab](https://www.developersdigest.tech/mcp-servers/gitlab)
