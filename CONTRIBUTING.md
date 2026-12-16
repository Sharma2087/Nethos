# Contributing to Nethos

Use macOS, Git 2.38 or newer, sqlite3 and Node.js 22.12 or newer with npm. Start in a fresh checkout. Review package scripts and the lockfile before installing.

```sh
npm ci
npm run check
npm run demo
```

After building, run `npm run check:walkthrough` on macOS to exercise onboarding, the Harbor sample, keyboard navigation, dark and light layouts, and all tutorial pages in a disposable Electron profile.

The demo uses temporary storage and disables local agent sources. Stay in the fictional walkthrough. It is a local test profile, not an OS sandbox. Quit to discard it. The desktop can run without the optional phone monitor or any connected account.

## Before your first public commit

Git records your author name and email in each commit. To keep your inbox address private, copy your complete GitHub noreply address from [GitHub email settings](https://github.com/settings/emails). In this checkout, run `git config --local user.email "YOUR_GITHUB_NOREPLY_ADDRESS"` with that address in place of the example. Check both `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT` locally before committing. Changing the setting only affects future commits.

## Make a change

- For new project source files, follow the existing copyright header and `SPDX-License-Identifier: MIT` convention. Preserve original attribution and license terms for third-party material.
- Keep synthetic fixtures in `test/fixtures`. Never copy real coding sessions, database rows, local paths, account identifiers, tokens or private project screenshots. For a security concern, follow [private reporting](SECURITY.md).
- Add a focused test for the behavior and a failure case. Run `npm test` from the repository root. Tests build the current test file list, use a temporary home directory and simulate the Keychain command. Some tests start local servers or use disposable Git repositories.
- Run `npm run typecheck` and `npm run build`. For interface changes check both themes, keyboard navigation and a small window. Update the [manual](ui/public/Nethos-Manual.md) and [guide](docs/field-guide/DESIGN.md) when the workflow changes.
- Include files in [the desktop source list](scripts/public-files.txt) only after reviewing them for privacy, licensing and relevance. Summarize what changed, how it was verified and any remaining limitations. Contributions to the original project are under the [MIT license](LICENSE).

## What the desktop checks cover

Pull requests and pushes to `main` run `npm run check` on macOS with Node 22 and 24. The guide check resolves local links in both the published source list and the built UI. For a new manual page, list the page and its referenced public images in `scripts/public-files.txt`. The build follows the public manual’s links and keeps source file references as plain paths in the app.

Both jobs check the source archive. The Node 24 job also verifies the local Mac bundle and its offline agent guide. The workflow has read-only repository access and no publishing step.

## Prepare a local source archive

Run `npm run package:source`. The script accepts only explicitly listed files, checks internal links and locked package metadata, then writes a desktop ZIP and SHA-256 file in `release/source`. It does not upload anything. No Git history, dependency directory, build output, active profile or separate Remote package belongs in this ZIP.

Inspect the file list and rendered guides. Extract into a new folder, verify the checksum with `shasum -a 256 -c nethos-0.1.0.zip.sha256` beside the ZIP, then run `npm ci` and `npm run check` inside the extracted folder. For a local Mac build, `npm run package` uses an ad hoc signature. Public binary distribution requires its own review of notices, signing and notarization. Do not distribute a development build as a verified download.
