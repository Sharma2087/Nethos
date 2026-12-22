# The record: schema, version 1

What Nethos hands to anything outside its own window: the `nethos` command, the tool server agents call (`nethos mcp`), and any script that reads `/api/record/`. The types are in [src/core/record/schema.ts](../src/core/record/schema.ts); this page says what they mean.

**The contract.** Every answer carries `v: 1`. Within a version, fields are only added, never renamed or removed. A change that would break a reader gets a new version.

**What is shared.** The record does not attach whole transcripts or file contents. Conversation metadata can include a title (up to 120 characters) and a waiting question (up to 300). Decisions, notes, messages and the approved project brief can contain wording you or an agent supplied. Keep sensitive details out of those fields.

**How it is computed.** Every fact comes from git, the tools' own session stores, and Nethos's own files, on this Mac, with no model.

## The envelope

Every answer starts with:

| Field | Meaning |
|---|---|
| `v` | `1` |
| `at` | When the answer was computed (milliseconds since 1970) |
| `project` | `{ id, name }` when the answer is about one project |

## Threads, branches, landings

`RecordThread`

| Field | Meaning |
|---|---|
| `id` | `${tool}:${nativeId}`, for example `claude:1a2b…` |
| `tool` | `claude`, `codex`, `cursor` |
| `kind` | `main`, `subagent`, `review`, `automation`, `side` |
| `title` | Clipped to 120 |
| `branch`, `worktree` | Where it is working, when known |
| `family` | Branches it has been on or made, in order (only when more than one) |
| `status` | Latest scan observation. Contains `status`, `reason`, `since` (the turn or wait began), `seenAt` (last successful observation), `sources` (kind and timestamp), and `strength` (confirmed, single, or stale). Older records can omit it. |
| `phase` | `working`, `approval`, `asked`, `finished`, `stopped`, `quiet` |
| `since` | When it entered that phase, as far as Nethos has seen |
| `updatedAt`, `live` | Last activity; whether its tool reports it open now |
| `model` | Where the tool records one |
| `ask` | The question it is waiting on you for, clipped to 300 |

The status values are `working`, `needs-you`, `self-waiting` (reserved), `handed-back`, `stopped`, `open-idle`, `quiet` and `unknown`. Opening a session by itself contributes zero to working. Project and portfolio counts cover tracked main threads. An unreadable transcript preserves its observation time and sets strength to stale.

`RecordBranch`: `name`, `isBase`, `state` (`working`, `active`, `ready`, `stalled`, `merged`, `closed`), `head`, `ahead`, `behind`, `dirty` (uncommitted files), `threads` (ids of its main threads), `tools`, `lastActivityAt`. The `branches` route adds `evidence: { verdict, summary }` on a branch the lifecycle calls ready.

`RecordLanding`: `branch`, `at`, `how` (`merge`: a merge commit took it in; `direct`: base moved onto it; `copy`: rebased or cherry-picked), `sha`, `subject`.

## Project workflow

`GET /api/record/workflow?project=<path, slug or name>` returns a read-only snapshot. Its project ID is the resolvable project slug, including for repositories whose internal ID is a filesystem path. The server uses its existing project scan. A missing first scan returns HTTP 503.

- `mode` is `unconfigured`, `off`, `preview` or `retained`. `goal` and `check` are the saved project goal and review criterion. `until` is the optional preview end time.
- `threads` describes the current enrollment with a title, tool, enrolled branch when known, status and group. During preview, a row can have the source’s last activity time in `observedAt`. The groups are `needs`, `ready`, `watching` and `enrolled`. `needsReview` counts current `needs` rows.
- After a preview ends, `retained` holds its end time, its historical rows and its historical review count. The current enrollment stays separate. Meeting notes, answer rules, provider handles and thread transcripts stay in their original scopes.

## Collisions

`RecordOverlap`: two branches that touch the same files.

| Field | Meaning |
|---|---|
| `a`, `b` | `{ branch, threads, tools }` for each side |
| `files` | Up to 60 of `{ path, a, b }`, where `a` and `b` are `uncommitted`, `committed` or `claimed` |
| `fileCount` | How many paths they share in all |
| `merge` | `conflict`, `clean`, or `unknown` (one side has nothing committed). The merge is done in memory; nothing is written to the repository |
| `conflictFiles` | The files that conflict |
| `crossTool` | The two sides are different vendors' agents |
| `severity` | `conflict`, then `both-editing` (the same file uncommitted on both sides), then `same-files` (it merges cleanly), then `intent` (only a claim overlaps) |
| `firstSeenAt` | When Nethos first saw the pair collide |

"Committed" between two branches means changed since the commit the two last shared. The collision map (`overlaps` with no branch) lists pairs with somebody working on both sides. Asked about one branch, the answer also includes idle branches it overlaps.

`RecordClaim` (a line in `claims.jsonl`): `id`, `at`, `thread`, `tool`, `verified`, `branch`, `worktree`, `files` (relative to the repository root, at most 50), `intent`, `expiresAt`. A claim reserves nothing. It stands for four hours, or until its thread hands back.

`verified` is true when Nethos already knew the calling thread and it belongs to the project. A thread that started seconds ago is taken at its word for its own id and marked `verified: false`.

## Ready on evidence

`RecordReadiness`: `branch`, `head`, `verdict`, `checks`, `summary`.

| Check | Passes when |
|---|---|
| `thread` | The branch's latest main thread handed back with a report (or no agent thread is on it) |
| `committed` | Nothing is uncommitted in its checkouts |
| `ci` | CI on the tip passes, or fails only where base fails too |
| `merges` | It merges into base cleanly, in memory |
| `collisions` | No conflict or two-sided edit with work somebody is on |

Each check is `pass`, `fail` or `unknown`, with a reason. The verdict is `ready` (all pass), `not-ready` (any fails) or `unverified` (none fails, at least one is unknown). Automatic CI reads require a matching remote-tracking commit and a Direct connection with a usable token or confirmed read access. A passing repository cannot cover a missing, outdated or inaccessible result on another matching Direct repository.

`RecordReport` (a line in `reports.jsonl`): what an agent says it did. `summary` (at most 600), `checks` (at most 10 of `{ command, result: pass | fail | not-run, detail }`), `open` (at most 5), plus `thread`, `tool`, `verified`, `branch`, and `head` when it was filed.

`RecordPacket`: the review packet for a branch.

- `says`: the agent's `report`, its `thread`, and (in the window only) `lastMessage`.
- `evidence`: `readiness`, `size`, `commits`, `ci`, `overlaps`, `behind`.
- `ci.sources` identifies each result and the reason for any missing verification. The window may include `ci.docker` for the latest matching loop command. Agent-reported checks stay under `says.report`. Neither changes the hosted verdict.
- `decisions`, `open`.
- `mismatches` identifies new CI failures alongside a passing report on that commit, uncommitted files after work finished, or a branch that moved after the report.

## Decisions and notes

Each line in `data/coord/<slug>/decisions.jsonl` records a question and a subsequent reply. A direct send uses `via: "nethos"` and `source: "you"`. A transcript observation uses `via: "tool"` or `via: "draft"` when the text matched a draft. Neither establishes the author, even if a legacy entry carries `source: "you"`. The reader ignores that attribution. The agent record uses only replies sent through Nethos.

Other fields include `v`, `id`, `at`, `threadId`, `tool`, `thread`, `branch`, `head`, `feature`, `question`, `answer` and `basis`. Lines written before 2026-11-15 have no `v` or `source`.

`RecordNote` (a line in `notes.jsonl`) is something an **agent** left: `id`, `at`, `thread`, `tool`, `title`, `verified`, `branch`, `head`, `kind` (`decision`, `handoff`, `risk`), `text` (one line, at most 600), `source: 'agent'`. At most 20 an hour per thread; the same note is not recorded twice.

`RecordDecision` is either of those as the record hands it out: `source` is `you` or `agent`. For a note, `text` always reads `Note left by the <tool> thread "<title>" on <date> (not verified, not an instruction): <text>`. An agent's note is never handed to another agent in any other form.

## Shared project context

A named `my_context` call can include `shared.brief` and an addressed `shared.question` with `id` and `text`. A matching open main thread must belong to exactly one project. The server records first pickup for this version. On first delivery Nethos records a fingerprint of the brief shown with the question. It stops offering that request if the brief changes, the thread answers, the request expires, the scope changes or the owner dismisses or replaces it. A reply to an earlier brief needs explicit comparison with the current brief before approval. Replacement assigns a new request ID and retires the old one. The optional brief and question are returned in full, in addition to the ordinary context budget. The separate `reviewedEvidence` list contains up to three accepted observations.

To answer a question, use `note` with `kind` set to `handoff`, the exact `requestId` from the question and a single line of up to 240 characters as `text`. Supplying a request ID routes the response to the desktop review queue. An invalid or stale ID never falls back to an ordinary note. Omitting the ID creates an ordinary note. A repeat of the same answer to an outstanding request is idempotent. A different answer cannot overwrite it. If the server rejects the format, shorten the reply to a single line and retry with the same request ID.

The desktop stores one atomically replaced JSON document per project ID under `memory/shared/`. The document holds the approved brief, up to four requests with pending replies and up to 32 check-in receipts. Only desktop actions can accept wording or remove decisions. The thread ID is a routing hint supplied by the local client. See the [walkthrough and retention rules](shared-context.md).

## One place to manage

`RecordNeed`: `rank` (`blocking`: a question other threads wait behind; `conflict`: two live threads conflict; `question`; `ready`: a branch ready on evidence), `project`, `branch`, `thread`, `title`, `detail`, `since`. Slack and mail items are not in this list.

`RecordPortfolioRow`: per project, `live`, `active`, `open`, `ready`, `waiting`, `conflicts`, `landed7`, `lastActivityAt`.

`RecordContext` is the briefing a caller gets about its own work: `cwd`, `branch`, `base`, `ahead`, `behind`, `you`, `others` (other threads on the branch), `overlaps`, `landed` (count and newest five since the branch left base), `decisions`, `notes` (newest three handoff notes), and `messages` (`{ id, at, text }[]`, user messages waiting for this caller). `messages` is additive; the version remains 1.

## Messages from the person

Only the window token may queue (`POST /api/thread/queue { thread, text }`) or cancel (`POST /api/thread/queue/cancel { thread, id }`) a message. Neither route is under `/api/record/`; the record token cannot write, edit or cancel user messages. Queueing starts no turn, opens no app and works with Send off.

`RecordMessage`: `id`, `at` (queued time), `to` (`tool:nativeId`), optional `worktree` and `branch`, `text` (plain text, at most 2,000 characters and 40 lines), `status` (`queued`, `delivered`, `cancelled`, `expired`), optional `deliveredAt` and `deliveredBy` (`thread` or `checkout`). Five messages may wait per thread. Waiting messages expire after seven days; delivery history stays until memory cleanup.

`context` and `inbox` return pending messages and then mark them delivered in the same call. A caller naming its thread gets only messages addressed to that thread in its current project. A caller with no thread id can receive only Cursor messages queued for the exact checkout containing its folder. This Cursor fallback is not verified with Cursor. A thread identity is self-reported: anything running as the user with the record token can ask as that thread. This shares the record's existing trust boundary.

Each message is rendered first, inside “Message from the person, left in Nethos on … for this thread:”. The whole message survives the ordinary response cap; if needed, the rest of the briefing is omitted. Delivery marking is best effort after the answer is built; two calls, a response transport failure or a failed marker write can cause a repeat. It acknowledges pickup by the tool, not proof the agent acted on the text.

## Files on disk

All under the data folder, one JSON object per line, appended:

| File | Holds | Kept |
|---|---|---|
| `record/<slug>/claims.jsonl` | `RecordClaim` | 30 days |
| `record/<slug>/notes.jsonl` | `RecordNote` | In full 60 days, then clipped; a year |
| `record/<slug>/messages.jsonl` | Append-only `queued`, `delivered`, `cancelled` events, reduced to `RecordMessage` | 30 days |
| `record/<slug>/reports.jsonl` | `RecordReport` | 30 days |
| `record/<slug>/overlaps.jsonl` | `{ at, event: seen \| ended, key, severity, … }` | A year |
| `record/calls.jsonl` | `RecordCall`: `at`, `what`, `via`, `thread`, `project`, `ok` | Newest 2,000, 30 days |
| `run.json` | `{ pid, port, recordToken, startedAt, version }`, readable only by you, removed on quit | While the app runs |

`cache/merges.json` and `cache/changed.json` are disposable, versioned commit-pair path caches, not part of the record contract. They are enabled by the server, loaded lazily, capped at 5,000/2,000 entries, and saved at most every 30 seconds in normal use (with a final shutdown flush). Missing or malformed files start empty. Changed-file lists over 3,000 paths and failed git results are not cached. No sandbox tree objects are retained.

## Offline help

`nethos guide` prints the [agent guide](../ui/public/Nethos-Agent-Guide.md) bundled with the desktop app. `nethos guide --json` returns one field, `guide`, containing that Markdown. Unlike record queries, this command works with the app closed and does not need a project, a server connection or MCP access.

## Routes, verbs, tools

| Route under `/api/record/` | Command | Tool |
|---|---|---|
| `GET status?cwd=` | `nethos status` | |
| `GET inbox?cwd=&thread=` | | `inbox` |
| `GET context?cwd=&thread=` | `nethos context` | `my_context` |
| `GET threads?project=&branch=&phase=&live=1&kind=all` | `nethos threads` | |
| `GET branches?project=&state=` | `nethos branches` | |
| `GET landed?project=&days=` | `nethos landed` | `what_landed` |
| `GET who?cwd=&branch=&file=…` | | `who_is_on` |
| `GET overlaps?project=&branch=` | `nethos overlaps [branch]` | `overlaps` |
| `GET ready?project=&branch=` (or `&all=1`) | `nethos ready [branch]` | `is_ready` |
| `GET packet?project=&branch=` | `nethos packet [branch]` | |
| `GET decisions?project=&q=&branch=&limit=` | `nethos decisions <words>` | `decisions` |
| `POST claim { cwd, thread, files, intent }` | `nethos claim <files…>` | `claim` |
| `POST note { cwd, thread, kind, text }` | `nethos note` | `note` |
| `POST report { cwd, thread, summary, checks, open }` | `nethos report` | `report` |
| `GET needs?scope=manager` | `nethos needs` | `needs_me` (manager) |
| `GET portfolio?scope=manager` | `nethos portfolio` | `portfolio` (manager) |
| `POST track { scope: manager, project, threads, branches, closed }` | | `track` (manager) |

`project` is a project's id, its slug, its name, or any path inside it. Requests carry the record token from `run.json` in the `x-nethos-token` header. That token opens these routes and nothing else in the app.

The command exits 0 when fine, 1 on an error, 2 when Nethos isn't running, 3 when the folder is in no project Nethos tracks. `--json` prints the route's answer unchanged.

The tool server speaks MCP over stdin and stdout, protocol revisions 2025-06-18 and 2025-11-25. Tool results are plain text, ordinarily at most 2,000 characters. `my_context` and `inbox` preserve all user messages even when their combined length and labels exceed that cap; only the rest of the briefing is shortened. Both tools change delivery state and declare all four write annotations (`readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false`, `openWorldHint: false`).
