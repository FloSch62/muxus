---
description: "Common questions about Muxus: how it uses ~/.ssh/config, whether command-line ssh keeps working, where data lives and more."
icon: lucide/circle-help
---

# FAQ

## Hosts and logins

### Do I need to import my hosts?

No. Muxus reads named hosts from `~/.ssh/config` and files included from it.
Click a name in [Sessions](../guide/hosts.md) to connect.

### Does Muxus change my `~/.ssh/config`?

Opening a session leaves it alone. Adding or editing an **OpenSSH config**
host updates the relevant block and creates a `.muxus.bak` backup.
To keep new hosts separate, choose [Muxus app data only](../guide/adding-hosts.md).

### Will `ssh` on the command line still work?

Yes. OpenSSH hosts are available to `ssh`, `scp` and `rsync`.
Those tools can't see Muxus-only profiles.

### Why do some options in my config seem to be ignored?

`Match` blocks are skipped, because their conditions depend on runtime state Muxus does not
reproduce. Everything in `Host` blocks is resolved, and unmodelled keywords are preserved
verbatim. See [ssh_config support](../reference/ssh-config.md).

### Does it support 2FA / keyboard-interactive?

Yes, as a dialog labelled with the hop that issued the prompt. Agent, certificates, keys
with passphrases, keyboard-interactive and passwords follow the OpenSSH order.

## Storage and privacy

### Can I use it as a web terminal on a server?

Muxus is a single-user desktop tool. The [browser demo](../index.md#demo)
uses simulated hosts. To use real hosts in a browser, [run Muxus locally](../install/from-source.md).
Keep the server on loopback and avoid exposing it through a reverse proxy.

### Where is my data?

See the [desktop database paths](../install/index.md#where-your-data-lives)
or [data locations for source builds](../reference/cli.md#data-locations).
OpenSSH hosts stay in `~/.ssh/config`.

### Are my passwords stored anywhere?

Only if you select **Remember this password**. Muxus encrypts saved passwords
in the [local vault](../reference/security.md#password-vault).
Viewing or editing them requires the master password.
Private-key passphrases and one-time codes stay temporary.

### Why is session logging off by default?

A host can echo commands or sensitive output into a recording.
Enable [logging](../guide/session-history.md) globally or per host, and
pause it before displaying secrets. For recent scrollback, check
[Restore terminal history](../guide/settings.md#history-logging) separately.

## Working in Muxus

### Images do not render. What is wrong?

Check that the remote tool is emitting a supported protocol: kitty graphics, sixel or
iTerm2. Tools usually detect support from `TERM` and terminal queries; Muxus advertises
`xterm-256color` and answers the cell-size queries `icat` uses. A single transmission over
64 MiB is rejected. See [images in the terminal](../guide/graphics.md).

### Why is ++ctrl+w++ not "close tab"?

++ctrl+w++ deletes a word in the shell, and Muxus does not take keys the shell needs.
Closing is ++ctrl+shift+w++ (++cmd+w++ on macOS), and tabs use ++alt+1++ … ++alt+9++
(++cmd+1++ … ++cmd+9++ on macOS). Any binding can be changed in the
[shortcut sheet](../reference/keyboard-shortcuts.md).

Inside a [web page](../guide/web-pages.md#keys-inside-a-page), ++ctrl+w++
(++cmd+w++ on macOS) closes the page tab.

### Can I keep a command running after I close the window?

Start it in a [Rex](../guide/rex.md) or [tmux](../guide/tmux.md) session.
Choose **Detach** when closing the tab, then reopen the session from **Sessions**.
An ordinary [workspace](../guide/workspaces.md#what-restore-does) restores the
layout and opens fresh shells for regular terminal tabs.

### Does splitting a pane log in twice?

Usually one SSH login covers both panes. If the server refuses another
channel, Muxus opens a [separate connection](../guide/connecting.md#one-connection-per-host).

### Can I keep a tunnel open without a terminal?

Yes. A [saved tunnel](../guide/tunnels.md) keeps the connection open
after you close every terminal.

## Platforms

### Does it work on Windows?

Yes. Use the [Windows installer or Microsoft Store](../install/index.md).
For serial devices, choose a port such as `COM3`.

### On macOS, `ssh` in a local shell says "No route to host", but works in another terminal

macOS 15 and later attribute connections from a local shell to the app hosting it. Allow
Muxus under **System Settings → Privacy & Security → Local Network**. If it is already on,
switch it off and on again, then restart the Mac: macOS may keep blocking until it reboots,
especially after Muxus updates. This can also affect Tailscale and other VPN addresses.

### Is there a Wayland/HiDPI/scaling issue?

Interface scale is a setting (**Settings → Appearance**), separate from terminal font zoom,
so the UI and the text are sized independently.
