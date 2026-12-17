# Review a decision across coding threads

Choose **Coordinate → Project loops → Workflow preview → Set up with me** for a guided draft. The default keeps review with you. A separate reviewer can propose a counterexample. [Follow Harbor’s worked example](harbor-walkthrough.md) to verify the claim against the base and combined revisions. No preset starts a preview.

Two sessions can each answer their own question correctly and still ship incompatible behavior. A workflow preview gives the reviewer a shared goal, the selected conversations and, for an observed branch overlap, the changes on each side. An engineer can inspect what supported the answer and record a decision for the next pass.

## From a decision to a tested candidate

A reviewer can spot two handlers competing for a default route. The owner first decides the fallback. Use **Ask original thread** if the evidence is unclear. After both branches implement that decision, open **Plan → Merge order → Watch or test two branches**, choose the commits and check readiness. Only **Build and test locally** starts an automatic attempt. Starting a preview or pinning a decision grants no such permission. [Follow the branch and test walkthrough](intelligent-integration.md#walkthrough).

## Walk through a decision

1. Open the project and choose **Coordinate → Project loops → Workflow preview → Set up workflow manually**. Write a goal that distinguishes an acceptable outcome from a regression. For example, “Existing invoice and billing requests must continue to reach their handlers.” Add a completion check such as “Both clients and an untyped legacy request pass route tests.”
2. Select the conversations that own the work. A mapped Claude Code, Codex or Cursor thread can contribute evidence. Choose **Claude Code** or **Codex** under **Decision reviewer**. The provider receives the goal, checks, pinned context, relevant selected thread excerpts and sampled committed code. Saving a draft keeps the reviewer idle.
3. Choose **Start preview** and its duration. Nethos checks the selected sessions at the project's scan cadence. With manual scanning enabled, **Rescan** brings in new observations. The normal observation loop is available with the reviewer set to **Off**.
4. Open **Decision reviews**. The newest review expands first. Check the branch names and revision hashes, read the proposed answer or question, then expand **Supporting evidence**. An engineer can open a current branch to inspect its changes. An engineering manager can use the same card to see which product decision is holding up both branches.
5. If a person needs to decide, choose **Pin your answer**. The saved note becomes part of the next eligible review. **Open thread** opens the conversation in Nethos, where you can decide how to follow up. Provider approvals remain in the coding tool that requested them.

![Two fictional branches under review with a clarifying question](field-guide/images/loop-decision.png)

In the Harbor example, both branches change the default handler in the same file. Git can locate the conflict. It cannot decide how an old client with no route type should behave. The reviewer can ask the owner about that case. After the owner pins the compatibility rule, the next review can identify which requests to exercise. Passing those checks requires a separate test run.

## What a result means

| Result | What to do |
| --- | --- |
| **Suggested answer** | Read the cited goal and thread evidence. Use the answer if it satisfies the completion criterion. |
| **Question for you** | Decide the missing product or engineering policy. Pin it if other enrolled sessions need the same decision. |
| **Check needed** | Run the proposed check against the named revisions. Inspect the result before landing the work. |
| **Earlier observation** | Treat this as a record of what the reviewer saw. Consult the current decision and revisions for new work. |
| **Review unavailable** or **Review interrupted** | Read the reason. A current failed or interrupted review can be retried while the preview has budget. |

New questions and observed conflicts between enrolled branches can trigger a review. Nethos verifies enrollment, checkout and source health, builds a snapshot of the goal and pinned references, and checks branch heads before sending the evidence and again before publishing. For a branch pair it rehearses the merge in isolation and collects committed patches from both sides. Thread accounts describe intent. A Git check describes the two committed revisions. Uncommitted changes, missing excerpts, conflicting rules and incomplete samples limit the result to a question or a verification step.

The displayed citations must occur in the supplied evidence. A branch review must cite the Git result and code from each side that has code. A recommendation is still a model judgment. A passing textual merge can conceal a behavior change, and independent changes to different files can escape the overlap detector. The latest project scan bounds what Nethos knows about thread activity and uncommitted work.

Each preview can start four reviews, including manual retries. An unchanged observation reuses its recorded review. Starting a new preview opens a new budget. A failed or interrupted invocation stays visible until a person retries or the evidence changes. The reviewer runs in an isolated, read-only provider invocation. Pinned answers live in the project's local workflow record. Sending replies, changing files, running tests and landing work are separate actions.

## Why this design

| Published approach | Decision for Nethos |
| --- | --- |
| Anthropic's engineering experiments used a separate evaluator and found that its value and cost varied with the task and model. | Spend review calls on a waiting question or a collision. Keep routine observation local. Give the evaluator a concrete completion criterion and code evidence. [Anthropic engineering study](https://www.anthropic.com/research/harness-design-long-running-apps) |
| LangGraph persists graph state at checkpoints. An interrupted node can execute again on resume, which requires care around side effects. | Persist a review reservation before invoking the provider. Repeated scans and restarts can recover the record. A person decides whether to retry an invocation with an unknown outcome. [LangGraph interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts) |
| Agent Orchestrator creates per-task worktrees and routes CI failures and review feedback back to the owning worker. | Focus this flow on work that engineers already started in their own tools. Review a question against a *peer's* changes and a shared product decision, while preserving each thread's owner. Agent Orchestrator describes a broader execution workflow through PR and CI. [Agent Orchestrator](https://github.com/OrchestratorInc/agent-orchestrator) |
| Anthropic's deployment team recommends frozen examples, subject-matter review and shadow evaluation on representative work. | Keep advice inspectable. Grade a reviewer against outcomes before delegating decisions. A quoted source establishes provenance. An engineer establishes whether it supports the conclusion. [Anthropic deployment guidance](https://claude.com/resources/articles/how-anthropics-engineers-turn-ideas-into-ai-agents) |

## How to evaluate usefulness

Freeze the same project goal, branch heads, relevant thread excerpts and known correct outcome for each case. Include a documented compatibility answer, competing policy choices, a clean textual merge with incompatible behavior, and a moved branch or incomplete scan. Have engineers grade the answers before revealing which workflow produced them. For a manager, measure time to identify the decision owner and missing release criterion. For a developer, measure time to a correct answer and whether the proposed check would expose the regression. Record unsupported recommendations, missed conflicts, unnecessary questions, provider latency and repeat calls separately.

The isolated desktop scenario verifies the route from a Git conflict through a question, pinned answer and second review, using simulated provider responses. Comparative usefulness and the accuracy of live Claude and Codex judgments require an evaluation on representative work. [Anthropic's guide to agent evaluations](https://www.anthropic.com/research/demystifying-evals-for-ai-agents)

For a current conflict, choose **Review both branches** in the decision detail. The file findings compare the two intentions against committed code. You can ask the original thread for missing context, prepare a separate integration checkout and check CI for its combined commit. The preview itself only reviews evidence. See [From a compatibility review to tested code](merge-and-ci.md#from-a-compatibility-review-to-tested-code).
