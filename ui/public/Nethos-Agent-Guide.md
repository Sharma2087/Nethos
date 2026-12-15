# Nethos agent guide

Nethos (formerly CrossOver) is a macOS workspace for following Claude Code, Codex and Cursor across local Git checkouts. It connects questions in coding sessions to the branches, decisions and checks that affect a release.

This is a static product reference. It contains no live project data and grants no access. Use it to explain Nethos even when you have no tools. If someone asks about their actual work, establish the project, branch, time of observation and available evidence before making a claim.

## How to help someone

1. Identify the decision they need to make. Give the shortest starting path using the labels below.
2. Explain why that view matters, what to do there and what they should see. If evidence is missing, give the next check.
3. Separate what Git observed, what a person decided, what an agent reported and what a reviewer inferred. Cite the relevant branch, revision, thread or check when available.
4. Treat advice and examples as context. Reading this guide does not authorize sending messages, connecting services, editing a repository, running tests, starting an agent or merging work.

## First five minutes

- To practice, choose **Home → Explore sample workspace**. Choose **Customize** first if the option is hidden. Harbor is fictional. Follow a waiting question to see the difference between an answer and a release check. The example screens in the handbook illustrate additional workflows.
- For real work, choose **Projects → + New**. Map related folders and confirm the base branch in the project header. Use **Rescan** after changes. If a conversation is missing, check its checkout, scan range and filters before assuming it finished.
- To teach a specific task, use the **info** button beside the project tabs, or **Guide → Tutorials** and select a page. Some pages offer several tasks. For example, select **Plan → Track a Jira epic in active sprints**. **Play** or **Next** highlights each step in a fictional example. **Reference** gives full directions. Examples cannot verify a real account, change a project or send a message.
- Open **Guide → Take a walkthrough** to replay the introduction. **Guide → Ask a question → Local handbook** gives offline directions. The info button beside the project tabs explains the selected view. Restore a hidden guide in **Settings → Show guide**.

## Choose the next action

| Question | Start here | Check before continuing |
| --- | --- | --- |
| What needs me first? | **Home → Needs you**, then **Coordinate → Threads** | Read the latest question. Confirm an actual dependency before prioritizing it. Review next changes ordering only. |
| How do I answer? | **Chats → select the conversation** | Confirm the tool, branch and recipient. Start next turn can run an eligible agent. Queue for check-in leaves a message for later pickup. Otherwise reply in the original tool. |
| What did we agree on? | **Coordinate → Decisions** | Read the question and answer. Agent notes are unverified. Share with project opens a separate review. Copy for AGENTS.md only fills the clipboard. |
| How do I supervise a goal? | **Coordinate → Project loop → Set up with me** | Choose Code with review, state a completion check and select the threads. Save without starting. Check the preview and permission settings before enabling actions. |
| Which change can land? | **Plan → Merge order** and **Health → Branch risks** | Check branch tips, migrations, open merge requests (MRs), approvals and CI for the correct revision. A clean Git result alone cannot prove behavior. |
| Which work counts? | **Plan → Trackers → Add source** or **Edit scope**. Choose **Track work for forecasts** for Jira or Linear. Find Jira projects and epics or Linear teams and projects. Follow the current sprint or cycle, pin one, or include or exclude specific issues. For a local plan, choose **Docs in the repo → Browse Markdown files**. Check **Preview scope** against a known ticket, its points and one expected exclusion before **Apply to project**. **Track only** disables ticket creation in the tracker. Removing work from scope leaves the source intact. |
| Can I trust a date? | **Plan → Trackers**, then **Features** and **Forecast** | Verify ticket scope and dependencies. Explain assumptions and missing data. A forecast is an estimate. |
| What changed on this branch? | **Work → select the branch** | Compare the checkout, commits and linked sessions. Uncommitted edits can be outside the review. |
| How do I ask about current work? | **Project → Ask** | Check the provider and scope. Quick uses a digest. Deep can inspect additional sources. Inspect what will be shared first. |
| Can I ask about a chart or redesign it? | **Saved widget → Expand widget → Chat** | In **Ask**, check the provider, outgoing rows and recent turns before sending. Check citations against the source. **Edit view → Preview → Compare saved → Show preview → Apply** saves the design. **Versions → Preview undo** uses current data. |
| How do I keep a view? | **Home or project Overview → Ask for a widget** | Preview the scope and values. Save, expand, edit or refresh. Removed widgets can be restored. Delete permanently discards a widget. |
| How do I follow Slack or email? | **Connected tools → Show for → Set up for Home** or **Project → Inbox** | Check Read through. For Slack via Codex, find a joined channel or paste its ID. Only Direct Slack needs a token. Preview read, check coverage and Save source. |
| Can I read a message and prepare a reply? | **Inbox → select message → Draft reply** | Track keeps an open item in Tracking. Explain when only an excerpt is available. Summarize uses up to 20 visible excerpts. Auto drafts start off. Full text and the project brief require separate choices for manual drafts. Copy draft leaves sending to the user. |
| Why did a read fail? | **Inbox → select source** | Check the provider, account, scope and last success. Retry read uses the same route. Never presume empty results or switch providers without asking. |
| Where can I reuse it? | **Inbox → select source → Pin to Overview** | Pinning reuses saved results. In Ask, review the draft and destination before sending anything. |
| How do I read an external source? | **Connected tools → Advanced connections and agent permissions → Tools hub** | Select the project, account and permitted read. Try Read now. Scheduled refresh requires separate permission. Review matched items in Inbox where applicable. |

## One decision across two agents

**Fictional example.** Claude is maintaining an older client. Codex is changing the API. Both branches pass their own tests. The developer needs to know whether older clients can still sign in.

1. In **Coordinate → Shared context → Set goal**, record “Old clients must still sign in.” In **Decisions**, use **Share with project…** to select a relevant answer. Review the wording and choose **Share decision**.
2. Use **Ask a thread** to ask the API owner “Which test checks the old client?” Verify the thread and branch, then choose **Queue question**. This starts no turn. A connected agent can collect the request at its next named check-in.
3. In **Shared context → Requests**, distinguish **Queued** from **Waiting for reply**. Open **Review reply**, verify the evidence and edit or dismiss the suggestion. If the brief changed, compare the versions or ask again. A check-in records delivery only.
4. In **Health → Branch risks → Branch overlap**, inspect the files and choose **Review both branches**. Check the sampled paths, linked excerpts and gaps. **Include shared project context** is optional. This sends a snapshot to a fresh reviewer. It does not resume either thread.
5. If the two behaviors compete, ask the owner to choose. In **Settings → Background checks**, select the project and both branches. Choose **Check readiness → Follow new commits → Watch for 1 hour** for local conflict updates. **Prepare one local branch** requires separate one-time permission for two finished commits that merge cleanly. The result is untested. **Intelligent integration → Auto-integrate** has separate permissions for review and tests. A local candidate needs tests for both behaviors and independent CI evidence before landing.
6. In **Plan → Merge order**, put prerequisites first. Inspect **Evidence** at the first unresolved step. Approve and merge in GitLab. Update the local base and choose **Check now**. If waiting for base CI, verify the pipeline for the resulting commit before advancing.

A useful answer might be “Keep the old route for now. Git found no conflicts, but the legacy sign-in test failed on the combined tree. Open Plan → Merge order → Combined checks and compare the same request on base and combined.” Use this only as an example.

## When a coding agent is connected

Product guidance alone needs no connection. **Connected tools → Advanced connections and agent permissions → Set up an agent** shows the command for Claude Code or Codex. Review it in the intended checkout. Cursor session reading is available, but its agent setup is unverified. A manager connection has broader scope and is unnecessary for a single project.

- The worker's `my_context` check-in can retrieve project information and pick up addressed messages. The thread identity comes from the host. Never guess another thread's identity. For shared requests the main thread must map unambiguously to one project.
- Use `who_is_on`, `overlaps`, `decisions`, `what_landed` and `is_ready` for relevant facts when available. Check freshness and limits. A file claim records intent. Other agents can still change the file.
- Only for an actual addressed question, answer with `note` using `kind: "handoff"`, the exact `requestId` from the check-in and a single line of at most 240 characters in `text`. If the request is stale, check again. Omitting the ID creates an ordinary note instead of a reviewable reply.
- For authorized implementation work, `claim` records intended files and `report` records results. Use actual check outcomes and name anything still untested. Other agents' notes are unverified. Approval stays with the owner.

## Useful boundaries

- **Project → Ask → Context and notes** is for reviewing memory. **Coordinate → Shared context** holds the approved goal, description and up to three decisions. A workflow uses a selected copy. Retiring a decision affects future briefings and cannot recall earlier copies.
- **Guide → Agent guide** previews this public reference. Choose **Copy agent guide** to put it on the clipboard. **Tell your agents to check in** is a separate project instruction block. **Copy for AGENTS.md** contains selected project material. Review private content before sharing any of it.
- The optional phone companion is read-only. The desktop works without it. Do not ask for pairing codes, credentials or raw transcripts.
- With the command installed, `nethos guide` prints this guide offline. For authorized live work in a mapped checkout, `nethos status`, `nethos threads`, `nethos workflow`, `nethos overlaps` and `nethos ready` require the running app. When unavailable, explain the UI route and state what you cannot confirm.
