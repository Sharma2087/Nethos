# Nethos

Nethos brings **Claude Code, Codex and Cursor** threads together by project on your Mac. Open Home to see which decision is holding up a release, check the branch and answer in the original thread.

[Try the sample](#start-on-a-mac) · [Build a project widget](#build-a-project-widget) · [Field guide (PDF)](ui/public/Nethos-Field-Guide.pdf) · [Desktop manual](ui/public/Nethos-Manual.md)

## Which thread needs you?

Codex asks whether older clients should keep the original API error format. Claude is running compatibility tests. Cursor has the migration guide ready. In the [Harbor walkthrough](docs/harbor-walkthrough.md), you can try the reply and follow the issue through the sprint using fictional data.

<img src="docs/field-guide/images/first-look.png" width="560" alt="Harbor shows one question for Codex on feature/api-compat, linked to HARBOR-8. Claude is working and Cursor is ready for review.">

## Start on a Mac

Build from source on **macOS 13 or later**. Install [Node.js 24](https://nodejs.org/en/download) with npm. The minimum Node.js version is 22.12. You’ll also need Git 2.38 or later for merge checks and the system `sqlite3` command.

1. Choose **Code → Download ZIP** on [GitHub](https://github.com/Sharma2087/Nethos) and extract it. In Terminal, type `cd ` with a trailing space, drag the extracted folder into the window and press Return.
2. Run `npm ci` in the folder containing `package.json`. The install and first build need internet access.
3. Choose how to start.

| Run | What opens |
| --- | --- |
| `npm run demo` | A temporary profile with session readers and automatic tool discovery off. Choose **Try a sample reply → Queue sample answer → Simulate check-in**. No real message is sent. |
| `npm start` | Your regular profile. Nethos finds local sessions, Git checkouts and connections available through your installed tools. |

Use **⌘Q** to quit the demo and discard its profile. Run `npm start` for your own work. You can replay the tour from **Guide → Take a walkthrough**.

After the first build, you can open **Nethos.app** from `release/desktop/Nethos-darwin-arm64/` on Apple silicon or `release/desktop/Nethos-darwin-x64/` on Intel. Drag that app to the Dock for a shortcut.

## Pick up your own work

- **Answer a request.** On [Home](docs/inbox-and-home.md#home), open **Waiting on you**. If two questions look alike, check the project and branch. **Thread reported** identifies the branch recorded in the conversation. **Checkout** shows what was checked out at the last scan. If you need more time, choose **Set aside** and restore it later in **Threads**.
- **Catch up.** Open **Daily summary → Since your visit** after 30 minutes away. Start with pending decisions, then unresolved failures and blockers. Follow a report to its thread or verify a check in **Health**. Use **Recent sessions** to resume other work.
- **Follow a thread.** Choose **Loop** in a tracked thread or [Home → Loops](docs/loop-runs.md) for several threads. **Monitor** records questions. **Collect answers** prepares drafts. **Auto-answer** can send replies under the rules you review. Leave Nethos open and the Mac awake for a running loop.

## Build a project widget

In **Project → Overview → Ask for a widget**, describe a check you repeat. For a project with a GitLab repository, try this.

> Compare my merge requests from the last seven days with the previous seven days.

Check the repository and **My GitLab account**, then choose **Preview comparison**. Select **Show on → Plan** to keep the comparison beside your work. Refreshing the saved chart moves both windows forward.

For another MCP server or plugin, describe the source, measure and interaction you want. The designer can use the project’s available read tools in Codex and Claude Code. Review the proposed source and any missing filters before previewing. If a connection is missing, connect it in the host and choose **Check again**. Use **Refresh tools** when the host’s tool list changes.

To try a local example without a model, open **Browse templates → Branch directory** in a Git project. [See how to build and verify an interactive view](docs/sharing-widgets.md).

## Data and permissions

The desktop profile stays on your Mac. Discovery can contact providers. Model requests and connected reads can send selected data off the device and may incur charges. A reply can resume an agent with its existing permissions. [Review data handling and permissions](SECURITY.md) before connecting work accounts.

Allow access only to the project folders you need. Notifications are optional. Check the requesting account before approving Keychain or service access. Tracker writes, automatic replies and optional Docker tests have separate controls.

## Find a guide

| Task | Start here |
| --- | --- |
| Follow one decision from question to release | [Harbor walkthrough](docs/harbor-walkthrough.md) · [Illustrated field guide](ui/public/Nethos-Field-Guide.pdf) |
| Understand a screen | Select **ⓘ** beside the tabs, expand **How it works**, or search the [desktop manual](ui/public/Nethos-Manual.md). |
| Share a decision across agents | [Shared context](docs/shared-context.md) · [Thread coordination](docs/thread-queue-and-project-coordination.md) · [Project memory](docs/project-memory-review.md) |
| Bring issues, mail or messages into a project | [Connected tools](docs/tools-hub.md) · [Jira planning](docs/jira-epic-tracking.md) · [Inbox](docs/inbox-and-home.md#the-inbox) |
| Check a release | [Merge order and CI](docs/merge-and-ci.md) · [Test two branches together](docs/intelligent-integration.md#walkthrough) · [Review a decision](docs/workflow-decision-review.md) |
| Give a coding assistant the product guide | [Agent guide](ui/public/Nethos-Agent-Guide.md) · **Guide → Agent guide → Copy agent guide** or `./bin/nethos guide` after building |
| Monitor from a phone | [Optional read-only monitor](docs/away-access.md) requires the separate Nethos Remote installation, a private network and Mac approval. |

## Troubleshooting

<details>
<summary>Missing project, folder or connection</summary>

- Press **⌘K** to browse quiet projects. Check **Settings → Scanning → Sources** and **Look back**.
- For a blocked folder, expand **Review folder access**. Choose **Open Files and Folders settings** or **Choose project folder…**, then **Check access again**. A blocked folder can hide existing threads. [Mac folder access](https://support.apple.com/guide/mac-help/control-access-to-files-and-folders-on-mac-mchld5a35146/mac)
- For a missing service, check the project under **Connected tools → Show for**. Sign in through the host, then choose **Check again**. [Host troubleshooting](docs/tools-hub.md#when-a-host-works-elsewhere-but-not-here)

</details>

<details>
<summary>Build, update or launch problems</summary>

- Check `node -v`, `npm -v`, `git --version` and `sqlite3 --version`. With nvm, run `nvm install` in the source folder. Install Apple’s [Command Line Tools](https://developer.apple.com/xcode/resources/) if Git is missing.
- Quit the running app with **⌘Q**. In the updated source, run `npm ci` if dependencies changed, then `npm start`. This rebuilds when needed. The development command `npm run app:dev` opens Electron under its own name.
- Local builds use ad hoc signing and lack Apple notarization. Keep system protections enabled and follow [Apple’s guidance](https://support.apple.com/en-us/102445) or your organization’s policy.

</details>

## Verify the build

```sh
npm run check              # Type checking, isolated tests, build and guide links
npm run check:walkthrough  # Desktop tour and keyboard checks in a disposable profile
npm run package            # Rebuild the Mac app under release/desktop/
```

Tests use disposable data and simulated providers. See [Contributing](CONTRIBUTING.md) for source archive checks. Earlier versions of Nethos used the name CrossOver.

## License

Created by **Rahul Sharma**.

Copyright (c) 2026 Rahul Sharma and Nethos contributors

Nethos source is available under the [MIT License](LICENSE). [Third-party notices](THIRD_PARTY_NOTICES.md) cover the guide fonts and dependencies.
