# Merge order, integration builds and CI on branches

A clean rehearsal can still break the client. Under **Combined checks** record the exact example, baseline and observation from your own test. A relevant adverse result changes the suggested next step. Compare the visible tree and inputs before relying on earlier results. [See the Harbor example](harbor-walkthrough.md#3-try-to-disprove-the-finding).

## Before you choose a landing order

Open **Plan → Merge order → Watch or test two branches** to choose the pair. From a conflict review, use **Health → Branch risks → Review → Watch or test these branches** to keep both branches selected. **Watch** observes unfinished work. **Recommend** requests one evidence-based comparison. **Auto-integrate** can build and check a candidate for two finished goals in a private checkout. **Prepare integration checkout** remains the manual path for competing edits. Each checkout has its own commit. Use **Check combined CI** beside the checkout you actually tested. The landing plan and its existing approval rules stay separate. [Follow the worked example](intelligent-integration.md#walkthrough).

## Track a release across agents and branches

Open **Plan → Merge order**, or use **Review merge order** in **Coordinate → Workstreams**. Both lead to the same saved plan. Choose **ⓘ** to see why the second branch is waiting on the base pipeline. Expand **How it works** for the steps, or open **Guide → Tutorials → Plan** for the [Harbor example](../ui/public/handbook/harbor-merge-help.png). Open **Local candidates** below the plan to compare it with the local recommendation. The suggested positions in Workstreams use local dependencies. Editing a plan does not reorder anything in GitLab.

1. The first visit opens the editor. Choose **Set up plan** to reopen it or **Edit plan** to change a saved order. Confirm the integration base in the project header. Production and the release goal are optional.
2. For a local rehearsal, use **Add a branch**. For GitLab, open the MR count on **Overview** or check **Compare using** in the plan. **Find open MRs** loads a missing list. **Refresh open MRs** updates it. Use **Only MRs without a local branch** to find remote work. Open the MR link to review it in GitLab. A matching local branch is required to rehearse it.
3. Choose **+ Add** beside a matching MR or add matching non-drafts together. Nethos checks up to 16 selected local branches in one order. Use the arrows to put prerequisites first. The × removes a branch from the plan and leaves the branch and MR intact. Close the results list to review your order.
4. Choose **Wait for base CI after each merge** if your target runs push pipelines. This is selected when you connect a new GitLab project. Leave it off when the target does not run those pipelines. **Save and check** rehearses the selected revisions. **Cancel** discards edits.
5. Read **Next step**. The MR number opens GitLab. A branch name opens local details, a thread label opens its chat, and **Details** shows the recorded tips, pipeline and migration information. **Check now** refreshes the plan. After a merge, update your local base through your usual Git workflow.

6. When the order conflicts with a known prerequisite or the GitLab train, inspect the reason and local Git rehearsal. **Preview this order** only changes a draft. Save to check the new sequence and current pipelines again. A cycle or an outside train entry calls for a decision in GitLab or the project.
7. **Ask about this plan** opens a draft question. For example, ask whether the API change should follow the schema update. If the answer proposes a complete numbered sequence, **Preview suggested order** opens a draft for the same revisions. It cannot add branches, move completed steps, replace unsaved edits or change CI settings. Review and save to run fresh checks.
8. A conflict in a step involves the accumulated result through that step. The **With** rows use separate Git comparisons, including pairs after a blocked step. Choose **Review** for the exact pair. A prior passing local candidate still needs testing on the chosen target.

![Navigation from the project tabs to the saved Harbor release plan](../ui/public/handbook/harbor-navigation.png)

### Keep the plan current

- **Connection changed.** Check the new source under **Edit plan** and choose **Save and check** to use it. Old evidence stays out of current recommendations. Five-minute checks are optional for Direct and Codex. Claude can use several turns for one plan and runs only on request.
- **Base changed.** A plan belongs to its original integration branch. Switch back in the header or choose **Edit plan** and confirm the new base. Remove that branch from the order if needed. Checks and sharing pause for a different base.
- **Tracker unavailable.** Local rehearsals still work. Choose **Retry trackers** and then **Check now** to include any available dependency suggestions.
- **Thread activity expired.** Recheck before asking for guidance. The plan can still show the last Git evidence.
- **Leaving the editor.** In the same window, return to the same project, base and saved revision to resume an unsent edit. Save before restarting.

### Read the evidence

![Sample Harbor landing plan with a merged schema, pending approval for the API and a waiting dashboard](../ui/public/handbook/harbor-merge-order.png)

**Harbor example.** Claude’s schema change !421 landed. The target pipeline passed. Codex’s API change !422 still needs approval, so the dashboard !423 waits for step 2. If two migrations share the same parent, inspect the competing revisions before proceeding. A passed pipeline on !421 only covers what that pipeline ran.

In this example `schema/expand` comes before `api/imports` because the import API requires the new fields. Expand either step to see its revision, migration files and conflicting paths. Select a thread badge to open the corresponding chat in Nethos. A working indicator reflects the last observed agent status. The check timestamp shows when Nethos collected that evidence.

| When the plan shows | What to do |
|---|---|
| **Merges in rehearsal** | Git could combine this step with the preceding commits. Check the migration notes and the required GitLab pipeline before merging. |
| **Resolve conflict** | Inspect the paths. Choose **Prepare integration checkout** to reproduce the conflict in a private local directory, then **Open folder**. |
| **Waiting for earlier step** | Resolve the first failed or incomplete Git rehearsal. Later steps depend on that result. |
| **Parallel migration heads** or a missing parent | Inspect the revisions in the step. Move the supplying branch earlier or have the migration owner review the graph. Use the project's migration CI and staging database to verify the result. |
| **Production comparison** | Inspect the two sides of the divergence, including base migrations awaiting promotion and production-only changes. A branch can contain a migration before an environment has applied it. |

**Work through a conflict.** The checkout opens on `integration/review`. Each selected branch has a pinned local ref such as `input/1` and `input/2`, in plan order. Earlier clean steps have already merged there. Inspect `git status`, resolve and stage the conflicting files, review the result, then commit in that checkout. Continue with `git merge --no-ff input/N` for each remaining input in order, substituting its step number. The checkout has a separate object database and no configured remote. Use your team's ordinary MR workflow to carry the reviewed fix onto its owning branch. Refresh the plan when the source changes. The checkout consumes disk space and can be removed manually after preserving any work you need.

### What counts as evidence

- **MR identity.** Discovery lists up to 100 recently updated open requests targeting this base. Only a unique same-project match with a matching local branch tip can be added directly. The plan can track up to 16 branches. Forks, different tips and ambiguous matches require review. After saving, Nethos checks each selected branch independently, including MR history. An incomplete history of 100 or more matching records remains unverified. Chat messages do not establish merge status.
- **Source CI** covers the MR source revision. **Train CI** covers the current combined revision on a [GitLab merge train](https://docs.gitlab.com/ci/pipelines/merge_trains/) when available. Train order can change. A local rehearsal and a green source pipeline cannot verify a train result.
- **Merged** reflects GitLab’s [MR state](https://docs.gitlab.com/api/merge_requests/). To advance, Nethos also verifies that the resulting commit belongs to the current, matching integration base. This handles squash merges without replaying the old patch. If a local branch disappears, only a previously verified MR from that project, target and source revision can supply the result. Closed MRs stay unresolved.
- **Base CI** checks the latest [push pipeline](https://docs.gitlab.com/api/pipelines/) for that project, target branch and resulting commit. With the rule on, missing, manual, skipped, failed, canceled or running pipelines hold the next step. If enabled by mistake, change it in **Edit plan**. The rule guides Nethos. GitLab remains responsible for merging, approvals and enforcement. Use [GitLab MR dependencies](https://docs.gitlab.com/user/project/merge_requests/dependencies/) where available to enforce hard requirements.
- **Deployment** is separate from base CI. Enter the exact GitLab environment, such as `production/us-west`, to see the latest reported deployment. Verify migration jobs and the deployed commit before promoting.

### Check in without interrupting a thread

**Check this plan every five minutes** runs while Nethos is open. **Share this plan with Project Ask and participating agents** is separate and optional. A matching thread receives its own step and any prerequisite. Unrelated or unidentified branches receive only the release goal. No session starts and no message is posted.

Use **Record review** to save a decision and compare subsequent changes. The latest note stays visible when inputs change. Saving a new review replaces that note. Agents receive it at check-in only when sharing is enabled and the evidence still matches. Changed inputs, a stale observation (over ten minutes) or an unavailable GitLab target prompt a refresh. A disputed **Combined checks** result also appears in the recommendation without sharing its example or output.
### Ask about a decision

1. Choose **Ask about this plan**. The release goal, first unresolved step and branch order appear in Ask.
2. Expand **Merge order** above the question to inspect the exact attachment. **Remove snapshot** restores the regular draft. The optional sharing preference still applies to project context.
3. Edit the question and check the provider before sending. If the saved evidence changed or expired, choose **Back to merge order → Check now** and reopen Ask. The attachment goes with that question only. The answer can still appear in chat history.

![Harbor question with the plan attached above the composer](../ui/public/handbook/harbor-plan-ask.png)

**Coverage.** Migration detection uses conventional file paths and filenames. Static Alembic revision metadata supports literal revisions and parents, including a tuple of parents. Flyway versioned SQL filenames and other migration paths provide review signals. Dynamic metadata, custom migration locations, data compatibility, runtime locks and the version actually applied in a live database require project-specific verification. A missing or incomplete check stays visible. A successful deployment record establishes what GitLab reported for that SHA.

## Suggested merge order

1. **Pick the base.** In the project header, choose the local branch your team integrates into
   or leave the selector on **Automatic**. Merge order and branch comparisons use that base.
2. **Ready branches.** Branches with commits that aren't on base, clean, and with nobody on them.
3. **What must land first** (each shown as a reason on the row):
   - a branch this one is built on (stacked);
   - a feature this one's feature depends on (yours, the tracker's, or ticket links);
   - a ticket this branch finishes that needs a ticket only another branch has done
     ("AENR-402 needs AENR-401, which is done on feature/x").
4. **Real conflicts.** Nethos merges in memory (`git merge-tree`) instead of guessing from
   shared files:
   - each ready or in-progress branch against base as it is now;
   - every pair of ready branches that touch the same files.
5. **Order.** Dependencies first; then what merges cleanly into base; then your feature order;
   then fewest real conflicts with the others; then longest waiting.
6. **Integration build.** Base plus each ready branch, merged one after another in that order. A
   branch that conflicts at its turn is left out and the rest carry on, so one bad merge doesn't
   hide the others. A branch whose commits come in with a branch stacked on it is marked as
   carried, not left out. The result is a list of commands to copy (a new checkout on an
   `integration/<date>` branch, then one `git merge --no-ff` per branch). Nethos runs none of
   them.
7. **CI on each branch.** For ready and in-progress branches: the pipeline for the branch's tip
   commit (any pipeline on that commit: branch, merge request or pull request). A failure is split
   into **same as base** (base fails it too, so it isn't this branch's doing) and **new on this
   branch**. GitLab compares failing tests when the pipeline publishes test reports (JUnit), and
   failing jobs otherwise; GitHub compares failing jobs. A branch whose newest commit isn't on the
   remote says *not pushed*; one with no pipeline on its tip shows its last run, marked *older
   commit*.

Where it shows: Plan → Merge order → Local candidates (conflict and CI tags on each row, the integration build card),
and Health → Branches waiting to merge (once a CI is connected).

### Example with dependent branches

Suppose `feature/checkout` conflicts with the base branch and `feature/receipt` already includes
the checkout commits and resolves the conflict. Inspect both histories and the combined result.
Verify the checkout and receipt behavior together before treating either feature as ready.
A successful local comparison supplies no evidence about a remote pipeline.

## Safe while agents are working

- `git merge-tree --write-tree` merges without a checkout or index. The few objects it and
  `commit-tree` create go to a scratch object folder under the system temp directory, deleted
  after each check. That folder reads through to the repo's own objects. No ref, index, worktree
  or stash changes. Git may update the timestamp on an object that already exists, and nothing
  else in `.git` changes.
- `test/integration.test.ts` snapshots every file under `.git` (name and size) before and after,
  and checks they match.
- It needs git 2.38 or newer. With older git the order falls back to shared
  files, and the page says so.

## Read the checks on a branch

Open **Branches → select a branch → Review → Automated checks**. Nethos compares the local commit with its remote-tracking reference before looking up GitLab pipelines or GitHub Actions. Use **Check with Claude** or **Check with Codex** for one branch. **Direct** supports automatic scans across branches. Refreshing the row rereads that commit without starting a pipeline. An older run, a missing connection and a pending run all leave the result unverified for different reasons.

A provider can run its jobs inside Docker. Nethos reads the provider’s result in that case. For a standalone Docker command, the latest matching loop receipt can show an exit status. An agent can use the `report` tool to record other checks for its current branch and commit. For example, after a successful run in a clean checkout, it can record `nethos report "Local tests passed" --check "docker compose run --rm api npm test=pass"` before the branch moves. Both are separate from hosted CI. [Read the check states](../ui/public/Nethos-Manual.md#did-the-checks-run-on-this-commit).

## How Nethos talks to GitLab and GitHub

Open the project. Nethos uses its saved repository, a single matching Git remote or the base branch’s upstream to find a connection. It keeps any explicit choice, including **Direct** and **Use local Git only**. If several accounts match equally well, open **Connected tools → Repositories → Manage** to choose one. Check the host and full path. A remote named `gitlab` can identify a self-managed GitLab host.

On **Overview**, select the open MR count to see **Merge order** or the pipeline result to open **Health**. A **+** after the count means the list is partial. Nethos verifies MR and pipeline access separately. If only MRs are available, add the matching branches and switch to **Local branches** to rehearse. To check issue access, use **Preview scope** in **Plan → Trackers**.

Merge order, issue trackers, Health and branch reviews share the connection for that repository. **Use as default** sets the repository for new plans and trackers. Existing plans and explicit tracker scopes keep their targets.

| Source | What the check does |
|---|---|
| Codex | When a compatible read-only tool is the clear match, Nethos checks access on project open and remembers the connection after a successful read. This uses no model turns. |
| Claude Code | Choose **Check GitLab** or **Check GitHub** for one read-only check. Select **Refresh on open** to recheck expired results when you open the project. Each check can use up to three Claude turns for GitLab or one for GitHub Actions. Change this setting under **Manage**. |
| Direct | Uses the provider API. Public projects can work without a token. For private access choose **Add token**. Nethos verifies the repository and checks run access before saving a host token to Keychain. |
| Local Git only | Turns off remote CI, issue and MR reads for this repository. Local sync, history and branch comparisons still work. |

The [GitLab pipeline tools](https://docs.gitlab.com/user/model_context_protocol/mcp_server_tools_ci/) and [GitHub Actions tools](https://github.com/github/github-mcp-server) depend on the server version and account permissions. A connected account alone cannot verify a commit. Health checks the host, path, branch, run link and full revision. An older run can appear under recent runs without counting toward this commit.

**Check again** looks for new Claude and Codex connections and checks your selected sources. **Refresh connections** in a repository checks that row. Returning to Health after adding a plugin also refreshes discovery when a repository is open or needs setup.

* **Push runs** covers push-triggered GitHub Actions for the local base commit. Pull request runs and other events are outside that check.
* For a 404, check the remote path and which repositories the connected account or GitHub app can access. **Review sign-in** opens connection settings when authentication is needed.

Nethos reuses agent results in memory for up to 15 minutes. MR lists belong to the selected target branch. Pipeline verdicts also require the same commit. A failed check leaves the selected source in place. Choose **Retry** to check again.

Direct tokens are scoped to the host. Environment tokens apply only to gitlab.com or github.com. For direct checks, use [GitLab read_api](https://docs.gitlab.com/security/tokens/access_token_scopes/) or [GitHub Actions read access](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-repository) for the selected repository. Automatic branch scans use Direct only. With Claude or Codex, request one check in the branch review or expand **Check another branch** in Health. A failed retry withdraws the previous result. Combined CI and GitLab Merge order use the selected source. Merge train and deployment details require Direct. A read source grants no permission to publish, approve or merge.

Expand **Permissions** to check what Nethos verified. Your account, the enabled MCP tools or plugin and any token restrictions determine what each connection can read. Repository metadata, runs and job details can have different permissions. If Nethos can read a failing run but cannot compare its failed jobs, the run remains failed and readiness stays unverified. Check access in the selected source before retrying. Nethos does not try another source when the selected one refuses a check.

**Publishing** requires a separate confirmation, Git push access and permission to create a draft through the signed-in GitLab CLI (glab) or GitHub CLI (gh). Check which account each uses. Closing a draft also requires confirmation and write access through that CLI. The host enforces repository permissions. A push can succeed even if draft creation fails. In that case, refresh the draft status before retrying.

## Not done yet

- Test-level comparison on GitHub (it has no test-report API; it would need check-run annotations
  or JUnit artifacts).
- Automatic CI suggestions cover ready and in-progress branches. Add a stalled branch to the saved plan to check its GitLab MR explicitly.
- Running CI or submitting protected merges from Nethos. Use the GitLab MR for those actions. The landing plan can create a local review checkout.
- Live verification of the full MR workflow against a configured GitLab project remains open. Automated checks use disposable Git repositories and synthetic GitLab responses.


### Inspect a conflicting file

Open **Health → Branch risks** and expand the file count on a conflict. The directory tree starts at the repository root. Choose a file to see the two named branches and their commit IDs. **Conflicting lines** shows the regions Git marked in an isolated merge, with the ancestor lines available for comparison. **File changes** shows each branch’s committed patch from the common ancestor. Binary changes, missing text hunks, and preview limits are labeled. The same inspector opens from a branch’s Review tab, including conflicts against its base.

Expand **Original thread context** to read the initial request, a recent exchange, and any explicit assistant mention of this path. A branch objective may explain a requirement even when the thread never named the file. The source label distinguishes those two cases. A thread linked to multiple branches cannot establish which branch it meant, so that comparison uses Git evidence. Choose **Summarize change and thread** or **Summarize Git diff** to send that side’s bounded evidence to your configured answer provider. Expand **Source** below the answer to inspect the supporting quotation. Thread recollections describe the conversation. Git provides the committed changes. If a branch moves, rescan and reopen the comparison.

### Review whether two branches can land together

In **Health → Branch risks**, choose **Review with Claude Code** or **Review with Codex** to start a read-only review. Nethos checks both commits locally, then sends code and linked thread excerpts to the named reviewer. Each review requests high reasoning effort or your stronger setting and can use your provider allowance. **Cancel review** stops the request. **View review** reopens the result and checks that the evidence still matches.

To inspect the comparison locally first, expand the row and select a file. If no CLI reviewer is configured, **Review** also opens this view. Use the tree, file picker or arrows to compare one file at a time. **File changes** shows committed patches and **Conflicting lines** shows overlapping regions. Expand **Preview review inputs** to check the excerpts. You can select a reviewer and start the review from here. **Plan merge order** carries the branches into an editable draft for the selected target.

If this project has a [shared brief](shared-context.md), open **Preview brief** under **Preview review inputs**. Select **Include shared project context** to send that version as background. The reviewer must still support its findings with both revisions. A change to the included brief while the review runs requires a fresh comparison.

The reviewer checks whether both behaviors can coexist, even when they touch the same function. Read the finding above the diff. It explains what to keep, what to change, which requirement needs a decision or what evidence is missing. **Evidence** shows the sources. **Both branches** shows the joint assessment. Use **Next decision** to jump to a file that needs a choice. **Suggested checks** lists proposed tests. The review runs none of them.

For example, when both branches replace an inventory checksum, Nethos can also look up the same named pin in committed consumers and tests on each side, including unchanged files. Its evidence includes the file and line for each sampled reference. Inspect the underlying inventory changes, confirm the project's derivation procedure, and verify the checksum after reconciling the inputs. The two committed hash strings alone cannot identify the correct merged value.

Each review covers up to ten conflicting paths, sixteen changed paths total and four unambiguously linked threads per branch. Browsing files keeps an ongoing review on the original range. **Next unreviewed file** loads local evidence. Start another review explicitly for that group. Separate samples cannot establish compatibility across both branches. A moved branch or changed evidence during generation requires a fresh review.

When the evidence covers the pair and the reviewer can preserve both behaviors, choose **Set up integration test…** to check eligibility and review the proposed checks. **Create branch and test locally** starts the [separate integration run](intelligent-integration.md) after you confirm. For partial reviews or unsupported changes, use **Resolve manually or hand off to a thread**.

### When a branch review stops

The Git result and the review answer different questions. For example, Git can find six conflicts while the reviewer sees all six files in a sample of 16 out of 831 changed paths. You can inspect findings for those files. Compatibility across all 831 paths stays unresolved. The reviewer receives excerpts only when you start a review. It can cite excerpt keys and Nethos retrieves the original text locally. Matching a citation confirms its source. You still need to evaluate the conclusion and test both behaviors.

| What you see | What to do |
| --- | --- |
| Review could not be verified | Open **Diagnostics** for the failed check. For example, `WRONG_FILE` means a citation belongs to a different file. Inspect the evidence, then choose **Retry review** or switch reviewers. Each attempt can use your provider allowance. |
| Evidence needs a refresh | Choose **Refresh evidence** and inspect the new excerpts. Your reviewer selection stays in place. Start a new review when ready. |
| Comparison out of date | Go back to the comparison, rescan the project and open the current pair. |

**Copy diagnostics** copies the failure code, request ID, time, stage, reviewer identifier, scope and counts when available. The scope can include a side or a zero-based file index. It excludes names, paths, commit hashes, prompts, model replies, code and thread text. No diagnostic is sent automatically.

The active Nethos data folder holds `diagnostics/branch-reviews.jsonl` and one older file ending in `.1`. Each holds up to 256 KiB. Filter by the request ID to follow the local checks, provider invocation and final evidence check. An evidence preview has its own ID. If the log is unavailable, you can still copy the diagnostic from the dialog. These files cover **Review both branches** and its evidence preview only.

### From a compatibility review to tested code

1. **Read the pair verdict and the selected file finding.** *Both behaviors look compatible* means the evidence supports keeping both behaviors within the stated scope. For example, two additions to a route registry can coexist when each handles a distinct key. Two additions for the same key can silently override each other. The cited code and recorded requirements explain the judgment.
2. **Clarify intent at its source.** Choose **Ask original thread** beside the named account. Nethos opens an editable question in that exact conversation. If it already has a draft, you can open that draft. Use the delivery option offered by the thread. After a reply arrives, refresh the evidence and run the review again.
3. **Prepare integration checkout** creates a self-contained Git checkout for this pair of commit IDs. Reopening the same merge order and commits reuses your progress. **Copy path** gives you the location for your terminal. On legacy installs that track Nethos itself, its integration checkout lives under the app’s Application Support directory. A conflict stays open in the index for inspection. **Draft resolution for…** prepares a message with the checkout path, both revisions, both behaviors and proposed regression checks. The original agent retains its working directory. Confirm it can access the separate checkout and have it resolve, test and commit there.
4. **Refresh checkout** reports unresolved files, pending edits, or a clean commit that includes both reviewed revisions. Use your normal review process to make that commit available to CI. **Check combined CI** asks the displayed GitHub or GitLab connection about that exact SHA. A green result records the observed successful runs and check time. A missing run, incomplete page or skipped check leaves verification open. Inspect CI coverage for both behaviors before landing.

The compatibility review, checkout preparation and CI lookup are separate actions. A workflow preview can flag the pair. The owner chooses when to send a message, publish a commit or land the resolution.
