# Intelligent integration

Use **Intelligent integration** to answer a specific question. Can two finished changes coexist without dropping either requirement? A local candidate gives you code and tests to inspect. Both source branches stay in place. Starting a Project loop preview grants no integration permission.

## Background checks

Suppose Claude is changing an importer and Codex is adding retries. You want to know if their changes start conflicting while you work elsewhere.

1. Open **Settings → Background checks**. Choose the project. Under **Branch watch**, choose **Start from** and **Merge in**, then **Check readiness**. Inspect the branch names, commits, base, Git result and owner status. This preview starts no watch.
2. Under **Action**, choose one permission. The first two use **Start watching**. The third requires **Allow once on next scan**.

| Permission | What Nethos does on local project scans |
| --- | --- |
| **Watch these commits only** | Checks for Git conflicts and readiness. If either commit moves, the watch stops. |
| **Follow new commits** | Rechecks the latest commits on those two local branch names. A change in the Git result can trigger an in-app notice. No branch is created. |
| **Prepare one local branch** | Requires a clean Git result, finished owners and complete evidence. If passing reports are missing, verify both goals and confirm them yourself. On the next fresh scan, unchanged inputs allow a single separate checkout. A moved commit or changed evidence cancels the request. |

3. Return here or open **Coordinate → Project loop → Intelligent integration** for the last check, blockers and **Stop watching**. Starting and stopping take effect immediately. Closing Settings or choosing Cancel leaves an active watch running. A read-only watch refreshes local data about every three minutes, even in manual mode. It pauses when you quit and resumes on restart. Changes to conflicts or readiness appear in an in-app alert and in the run. A one-time checkout permission lasts at most an hour and ends on restart. A change to the target base or workflow also stops the watch.
4. If you see **Local branch · untested**, choose **Show in Finder** to inspect the separate repository. Neither original branch moves. Run your own checks before merging. For a conflict, review the files in **Health → Branch risks → Branch overlap** or explicitly choose the reviewed and tested process below.

The three permissions in Settings use local Git and linked session evidence. They never fetch, push, send messages, call a reviewer, run project tests or grant CI approval. A clean Git result alone cannot tell whether both features work.

## Run once after a new commit

In **Coordinate → Project loop → Intelligent integration**, select two branches and choose **Check readiness → Build and test locally**. Choose the goals, reviewer and tests as in the walkthrough. Set **Run once** to **After a new commit** and choose **Allow one run after a new commit**. The default remains an immediate run on the displayed commits.

For up to an hour, Nethos checks local commits on project scans. At least one branch must advance. Both owners must provide passing completion reports for the latest commits. A manual confirmation on an older commit never carries over. A change in the base, branch history, owner identities, selected test contents or workflow scope cancels permission. **Stop watching** or restarting Nethos also cancels it.

This permission covers updated excerpts from the two branches and their linked threads. The reviewer checks both goals and each conflict. Nethos may build one isolated candidate, run each test on its own source and on the candidate, then request a separate review of the actual combined patch and results. A failed or uncertain review consumes the run. Review the evidence before trying again. Unchanged scans never trigger a second run.

## Walkthrough

Suppose one agent is adding retries to an uploader. A second agent is speeding up an importer. Both add a handler at the same point in a registry. You want one registration for each handler.

1. Open **Coordinate → Project loop → Intelligent integration**. Choose the branch whose lines should come first under **Start from** and the other under **Merge in**. From **Health → Branch risks → Branch overlap → Review**, the pair is already selected.
2. Choose **Check readiness**. Check the base, branch names, short commit IDs, owners and coverage. While either agent is working, **Start watching** follows the pair on local scans. **Stop watching** before requesting a review. Re-select moved commits.
3. Check the goal on each side. Replace a vague first prompt with a ticket key and a concrete requirement. For example, “UP-24 retries one transient failure” and “IM-8 imports each record once.” Check the combined requirement, such as “Both handlers register exactly once and retain their own retry behavior.” The app can use saved loop scopes and the shared goal. It does not infer that a ticket is complete from its title.
4. Choose **Recommend a resolution** for one read-only assessment or **Build and test locally** to try a local candidate. Choose **Claude Code** or **Codex**. Expand **What the reviewer receives** before submitting. Suggested regression paths come from the changed files in each commit. Review the test assertions yourself. A suggested file can miss the requirement entirely.
5. With automatic integration selected, verify one committed test file per owner branch. If passing reports are missing, verify the two completed turns against the task and explicitly confirm completion. Choose **Build and test locally** once. You can leave the panel and follow the attempt from Project loop. **Stop run** cancels further work. Closing a panel leaves the attempt running.
6. Check the results. The first two rows refer to different source commits. Both combined rows must name the same candidate commit. Expand **Run details and findings** to see each objective, the explanation for each conflicting file and what the second reviewer tried to disprove. **Show in Finder** opens the separate repository.

![A verified light-theme capture of the setup for two fictional branches](../ui/public/handbook/integration-setup.png)

![A scripted reviewer and real local tests on two sample branches and the combined commit](../ui/public/handbook/integration-result.png)

### What should I do next?

| What you see | Next step |
| --- | --- |
| Wait before integrating | Resolve the first blocker. Expand the remaining checks. A quiet session or a stale reader cannot establish completion. |
| Competing defaults | If the handlers both set the default, decide which default a legacy client needs. **Ask original thread** opens an editable question. The integration runner never sends it. Use the manual **Prepare integration checkout** route if implementation changes are required. |
| Unverified test | Check the runtime and run the selected file against the exact checkout in your normal development environment. A missing test, timeout, unsupported suite, skipped test or reduced passing count stops the attempt. |
| Local checks passed | Inspect the candidate commit. Run broader project checks and use the team's usual review and publication process. If the exact commit becomes available on a configured GitHub or GitLab remote, select that remote and choose **Check combined CI**. No automatic push, CI trigger, merge, deletion or ticket update occurs. |
| Recheck needed | Choose **Recheck inputs** for a retained candidate. Changed files, commit IDs, thread evidence or workflow scope require fresh evidence. An old local result never clears a source conflict. |

An engineering manager can use the same run to see which requirement needs a choice, whether the two tests exercised the same commit and whether CI has actually observed that commit. The manager can leave the code untouched.

## How the run works

```mermaid
flowchart TD
  A[Two branches and target] --> B{Fresh and finished?}
  B -->|No| C[Watch or correct the evidence]
  C -->|Check again| A
  B -->|Yes| D[Confirm goals and choose reviewer]
  D --> E{Both behaviors can survive?}
  E -->|Unclear| F[Ask an owner or resolve manually]
  E -->|Recommend only| G[Read the assessment]
  E -->|Auto-integrate| H[Create private two-parent commit]
  H --> I[Run two source and two combined checks]
  I -->|Inconclusive| F
  I -->|Pass| J[Fresh review tries to disprove compatibility]
  J -->|Concern| F
  J -->|Pass| K[Inspect local candidate]
  K --> L[Human review and exact-commit CI]
```

### Scope and limits

- Every attempt is opt-in for one ordered pair. Read-only monitoring continues until stopped or its inputs become invalid. A recommendation or automatic run has a ten-minute budget. One attempt can be active per project. Restarting Nethos never resumes a review or test.
- Each main owner needs an unambiguous branch link, a finished turn and actual conversation evidence. Open work, dirty copies, a stale scan, missing context, a failed report or partial coverage can block a run. A handoff report describes what an agent reported. Only the selected local tests produce test results here.
- The chosen CLI receives excerpts, commit and branch metadata, code samples, reports, goals and checks. A second fresh call receives the candidate patch and local results without the first verdict. These calls use your configured provider and can consume its allowance. They do not resume or message original sessions. Cursor can supply evidence when the reader can attribute it. It is not a selectable reviewer.
- Git must establish a single common ancestor equal to the selected local target. Clean merges still need review. For a conflict the automatic resolver only joins distinct insertions in supported source files with no ancestor lines to replace. It checks the two original file versions and both parents. Generated pins, migrations, conflicting test changes, replacements, ambiguous order and incomplete patches need manual attention. A model cannot supply a shell command or overwrite either branch.
- Use a **trusted project**. Tests run repository code. The macOS runner uses a restricted profile, an isolated checkout, a minimal environment, no network, no dependency installation and a 20-second budget per test file. It stops if it cannot use the profile. Use standalone Node test files such as `upload.test.js` or Python unittest files such as `tests/test_import.py` with importable packages. The desktop build looks for Node under nvm or standard local install paths and Python in Apple Command Line Tools. These checks cannot establish that every regression is covered.
- Each trial uses a separate repository. Only after both tests pass on the source and combined commits and a fresh review passes does the branch get its `integration/nethos-…` name. Run details include its full path. A candidate is kept for inspection even if later checks fail. Archive any work you want before removing a checkout yourself. The local integration history retains the pair, goals, tests, findings, checks and paths. It omits raw transcripts, patch bodies and runner output. Treat the history and repositories as project data.

## Publish a draft

1. Open the run in **Plan → Merge order**. Inspect **Test results** and the independent review. Local checks cover just the selected behaviors.
2. Choose the remote and **Preview draft request**. Verify the repository, target and tested commit. Publishing uses Git and your signed-in GitHub CLI (gh) or GitLab CLI (glab). The remote must have a single matching HTTPS or SSH push URL. Update a changed target and rerun your checks.
3. Confirm within two minutes to push only the new branch and open a draft. Both branches’ history becomes visible to repository readers and CI may start. The description includes the commit IDs and a test summary. Nethos leaves thread excerpts out. A watch or reviewer cannot publish.
4. If the response is interrupted, choose **Refresh status**. A pushed branch may already exist. Retry only after checking the destination. Nethos checks for the exact draft first.
5. Use **Check combined CI** to look up that commit. Check approvals and merge requirements on the host. **Close draft** needs separate confirmation and leaves the remote branch intact. Nethos never merges a request.

For conflicting source requests, decide whether the draft replaces both. Once it lands, update the local target and recheck the remaining order. A draft alone never marks either source request as landed.

## Design and review plan

For Auto-integrate, consent covers one project, an ordered pair of commits, the target base, the two goals and the tests the engineer selected. An explicit one-use rule can instead authorize the next eligible pair of descendant commits under the conditions above. Never infer a task is finished from silence. Never publish a candidate or mark a source conflict gone just because a local attempt succeeded.

| Stage | Evidence and design choice | Acceptance check |
| --- | --- | --- |
| Completion | [Anthropic on long-running work](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) motivates explicit goals and independent checks. Inspect every owner and the exact revisions. | Quiet, busy, ambiguous, stale, dirty or unfinished work cannot run. A collision itself must not block a rehearsal. |
| Context | [Codex App Server](https://learn.chatgpt.com/docs/app-server) and [Claude sessions](https://code.claude.com/docs/en/sessions) distinguish continuing a conversation from copying history. Start with a bounded copy of attributable evidence per side. | No messages or writes to original sessions. Verify references to both objectives, threads and code. |
| Decision | [Git merge-tree](https://git-scm.com/docs/git-merge-tree) establishes textual conflicts. A reviewer compares intent against the pinned inputs. | Incomplete coverage, a policy choice, a generated pin or an unknown result stops automatic integration. |
| Construction | [Git three-way merges](https://git-scm.com/docs/git-merge) expose the ancestor. Limit automatic edits to reconciling pure insertions with a deterministic check that both original changes survive. | Check isolation, merge order, every conflicted path and both parents. No model-provided command runs. |
| Verification | [Node test runner](https://nodejs.org/api/test.html) and [separate generation and evaluation](https://www.anthropic.com/research/harness-design-long-running-apps) inform baseline tests and a separate challenge. | Both approved tests must pass on their source and on the candidate. A fresh review must check for regressions. Stop on missing isolation or inconclusive checks. |
| Lifecycle | [GitLab merged results](https://docs.gitlab.com/ci/pipelines/merged_results_pipelines/) depend on the exact combined revision. Keep a local record and distinguish local results from CI. | Changed inputs invalidate evidence. Pausing and restarting never replay a provider call. Give the engineer one next action. |
| Whole product | [Apple’s progress guidance](https://developer.apple.com/design/human-interface-guidelines/progress-indicators) informs the visible stages and stop controls. Follow a fictional pair from Health through Project loop and back. | Verify dark and light layouts, keyboard navigation, cancellations, failure recovery and updated user guidance. |


## Review record

These checks used fictional owners and disposable repositories. No production project, real provider account or external pipeline was used.

| Step | What the isolated run established |
| --- | --- |
| Readiness | Tests held busy, quiet, stale, ambiguously linked, dirty and failed-report work. The desktop offered Watch for a working Claude session and a Codex session with an unknown status. |
| Context | Both original sample transcripts appeared under the correct branches. Changing a transcript during review invalidated the attempt. Missing or mismatched evidence could not authorize a candidate. |
| Construction | A real Git conflict between two insertions produced a separate two-parent commit. Both additions survived, the source refs were unchanged and the working copy stayed clean. Duplicate keys, shared declarations and changed ancestor lines failed the insertion check. |
| Verification | A Node test and a Python test ran under the macOS profile on source and combined commits. A negative second review stopped the run even after four passing results. The reviewers were scripted test doubles. |
| UX | The initial desktop pass exposed reversed test assignments. The revised form suggests paths per side and checks them before provider use. Keyboard selection, watch in Health, stop in Project loop and the light-theme candidate view were exercised. |
| Recovery | Tests covered an interrupted watch, a stopped reviewer, a changed tip and an altered checkout. Reopening the app never replays an agent call. |

The automated suite lives in [test/integration.test.ts](../test/integration.test.ts). Run `npm test` with a scratch profile. The integration fixtures use injected test counts by default. For the standalone Node and Python fixture on macOS, run `NETHOS_TEST_MAC=1 node --test dist/test/integration.test.js` after the test build. The separate runner test needs a host that allows the macOS profile. No step requires a model subscription.

Before relying on a result, confirm the project-specific requirements, run the broader suite in your normal CI and check the exact published commit. Large or partially sampled changes still need manual review.
