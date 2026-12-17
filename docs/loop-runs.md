# Answer routine questions overnight and review the exceptions

Two Harbor agents are testing billing retries. One needs a fixture for older clients. The other asks how long a renewal can wait. You can answer the first question in advance and leave the policy decision for the morning.

1. Choose **Coordinate → Project loops → New loop**. From an open main thread, choose **Loop off**. To watch across projects, open **Home → Loops**.
2. Set a specific goal. For Harbor, try “Test retries for older clients with local fixtures. Keep local audit evidence for every retry. Ask me before changing renewal policy.”
3. Select threads, branches, a project or **All projects** from Home. **This branch** includes the current main threads on the same branch. **Review loop** freezes the recipients. New sessions and background agents stay out.
4. Select a mode below. Check the deadline and recipients, including open questions. Keep Nethos open with your Mac awake and the lid raised.

![Selecting two fictional release threads in the loop editor](field-guide/images/loop-setup.png)

In **Coordinate → Project loops**, select a run to see **Activity**. Expand **Earlier loops** for past runs. Select the loop status in a chat to check which run includes it.

**Workflow preview** maps dependencies and compares branches without replying. Open **Examples and tools** there to try a sample.

## Choose what happens when a thread asks

To defer a decision, open the question in **Threads → Needs you** and choose **More actions → Set aside**. Loops skip that prompt while it is set aside. Later questions remain eligible. Choose **Threads → Set aside → Restore** to bring it back. Check **Delivery history** separately for replies already queued.

| Mode | What Nethos does |
| --- | --- |
| Monitor | Records changes and questions locally. No model calls or replies. |
| Collect answers | Codex or Claude Code reviews the goal and recent exchange. Open the question in Activity to see its context and any suggested reply. You decide what to send. |
| Auto-answer | The reviewer checks a routine decision against your goal and rules. Nethos can send the approved reply if the checks pass. |

For **Monitor** or **Collect answers**, choose **Review loop → Start loop**. For drafts, select **Activity → Needs you**. Open a question and choose **Copy reply**.

**Example · Draft ready**

> **Claude, 12:20 AM**　Which test data should I use to check retries?
>
> **Suggested reply**　Run the legacy retry fixture against the local client.

The draft stays in Activity until you choose what to do. Open the thread to check the latest exchange. If this question keeps coming up, use **Add rule** to save your answer for another run.

## Let one routine decision through

Enable **Coordinate → Rules → Reply settings → Send replies from Nethos**. This setting affects all projects. In a new loop, choose **Auto-answer** and a reviewer. If you already know the answer, choose **Add rule**.

| Harbor example | What to enter |
| --- | --- |
| Example question | Which fixture should I use for the older client retry test? |
| Reply to send | Run the legacy retry fixture against the local client. |

Under **Rule matching**, choose how Nethos should recognize the question.

- **By meaning** allows “Which retry fixture covers legacy clients?” to match the example. The reviewer checks whether your written answer still fits the goal and the current situation. You can require 85%, 90% (default) or 95% confidence. This estimate can be wrong.
- **Exact words only** requires the same question, including case and punctuation. Leading and trailing whitespace is ignored. The reviewer can still withhold the answer.

## Let the goal settle a new question

Choose **By meaning** and turn on **Allow replies based on the goal**. This is optional and starts off. You can use it without adding a rule. **Exact words only** and rules that require a Docker test disable this option.

Suppose Claude asks “How should I record the retry results?” The fixture rule is unrelated. The reviewer compares the choices against your goal of keeping evidence for every retry.

| Choice from the thread | How it fits the goal |
| --- | --- |
| Write a summary only (recommended) | A total would hide which retries failed. |
| Record each retry in the local audit report | Each result can be checked later. |

The reviewer can choose the local report even though the agent recommended the summary. For a list of options, a second review must choose the same answer without seeing the first choice. For a free-form reply, the second review checks the exact text before it can go out. Each review must reach at least 90% confidence in the decision. Changing **Rule matching** affects written rules only.

Nethos leaves conflicting rules, unclear choices and permission requests with you. If the agent asks “How long can we delay renewals?”, the goal explicitly reserves that policy decision for you.

Choose **Review loop**. Check **How replies work**, the recipients and any questions already waiting. The same rules cover all selected threads. Choose **Start automatic replies** only if they fit every recipient.

**Try it without sending.** Open **How replies work → See an example decision**. Compare the suggested shortcut with the audit evidence the goal requires.

## What can stop the loop

The selected CLI reviewer receives the goal, branch, available commit, latest exchange, options and relevant rule text. Reviews use your account and can incur charges. Each loop lasts 5 minutes to 12 hours and allows up to 12 reviews and six reply attempts. Two reviews can run concurrently across loops. Nethos can attempt a given answer only once per thread per run.

Automatic replies require a clear question recorded after an agent finishes its turn. If Claude or Codex is waiting inside a live input form, answer in the original app. A permission prompt, interruption or uncertain decision stays with you. Use the original tool for approvals. A loop cannot grant access, authorize a merge or approve deletion. A resumed agent keeps its existing permissions.

Nethos checks the conversation, checkout, dependencies and outstanding messages. An open Claude session or uncommitted changes can hold a reply. A goal guides the reviewer. Finishing a turn alone cannot establish that the goal is complete. Check the agent’s results and relevant tests.

Selecting 4, 8 or 12 hours turns on **Keep this Mac awake during the run** unless you already changed that choice. Look for **Keeping this Mac awake** once the loop starts. Leave the lid raised and connect power. Quitting or restarting pauses the run.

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

Open **Activity**. Select a question in the timeline to see what the reviewer chose or why it stopped. For a goal decision, expand **Other options** to compare the choices with the part of the goal that supported the reply. Choose **Open thread** to check what happened next or **Back to activity** to return to the timeline.

Use **Needs you** for outstanding decisions. **Draft ready** means the answer is still yours to send. Choose **Copy reply** to bring a draft into the conversation.

**Queued in Codex** and **Awaiting confirmation** indicate a handoff. **Reply confirmed** means Nethos observed a matching new transcript entry. The agent may still be working.

![Harbor overnight example with two confirmed replies and one policy decision awaiting the owner](../ui/public/handbook/loop-timeline.png)

## Reuse an answer next time

1. Open a routine question in **Activity**. Choose **Add rule** or **Refine rule**. Choose **Dismiss suggestion** to skip a proposed rule.
2. Check **When asked** and **Reply**. If the project already has saved rules, use **Save as** to choose **New rule** or the one to update. Confirm **Save rule** or **Update rule**.
3. In a future loop for this project, choose **Auto-answer → Saved rules → Use rule**. Review the selected threads and any required test again. Saving a rule leaves the current run unchanged. Choose **Forget → Forget rule** to remove a saved answer from this list. Existing runs retain their copies.

These reusable answers are separate from **Coordinate → Rules**, which guides reply drafts. **Use as template** lets you start a new run with earlier choices.

**Pause loop** stops new actions. It cannot recall an accepted reply. Quitting or restarting pauses the run. Check the original conversation before retrying an unconfirmed handoff. Nethos keeps the run details, including rules, questions and replies, in local history. Leave sensitive values out of rules and commands.

## Implementation plan

1. Freeze the people and work in scope. Let the engineer choose current tracked threads across projects, one project or an explicit selection. Show recipients before starting. Reuse the coordinator's scanner and delivery checks.
2. Separate observation, advice and action. Compare a confirmed question against the selected scope, goal and answer rules. Check goal-based replies a second time. A reviewer can veto a rule or explain a tradeoff. The reviewer cannot invent permission, commands or recipients.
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
