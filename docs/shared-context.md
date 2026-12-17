# Share a decision across coding threads

Claude is keeping an older mobile client working. Codex is changing the billing API. Both branches may merge cleanly while the old client still breaks. In **Project → Coordinate → Shared context**, record what has to stay true and ask the billing thread which check is missing.

![Harbor's two decisions feed a shared project brief. Claude and Codex have each checked in with this version.](../ui/public/handbook/harbor-context.png)

## Has everyone seen the decision?

Open the circled **i** in Shared context. In this example, Codex received the brief and Claude still needs to check in. Ask for a test result before treating the change as finished.

![Shared context showing the API and mobile threads at different stages of pickup.](field-guide/images/context-help.png)

## Walk through a release

1. **Choose the project.** In **Threads**, open each conversation and choose **Show thread details** to verify its branch. For agent check-ins, open **Connected tools → Advanced connections and agent permissions → Set up an agent** and follow the setup for each tool. **Tell your agents to check in** has optional instructions. The desktop app must be running.
2. **Set the goal.** In **Shared context → Set goal**, write “Ship API v2 without breaking older clients.” Add “The migration runs before the client rollout.” Choose **Save and share**. Your existing notes and workflow goal stay unchanged.
3. **Share one constraint.** In **Coordinate → History**, filter to **Replies to questions**. Expand the answer about the old route and select **Share with project…**. Make it understandable on its own, for example “Keep the old route until mobile QA signs off.” Review what other agents should see, then choose **Share decision**.
4. **Ask for missing evidence.** In **Shared context → Ask a thread**, select the Codex billing thread. Check its branch and identifier. Ask “What still blocks the rollout, and which test would catch a regression?” Choose **Queue question**. This step starts no agent and sends no keystrokes.
5. **Check the answer.** At its next named `my_context` call, the selected thread can answer. **Queued** means it has yet to collect the question. **Waiting for reply** means Nethos returned it. Open **Requests → Review reply**, verify the facts against the work and edit the wording. Share “Wait for the billing contract test before merging API v2” or dismiss the proposal. A reply alone never changes the shared brief.
6. **Follow the decision.** If you are viewing requests, switch to **Brief & map**. Follow the connectors from each decision to the project brief and then to **Check-ins**. Open a thread by its title. With more than three check-ins, choose **Show all** to scroll through the list. Narrow windows stack these sections in the same order. A new shared version starts with an empty check-in list. A check-in records what Nethos returned. It cannot tell you whether an agent understood or acted on the decision.

## When an answer belongs in project guidance

History lists replies to questions sent through Nethos. A message later in a provider transcript may come from an agent or a tool. Nethos keeps those observations separate from replies you can share.

Read the original question and check which branch the answer applied to. If the same constraint should apply across the project, share one short sentence. To make it permanent in the repository, edit **AGENTS.md** in your editor. Sharing a reply leaves repository files unchanged.

## When the work changes

![Harbor has a Claude reply from an earlier brief and a question that Codex has yet to pick up.](../ui/public/handbook/harbor-requests.png)

In this example Claude says the old route can go. After Claude picked up the question, the goal changed to require mobile QA. Asking again gives Claude the new constraint before anyone acts on the old answer.

- **Earlier brief.** Choose **Review reply** to compare the answer with the current brief. Confirm the comparison only if the decision still holds. Otherwise choose **Ask again**, check the branch and question, then choose **Replace request**. This retires the old reply. Nethos ignores late answers to the old request.
- **Someone replied while you were editing.** If the save reports a change, choose **Refresh and keep draft**. Compare the latest brief with your draft before saving again.
- **Waiting for a reply.** Open **Requests → Waiting for a reply?** to check the next step. Each thread can have one open request. If every available thread has one, review a reply or close a request to make room.

## Use the brief where it matters

- **Project Ask** includes the current brief when you ask in the project. Try “What can break if we merge billing first? Separate observations from assumptions.” Check the context preview. Ordinary project notes may also be included in Ask under its existing settings. This feature adds no brief to Home, widgets or single-thread questions.
- **Health → Branch risks → Review** offers **Preview brief** and an unchecked **Include shared project context** when a brief exists. The reviewer receives the selected version as background. Expand **Brief used for this review** in the result to check the text. It still needs evidence from both revisions. Refresh if the brief or comparison changes during the review. Run the client and billing tests on the combined result and check CI independently.
- **Coordinate → Project loops → Workflow preview → Set up workflow manually** or **Edit workflow** lets you select **Shared project context** under **References and scope**. Saving pins one dated copy. Choosing a newer copy replaces the selection. You can also search for a particular reviewed ticket or Git observation. The existing workflow controls determine which reviewer, if any, receives those references.
- **Plan → Merge order → Set up plan → Compare using → Find open MRs** shows requests targeting the configured base through the repository’s selected source. If access fails, choose **Change source** in the editor. Use **Only MRs without a local branch** when present. Follow the MR link to inspect it. Discovery is read-only. To rehearse a branch locally, bring it into the checkout through your usual Git workflow and refresh the scan. [Merge order and CI](merge-and-ci.md) describes the matching rules.

## Keep it quiet and accurate

The brief starts empty. It holds a goal of up to 160 characters, a description of up to 220 and three decisions of up to 240 each. Reserve those for constraints that matter across branches. Keep temporary reasoning in the original conversation. Nethos keeps up to 32 distinct check-in receipts for the current version. Project Ask and reviewer calls do not count as agent check-ins.

Only an open main thread mapped unambiguously to this project in the current scan can pick up the brief by name. A similar project or branch name is insufficient. Claude Code and Codex can receive a targeted question when their connection supplies a thread identifier. This identifier routes messages. It does not authenticate a person. Use trusted local clients and keep secrets out of shared text.

A question is addressed to one thread, with at most four outstanding per project. A matching thread may return one short proposal. No pickup is guaranteed. A disconnected agent, a missing identifier or a thread that never calls `my_context` can leave it queued. To try again, ask the connected agent to call `my_context` in the mapped checkout.

Questions expire after seven days. Nethos also checks the current thread mapping, branch and observed commit when available before offering a request, taking a reply or sharing it. A changed branch or commit, a missing thread or an expired request blocks approval. Rescan, verify the current thread and use **Ask again** if available. Otherwise dismiss the request. Two scans with no known commit cannot prove that the code stayed unchanged. An approved decision remains a dated instruction from the project owner until removed. Recheck it when requirements change.

Choose **Stop sharing → Remove** to remove a decision from future briefings. Use **Edit brief** and clear both fields to remove the goal and description. Dismiss outstanding questions separately. These actions cannot recall text already delivered to a provider or remove a saved workflow copy. Review the workflow separately when retiring a decision.

## Implementation and checks

The desktop stores the brief, outstanding requests and receipt list in a separate project-ID file under `memory/shared/` in the Nethos data directory. The only material in the brief is your goal, description, approved wording and short source labels. Replies with a request ID stay outside ordinary agent notes. [Record schema](record-schema.md) describes the tool contract.

The local test suite uses fictional projects and agents. It covers addressing, ambiguous mappings, stale revisions, competing edits, approval after a brief change, late replies, damaged files, removal, local server check-ins, reviewed evidence, workflow copies and opt-in branch review. Run `npm run check` from the desktop source directory. A real agent still needs to call the tools and decide how to respond.
