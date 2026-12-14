# Away access · optional phone monitor

**Experimental and read-only.** Installation, the usage notice and removal instructions are in the separate Nethos Remote source package. The Mac app works independently. Remote uses its own package, lockfile, test suite and download. No background service starts during a normal desktop launch.

## Pair without Terminal on the Mac preview

With the matching **Nethos Remote.cjs** beside **Nethos.app**, go to **Settings → Away access**. Choose the projects, review the time limit and notice, then choose **Pair phone**. Leave Tailscale connected on both devices. The first session defaults to 15 minutes with names and alerts off. A previous manual Serve command must be stopped separately.

The QR code contains only the private address. Scan the code in your own Mac window.

Use **Sharing status → Stop sharing** to close the connection. The companion stops its foreground Serve process when cancelled, disconnected or expired. This preview checks the Mac’s connection and route. Review network permissions yourself before pairing. Manual setup stays available under **How phone pairing works**.

## Try a fictional handoff

You have three projects. Select Harbor and Spruce for 15 minutes. Leave Northstar unchecked. Keep names off for anonymous labels, or opt in when using fictional data. Allow phone alerts only if you want to test them.

| Open Settings on the desktop | Review the choices before pairing |
|---|---|
| ![Settings on the desktop](../ui/public/handbook/settings.jpg) | ![No projects or consent selected](../ui/public/handbook/away-access.png) |

The example uses manual scans. For ongoing updates set **Settings → Scanning → Rescan every** to an interval and save. The phone can only read observations already available on the Mac.

On the phone, enter the eight digits from the Mac and tap **Check code**. Tap **Create passkey** in the same browser. If interrupted, return to that browser within five minutes of starting pairing and retry the passkey step. Approve on the Mac only when the six confirmation digits match. Read **Needs you** to distinguish a Claude approval from a Codex question. Check **Working** for active work. Go back to the original tool on the Mac to respond. These examples use simulated work and an isolated browser.

| Check the code | Create a passkey | Review requests | Check running work |
|---|---|---|---|
| ![Enter the eight digits](away/pair.png) | ![Continue in the same browser](away/passkey.png) | ![Two agents need input](away/phone.png) | ![Three agents working](away/phone-light.png) |

## Data flow and ownership

```mermaid
flowchart LR
    S[Desktop scan] --> G[Project selection and expiry]
    G -->|Approved status only| C[Optional local companion]
    C -->|Loopback 4381| T[Private Tailscale Serve]
    T <-->|HTTPS 8443| P[Paired browser]
    C -->|Optional generic alert| N[Browser push service]
    N --> P
```

- **Desktop** owns consent in Settings and calculates the allowed projection in `src/server/away.ts`. Its existing window-only API controls the session. The desktop initiates the local socket connection only after explicit consent. No new desktop listener or credential file is created. The companion can announce pairing progress and disconnect. It receives no desktop API credentials.
- **Companion** handles one phone registration, passkey verification and a short-lived browser session. The managed preview uses a dedicated child process and private IPC. Its web service listens on a temporary loopback port. Manual mode uses a temporary, user-private Unix socket and loopback port 4381. The QR identifies the address. Tailscale access, the browser cookie, matching codes, Mac approval and user verification serve different purposes.
- **Phone** uses the limited status API. No incoming phone request is forwarded to the desktop. A refresh reads the most recent projection and alerts can be toggled only within the desktop grant. No login data, reports or responses are cached by the service worker.
- **Trust** requires the endpoints, installed companion and private proxy to be trustworthy. A passkey may sync. Pairing identifies a browser and provides no hardware attestation. A separate process under the same user does not isolate malicious code. Manual Serve commands must be stopped separately.

## Build the optional Mac preview

For an optional combined build, put the matching companion source in `remote/` next to `src/`. Install dependencies in each directory with `npm ci` for desktop and `npm ci --ignore-scripts` for Remote. Then run `npm run package:away` at the repository root. This produces sibling files in `release/phone-preview/Nethos-darwin-<arch>/`. The preview compares the companion bytes with a SHA-256 digest compiled into the app before running them. Only use a trusted build. The ordinary `npm run package` stays desktop-only. The source ZIP retains the manual installation path.
