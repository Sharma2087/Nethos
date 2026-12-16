# Security and privacy

Nethos is a local macOS developer tool. Treat your working profile like a private repository. Review a change with synthetic projects before giving it access to real work. The current source is the maintenance target. Older snapshots may not receive fixes.

## What stays on the Mac

The desktop reads local coding-tool histories and Git checkouts. A normal launch may discover projects automatically. Settings, indexes, decisions, notes, drafts and widget state can contain personal or company data. Fresh installs use `~/Library/Application Support/Nethos/data`. Upgrades can reuse a legacy profile. See [profile locations](ui/public/Nethos-Manual.md#upgrading-from-crossover).

The local server listens on loopback. Keep its launch URL, data directory and `run.json` private. Other programs running as your OS user may have access to your files. Never forward the desktop port, share its token, commit a workspace profile or expose a development server.

## What can leave the Mac or change files

- Installing dependencies downloads code. Review lockfile changes and scripts before installing.
- Requests to a model or a connected tool can send selected prompts, code, branch information and thread excerpts. Check the provider, signed-in account, requested scope and any scheduled reads. Third-party services have their own terms and retention policies.
- Widget chat sends your message, selected definition fields and column names to the chosen provider. Ask includes rows and source notes by default. Both modes can include recent answers containing earlier data. Visual filters do not limit this context. Inspect it above the composer before sending. A rejected proposal can be retried once with validation feedback. Completed messages, cited excerpts, pending views and previous designs are private profile data in `widgets.json`. Clear chat removes local turns. Permanent widget deletion also removes the saved designs. Neither action erases provider records.
- Nethos uses macOS Keychain for supported saved credentials. Environment overrides and coding-tool sign-ins are separate. Remove access at the provider if needed.
- A reply can launch a coding agent. Creating a ticket can write to a tracker. Preparing an integration can create local files and run project code. Review those actions and only run trusted projects and tests. A successful merge check does not prove the combined product is correct.
- Publishing a tested integration requires a separate preview and confirmation. Git sends both branches’ commit history to the selected repository. The signed-in GitHub or GitLab CLI creates a draft which may start CI. Check the host, repository and commits first. Closing a draft keeps its branch. No merge permission is granted.
- Phone monitoring is experimental, separately installed and off by default. It requires a private network and explicit approval. Read the [scope and limits](docs/away-access.md) before enabling it. It has not had an independent security audit.

## Report privately

In the GitHub repository, open **Security → Advisories → Report a vulnerability**. If that button is missing, ask the maintainer to enable private reporting without describing the issue. Keep details out of public issues, pull requests and discussions.

Include the version, macOS release, affected feature and a minimal fictional example. Leave out real transcripts, tokens, URLs containing credentials, QR codes, pairing codes, private project names and unredacted screenshots. If a credential was exposed, revoke or rotate it at the issuer.
