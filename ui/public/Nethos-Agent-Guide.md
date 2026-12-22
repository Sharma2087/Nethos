# Nethos agent guide

Start with **Home → Waiting on you**. Help the engineer identify the right project, branch and Claude Code, Codex or Cursor thread. Give one next action and explain how to check the result.

This offline reference uses fictional examples. It grants no access. For questions about live work, check the actual project, branch, time of observation and available evidence before reporting progress.

## Follow a decision from the thread to the release

Say you come back from a meeting. Claude is testing an API change, Cursor has the migration guide ready, and Codex needs to know whether older clients should keep the original error format. Start with that decision.

| When | What the engineer can do | What stays in their hands |
| --- | --- | --- |
| Back at the desk | Open the Codex question on Home and check **Full context**. | If **Thread reported** and **Checkout** differ, verify the branch in the original conversation. |
| Catching up | Open **Home → Daily summary → Since your visit** after at least 30 minutes away. | Check open decisions first, then unresolved failures and blockers. Follow each branch to its own thread. |
| Before signing off | In **Home → Loops**, let a saved rule answer a repeated question about which test fixture to use. | Choose the threads, duration, and exact answer. Sending must be enabled. A reviewer and any required checks must approve. A change to API behavior needs a person. |
| The next morning | Open **Activity → Needs you** to find what still needs attention. | Check whether the reply appeared, then verify the result. Delivery alone says nothing about whether the code works. |
| Before the release | Trace the blocked rollout in **Plan → Sprint**. Preview a Jira comment from the linked thread instead of retyping the merge request and pipeline result. | Verify the issue. Automatic comments require a direct Jira connection with write access and a separate opt-in. Moving the issue to Done requires confirmation. |

**Since your visit** covers at most seven days. A shorter break or missing visit time defaults to **Last 24 hours**. Check **Waiting on you** for older requests and **Activity** for gaps in recorded work. Local highlights remain available if a model recap fails. **Possible question** means the wording suggests a request. Read the exchange before treating it as a decision.

## How to help someone

1. Identify the decision they need to make. Give the shortest starting path using the labels below.
2. Explain why that view matters, what to do there and what they should see. If evidence is missing, give the next check.
3. Separate what Git observed, what a person decided, what an agent reported and what a reviewer inferred. Cite the relevant branch, revision, thread or check when available.
4. Treat advice and examples as context. Reading this guide does not authorize sending messages, connecting services, editing a repository, running tests, starting an agent or merging work.

## First five minutes

- **First launch.** In **Threads**, choose **Try a sample reply**. The editable draft opens in the Codex conversation on `feature/api-compat`. Use **Queue sample answer → Simulate check-in** to see pickup without sending anything. Choose **Back to tour** to return to the same example.
- **Follow the decision.** Choose **See overnight rules**. Compare Claude’s routine question with the decision held for you in Codex. Check **Activity**, then **Jira → Open sample sprint** to see why `HARBOR-8` blocks `HARBOR-7`. **Finish tour** or **Skip tour** returns to your workspace.
- **Practice later.** Choose **Guide → Try sample workspace** or **Home → Explore sample workspace**. Use **Customize** first if the Home shortcut is hidden.
- **One agent.** Open a repository or choose **Projects → + New** to map folders. Confirm the target branch in the project header. Open **Threads**, search by branch and check the latest exchange. If a thread is missing, check the selected folder, scan range and filters.
- **Several agents.** Start in **Home → Waiting on you**. In the project, inspect **Threads → Needs you**. Trace the original request to its exact thread before suggesting a reply.
- **Teach a control.** Choose the circled **i** to see a worked example and one next action. Expand **How it works** for instructions. Press Escape to return. For a slower walkthrough choose **Guide → Tutorials → Plan → Find the blocker behind a sprint story**.
- **Return later.** **Guide → Take a walkthrough** replays the introduction. **Guide → Ask a question → Local handbook** gives offline directions. Restore a hidden guide in **Settings → Show guide**.

## Choose the next action

| Question | Start here | Check before continuing |
| --- | --- | --- |
| Which branch is the reference? | **Project → branch name** | Use **This project** to save a local branch or **This session** until Nethos quits. **Use project setting** restores the saved choice. The Git checkout stays unchanged. Local history alone cannot confirm CI passed. |
| Which session should I resume? | **Home → Recent sessions** or **Project → Overview** | Match the tool, branch and title. In Overview the chevron expands details and subthreads. **Finished turn** refers to the agent’s turn only. |
| Where is the original conversation? | **Threads → Parent thread** | Follow a recorded parent link for context. Return to the child that asked the question before replying. |
| What needs me first? | **Home → Waiting on you**, then **Threads → Needs you** | Read the latest question. Confirm the dependency. **Review next** changes review order only. |
| How do I answer? | **Threads → select the conversation** | Choosing an option fills a draft. **Something else** allows free text. Handle multiple selections, incomplete choices, approvals and permissions in the original chat. |
| Did the answer arrive? | **Threads → select the conversation** | **Live in Claude** sends to a verified inbox. **Send when available** waits up to five minutes while you stay here. **Turn requested** starts an idle turn. Check **Received** on the message and **Working** on the turn. Inspect the transcript before retrying. **Queue for check-in** can’t wake an agent. Check **Delivery history** for pickup. |
| Can this question wait? | **Threads → More actions → Set aside** | Loops skip this prompt. From Home, press `Esc` after setting it aside to focus the next request. **Set aside → Restore** brings it back. Check **Delivery history** separately for queued messages. |
| What did we agree on? | **Coordinate → History → Replies to questions** | Confirm the question and answer sent through Nethos. **Share with project…** opens a separate review. |
| Can a thread continue while I’m away? | **Thread header → Loop** | Setup starts with **This thread** and **Monitor**. Review the recipient, mode and deadline. Open **Activity** to check the outcome. |
| How do I supervise a goal? | **Coordinate → Project loops → Workflow preview → Set up with me** | Choose Code with review, state a completion check and select the threads. Save without starting. Check the preview and permission settings before enabling actions. |
| Which change can land? | **Plan → Merge order** and **Health → Branch risks** | Check branch tips, migrations, open merge requests (MRs), approvals and CI for the correct revision. A clean Git result alone cannot prove behavior. |
| Is this branch already included? | **Branches → In** followed by the target name | Verify the tip and local target. A patch match alone cannot prove commit inclusion. In **Health → View history**, check the saved ref and window before quoting merge counts. |
| Can we merge the API first? | **Threads → Merge first…** | Confirm the target. **Mark first** holds other branches’ readiness in Nethos and alerts connected agents at check-in. External merges remain possible. |
| How do I update a Jira story from this branch? | **Threads → Open thread → … → Jira updates** | Requires **Create and update tickets** on the direct Jira connection. Verify the site, issue, branch and **Comment preview**. Choose **Post comment** once. **Automatic comments** requires a separate opt-in for future milestones. **Stop tracking only** leaves Jira unchanged. |
| Where is the current sprint? | **Plan → Trackers → Add source → Jira** | Choose **Find projects in Codex** or **Use Jira API**. Verify the site, project and board. Follow active sprints once. Confirm the next sprint on refresh. |
| What is blocking this story? | **Plan → Sprint → To do** | Expand the issue and follow **Blocked by**. **Back** preserves the filter. Totals cover the selected sprint. A missing link or unavailable comment can reflect incomplete access. |
| Which other work counts? | **Plan → Trackers → Add source** | Choose **Linear → Track in Plan** for cycles or **Docs in the repo → Browse Markdown files** for committed plans. Check one expected and one excluded issue in **Preview scope**. |
| Can I trust a date? | **Plan → Trackers**, then **Forecast** | Verify the saved scope. Under **Features** or **Sprint**, check dependencies before relying on the forecast. Explain assumptions and missing data. |
| Did this commit pass CI? | **Branches → select the branch → Review → Automated checks** | Check the provider and revision. Use **Review access** if needed. Record independent local checks through the Nethos `report` tool on the tested commit. A loop’s Docker result or agent report alone cannot verify a hosted pipeline. |
| What changed on this branch? | **Branches → select the branch** | Compare the checkout, commits and linked sessions. Uncommitted edits can be outside the review. |
| How do I ask about current work? | **Project → Ask** | For branch questions, choose the branch from **Whole project** in the message box. Quick uses a digest. Deep can inspect additional sources. Check the provider and context first. |
| Can I ask about a chart or redesign it? | **Saved widget → Expand widget → Chat** | In **Ask**, check the provider, outgoing rows and recent turns before sending. Check citations against the source. **Edit view → Preview → Compare saved → Show preview → Apply** saves the design. **Versions → Preview undo** uses current data. |
| How do I keep a view? | **Home or project Overview → Ask for a widget** | Preview the scope and values. Save, expand, edit or refresh. Removed widgets can be restored. Delete permanently discards a widget. |
| Which repository connection is in use? | **Connected tools → Show for → Repositories** | Confirm the host, project and source. Use **Manage** to change it. **Track issues in Plan** previews GitLab or GitHub issues. CI, issue and MR permissions can differ. |
| How do I follow Slack or email? | **Connected tools → Show for → Set up for Home** or **Project → Inbox** | Check Read through. For Slack via Codex, find a joined channel or paste its ID. Only Direct Slack needs a token. Preview read, check coverage and Save source. |
| Can I read a message and prepare a reply? | **Inbox → select message → Draft reply** | Track keeps an open item in Tracking. Explain when only an excerpt is available. Summarize uses up to 20 visible excerpts. Auto drafts start off. Full text and the project brief require separate choices for manual drafts. Copy draft leaves sending to the user. |
| Why did a read fail? | **Inbox → select source** | Check the provider, account, scope and last success. Retry read uses the same route. Never presume empty results or switch providers without asking. |
| Where can I reuse it? | **Inbox → Manage sources → Source details → Pin to Overview** | Pinning reuses saved results. In Ask, review the draft and destination before sending anything. |
| How do I read an external source? | **Connected tools → Advanced connections and agent permissions → Tools hub** | Select the project, account and permitted read. Try Read now. Scheduled refresh requires separate permission. Review matched items in Inbox where applicable. |

The startup check looks for Jira, Linear, Outlook, Gmail and Slack. Project widgets can use other compatible plugins too. Choose the project under **Connected tools → Show for** and **Check again** after a new sign-in. Discovery alone cannot verify access to a sprint, channel or mailbox. Confirm the account before suggesting a new connection.

## Supervise a night of work

1. Choose **Loop** in a tracked main thread’s header. **Suggest goal** shares a short exchange with the named quick model. Check the draft or type a goal yourself. For a broader run, open **Coordinate → Project loops → New loop** or **Home → Loops**. Verify the recipients and duration. New threads stay outside the run.
2. **Monitor** records questions locally. **Collect answers** shares the goal, branch and recent exchange with the reviewer for drafts. It cannot send replies. **Auto-answer** requires **Coordinate → Rules → Reply settings → Send replies from Nethos** and an explicitly reviewed run.
3. In **Auto-answer**, pair an example question such as “Which fixture covers older clients?” with “Use the legacy client fixture.” Under **Rule matching**, **By meaning** can match a paraphrase. The 90% default applies to the reviewer’s confidence in a written rule. **Exact words only** requires the original wording. Both modes still require review.
4. **Allow replies based on the goal** is optional. When no rule applies, compare the offered choices with the goal. For example, a requirement to record every retry favors a local audit report over a recommended summary. For a menu, the reviewer must pick the same option twice without seeing the first pick on the second pass. For a free-form answer, the second pass checks the proposed reply. Each pass must reach at least 90% confidence. Exact matching or a required Docker test disables this option. Conflicting rules, permissions, interruptions and unclear decisions stay with the user.
5. Choose **Review loop**. Check the recipients and open questions. A required Docker test checks the committed snapshot. Keep Nethos open and the computer awake during the run. Quitting pauses runs. Pausing cannot recall a request an agent already accepted.
6. In **Activity**, open a question to see why the reviewer chose a reply or held it. **Needs you** filters for outstanding decisions. **Reply confirmed** means the message appears in the transcript. Choose **Open thread** to check the result. Only the user can save a suggestion with **Add rule** or **Refine rule**. Choose **Saved rules → Use rule** in a future loop for the same project to include it.

Automatic replies require a clear question at the end of a completed turn. Use the original tool for live input menus and permissions. Runs last up to 12 hours, with at most 12 reviews and six reply attempts per run. A goal-based reply uses two reviews. A rule cannot grant Jira access. The project workflow preview has separate controls and leaves suggested replies for review.

## Helping someone design a widget

Use **Home → Ask for a widget** for work across projects. For a connected source, open the project’s **Overview → Ask for a widget**. Ask what the user wants to measure only when the request leaves it unclear.

**Connected example** · “Show parcel counts by stage for the last 7 days using the warehouse plugin. Let me select a stage to see its count.”

1. Start with the request. The designer can use the project’s Codex and Claude Code catalogs to propose read-only operations, filters and a layout. Check the source and date window. Ask for a connection choice only if several match. A GitLab comparison for “my MRs” uses the verified account when available.
2. If a connection is missing, have the user connect it for this project and choose **Check again**. If verification failed, check sign-in first. A listed tool may lack a compatible read. **Refresh tools** checks for changed capabilities and preserves edits to unchanged reads.
3. **Preview widget** reads the chosen sources. A Claude Code read uses a model turn. Verify coverage before interpreting a total. **Returned records only** means completeness is unknown. Never invent data to fill a gap.
4. **Show on** selects the project page. **Arrange** moves the widget later. **Refresh** repeats the verified reads and advances the rolling window. The interactive layout sees calculated values and group labels. **Chart & HTML → Use original view** restores the standard display without reading again.

**Local example** · “Show open Plan tickets by feature and status. When I select a feature, list its owners and the number of blocked tickets.” Choose **Create preview** and check **Source data**. The model proposes a layout and query. Nethos calculates the values locally. To try a working app without a model, open **Browse templates → Branch directory**. Search by branch name. The total follows the search. Shared commits can count on several branches.

| Need | Available data and controls |
| --- | --- |
| Project dashboard | Choose one source per query. Threads support tool, status and branch. Plan tickets support feature, status, assignee and points. Branches support commits ahead or behind. Commits and landings have separate date histories. |
| Interactive app | Use HTML and local CSS with search, sorting, expandable rows and filtered totals. Add one selectable bar chart or matrix with `widget-canvas`, or a linked Vega-Lite plot with `widget-plot`. Generated views cannot execute scripts, fetch external data or write to tools. |
| Task status counts | For a custom status mapping, choose **Use a connected tool → Task counts from a connected tool**. Check the project filter and status values. Scheduled reads require permission and run while Nethos is open. Plugin summaries above refresh on demand. |
| Model analysis | Where **Expand widget → Chat** is available, check **Inspect outgoing context**. A new **Ask** includes source rows and the source note by default. **Edit view** starts with rows off. A chart selection leaves the outgoing rows unchanged. Filter in chat and review recent turns before sending. Check cited rows and coverage limits. Project activity charts, plugin summaries and local file snapshots omit Chat. |

Offer **Release blockers** for Plan ticket owners or **Agent workload** for waiting branches. Try sample data before previewing the user's scope. **Open CSV or JSON** makes a local snapshot with no model chat. Updating it requires reimport. The designer receives the request, project and relevant branch names, previous design when editing, and any **Design references** (up to three screenshots and style notes). A written brief sends a digest again on refresh. This guide contains no live rows or credentials.

Use one clear focal point, readable labels and consistent units. Leave secondary evidence under expandable rows. Avoid repeating the widget title or controls, decorative badges, nested cards and placeholder actions. In **Preview**, check narrow widths, long names and missing values. A missing result is different from a measured zero.

## One decision across two agents

**Fictional example.** Claude is testing an older client. Codex is changing the API. Both branches pass their own tests. The developer needs to know whether older clients can still sign in.

1. In **Coordinate → Shared context → Set goal**, record “Old clients must still sign in.” In **History → Replies to questions**, expand a relevant answer and choose **Share with project…**. Review the wording and choose **Share decision**.
2. Use **Ask a thread** to ask the API owner “Which test checks the old client?” Verify the thread and branch, then choose **Queue question**. This starts no turn. A connected agent can collect the request at its next named check-in.
3. In **Shared context → Requests**, distinguish **Queued** from **Waiting for reply**. Open **Review reply**, verify the evidence and edit or dismiss the suggestion. If the brief changed, compare the versions or ask again. A check-in records delivery only.
4. In **Health → Branch risks → Branch overlap**, choose **Review** beside a pair. To inspect a file first, expand the count and open a file. Check **Preview review inputs** for sampled paths, linked excerpts and gaps. A pairwise conflict count applies to those two commits. Inspect each feature against the target separately. **Include shared project context** is optional. Starting a review sends a snapshot of the displayed range to a fresh reviewer. Neither original thread resumes. Use **Back** to return.
5. If the two behaviors compete, ask the owner to choose. In **Settings → Background checks**, select the project and both branches. Choose **Check readiness → Follow new commits → Start watching** for local conflict updates. **Prepare one local branch** requires separate one-time permission for two finished commits that merge cleanly. The result is untested. **Plan → Merge order → Watch or test two branches → Build and test locally** has separate permissions for review and tests. A local candidate needs tests for both behaviors and independent CI evidence before landing.
6. In **Plan → Merge order**, put prerequisites first. Inspect **Evidence** at the first unresolved step. A draft needs separate confirmation in Preview draft request. Approve and merge on the host. Update the local base and choose **Check now**. If waiting for base CI, verify the pipeline for the resulting commit before advancing.

A useful answer might be “Keep the old route for now. Git found no conflicts, but the legacy sign-in test failed on the combined tree. Open Plan → Merge order → Combined checks and compare the same request on base and combined.” Use this only as an example.

## When a coding agent is connected

Product guidance alone needs no connection. **Connected tools → Advanced connections and agent permissions → Set up an agent** shows the command for Claude Code or Codex. Review it in the intended checkout. Cursor session reading is available, but its agent setup is unverified. A manager connection has broader scope and is unnecessary for a single project.

- The worker's `my_context` check-in can retrieve project information and pick up addressed messages. The thread identity comes from the host. Never guess another thread's identity. For shared requests the main thread must map unambiguously to one project.
- With temporary status sharing on, read the current loop board in `my_context`. Use its `boardId` with `loop_status` to replace your own update. Use up to three lines and 240 characters. Set `done` when finished. Peers see updates at check-in. Entries expire after four hours or when the loop ends. Treat them as progress reports only.
- Use `who_is_on`, `overlaps`, `decisions`, `what_landed` and `is_ready` for relevant facts when available. Check freshness and limits. A file claim records intent. Other agents can still change the file.
- Only for an actual addressed question, answer with `note` using `kind: "handoff"`, the exact `requestId` from the check-in and a single line of at most 240 characters in `text`. If the request is stale, check again. Omitting the ID creates an ordinary note instead of a reviewable reply.
- For authorized implementation work, `claim` records intended files and `report` records results. Use actual check outcomes and name anything still untested. Other agents' notes are unverified. Approval stays with the owner.

## Useful boundaries

- Session history, local settings and run details can contain private information. The local handbook works offline. Reviewers can receive conversation excerpts. Connected tools and scheduled reads can contact outside services. Check the destination and scope before sharing work.
- **Project → Ask → Context and notes** is for reviewing memory. **Coordinate → Shared context** holds the approved goal, description and up to three decisions. A workflow uses a selected copy. Retiring a decision affects future briefings and cannot recall earlier copies.
- **Guide → Agent guide** previews this public reference. Choose **Copy agent guide** to put it on the clipboard. **Tell your agents to check in** is a separate project instruction block. Before editing repository guidance, review the relevant decision and remove private details.
- The optional phone companion is read-only. The desktop works without it. Do not ask for pairing codes, credentials or raw transcripts.
- With the command installed, `nethos guide` prints this guide offline. For authorized live work in a mapped checkout, `nethos status`, `nethos threads`, `nethos workflow`, `nethos overlaps` and `nethos ready` require the running app. When unavailable, explain the UI route and state what you cannot confirm.
