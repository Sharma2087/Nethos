# A message for one thread, a view of the whole project

Open **Threads → Needs you** and choose a conversation. **Context** shows dependencies. If the client tests are waiting on an API decision, choose **More actions → Review next** on the API question. **Unpin** restores the original order. Pinning sends no answer. [Try the Harbor example](harbor-walkthrough.md#2-review-the-right-question).

**More actions → Set aside** keeps loops from answering that prompt. The conversation stays open and later requests can still appear. Choose **Threads → Set aside → Restore** to bring it back. Check or cancel any queued messages in **Delivery history**.

Check the branch below the thread title. If **Thread reported** differs from **Checkout**, verify the conversation before acting. **Show thread details** links to related conversations. Choose **Loop** in the thread header to set up a [loop](loop-runs.md) for a conversation, branches or project. Select a running status to check its activity.

## Reply without leaving Threads

Choosing an answer fills the draft. The main button and **⌘Enter** use the same delivery method. When the original app requires your response, the reader shows the available destination beside the request. Opening it leaves the decision to you.

| Button | What happens |
| --- | --- |
| **Send** · Direct reply | Nethos rechecks the conversation, branch and approvals, then requests a background turn by session ID. |
| **Send** · Live in Claude | **Sent to inbox** confirms a write to the open chat’s local inbox. **Received** confirms that Claude recorded this message. |
| **Send when available** | Keep the reader visible for up to five minutes. The reply goes once if the unchanged conversation becomes reachable or available to resume. Choose **Cancel wait** to keep the draft. |
| **Send** · Next turn in Codex | A supported Codex CLI queues the message and may also try to wake that thread. Codex uses the thread’s model on its next turn. The CLI receives the text as a command argument, so avoid sensitive values. |
| **Queue for check-in** | Nethos holds the message locally. If the thread never checks in, it will never receive the message. |

Enable sending under **Coordinate → Rules → Reply settings → Send replies from Nethos** or choose **Enable sending** in the composer. Enabling it leaves your draft unsent. This preference applies to all projects. Use the original app for permission requests. Queueing a follow-up leaves the prompt open.

For example, select “Keep both test suites” in a Claude thread. The answer stays in the composer until you choose a delivery action. If the thread reconnects, the action updates automatically. Editing the draft, switching conversations, hiding the reader, or a changed question cancels an active wait. Nothing is scheduled across a restart.

Live replies use [Claude Code’s local inbox](https://code.claude.com/docs/en/cross-session-messaging#the-sessions-inbox-socket) on supported systems. Claude can hold or refuse the message. Nethos verifies the session, folder and local listener, and never starts a second copy of an open chat. Discovery and [the message format](https://github.com/anthropics/claude-code/issues/103048) depend on the Claude Code version. Missing or ambiguous evidence leaves the draft here. A matching transcript entry confirms receipt. Look for Claude’s next response to see what it did. Background rules still cannot send into open Claude sessions.

**Turn requested** means Nethos launched a turn. **Waiting for pickup** means the CLI accepted a Codex follow-up. **Received** confirms a matching message in the transcript. **Working** requires evidence that Claude or Codex started work. The open reader can show steps such as **Running a command** without showing the command, its output or private reasoning.

**Thread active** means Claude is working in the conversation but receipt of your reply remains unconfirmed. After 90 seconds without a receipt, check the original conversation before trying again. The visible reader keeps watching for a late receipt. After two minutes without fresh evidence of work, it shows **Status unconfirmed**. Nethos never retries a send automatically.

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

Imagine a sign-in migration. Claude is changing the API, Codex is testing old clients, and a Cursor thread is updating the guide. Add their checkout folders to the same Nethos project. Use **Threads → Needs you** for open requests. In **Coordinate → Workstreams**, check which branches belong to the same feature.

```mermaid
flowchart TD
    A["Claude · API changes"] --> P["Sign-in migration project"]
    B["Codex · compatibility tests"] --> P
    C["Cursor · migration guide"] --> P
    P --> Q["Threads · read the question and reply"]
    P --> R["Coordinate · compare workstreams and manage loops"]
    P --> S["Branches · check commits and merge evidence"]
```

If Claude and Codex both touch the same sign-in handler, inspect their branches in Nethos. You can ask Codex to focus on the compatibility tests and leave its implementation decision in that thread’s mailbox. Later, a finished agent turn, passing tests and a branch landing on base are separate pieces of evidence. That distinction helps you decide whether the guide is ready to ship.

For a longer handoff, open **Coordinate → Project loops → Workflow preview → Set up workflow manually**. Give it a goal such as “old clients can still sign in,” select the relevant threads and add a review check. **Start preview** lets you see what the workflow observes. The ordinary project and chat views also work on their own.
