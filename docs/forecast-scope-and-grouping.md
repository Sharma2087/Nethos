# Forecast scope and tracker grouping

Implemented 2026-11-17. Configure sources in **Plan → Trackers** for each local project. Nethos reads work; it does not reorganize the tracker or modify a repository ledger. Grouping controls presentation. Counting level controls which work items contribute scope and completion history. Those are separate choices.

## Common setups

| Organization setup | Configuration | Result |
|---|---|---|
| One Jira project, epics with stories/tasks | Project key; automatic feature types and parent grouping | Each epic is a feature. Stories/tasks/bugs count; epics and subtasks do not add scope. |
| One product across several Jira projects | Comma-separated project keys; group by parent initiative or Jira project | Features from every selected key appear together. Canonical tickets count once. Capacity remains separate by Jira project unless a capacity field is configured. |
| Jira Initiative → Epic → Story → Subtask | Select the feature level by type name/ID; choose standard items or lowest items | Native Cloud parents, Data Center Parent Link above epics, and legacy Epic Link are followed within the bounded traversal. Containers do not inflate totals. |
| Jira project without epics | Keep Work without a feature enabled | Verified unparented standard items appear in Other work for that project. Work belonging to an unselected parent is not silently pulled in. |
| Jira custom portfolios or teams | Group by a Jira field; Advanced mapping for grouping/capacity/estimate field IDs | Stable field values identify memberships. Capacity and estimate scale can remain separate from the display group. |
| Linear shared project across teams | Team keys plus optional project/initiative IDs or names | The issue filter enforces selected teams even inside a shared project. Each team supplies its own completion history. |
| Linear project in several initiatives | Group by initiative | All memberships remain visible; the project and its tickets count once in overall totals. |
| Local design/ledger plus a connected tracker | Docs → Mirror ledger tickets | Automatic joins require the same canonical entity or issue URL. Confirm Jira/Linear/GitHub for unique same-key mirrors, or choose independent sources. No ledger file is rewritten. |

The standard counting level preserves stories/tasks/bugs or top-level Linear issues. Lowest-item mode counts leaves instead. Keep a counting level consistent with the organization’s estimates; changing it changes both remaining scope and historical throughput. Zero is a valid estimate. Missing estimates stay unknown; estimates from different team/project scales do not produce a combined total. Estimates are not converted into hours.

Basic choices are dropdowns. Field IDs, counting policy and per-project estimate mappings sit under **Advanced mapping**. Jira supports one site connection per local project, with multiple project keys. This does not implement multiple independent Jira site credentials in one source, arbitrary third-party hierarchy plugins, or cross-site identity inference. Linear uses one workspace API connection per local project.

## How a date is produced

1. Build one canonical ticket population from the selected features. Retain feature/group references without counting mirrors or repeated memberships again. Remote state takes precedence only for a confirmed alias; an ambiguous ledger collision is visible and withholds dates until configured.
2. Use the same population for remaining work and completion history. Now/Next, a selected-feature what-if, a feature and an area each use their own selected scope. Unrelated teams do not supply capacity.
3. Split unfinished work by capacity identity. Linear uses the actual team. Jira defaults to project, with an optional capacity field when one project contains separate teams. A requested field that is missing or ambiguous cannot establish a reliable pace.
4. Replay up to 28 full recent calendar days, excluding today. Each unfinished capacity group needs at least three valid dated completions across three full observed days. All groups sample the same calendar-day index in each trial, retaining shared quiet/busy days. Each group burns only its own remaining items; the portfolio finishes when all groups finish.
5. Report the 50th and 85th percentile of 2,000 replay outcomes. These mean that share of historical replays finished by then. They are not empirically calibrated probabilities of future delivery. Trials still unfinished at the supported horizon stay unfinished; they never become a fake completion on the last day.

Only currently completed work with a reliable completion timestamp is historical output. Reopened and canceled items do not count. A missing completion date, stale/partial source, ambiguous status, insufficient team history, fully blocked capacity or an unfinished prerequisite outside scope withholds the date and explains why. A completed feature’s former dependency does not block unrelated remaining work. Dependencies inside a group are included in scope, but the replay is not a resource-constrained dependency scheduler.

The result assumes fixed scope and a continuation of the sampled pace. It does not schedule vacations/holidays, future hiring, cross-team staff sharing, an unblock date, changes in item size or new scope. It does not establish a complete historical scope: burn-up scope begins with Nethos’s own recorded snapshots. Jira/Linear credentials can only see permitted work; API success cannot prove that hidden work does not exist. Search indexes may lag recent changes. A source cap, repeated cursor, missing hierarchy coverage or failed refresh is shown as incomplete instead of producing a confident date.

## Standards and verification

The connector behavior was checked against Atlassian’s [work type hierarchy](https://support.atlassian.com/jira-cloud-administration/docs/configure-the-issue-type-hierarchy/) and [REST issue search/pagination](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-search/), plus Linear’s [parent/sub-issue behavior](https://linear.app/docs/parent-and-sub-issues), [team estimate configuration](https://linear.app/docs/issue-property#estimates) and [GraphQL schema](https://raw.githubusercontent.com/linear/linear/master/packages/sdk/src/schema.graphql). These establish vendor structures; the grouping/counting policies above are Nethos’s explicit choices.

Tests use local mock HTTP/GraphQL responses and pure populations: multiple Jira keys, initiatives, custom types/fields, Cloud and legacy relationships, unparented work, pagination/caps, overlapping memberships, team filters, reopened/canceled states, missing dates, zero/mixed estimates, mirror identity, blocked work and external dependencies. They do not access live Jira/Linear, local ledgers, credentials or user threads. No company-specific configuration is claimed verified.
