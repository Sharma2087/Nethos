# Harbor walkthrough

**Can we change sign-in without stranding older clients?** Two agents are working on different files. The API team says its tests pass. The client team says the same. One decision could change both answers.

## Get help with one section

Open **Guide → Tutorials → Plan**. Choose **Land the API before the mobile update**. In a project you can open the same lesson from **Plan → Merge order → Info**.

1. Select **Play** or **Next**. Watch the highlight move from **Set up plan** to **Save and check**.
2. At **Check now**, the base pipeline is still running. Wait for the result before treating the next branch as ready.
3. **Replay** repeats the example. Choose **Reference** for the written steps or press **Escape** to return. The example leaves the real branches untouched.

[See step two in Harbor](../ui/public/handbook/harbor-merge-help.png)

## Practice without connecting a tool

Harbor is fictional. After installing dependencies, run `npm run demo`. Choose **Home → Explore sample workspace**. On a populated Home screen, choose **Customize** to reveal the sample. You can also use **Guide → Take a walkthrough → Try sample workspace** on the last chapter.

| Step | Action | What you learn |
| --- | --- | --- |
| Home | Choose **Open waiting question**. | A compatibility decision is holding up the API change. |
| Coordinate | Read the sample answer. Choose **Queue sample answer**, then **Simulate check-in**. | The receipt confirms pickup. The agent has yet to demonstrate the change. |
| Workflow | Choose **See the workflow** and select a thread. | Its work connects to a release decision. |
| Plan | Choose **Review release scope** and switch tracker views. | The same scope can appear in different trackers. Check the ticket count. |
| Ask | Choose **Ask about the blocker → Ask the sample**. | A scripted answer links the question to the checkout. No model runs. |

**Reset sample** starts over. **Exit sample** returns to your workspace. For a short explanation, use **Guide → Ask a question → Local handbook** and ask “Where do I start without connecting any accounts?”

## Follow the same decision in a real project

The steps below use normal project controls. They require a mapped checkout and relevant threads. The images were captured in an isolated profile and illustrate more features than the five-step sample. Keep model review off for a manual rehearsal.

1. Confirm the project and base branch. Open **Coordinate → Shared context → Set goal** and record “Old clients must still sign in.”
2. Beside a relevant answer in **Decisions**, choose **Share with project…**. Review its scope, then choose **Share decision**. For a connected thread, **Ask a thread** queues a question. This does not start a turn.
3. Review the reply in **Requests**. Compare the result against the goal and the actual test. Only share the verified decision. [Follow the check-ins](shared-context.md).
4. For help from another assistant, give it the [agent guide](../ui/public/Nethos-Agent-Guide.md) and ask “How can I tell if the two changes behave correctly together?” This shares only the product instructions.

[Start a workflow](#1-start-with-one-promise) · [Choose a question](#2-review-the-right-question) · [Test a claim](#3-try-to-disprove-the-finding) · [Build a view](#4-make-a-view-you-can-reopen) · [Brief a team](#5-brief-a-team)

## 1. Start with one promise

**New project.** Choose **+ New** under Projects and map the checkout. Check the base branch in the project header. Accept **Open guided setup** if offered or go to **Coordinate → Project loop → Set up with me**. You can skip setup and go straight to Chats.

**Already coding.** Open the mapped project. Check each conversation in **Chats** against its tool and checkout. If a preview is running, pause it before guided setup. Returning to setup lets you edit an existing workflow. Review your selected threads and the proposed reviewer before saving.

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

Go to **Coordinate → Threads**. Read the reason beside the question. A feature link suggests related work. If you know the client needs this specific decision, open **Confirm a dependency** and select its thread. Only matching unfinished feature relationships are offered. When the underlying evidence changes, check the link again. Without a link, use **Review next** to give a specific question priority. **Unpin** restores its normal rank.

![A synthetic cache question pinned for review with a separate Reply button and Unpin action.](field-guide/images/harbor-pin.png)

A pin changes review order. It leaves any current review running. Open **Reply** to inspect the original conversation and destination. Check for an accepted handoff and a later answer separately. A missing receipt is a reason to inspect the thread before retrying. A reply alone cannot demonstrate that the client works.

For a longer review, choose **Coordinate → Workstreams → Mark reviewed**. On return, inspect changed categories such as threads or branch checks. This is a local comparison of visible evidence. The record contains digests, so open the underlying items for exact differences.

## 3. Try to disprove the finding

A reviewer says the new API rejects legacy clients. In **Project loop → Decision reviews**, look for **Try to disprove this** when the reviewer supplied a testable example. Inspect the input, prediction and result that would refute it. These are proposals until someone checks them. Ask what example would show the reviewer is mistaken. Use one known legacy request, the same fixture and the same environment.

1. Open **Plan → Merge order → Set up plan**. Choose the right base and put `api-headers` before `legacy-client`. Choose **Save and check**. If the Git rehearsal finds a conflict, inspect the files in Health first.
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

For a release check, use **Branch readiness** to see which local branches lack evidence. Inspect individual branches in Work. For planning, try **Open tickets by feature**. It counts remaining tickets in Plan, excluding done and dropped work. Check the scope and any truncation note before treating a displayed total as a project total. If the source is unavailable, review **Plan → Trackers**.

![A feature widget showing the two remaining Harbor sign-in tickets out of three synthetic ledger entries.](field-guide/images/harbor-epic.png)

**Share or recover.** In **Edit → Share saved widget**, inspect the configuration before sharing it. Titles, prompts and design text can contain your own words. A teammate chooses **Import widget → Review configuration**, maps local sources, previews and saves. Their data can differ. **Remove from dashboard** pauses a widget. Find **Removed widgets** in the builder to restore it. **Delete permanently** erases the saved definition and cached results.

## 5. Brief a team

An engineering manager can report “Both branches merge cleanly. The combined legacy sign-in example returned 401. The API owner needs to restore compatibility. We still need a passing rerun and combined CI.” Include the checked revision and observation time. Leave private thread text out. Use **Copy image** on a reviewed widget when a snapshot will do.

For help, choose **Guide → Ask a question → Local handbook** and ask “How do I verify a counterexample?” or “How do I change widget colors?” Open the linked destination. **Guide → Take a walkthrough** replays the introduction. See the [field guide](../ui/public/Nethos-Field-Guide.pdf) for the printable version.
