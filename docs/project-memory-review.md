# Reviewed project memory

Nethos can bring a past decision back when a named branch lands or a ticket changes. The project note holds the team's wording. Each accepted observation records what Git, Jira or Linear actually showed and when. This works with the project loop switched off.

## Use it on a real project

1. Open **Ask → Context and notes**. Choose **Edit notes** or, if updates are waiting, **Review memory updates → Notes**. Write the exact reference, such as “Keep v1 until feature/api-v2 lands” or “Rollout waits on PAY-42.” Choose **Save notes** or press **⌘S** on Mac or **Ctrl+S** on Windows and Linux. A recorded decision from a thread still seen in this project can also supply the reference.
2. Open **Needs review**. It starts with available evidence. **Refresh evidence** requests a fresh read from configured trackers. The count includes the full queue, with up to 12 shown at once. Select **Review update** to compare the original wording with the dated change. Edit the wording and choose **Accept update**, or dismiss the suggestion. Escape and Close ask before discarding edits.
3. Open **Reviewed** to check what a connected agent can receive. **Recent** marks the latest three distinct accepted observations that still have matching evidence lines in the note. At check-in, up to three observations are selected. An exact branch match comes first, then ticket keys found in the branch or its recorded decisions, then recent evidence. They are dated snapshots. A new observation needs review before it replaces an older one. Dismissing a suggestion leaves the previous observation in place. Project Ask can also use your own wording. Ask about a ticket key or branch name to revisit a decision.
4. To give a workflow a particular observation, choose **Coordinate → Project loops → Workflow preview → Set up workflow manually** or **Edit workflow**. Under **References and scope**, search the retained observations by ticket or branch, select the observation, then **Save without starting** to inspect it in the map. A pin captures a dated snapshot. If circumstances change, edit the workflow to replace or remove the pin. A saved pin remains after the original note is edited or removed.

For a goal or decision that should reach other threads in this project, use [Shared context](shared-context.md). You can review a response from one thread before including it in the next briefing.

**Engineer handoff.** Git records the merge that brought the API branch into the selected base. The engineer revises the note to “Keep v1 until mobile QA signs off.” The next agent can see the observed merge. The decision about retiring v1 remains with the engineer.

**Manager status review.** Jira reports PAY-42 as Done. The manager records “PAY-42 finished. External QA remains open.” If the same item later reopens, the notes editor offers a new review. A workflow pinned to the previous observation continues to show its original date. The manager can distinguish what was known at the previous review from the position today. Linear issues follow the same flow using their native status labels.

**Editing a handoff.** Keep the “Reviewed evidence” lines for observations you want to reuse. Before saving a manual edit or replacing notes with a model draft, check the warning about omitted observations. A concurrent edit prevents saving a stale draft. Copy any wording you want to keep before choosing **Discard draft and reload**.

## Evidence and retention

| Question | Behavior |
|---|---|
| What qualifies? | An exact branch name and a recorded merge commit, or an exact ticket key with a known identity and status from a successful, complete tracker read within the past 24 hours. The first ticket observation is completion. Subsequent changes to its reviewed status can trigger another review. |
| What does the date mean? | Git shows the merge time and commit. Tracker evidence labels the item update time, or the completion time when that is the only available date. An update time alone cannot establish when a status transition happened. |
| When does Nethos abstain? | Examples include a rebased copy with no merge record, conflicting identities, a later scan carrying an older item update, and a partial tracker read. A note can still be edited manually. |
| What about model-written notes? | **Update project notes** can refresh an empty or still machine-written note. A note you edited gets a separate draft with an explicit replacement action. A conflicting edit or incomplete model run leaves your saved text available. |
| What gets reused? | Project Ask reserves up to six of its existing 30 decision slots for relevant older decisions. Exact ticket and branch references take priority. The note excerpt remains capped at 4,000 characters. Plain thread-only Ask reads the selected conversation. |
| How is storage bounded? | Each project retains up to 64 accepted observation records and 256 dismissed suggestion identifiers. The index serves evidence that still has a matching line in the note. Human-edited notes use the existing retention rules. **Settings → Memory** shows storage use. |

## Research and design decisions

Anthropic's November 2026 memory study distinguishes event logs, durable notes and the small amount of context injected into a future session. Its harness research also describes structured handoffs and independent evaluation. We applied those findings by comparing an old decision against an observed event, giving the owner the final wording, and keeping the check-in short. [The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory) · [Harness design for long-running application development](https://www.anthropic.com/research/harness-design-long-running-apps)

LangGraph distinguishes thread checkpoints from long-term, scoped memory. Nethos already has a workflow map, saved policy and project notes. We reused those surfaces. A dated fact can inform a workflow the user selects. Permission to answer, send or resume a thread is a separate decision. [LangGraph persistence](https://docs.langchain.com/oss/python/langgraph/persistence)

AMA-Bench evaluates what agents remember across sequences of actions and observations. We used a small local evaluation in that spirit, with an engineer returning after a merge and a manager revisiting a ticket after it reopened. The test measures whether the right evidence was retrieved. Production answer quality requires separate evaluation with real users and models. [Zhao et al., ICML 2026](https://proceedings.mlr.press/v306/zhao26bs.html)

## Reproduce the checks

The standard test suite includes `test/memory-review.test.ts`. It uses temporary data and synthetic provider responses. The checks cover Git handoff, Jira and Linear completion and reopening, private notes, cross-project isolation, stale or ambiguous evidence, interrupted drafts, edits made during generation, workflow pins and targeted recall. In the six-query retrieval fixture, the previous 30-most-recent selection found two of six target decisions. The revised selection found all six within the same allowance.
