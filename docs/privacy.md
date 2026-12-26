---
icon: lucide/lock
---

# Privacy policy

*Last updated: December 15, 2026*

Muxus is a free, open-source SSH, Telnet, serial and remote-desktop client that runs
entirely on your computer. It has no accounts, no analytics and no telemetry, and the
developer receives no data from it.

## What Muxus stores

Muxus keeps the following data on your computer.

- **Connection settings**: hosts, folders, workspaces, tunnels and preferences in a local
  database. OpenSSH hosts stay in your own `~/.ssh/config`.
- **Trusted keys and certificates**: host keys you accept are added to
  `~/.ssh/known_hosts`; trusted RDP certificates and VNC server keys are pinned in the
  local database.
- **Saved passwords**, only if you create a password vault and choose **Remember this
  password**. They are encrypted, and the vault key is protected by your master password
  and the operating system's credential store (Windows Credential Manager, macOS Keychain
  or the Linux Secret Service).
- **Session history and logs**, only if you turn them on. They are kept in a folder you
  can choose and remove at any time. Separately, [workspace restore](guide/workspaces.md#what-restore-does)
  saves recent terminal output by default. Turn off **Restore terminal history** under
  **Settings → History & logging** to disable this.
- **Web page data** includes cookies and site storage for each saved
  [web page](guide/web-pages.md). Tabs of the same page share that data. Opening a
  page through an SSH gateway in an external browser uses a separate browser profile
  for that page in the Muxus data folder.
- **Local working copies** are created when you [open a remote file in another
  program](guide/files.md#opening-files-with-local-programs). Muxus removes copies
  untouched for a day the next time it starts or opens another copy.

Muxus reads the SSH configuration and key files you point it at in order to connect. It
does not upload them anywhere. See [where your data lives](install/index.md#where-your-data-lives).
Deleting the Muxus data folder leaves your SSH files, downloads, temporary working
copies and any logs you saved elsewhere in place.

## Network connections

Muxus connects to the hosts, devices, tunnels and sites you choose. Connections can
go directly to the destination or through gateways you configure. A web page can
load content from other sites and send them requests, as in a browser. If you enable
[Try a direct connection first](guide/web-pages.md#trying-a-direct-connection-first),
Muxus checks the address from your computer before trying the SSH gateways.

Windows installers from GitHub, macOS builds and Linux AppImages check GitHub for
updates at startup and every four hours. Linux `.deb` and `.rpm` installs, development builds
and the browser version read `https://muxus.app/latest.json` once at startup.
The documentation site runs on Cloudflare. The service handling a request sees
your IP address. GitHub handles requests under its
[privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).
Muxus downloads an update only when you choose to. Turning off
**Notify me when a new version is available** under **Settings → About** stops
the background update checks.

Checking Nokia SR OS and SR Linux configs in the editor downloads the srpls language
server and YANG models from GitHub only after you choose **Set up checking** or a model
download in the editor. From then on, while such a file is open, Muxus also reads the list
of Nokia's published releases from GitHub, at most twice a day, to offer the models a file
needs. When an update of Muxus comes with a newer srpls, it is downloaded in place of the
one you set up the next time such a file opens. No file content leaves your computer.

The Microsoft Store version asks the Microsoft Store whether an update is available, and
the Store downloads and installs it when you choose **Update now**. This is handled by
Windows under [Microsoft's privacy statement](https://privacy.microsoft.com/privacystatement).

## What Muxus does not do

- It does not collect usage data, crash reports or personal information.
- It does not show ads or include third-party tracking code.
- It does not sell or share data, because it has none to share.
- It does not send passwords, keys or session content anywhere except to the system you
  are connecting to.

The [security model](reference/security.md) describes how stored data is protected in
detail.

## Children

Muxus is a developer tool and does not knowingly collect information from anyone,
including children.

## Changes and contact

Changes to this policy are published on this page with a new date. Questions can be
asked through [GitHub issues](https://github.com/FloSch62/muxus/issues); security
issues can be reported privately through the
[repository's security advisories](https://github.com/FloSch62/muxus/security/advisories).
