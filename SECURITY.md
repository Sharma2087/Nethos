# Security and privacy

Nethos is a local macOS developer tool. Treat your working profile like a private repository. Review a change with synthetic projects before giving it access to real work. The current source is the maintenance target. Older snapshots may not receive fixes.

## Choose a first launch

- **Try the sample** with `npm run demo`. It starts a temporary profile with session readers and startup service discovery disabled. Stay in the fictional workspace. This profile does not sandbox the entire Mac. Quit with **⌘Q** to discard it.
- **Use your projects** with `npm start`. The regular profile reads supported local histories and checks which services the installed Claude Code and Codex tools report. These tools can contact their providers during discovery. The discovery request lists services without asking for message or issue contents. Opening the sample in this profile leaves normal scans and configured background work active.
- **Choose permissions** for the features you use. Review **Settings → Scanning → Sources**, then check **Connected tools** and the scope of any scheduled reads. Grant folder access only for the projects you intend to read. Desktop alerts are optional. Keep macOS protections enabled and check [Apple’s guidance](https://support.apple.com/en-us/102445) if the locally signed build is blocked.

## What stays on the Mac

The desktop reads local coding-tool histories and Git checkouts. A normal launch may discover projects automatically. Settings, indexes, decisions, notes, drafts and widget state can contain personal or company data. Fresh installs use `~/Library/Application Support/Nethos/data`. Upgrades can reuse a legacy profile. See [profile locations](ui/public/Nethos-Manual.md#upgrading-from-crossover).

The local server listens on loopback. Keep its launch URL, data directory and `run.json` private. Other programs running as your OS user may have access to your files. Never forward the desktop port, share its token, commit a workspace profile or expose a development server.

Thread loops keep local history including goals, recipients, rules, questions, answers, review evidence and test details. Saving a reusable rule for a project requires your confirmation. Keep sensitive data out of goals, rules and commands. Optional status sharing makes short updates available through Nethos MCP to enrolled threads in the same project and run. The temporary board expires independently of history. Connected agents may retain the updates they read.

## What can leave the Mac or change files

- Installing dependencies downloads code. Review lockfile changes and scripts before installing.
- Requests to a model or a connected tool can send selected prompts, code, branch information and thread excerpts. Check the provider, signed-in account, requested scope and any scheduled reads. Third-party services have their own terms and retention policies.
- **Monitor** in a thread loop makes no reviewer calls. **Collect answers** and **Auto-answer** can send the goal, current exchange, branch, available commit, answer options and the selected rules to your reviewer. Collect answers leaves every reply to you.
- **Auto-answer** can resume an agent with its existing permissions. The reviewer can misinterpret intent even at high confidence. A matching rule supplies the reply you reviewed. Enabling **Allow replies based on the goal** separately permits model-written answers after a second review. Limit the scope to trusted threads and routine, reversible work. Pausing stops new requests but cannot recall an accepted or queued reply.
- Use trusted local images and commands for optional Docker tests. They receive a read-only copy of the committed files, including any sensitive files in Git.
- Jira milestone updates require separate opt-in for the linked issue. Review the proposed comment. When stopping tracking, check the separate completion option before changing the Jira status.
- Widget chat sends your message, selected definition fields and column names to the chosen provider. Ask includes rows and source notes by default. Both modes can include recent answers containing earlier data. Visual filters do not limit this context. Inspect it above the composer before sending. A rejected proposal can be retried once with validation feedback. Completed messages, cited excerpts, pending views and previous designs are private profile data in `widgets.json`. Clear chat removes local turns. Permanent widget deletion also removes the saved designs. Neither action erases provider records.
- When you describe a project widget, the designer can receive the request, tool and server names, and input and output field information. Keep private values out of the request. Tool discovery can contact Codex and Claude Code. **Preview widget** and manual refresh use the selected reads. Claude Code can process results in a model turn. Nethos keeps the reviewed filters, source identity, layout and calculated results locally. Group labels and filters can contain sensitive information. Check them before sharing a screenshot.
- Nethos uses macOS Keychain for supported saved credentials. Environment overrides and coding-tool sign-ins are separate. Remove access at the provider if needed.
- A reply can launch a coding agent. Creating a ticket can write to a tracker. Preparing an integration can create local files and run project code. Review those actions and only run trusted projects and tests. A successful merge check does not prove the combined product is correct.
- Publishing a tested integration requires a separate preview and confirmation. Git sends both branches’ commit history to the selected repository. The signed-in GitHub or GitLab CLI creates a draft which may start CI. Check the host, repository and commits first. Closing a draft keeps its branch. No merge permission is granted.
- Phone monitoring is experimental, separately installed and off by default. It requires a private network and explicit approval. Read the [scope and limits](docs/away-access.md) before enabling it. It has not had an independent security audit.

## Report privately

In the GitHub repository, open **Security → Advisories → Report a vulnerability**. If that button is missing, ask the maintainer to enable private reporting without describing the issue. Keep details out of public issues, pull requests and discussions.

Include the version, macOS release, affected feature and a minimal fictional example. Leave out real transcripts, tokens, URLs containing credentials, QR codes, pairing codes, private project names and unredacted screenshots. If a credential was exposed, revoke or rotate it at the issuer.
