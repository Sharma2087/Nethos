# Run a loop

An importer and an uploader are waiting on a release. You know which fixture the importer should use. You want to decide any change to customer data yourself.

1. Open **Home → Loops**. For one project, open **Coordinate → Project loop → Open loops**.
2. Enter a goal such as “Keep old clients working. Cover the existing import format. Ask me before changing the format.” Choose **Use production guidelines** for a starting point you can edit.
3. Choose individual threads, a whole project, or **All projects** from Home. Check the branches in **Review loop**. Only the tracked main threads shown at that point participate. New sessions and background agents stay out.
4. Start with **Monitor** for an hour. Keep Nethos open and your computer awake. On a Mac, the optional awake setting requires an open lid.

![Selecting two fictional release threads in the loop editor](field-guide/images/loop-setup.png)

## What happens at a question

If you need to defer a decision, expand the request in **Coordinate → Review queue** and choose **Set aside**. Loops skip that prompt while it is set aside. Later questions remain eligible. **Set aside → Restore to review** brings a current request back. Check **Delivery history** separately for replies already queued.

| Mode | What Nethos does |
| --- | --- |
| Monitor | Records changes and questions locally. No model calls or replies. |
| Suggest answers | Asks Codex or Claude Code to check the goal and latest exchange. You decide what to send. |
| Reply by rule | Checks a specific answer you have written. Only a routine match can continue automatically. |

For automatic replies, enable **Coordinate → Rules → Send replies from Nethos**. Select **Reply by rule** and choose the reviewer. A rule could pair “Which fixture should I use?” with “Use the legacy fixture for the offline compatibility test.” Apply the rule only to threads where that answer makes sense. It also covers questions already waiting. Check the list and choose **Start automatic replies**.

The reviewer receives the goal, branch, commit if known, recent exchange, options and any matching answer. It uses your selected CLI account and may incur usage charges. A suggestion cannot replace the answer you wrote. Each run lasts 5 minutes to 12 hours, with up to 12 reviews, two concurrent reviews across runs and six reply attempts per run. A given answer can only be tried once per thread in a run.

A permission prompt, an interruption or missing evidence needs attention. Nethos checks the conversation, checkout, dependencies and outstanding messages. It holds automatic replies on uncommitted changes and for an open Claude session. Open the original tool to resolve these. A resumed agent still has its own permissions. The production guidelines describe your goals. They cannot certify compliance, grant access or override a tool’s policies. Jira updates keep their separate project settings.

## Require a test before replying

Select **Require a passing Docker test** on a rule. Use an installed image pinned by digest. Enter an absolute executable path and one argument per line. For example, with Python and the dependencies already installed in the image and a compatible test suite in the repository, enter

```text
/usr/bin/python3
-m
unittest
```

Checked rules in the run share this command. Each invocation gets the selected commit mounted read-only at `/work` and disposable space at `/tmp`. It has no network. Dependencies must already be available. Use disposable data for migration tests. A zero exit only establishes the result of that command at that commit.

Nethos runs one loop test at a time across projects in this desktop process. A waiting thread can continue other work. Checks reserve at least 40 GiB of disk headroom and require 1.5 GiB of available host memory. Limits are one CPU, 1 GiB of container memory, a 1 GiB snapshot and ten minutes. Insufficient capacity, a moved commit, an expired run or uncertain cleanup prevents the reply. Other tools can still start their own jobs.

## Share short updates

Turn on **Share temporary status updates** for participating agents connected to Nethos MCP. A thread calls `my_context` to read recent peer updates in its project and uses its current `boardId` with `loop_status` to report progress. For example, “Waiting for Docker. Checking the importer fixture next. Uploader can proceed.” Keep it to three lines and 240 characters. Other agents see updates when they check in.

Each thread has one current entry. Entries expire after four hours or when the loop ends. **Clear finished updates** removes completed entries. These notes stay separate from project memory and cannot approve an action. The run history remains available.

## Review the night

Open the run and select **Only decisions and errors**. Expand an event for the question, reason, answer, test or commit. Use **Open thread** to check the source. **Queued in Codex** and **Turn requested** describe handoff. **Reply visible in thread** means Nethos observed a matching new transcript entry. The agent may still be working.

![Reviewing a sample overnight timeline and the evidence for a decision](../ui/public/handbook/loop-timeline.png)

If the same routine question keeps coming up, choose **Draft a rule for next time**. Write the answer, check the recipients and start a new run. **Use as template** also lets you adjust a goal or test. Changes always need your review.

**Pause loop** stops new actions. It cannot recall an accepted reply. Quitting or restarting pauses the run. Check the original conversation before retrying an unconfirmed handoff. Nethos keeps the run details, including rules, questions and replies, in local history. Leave sensitive values out of rules and commands.

## Implementation plan

1. Freeze the people and work in scope. Let the engineer choose current tracked threads across projects, one project or an explicit selection. Show recipients before starting. Reuse the coordinator's scanner and delivery checks.
2. Separate observation, advice and action. With permission, compare an explicit question against the goal and an exact saved answer. A reviewer can veto a rule or explain a tradeoff. The reviewer cannot invent permission, commands or recipients.
3. Give each authorized check its own isolated workspace. Pin the commit and local image, serialize the work across projects and block when resources or evidence are missing.
4. Keep temporary agent updates separate from decisions and long-term memory. Return a concise board only to participating threads in the same project and run.
5. Record stops, holds, decisions, test outcomes and delivery receipts in a timeline. Use evidence from the run to propose an edit for next time. A person reviews the new scope and rules before starting again.
6. Verify with simulated projects and providers, including stale branches, interrupted sends, resource contention, expired permissions and an owner taking over. Check both themes and keyboard navigation.

## Design review

The original preview offers several ways to set up a workflow before showing who it will affect. A preview also gives no immediate way to tell whether the agent received anything.

- Nethos helps an engineer supervise several coding conversations.
- The screen should feel quiet, precise and deliberate.
- Use the familiar structure of a build log with aligned times and readable descriptions.
- Reserve color for a blocked decision, a check result or a confirmed receipt. Pair it with text.
- Expand a single event to inspect the exact evidence and open its thread.
