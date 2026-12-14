# A message for one thread, a view of the whole project

Under **Coordinate → Threads**, a pin takes priority, then a confirmed pending decision, then a feature dependency. Higher dependent counts lead within a tier, followed by older questions and a stable identity. **Review next** affects review order. It cannot approve or deliver an answer. See [how Harbor picks the next question](harbor-walkthrough.md#2-review-the-right-question).

## Leave a decision for a thread

Imagine a Codex thread asks, “Should the old mobile client still be able to sign in?” Open that thread in **Chats**, enter “Keep sign-in working for the old client until version 4 ships,” and choose **Queue for check-in**. You can close the window. The message waits on your Mac. Queueing alone does not wake a stopped thread.

```mermaid
flowchart LR
    A["You queue the decision"] --> B["Waiting in the thread mailbox"]
    B -->|"Thread checks in"| C["Nethos returns the message"]
    B -->|"You cancel"| D["Cancelled"]
    B -->|"Seven days pass"| E["Expired"]
    C --> F["Delivered appears in the history"]
    F -.->|"A later reply is observed"| G["Read the reply in Chats"]
```

The coding agent needs the Nethos connection. Its next `my_context` or `inbox` call with the matching project and thread identity can collect the message. Recent mailbox activity makes **Queue for check-in** the primary choice. Without that history, you can still choose **Leave a message for check-in**. For a Cursor checkout-only fallback, another agent in that checkout could collect it. Nethos labels that route separately.

**What the receipt tells you.** “Delivered” records the handoff to a tool call. Look for the thread’s reply or its code and checks to see what happened next. If it never checks in, the message stays waiting until you cancel it or it expires. A provider approval still needs your attention in that provider.

## Manage three sessions on one feature

Imagine a sign-in migration. Claude is changing the API, Codex is testing old clients, and a Cursor thread is updating the guide. Add their checkout folders to the same Nethos project. Open **Chats** for individual conversations or **Coordinate** to see what needs your attention across all three.

```mermaid
flowchart TD
    A["Claude · API changes"] --> P["Sign-in migration project"]
    B["Codex · compatibility tests"] --> P
    C["Cursor · migration guide"] --> P
    P --> Q["Chats · read the question and reply"]
    P --> R["Coordinate · see blockers and overlapping work"]
    P --> S["Work · check branches and merge evidence"]
```

If Claude and Codex both touch the same sign-in handler, inspect their branches in Nethos. You can ask Codex to focus on the compatibility tests and leave its implementation decision in that thread’s mailbox. Later, a finished agent turn, passing tests and a branch landing on base are separate pieces of evidence. That distinction helps you decide whether the guide is ready to ship.

For a longer handoff, open **Coordinate → Project loop → Set up workflow**. Give it a goal such as “old clients can still sign in,” select the relevant threads and add a review check. **Start preview** lets you see what the workflow observes. The ordinary project and chat views also work on their own.
