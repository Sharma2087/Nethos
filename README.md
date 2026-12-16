# Nethos

Nethos brings Claude Code, Codex and Cursor sessions together on your Mac so you can see what needs an answer and pick up the right thread.

**Desktop works on its own.** No phone, VPN, cloud account or additional service is required to install Nethos or try the sample workspace.

## Start with one question

**Which thread needs me?** On **Home**, open **Waiting on you**. Select a request to read it in the conversation that raised it. Check the tool and branch before replying. If you are returning to your own work, open the project’s **Overview** and choose a recent session.

**New to Nethos?** Choose **Try sample workspace** in the walkthrough. In the fictional [Harbor release](docs/harbor-walkthrough.md), a Codex question is holding up a rollout while Claude checks older clients. You can trace the blocker and rehearse an answer without connecting an account.

### Go further

| I want to… | Where to start | What to look for |
| --- | --- | --- |
| Coordinate multiple agents | **Coordinate → Review queue** | Open the question other threads depend on. Check the recipient and the original request. |
| [Follow a channel or mailbox](docs/inbox-and-home.md#the-inbox) | **Connected tools → Show for → Set up for Home** | Select a supported connection. Choose a channel or mail rule, then **Preview read → Save source**. Pin a project view from **Inbox**. |
| [Follow the current Jira sprint](docs/jira-epic-tracking.md) | **Plan → Trackers → Add source → Jira** | Choose **Find projects in Codex** or **Use Jira API**. Confirm the scope once. Open **Plan → Sprint** to see what is blocked. |
| [Use Linear or local plans](ui/public/Nethos-Manual.md#advanced-filters-and-other-sources) | **Plan → Trackers → Add source** | Select **Linear → Track in Plan** to follow cycles, or **Docs in the repo** for committed Markdown. Check **Preview scope**. |
| [Watch for questions across agents](docs/loop-runs.md) | **Home → Loops** | Choose threads and a deadline. Monitor, review suggestions or let a checked rule send an exact reply. |
| [Watch two branches while I work](docs/intelligent-integration.md#background-checks) | **Settings → Background checks → Check readiness** | Follow local commits for conflicts or allow a single untested branch from two finished, unchanged commits. No model calls or pushes. |
| Learn the current section | **Info** beside the project tabs, or **Guide → Tutorials** | **Play** follows the steps automatically. **Next** lets you set the pace. **Reference** explains how to interpret the result. |
| [Build an interactive dashboard](docs/sharing-widgets.md) | **Home or Overview → Ask for a widget** | Try **Release blockers** or **Agent workload** with sample data. Preview your own records or open a CSV or JSON file. |
| [Ask about a saved widget](ui/public/Nethos-Manual.md#chat-with-an-expanded-widget) | **Home or Overview → Expand widget → Chat** | Check an answer against cited rows. In **Edit view**, try a searchable directory, compare the preview and apply it. **Versions** lets you go back. |
| Get directions | **Guide → Ask a question → Local handbook** | Ask “Why is my request still queued?” Open the matching illustrated reference. |
| Give a coding assistant the product spec | [Read the agent guide](ui/public/Nethos-Agent-Guide.md) or choose **Guide → Agent guide → Copy agent guide** | The same standalone Markdown works in any chat. It contains no live workspace data. |
| Let an agent see current work | **Connected tools → Advanced connections and agent permissions → Set up an agent** | Check the project and branch returned by `my_context`. This optional connection can record claims, notes and reports. |

Nethos was previously called CrossOver. For a source checkout, ask your agent to read `ui/public/Nethos-Agent-Guide.md` and explain the next step using the actual control names. After building, `./bin/nethos guide` prints the same guide even when the app is closed.

## Run from source

Use a Mac with **Node.js 22.12+** and npm, Git 2.38+ for merge checks, and the system `sqlite3` command. With nvm, use `nvm use` to select the recommended Node 24 release. From the extracted source directory, run

```sh
npm ci
npm run demo
```

The first build needs internet access for npm packages and Electron. Use a supported Node release that meets the minimum version. This is a source release. A local build is for use on your own Mac.

The demo uses a temporary profile with local session readers disabled. On Home, choose **Explore sample workspace**. If it is hidden, choose **Customize** first. After **Exit sample**, try **Guide → Ask a question** or **Guide → Take a walkthrough**. Quit the demo to discard its data.

![Harbor in the opening tour, with a question for the engineer and two other sessions in progress.](docs/field-guide/images/first-look.png)

## Use your own projects

Run `npm run app` to open the regular desktop app. On macOS it builds and reuses a local `Nethos.app`. Quit that build before rebuilding. Developers can use `npm run app:dev` to launch unbundled Electron. It looks for local coding sessions on launch and saves project state on your Mac. You can skip the demo and run this command immediately after `npm ci`.

1. Open an existing repository in the sidebar or choose **Projects → + New** to group folders. Confirm the comparison branch beside the project name.
2. Open **Threads** and select the conversation. Expand its subthreads or use **Parent thread** to trace a decision back to its source.
3. If two branches are ready, inspect the pair in **Health → Branch risks**. Check the intended order against the target in **Plan → Merge order**. Verify the combined behavior and CI before releasing.

Install a supported coding tool to see its local sessions. Model requests, connected trackers, messaging and agent actions have separate setup and may use paid services. Check the selected account and context before sending anything.

## Verify the build

```sh
npm run check      # type checking, isolated tests, production build
npm run package    # optional local Mac app in release/
```

Tests use disposable data and simulated providers. No personal project, tracker account or model key is required. See [Contributing](CONTRIBUTING.md) for prerequisites and release checks.

## Guides

- [Illustrated field guide](ui/public/Nethos-Field-Guide.pdf) and [desktop manual](ui/public/Nethos-Manual.md)
- [Use and share interactive widgets](docs/sharing-widgets.md) · Try a searchable branch directory and import a teammate’s design.
- [Share project decisions across Claude Code and Codex](docs/shared-context.md) and [coordinate threads](docs/thread-queue-and-project-coordination.md)
- [Project memory](docs/project-memory-review.md), [reviewing a decision](docs/workflow-decision-review.md) and [integration checks](docs/intelligent-integration.md)
- [GitLab merge order and CI](docs/merge-and-ci.md), [Jira planning](docs/jira-epic-tracking.md) and [connected tools](docs/tools-hub.md)
- [Privacy and security](SECURITY.md)

### Optional phone monitoring

You can skip **Settings → Away access**. The experimental [read-only monitor](docs/away-access.md) requires a separate Nethos Remote installation, a private network and explicit approval on the Mac. The desktop package does not install the companion or start a phone service.

## License

Created by **Rahul Sharma**.

Copyright (c) 2026 Rahul Sharma and Nethos contributors

Nethos source is available under the [MIT License](LICENSE). [Third-party notices](THIRD_PARTY_NOTICES.md) cover the guide fonts and dependencies.
