# Harbor walkthrough

**Should older clients keep the original error format in API v2?** Codex is waiting for your answer. Claude is testing compatibility, and Cursor has the migration guide ready. Nethos shows all three conversations together so you can go straight to the decision.

## Try the opening tour

Choose **Guide → Take a walkthrough** to replay the first launch. Jump to any heading or use the left and right arrow keys. These examples use fictional records.

1. **Try a sample reply.** With Codex selected in **Threads**, open the draft for `feature/api-compat` and check the issue, HARBOR-8. Edit the answer, choose **Queue sample answer**, then **Simulate check-in**. Choose **Back to tour** to leave practice. No real conversation changes.
2. **See overnight rules.** Compare the two questions. Claude’s test fixture matches the saved rule. The reviewer agrees and the required Docker test passes. The same rule cannot decide the API contract for Codex.
3. **Review the morning log.** Select the test to check its result. Select the reply to see the message that appeared in Claude. Check the next turn for actual progress.
4. **Trace the Jira blocker.** Preview the comment for HARBOR-8. Choose **Open sample sprint**, open HARBOR-7, and follow **Blocked by** to HARBOR-8. **Open Codex question** takes you back to the original decision.

For instructions on a real Jira update, choose **Back to tour** and the circled **i** beside **Plan → Sprint**. Select **Post a verified milestone to Jira**, then **Reference**. Press **Escape** to return to the tour.

![The sample loop matches a prewritten reply about legacy clients. The second question needs its owner.](field-guide/images/tour-loops.png)

To try this on your own work, start in [Home → Loops](loop-runs.md) with **Monitor**. Automatic replies require sending to be enabled, a reviewed scope, an exact rule and a successful review. You can require an isolated test. For [Jira updates](../ui/public/Nethos-Manual.md#update-jira-from-a-thread), enable writes on the direct Jira connection and confirm the issue. Posting future milestones and moving a ticket to Done are separate choices.

## Practice without connecting a tool

Choose **Guide → Try sample workspace** to start at the sample Home screen. From Home, choose **Explore sample workspace**. If you have already set up Home, open **Customize** first. From source, `npm run demo` opens a separate, temporary profile after you install dependencies.

### Find the owner

1. On **Home**, select **Open waiting question**. In **Threads**, check that the recipient is Codex on `feature/api-compat`, working on `HARBOR-8`.
2. Read the draft. Existing clients should keep their current error format. New clients opt into API v2 with a header. Choose **Queue sample answer**, then **Simulate check-in**. The sample receipt shows a successful pickup. You still need evidence that the agent acted on it.
3. Open **Workflow** and choose **Simulate Claude’s turn ending**. Claude’s contract tests pass. Claude’s branch still needs review. The sample keeps the three conversations separate so you can see which agent reported each result.

![The three Harbor threads with the Codex recipient, branch and sample draft.](../ui/public/handbook/chats.jpg)

### See which story can move

1. In **Plan**, open the Jira sprint. Choose **To do** and expand `HARBOR-7`. The rollout is waiting on `HARBOR-8`.
2. Follow `HARBOR-8` under **Blocked by**. Its **In progress** status explains why it was absent from the filtered list. Read the description and expand **Comments** when available.
3. Choose **Back to HARBOR-7**. Your filter is intact. The sprint still has one of three issues complete and three of eight story points done.

![Harbor’s Jira sprint showing the dependency between HARBOR-7 and HARBOR-8.](field-guide/images/jira-sprint.png)

**Why does Ask show seven of twelve?** Open **Ask → Ask the sample**. Its scripted answer covers the whole release. If you simulated a check-in, the next step is to verify the change. If you skipped it, open the Codex question to see what needs a decision. The smaller sprint is one part of that release. Check the scope before quoting either number. In **Plan**, choose **See full release** to compare the totals. Switch to Linear or repository documents to see how each source represents the same work.

![Ask shows where to verify the answer and how to check release progress.](../ui/public/handbook/ask.jpg)

### Try a different project

- **Spruce** has two branches touching `tests/retry.test.ts`. Choose **Simulate opening the review**. Shared paths tell you where to look. A Git check on the two commits determines whether they conflict.
- **Northstar** has a passing Cursor patch. Choose **Open sample checkout**. In a real checkout, confirm the conversation by title before reviewing the patch.

**Reset sample** restarts the practice. **Exit sample** returns to your workspace. The sample uses fictional records and scripted responses. No coding session receives your answer.

## Get help with one section

In a project, choose the **Info** button (the circled **i**) beside the tabs. It follows the section you have open. For example, in **Plan → Sprint**, use **Tutorial** to see how a story can wait on an issue hidden by a filter.

1. Choose **Play** to follow the animated example, or **Next** to pause at each step.
2. Choose **Reference** for the written steps. The main reference includes **What to do** and **What to check**. Press **Escape** to return to your work.
3. To rehearse a different task, open **Guide → Tutorials → Plan** and select **Land the API before the mobile update**. Follow the first branch through the running pipeline before deciding whether the next branch can land.

![The tutorial opened from the circled i beside the project tabs.](field-guide/images/guide-info.png)

## Follow the same decision in a real project

The sample ends here. The remaining examples use actual project controls. Review each destination before saving a change or sharing information.

**Working alone?** Open your repository and check the target beside its name. In **Threads**, search for the branch and select the conversation. If the request came from a subthread, use **Parent thread** for context, then return to the original request. You can stop here.

**Several agents on one release?** Open **Coordinate → Review queue**. Expand the question that affects the other branches. When the answer is settled, find it in **History → Replies to questions**. For replies sent through Nethos, **Share with project…** lets you review the wording before sharing. **Shared context → Set goal** records the constraint, for example “Old clients must still sign in.” Use **Ask a thread** only when you want to queue a request for a connected agent. [Follow the check-ins](shared-context.md).

**Using Jira?** Choose **Connected tools → Show for** and pick the project. For sprint tracking, open **Plan → Trackers → Add source → Jira**. Choose **Find projects in Codex** or **Use Jira API**, then confirm the project and board. A saved active-sprint scope follows the next sprint on refresh. [Check the scope and filters](jira-epic-tracking.md).

Choose the next step that fits the release.

[Start a workflow](#1-start-with-one-promise) · [Choose a question](#2-review-the-right-question) · [Test a claim](#3-try-to-disprove-the-finding) · [Build a view](#4-make-a-view-you-can-reopen) · [Brief a team](#5-brief-a-team)

## 1. Start with one promise

**New project.** Choose **+ New** under Projects and map the checkout. Check the base branch in the project header. Accept **Open guided setup** if offered or go to **Coordinate → Project loop → Set up with me**. You can skip setup and go straight to Threads.

**Already coding.** Open the mapped project. Check each conversation in **Threads** against its tool and checkout. If a preview is running, pause it before guided setup. Returning to setup lets you edit an existing workflow. Review your selected threads and the proposed reviewer before saving.

![Guided setup for Harbor. Code with review is selected, the reviewer is You, and the old client is the acceptance example.](field-guide/images/harbor-setup.png)

1. Choose **Code with review** for human review, **Observe only** for monitoring or **Separate agents** to propose a second tool as reviewer. Confirm the implementing tool against your actual threads. This selector configures a preset and cannot start a coding session.
2. If you need a tool, see the official [Claude Code quickstart](https://code.claude.com/docs/en/quickstart) or [Codex CLI instructions](https://developers.openai.com/codex/cli/). Sign in there. Under **First time with this tool? → Provider availability**, choose **Check again** after setup. One missing provider need not prevent local work.
3. For **What must still work?**, enter “A client using only the old header can still sign in.” Use a check you can repeat. Suggestions come from project markers. Inspect scripts yourself and run the check in a trusted checkout. If the baseline fails, record that first. If guidance disagrees, resolve it with the maintainer.
4. Choose **Apply to draft**. Set the goal to “Preserve sign-in compatibility.” Select just the API and client threads in **Show threads**. Choose **Save without starting**. Confirm the workflow remains off.

Setup makes a local draft. It leaves repository guidance, hooks and agent settings alone. If you later opt into model review, inspect the scope, provider, evidence and allowance first. A preview with a reviewer can send scoped evidence to that provider and consume usage. Starting a preview, delivering a reply and approving work are separate actions.

## 2. Review the right question

Six threads ask for decisions. Four ask about labels. Two concern the API. The loop has room to review four cases in a pass.

```mermaid
flowchart LR
    Q[Keep the old header?] -->|confirmed question| C[Client waiting]
    P[API punctuation] -.->|feature link only| C
    Q --> R[Inspect original request]
    R --> A[Human decision]
    A --> D[Check delivery]
    D -->|new evidence| V[Verify client behavior]
    D -->|uncertain| S[Stop and inspect]
```

Go to **Coordinate → Review queue**. Read the reason beside the question. A feature link suggests related work. If you know the client needs this specific decision, open **Confirm a dependency** and select its thread. Only matching unfinished feature relationships are offered. When the underlying evidence changes, check the link again. Without a link, use **Review next** to give a specific question priority. **Unpin** restores its normal rank.

![A synthetic cache question pinned for review with a separate Reply button and Unpin action.](field-guide/images/harbor-pin.png)

A pin changes review order. It leaves any current review running. Choose **Open thread** to inspect the original conversation and destination. Check for an accepted handoff and a later answer separately. A missing receipt is a reason to inspect the thread before retrying. A reply alone cannot demonstrate that the client works.

For a longer review, open a feature in **Coordinate → Workstreams** and choose **Mark reviewed**. On return, inspect changed categories such as threads or branch checks. This is a local comparison of visible evidence. The record contains digests, so open the underlying items for exact differences.

## 3. Try to disprove the finding

Suppose a reviewer says the new API rejects legacy clients. In **Project loop → Decision reviews**, look for **Try to disprove this** when the reviewer supplied a testable example. Inspect the input, prediction and result that would refute it. These are proposals until someone checks them. Ask what example would show the reviewer is mistaken. Use one known legacy request, the same fixture and the same environment.

1. Open **Plan → Merge order → Set up plan**. Choose the right base and put `api-headers` before `legacy-client`. Choose **Save and check**. If the Git rehearsal finds a conflict, inspect the two named revisions in **Health → Branch risks**. A conflict between two feature branches can involve different files from a conflict against the base.
2. Open **Combined checks**. Choose the **Last included step** and expand **Verify checkout**. In a clean integration checkout compare `git rev-parse HEAD^{tree}` to the full tree ID. Check the base and branches too. A changed checkout, unrecorded local edits or an unavailable test leaves the finding unresolved.
3. Run the check yourself and enter the check name, input, baseline, combined observation and outcome. Select **Record manual result**. Keep sensitive payloads out of the record.

![Enter the same scenario for both versions and compare the results before recording a manual check.](field-guide/images/harbor-check-editor.png)

| Harbor simulation | Base | API alone | Client alone | Together |
|---|---:|---:|---:|---:|
| Simulated sign-in response | 200 | 200 | 200 | **401** |

The fixture uses two small configuration files. The base supports both formats. The API branch accepts only modern headers. The client branch sends the legacy header. Both branches merge cleanly. The combined behavior breaks the promise.

![Combined checks. Legacy header handshake reproduced a 401 against a 200 baseline. The record is manual and bound through step two.](field-guide/images/harbor-combined.png)

- **Reproduced.** Keep the fallback, rerun the same fixture on the corrected tree and record the observed outcome. A pass covers that example only.
- **Disproved by evidence.** If the unchanged candidate accepts the old header, check that the test actually exercised the old path. Record that evidence alongside the claim.
- **Unresolved.** If you cannot reproduce the environment, say what is missing. Ask the owner for the fixture before recommending release.

![After reordering the branches, the previous result is labeled Earlier evidence.](field-guide/images/harbor-reordered.png)

For a current open finding, choose **Record rerun** to reuse the check name, input and baseline. Run the test yourself, confirm the baseline still applies, then enter a fresh combined result and outcome. Switching steps clears the combined result and resets the outcome. **Record another check** starts a blank example. An unrelated pass leaves the open finding visible. Expand **Other manual results** to inspect earlier runs.

Changing the base, checked revisions or order can turn a record into **Earlier evidence**. A later step can change while an unchanged prefix remains valid. Recheck the required combination. Verify combined CI for the exact integration revision separately. A manual entry never authorizes a merge or deployment.

## 4. Make a view you can reopen

On **Home** or project **Overview**, select **Ask for a widget → Browse templates → Monthly commit explorer**. This works locally. For a model-assisted alternative, choose **Designer** and request “Monthly commits reachable from the project base over six months, with a selectable breakdown.” Check the actual scope in the preview.

![Dark editor showing a monthly graph and the adjacent refinement input, Lagoon colors, Glass and an opening month of September.](field-guide/images/harbor-appearance.png)

1. Click a month or focus it and press Enter. August has zero commits. Its hollow marker is selectable. Open **Breakdown**, change the sort and inspect **Source data**. Commit counts use local committer dates and include merges reachable from the tracked tip. They are a poor proxy for individual productivity.
2. Under **Appearance & interaction**, choose Lagoon, Marigold or your own two hex colors. Toggle **Glass**, adjust **Intensity** and use **Open on** for a specific month or the latest complete month. Compatible grouped tables also offer linked bars or cards. Custom HTML may supply its own styling.
3. Use **Add to Home** or **Add to Overview**. Expand the card. **Edit** keeps the expanded view underneath. For a model-assisted revision, describe one change and choose **Apply change**. Review the result. Use **Undo edit**, **Reset draft** or **Cancel** to back out before saving. For a saved palette change, **Previous appearance** restores one previous style to the draft.
4. Use **Save a copy** on a local data or query widget to make an independent version with manual refresh. **Back to dashboard** returns to the card.

![The expanded light view after a restart. September is selected, with one commit and eighteen across the displayed six months.](field-guide/images/harbor-light-restart.png)

| What appears | What it means | Next action |
|---|---|---|
| Hollow marker and 0 | A measured zero | Select it to inspect the month |
| One bar after filtering | One matching group | Compare against the original scale or choose Clear |
| No matching rows | Current filter excludes everything | Choose Clear |
| Unavailable or a missing source | Evidence is incomplete | Inspect the source note, restore access or narrow the scope |
| Opening month outside the window | A saved selection aged out | Change Open on or clear the selection |

To review work instead of counts, try **Thread activity cards** and inspect **Unknown** before acting. Under **Appearance & interaction → Status colors**, pick a separate color for each activity state. Or add **Review checklist**, mark what you have read and select **Hide reviewed**. Checkmarks last only in that open view. The widget design persists. An approval still needs a separate decision.

![Two waiting questions. One is checked for this view and both still offer Open thread.](field-guide/images/harbor-checklist.png)

For a release check, use **Branch readiness** to see which local branches lack evidence. Inspect individual branches in **Branches**. For planning, try **Open tickets by feature**. It counts remaining tickets in Plan, excluding done and dropped work. Check the scope and any truncation note before treating a displayed total as a project total. If the source is unavailable, review **Plan → Trackers**.

![A feature widget showing the two remaining Harbor sign-in tickets out of three synthetic ledger entries.](field-guide/images/harbor-epic.png)

**Share or recover.** In **Edit → Share saved widget**, inspect the configuration before sharing it. Titles, prompts and design text can contain your own words. A teammate chooses **Import widget → Review configuration**, maps local sources, previews and saves. Their data can differ. **Remove from dashboard** pauses a widget. Find **Removed widgets** in the builder to restore it. **Delete permanently** erases the saved definition and cached results.

## 5. Brief a team

An engineering manager can report “Both branches merge cleanly. The combined legacy sign-in example returned 401. The API owner needs to restore compatibility. We still need a passing rerun and combined CI.” Include the checked revision and observation time. Leave private thread text out. Use **Copy image** on a reviewed widget when a snapshot will do.

For help, choose **Guide → Ask a question → Local handbook** and ask “How do I verify a counterexample?” or “How do I change widget colors?” Open the linked destination. **Guide → Take a walkthrough** replays the introduction. See the [field guide](../ui/public/Nethos-Field-Guide.pdf) for the printable version.
