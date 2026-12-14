# Merge order, integration builds and CI on branches

A clean rehearsal can still break the client. Under **Combined checks** record the exact example, baseline and observation from your own test. A relevant adverse result changes the suggested next step. Compare the visible tree and inputs before relying on earlier results. [See the Harbor example](harbor-walkthrough.md#3-try-to-disprove-the-finding).

## Before you choose a landing order

For one branch pair, open **Health → Review both branches → Intelligent integration**. **Watch** observes unfinished work. **Recommend** requests one evidence-based comparison. **Auto-integrate** can build and check a candidate for two finished goals in a private checkout. **Prepare integration checkout** remains the manual path for competing edits. Each checkout has its own commit. Use **Check combined CI** beside the checkout you actually tested. The landing plan and its existing approval rules stay separate. [Follow the worked example](intelligent-integration.md#walkthrough).

## Track a release across agents and branches

Open **Plan → Merge order**, or use **Review merge order** in **Coordinate → Workstreams**. Both lead to the same saved plan. Select the info button to the right of the tabs for the [Harbor tutorial](../ui/public/handbook/harbor-merge-help.png). Choose **Next** to inspect each step or **Reference** for the full directions. Open **Local branches and suggested order** below the plan to compare it with the local recommendation. The suggested positions in Workstreams use local dependencies. Editing a plan does not reorder anything in GitLab.

1. Choose **Set up plan** the first time or **Edit plan** later. Confirm the integration base in the project header. Production and the release goal are optional.
2. For a local rehearsal, use **Add a branch**. To track GitLab, choose the exact project in **GitLab access** and click **Find open MRs**. For a private project, configure read access in **Health**. A remote named `gitlab` identifies a custom GitLab host. Use **Only MRs without a local branch** to find remote work when available. Open the MR link to review it in GitLab. A matching local branch is required to rehearse it.
3. Choose **+ Add** beside each matching MR. Use the arrows to put prerequisites first. The × removes a branch from the plan and leaves the branch and MR intact. Close the results list to review your order.
4. Choose **Wait for base CI after each merge** if your target runs push pipelines. This is selected when you connect a new GitLab project. Leave it off when the target does not run those pipelines. **Save and check** rehearses the selected revisions. **Cancel** discards edits.
5. Read **Next step**. The MR number opens GitLab. A branch name opens local details, a thread label opens its chat, and **Evidence** shows the recorded tips, pipeline and migration information. **Check now** refreshes the plan. After a merge, update your local base through your usual Git workflow.

![Navigation from the project tabs to the saved Harbor release plan](../ui/public/handbook/harbor-navigation.png)

### Keep the plan current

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

Where it shows: Plan → Merge order → Local branches and suggested order (conflict and CI tags on each row, the integration build card),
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

## How Nethos talks to GitLab and GitHub

| Way | What it means | Credentials | Verdict |
|---|---|---|---|
| **REST APIs directly (what Nethos does)** | Read-only HTTPS requests from Nethos's own process to the forge's host | A read-only token in the macOS Keychain (or `GITLAB_TOKEN` / `GITHUB_TOKEN`) | **Use this.** Exact answers, no model in the path, fast, nothing new to install. |
| Official MCP servers (GitHub's `github-mcp-server`; GitLab's built-in `/api/v4/mcp`) | Tool servers meant for an AI agent to call; Nethos would be an MCP client | Still a token (or OAuth), now held by one more component | Same data as REST, with one more moving part. Tool names change between versions. Useful to your agents, not to Nethos. |
| Claude Code or Codex reading CI for us | Ask an agent to fetch pipeline status through its own tools or MCP servers | Whatever the agent is configured with | Easiest if already set up, but CI data and logs pass through a model. Slower, costs tokens, answers vary, and the agent may have write tools (retry, cancel). |

**Recommendation: keep the direct REST path for anything Nethos decides or shows.** It
already meets "never sent to an LLM":

- Tokens are read from the Keychain at the moment of a request and passed only to that forge's
  `fetch`. They are never written to Nethos's data folder, never logged, and never in the digest
  or prompts the Ask agent sees (`readCiToken` is only called from `health/`).
- Requests go only to the host in the repo's remote. CI requests and tracker requests both refuse
  to follow redirects, so a token can't be carried to another address.
- Scopes are read-only: GitLab `read_api`, GitHub fine-grained *Actions: read* (plus *Issues:
  read* for the GitHub tracker).

**Where an agent does fit:** explaining a failure you choose to look at ("why does
`test: backend` fail on this branch?"). That would be an on-demand Ask that sends the failing
job's log excerpt to the model, never the token. It isn't built yet.

### Easier setup without giving up any of that

- **Reuse an existing CLI login** (next): if `gh` is installed and signed in, `gh auth token`
  hands Nethos the token gh already keeps in the Keychain, so there's nothing to paste. `glab`
  has an equivalent.
- **OAuth device flow** (later): a "Connect GitHub" or "Connect GitLab" button that opens the
  forge's sign-in page and stores the resulting read-only token in the Keychain. This needs an
  OAuth app registered for Nethos.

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

In **Health → Branch risks**, choose **Review both branches** on a pair, or open it from **File comparison**. Nethos first rehearses the two displayed commits in an isolated Git repository and shows the result. Expand **Evidence included** or **Evidence and coverage gaps** to inspect the exact excerpts available for review.

If this project has a [shared brief](shared-context.md), open **Preview brief**. Select **Include shared project context** to send that version as background. The reviewer must still support its findings with both revisions. A change to the included brief while the review runs requires a fresh comparison.

Choose **Claude Code** or **Codex**, then **Start review**. The selected CLI starts a fresh review using the displayed evidence. Existing sessions stay in place. The result distinguishes a manageable conflict, an implementation that needs adjustment, a decision about requirements, and insufficient evidence. Expand a finding to see quotations from each branch. Use **Validate before landing** to plan the checks in your integration checkout or CI. A clean Git rehearsal establishes textual compatibility only.

For example, when both branches replace an inventory checksum, Nethos can also look up the same named pin in committed consumers and tests on each side, including unchanged files. Its evidence includes the file and line for each sampled reference. Inspect the underlying inventory changes, confirm the project's derivation procedure, and verify the checksum after reconciling the inputs. The two committed hash strings alone cannot identify the correct merged value.

Reviews cover committed content. Nethos samples up to ten conflicting paths, sixteen changed paths total and four unambiguously linked threads per branch. It labels missing or partial evidence and qualifies the result when coverage is incomplete. A moved branch or changed evidence during generation requires a fresh review.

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

1. **Read the pair verdict and the selected file finding.** *Potentially complementary* means the sampled evidence supports keeping both behaviors. For example, two additions to a route registry can coexist when each handles a distinct key. Two additions for the same key can silently override each other. The line totals show the size of each edit. The cited code and recorded requirements explain the judgment.
2. **Clarify intent at its source.** Choose **Ask original thread** beside the named account. Nethos opens an editable question in that exact conversation. If it already has a draft, you can open that draft. Use the delivery option offered by the thread. After a reply arrives, refresh the evidence and run the review again.
3. **Prepare integration checkout** creates a self-contained Git checkout for this pair of commit IDs. Reopening the same merge order and commits reuses your progress. **Copy path** gives you the location for your terminal. On legacy installs that track Nethos itself, its integration checkout lives under the app’s Application Support directory. A conflict stays open in the index for inspection. **Draft resolution for…** prepares a message with the checkout path, both revisions, both behaviors and proposed regression checks. The original agent retains its working directory. Confirm it can access the separate checkout and have it resolve, test and commit there.
4. **Refresh checkout** reports unresolved files, pending edits, or a clean commit that includes both reviewed revisions. Use your normal review process to make that commit available to CI. **Check combined CI** asks the selected GitHub or GitLab remote about that exact SHA. A green result records the observed successful runs and check time. A missing run, incomplete page or skipped check leaves verification open. Inspect CI coverage for both behaviors before landing.

The compatibility review, checkout preparation and CI lookup are separate actions. The Project loop can flag the pair during a preview. The owner chooses when to send a message, publish a commit or land the resolution.
