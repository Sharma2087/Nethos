# Nethos

## See which coding agent needs your answer

Nethos brings Claude Code, Codex and Cursor threads together by project on your Mac. When Codex asks whether an API change should support older clients, open the question, check the branch and linked issue, and answer in the original thread.

Going offline for the night? Leave Nethos open to collect drafts or let a loop answer routine questions within limits you set. In the morning, see which replies arrived and which decisions still need you.

## Start on a Mac

This GitHub repository distributes **source code**. The commands below build **Nethos.app** on your Mac. The desktop and sample workspace need no Nethos account, phone or agent plugin.

1. Use **macOS 13 or later** with [Node.js 24](https://nodejs.org/en/download) and npm. The minimum Node version is 22.12. You also need Git 2.38 or later for merge checks and the system `sqlite3` command.
2. On [GitHub](https://github.com/Sharma2087/Nethos), choose **Code → Download ZIP** and unzip it. In Terminal, type `cd ` with a trailing space, drag the extracted folder into the window and press Return. Check that the folder contains `package.json`.
3. Run `npm ci` to install the locked dependencies. The install and first build need internet access. Choose **one** launch command below.

| To start with | Run | What opens |
| --- | --- | --- |
| A fictional release | `npm run demo` | A disposable profile with local session readers and automatic tool discovery disabled. Choose **Try a sample reply**. |
| Your own work | `npm start` | Your regular profile. Nethos looks for local sessions, Git checkouts and services available through your installed coding tools. |

Use **⌘Q** to quit the demo and discard the temporary profile. Run `npm start` from the same folder for your own work. Opening the sample inside the regular app still leaves your regular profile running.

**Next time**, open `Nethos.app` in Finder under `release/desktop/Nethos-darwin-arm64/` on Apple silicon or `release/desktop/Nethos-darwin-x64/` on Intel. You can keep the app in the Dock. The Terminal command also reuses the app when the build is unchanged.

## Try one decision in the sample project

Choose **Try a sample reply** to answer a Codex question about API compatibility. Edit the draft, choose **Queue sample answer**, then **Simulate check-in**. No real message is sent. Choose **Back to tour** to [follow the same decision through an overnight run and a Jira sprint](docs/harbor-walkthrough.md).

Use **Skip tour** to go straight to your work. Replay it with **Guide → Take a walkthrough**.

![Harbor in the Nethos tour, showing where a release needs an engineer’s answer.](docs/field-guide/images/first-look.png)

## Pick up your own work

- **Answer a question.** Home opens **Waiting on you** when there are requests. Otherwise, start with **Recent sessions** when available. Check the conversation, project and branch before replying. In **Threads → Needs you**, open **Context** for dependencies or **More actions → Review next** to prioritize a question.
- **Try an overnight loop.** In [Home → Loops](docs/loop-runs.md), choose threads and a deadline. **Monitor** records questions locally. **Collect answers** prepares drafts. **Auto-answer** can send a reply you wrote or, if you opt in, choose a routine next step your goal supports. Open **Activity → Needs you** for unresolved decisions. Open a confirmed reply to check the agent’s next turn.
- **Check the sprint.** In [Plan → Trackers](docs/jira-epic-tracking.md), preview the Jira scope and confirm it once. With write access enabled, choose **… → Jira updates** in a feature thread. Preview the issue and comment before opting into milestone updates.

## Data and permissions

The desktop stores its profile on your Mac and serves the interface on local loopback. Regular launch can ask installed Claude Code and Codex tools which services are available. Those tools may contact their providers. Model requests, scheduled reads and connected services can send selected data off the device and may incur charges. [Read the privacy and security details](SECURITY.md) before connecting work accounts.

| If prompted for | When to allow it |
| --- | --- |
| Files and Folders | Allow only the folders containing projects you want to inspect. Start without Full Disk Access or administrator rights. |
| Notifications | Optional for desktop alerts. |
| Keychain or service sign-in | Check which account and service requested access. The sample requires neither. |
| Replies, tests or tracker updates | Enable only what you intend to run. A reply can resume an agent with its existing permissions. Docker is optional for isolated loop tests. |

## Troubleshooting

- **Command missing.** Check `node -v`, `npm -v`, `git --version` and `sqlite3 --version`. If you use nvm, run `nvm install` in the source folder to select the project’s Node 24 release. Use Apple’s [Command Line Tools](https://developer.apple.com/xcode/resources/) if Git is missing.
- **Empty workspace.** Check that you ran `npm start` and that a supported tool has local sessions. Check **Settings → Scanning → Sources** and **Look back**. Choose **Projects → + New** to group folders.
- **Electron in the menu bar or Dock.** The developer command `npm run app:dev` uses Electron’s own Mac app. Quit the app with **⌘Q** before running `npm start`. Closing the window alone can leave the previous app running. For a Dock shortcut, keep the **Nethos.app** that opens from `release/desktop/`.
- **Changes missing after an update.** Quit the app. If the dependencies changed, run `npm ci`. Then run `npm start` or `npm run app` to rebuild from the updated source.
- **macOS blocks the app.** This build uses a local ad hoc signature. It has no Developer ID signature or Apple notarization. Check the source and follow [Apple’s guidance](https://support.apple.com/en-us/102445) or your organization’s policy. Keep system protections enabled.

## Explore more

<details>
<summary>Coordination, connected tools, dashboards and help</summary>

| I want to… | Where to start | What to look for |
| --- | --- | --- |
| Coordinate multiple agents | **Coordinate → Project loops** | Check a running loop or choose **New loop**. Select branches and verify the current threads before starting. |
| [Follow a channel or mailbox](docs/inbox-and-home.md#the-inbox) | **Connected tools → Show for → Set up for Home** | Select a supported connection. Choose a channel or mail rule, then **Preview read → Save source**. Pin a project view from **Inbox**. |
| [Reuse GitLab or GitHub](docs/merge-and-ci.md#how-nethos-talks-to-gitlab-and-github) | **Connected tools → Repositories** | Choose a read source once. Check CI in **Health**, track issues in **Plan** or find GitLab MRs in **Merge order**. |
| [Follow the current Jira sprint](docs/jira-epic-tracking.md) | **Plan → Trackers → Add source → Jira** | Choose **Find projects in Codex** or **Use Jira API**. Confirm the scope once. Open **Plan → Sprint** to see what is blocked. |
| [Use Linear or local plans](ui/public/Nethos-Manual.md#advanced-filters-and-other-sources) | **Plan → Trackers → Add source** | Select **Linear → Track in Plan** to follow cycles, or **Docs in the repo** for committed Markdown. Check **Preview scope**. |
| [Watch for questions across agents](docs/loop-runs.md) | **Home → Loops** | Read the questions in order, see what each agent received and save a useful answer for a future loop. |
| [Test two branches together](docs/intelligent-integration.md#walkthrough) | **Plan → Merge order → Watch or test two branches** | Check both commits. Watch for changes or choose separate tests for each branch and the combined result. |
| Understand a view | **ⓘ** beside the tabs | See a worked example and the next action. Expand **How it works** for steps or open **Guide → Tutorials** to practice. |
| [Build a dashboard or a small HTML app](docs/sharing-widgets.md) | **Home or Overview → Ask for a widget** | Try **Agent workload → Waiting** with sample data. In a project, choose **Browse templates → Branch directory** to search local branches without a model call. The **ⓘ** shows a sample result. |
| [Ask about a saved widget](ui/public/Nethos-Manual.md#chat-with-an-expanded-widget) | **Home or Overview → Expand widget → Chat** | Check an answer against cited rows. In **Edit view**, try a searchable directory, compare the preview and apply it. **Versions** lets you go back. |
| Get directions | **Guide → Ask a question → Local handbook** | Ask “Why is my request still queued?” Open the matching illustrated reference. |
| Give a coding assistant the product spec | [Read the agent guide](ui/public/Nethos-Agent-Guide.md) or choose **Guide → Agent guide → Copy agent guide** | The same standalone Markdown works in any chat. It contains no live workspace data. |
| Let an agent see current work | **Connected tools → Advanced connections and agent permissions → Set up an agent** | Check the project and branch returned by `my_context`. This optional connection can record claims, notes and reports. |

</details>

Nethos was previously called CrossOver. After building, `./bin/nethos guide` prints the [agent guide](ui/public/Nethos-Agent-Guide.md) even when the app is closed.

## Verify the build

```sh
npm run check              # type checking, isolated tests, production build
npm run check:walkthrough  # tour, sample and tutorials in a disposable profile
npm run package            # optional local Mac app in release/
```

Tests use disposable data and simulated providers. No personal project, tracker account or model key is required. See [Contributing](CONTRIBUTING.md) for release checks.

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
