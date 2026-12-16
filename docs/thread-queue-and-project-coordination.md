# A message for one thread, a view of the whole project

Under **Coordinate → Review queue**, a pin takes priority, then a confirmed pending decision, then a feature dependency. Higher dependent counts lead within a tier, followed by older questions and a stable identity. **Review next** affects review order. It cannot approve or deliver an answer. See [how Harbor picks the next question](harbor-walkthrough.md#2-review-the-right-question).

**Set aside** removes the current question from the review queue and keeps loops from answering that prompt. The conversation stays open. To return to the question, expand **Set aside** and choose **Restore to review**. You can still receive later questions. Use **Delivery history** to check or cancel messages you previously queued.

## Reply without leaving Threads

Choosing an answer fills the draft. The main button and **⌘Enter** use the same delivery method. Opening the original app is a separate action in the header.

| Button | What happens |
| --- | --- |
| **Send** · Direct reply | Nethos rechecks the conversation, branch and approvals, then requests a background turn by session ID. |
| **Send** · Next turn in Codex | A supported Codex CLI queues the message and may also try to wake that thread. Codex uses the thread’s model on its next turn. The CLI receives the text as a command argument, so avoid sensitive values. |
| **Queue for check-in** | Nethos holds the message locally. If the thread never checks in, it will never receive the message. |

Enable CLI delivery under **Coordinate → Rules → Send replies from Nethos** or choose **Enable sending** in the composer. Enabling it leaves your draft unsent. This preference applies to all projects. Use the original app for permission requests. For an open Claude conversation, reply there or close it and choose **Check again** in Nethos. Queueing a follow-up leaves the prompt open.

**Turn requested** means Nethos launched a turn. **Queued in Codex** means the CLI accepted the follow-up. Watch for a new matching message in the conversation. If delivery is uncertain, check the original thread before trying again. Nethos never retries automatically.

Open **Subthreads** to inspect a child conversation and **Parent thread** to return. Drafts stay with their original thread in this window. **Context** shows the branch and model, with branch history, usage and tool details available on demand.

## Leave a decision for a thread

Imagine a Codex thread asks, “Should the old mobile client still be able to sign in?” Open that thread in **Threads**, enter “Keep sign-in working for the old client until version 4 ships,” and choose **Queue for check-in**. You can close the window. The message waits on your Mac. Queueing alone does not wake a stopped thread.

```mermaid
flowchart LR
    A["You queue the decision"] --> B["Waiting in the thread mailbox"]
    B -->|"Thread checks in"| C["Nethos returns the message"]
    B -->|"You cancel"| D["Cancelled"]
    B -->|"Seven days pass"| E["Expired"]
    C --> F["Returned at check-in appears in history"]
    F -.->|"A later reply is observed"| G["Read the reply in Threads"]
```

The coding agent needs the Nethos connection. Its next `my_context` or `inbox` call with the matching project and thread identity can collect the message. If the main button offers direct delivery, expand its delivery details to choose **Queue for check-in**. For a Cursor checkout-only fallback, another agent in that checkout could collect it. Nethos labels that route separately.

**What the receipt tells you.** “Returned at check-in” records the handoff to a tool call. Look for the thread’s reply or its code and checks to see what happened next. If it never checks in, the message stays waiting until you cancel it or it expires. A provider approval still needs your attention in that provider.

## Manage three sessions on one feature

Imagine a sign-in migration. Claude is changing the API, Codex is testing old clients, and a Cursor thread is updating the guide. Add their checkout folders to the same Nethos project. Open **Threads** for individual conversations or **Coordinate** to see what needs your attention across all three.

```mermaid
flowchart TD
    A["Claude · API changes"] --> P["Sign-in migration project"]
    B["Codex · compatibility tests"] --> P
    C["Cursor · migration guide"] --> P
    P --> Q["Threads · read the question and reply"]
    P --> R["Coordinate · see blockers and overlapping work"]
    P --> S["Work · check branches and merge evidence"]
```

If Claude and Codex both touch the same sign-in handler, inspect their branches in Nethos. You can ask Codex to focus on the compatibility tests and leave its implementation decision in that thread’s mailbox. Later, a finished agent turn, passing tests and a branch landing on base are separate pieces of evidence. That distinction helps you decide whether the guide is ready to ship.

For a longer handoff, open **Coordinate → Project loop → Set up workflow manually**. Give it a goal such as “old clients can still sign in,” select the relevant threads and add a review check. **Start preview** lets you see what the workflow observes. The ordinary project and chat views also work on their own.
