---
icon: lucide/square-pen
---

# Adding & editing hosts

The SSH editor lets you choose where a new host lives:

- **Muxus app data only** keeps a self-contained SSH profile in the local database and
  does not change `~/.ssh/config`.
- **OpenSSH config** writes a standard `Host` block that also works with `ssh`, `scp`
  and `rsync` outside Muxus.

New hosts start in OpenSSH config. To start them in Muxus app data instead, change
**Settings → SSH → Save new SSH hosts in**.

Presentation attributes such as folder, colour, icon, highlighting, logging policy and the
[login sequence](#login-sequence) always live in the Muxus database.

Open the editor with **+** at the top of the sidebar → **New host…**, from a host's
**Edit host** menu entry, or by pressing ++enter++ on a search that matched nothing.

<figure markdown="span">
  ![The host editor, General section](../assets/screenshots/host-editor.png#only-light){ .shadow }
  ![The host editor, General section](../assets/screenshots/host-editor-dark.png#only-dark){ .shadow }
  <figcaption>The editor has seven sections, and the footer names the file it writes to.</figcaption>
</figure>

!!! info "What a save rewrites"

    This applies only to hosts stored in OpenSSH config. Saving rewrites **only that block**.
    Comments, ordering, `Match` blocks and every other
    host in the file are left untouched. The write is atomic, and the previous contents are
    kept next to it as `<file>.muxus.bak`.

## General

| Field | Writes |
| --- | --- |
| **Save host in** | Selects Muxus app data or an OpenSSH configuration file for a new SSH host. |
| **Alias** | The `Host` line. Several aliases separated by spaces are accepted; the first one names the session. |
| **HostName** | `HostName`. Empty means the alias is used as the hostname, as in OpenSSH. |
| **Port** | `Port`, omitted when it is 22. |
| **User** | `User`, omitted to use the local username. |
| **Description** | A `#` comment above the block, shown in the sidebar's hover card. |
| **Config file** | Which file the block lands in: the main config, an existing `Include`d file, or a new group file that Muxus creates and includes. |
| **Display name**, **folder**, **colour**, **icon** | Muxus's own database, not the configuration file. The [icon](hosts.md#host-icons) replaces the one for the connection kind. |

## Authentication

Three modes, matching OpenSSH behaviour:

- **Agent & default keys** uses the OpenSSH order: agent first, then `~/.ssh/id_*`. As in
  `ssh`, certificates the agent holds are offered before its plain keys, so a server with a
  low `MaxAuthTries` still gets to see them. Writes nothing, since this is the default.
- **Specific key file** writes `IdentityFile` and `IdentitiesOnly yes`, so login uses only
  the selected files and never waits on the agent. A host that already has `IdentityFile`
  without `IdentitiesOnly yes` keeps its own setting when you save other changes; adding or
  removing a key or certificate writes `IdentitiesOnly yes`. The picker lists the keys
  found in `~/.ssh` with their type and comment, badges the ones **loaded in the agent**,
  and marks the ones that are **passphrase-protected**.
- **Password / interactive** writes `PubkeyAuthentication no`, so public keys are skipped
  and a prompt is issued on connect.

**User certificates** can be added separately as `CertificateFile`, for CA-signed keys.

## Connection route

The route determines how the connection is dialled.

<figure markdown="span">
  ![The jump-chain builder](../assets/screenshots/host-editor-route.png#only-light){ .shadow }
  ![The jump-chain builder](../assets/screenshots/host-editor-route-dark.png#only-dark){ .shadow }
  <figcaption>Direct, through a chain of jump hosts, or through a command that provides the transport.</figcaption>
</figure>

- **Direct** writes nothing.
- **Jump hosts** writes the chain, in order, as `ProxyJump a,b,c`. Each hop is either an
  alias from the configuration or a bare `user@host:port`. Muxus dials the hops in sequence
  and rejects a chain that loops back on itself.
- **Add fallback route** (under the jump chain) lists other jump routes to try, in order.
  Each is one host, or several separated by commas for a chain of its own. Muxus moves on
  to the next route when a jump host cannot be reached, refuses the login, or cannot reach
  the target, and the status line says which route it is trying. A login the target itself
  refuses is not retried, because every route ends at the same target. A tab opened while
  a fallback route is up reuses that connection instead of trying the dead route again.
  `ssh_config` has no way to express fallbacks, so Muxus keeps them in its own data even
  for hosts stored in `ssh_config`; the `ProxyJump` line stays the first route.
- **ProxyCommand** takes a command that provides the transport on stdin/stdout, such as
  `cloudflared access ssh --hostname %h`. The `%h`, `%p` and `%r` tokens are expanded at
  dial time.

[More on how connections are made :octicons-arrow-right-24:](connecting.md)

## Port forwarding

The **Forwarding** section holds the host's [X11 forwarding](x11.md) choice and its port
forwards. Forwards declared here are written into the block as `LocalForward`,
`RemoteForward` or `DynamicForward`, and start with every session to this host.

<figure markdown="span">
  ![Port forwarding with the live tunnel diagram](../assets/screenshots/host-editor-forwards.png#only-light){ .shadow }
  ![Port forwarding with the live tunnel diagram](../assets/screenshots/host-editor-forwards-dark.png#only-dark){ .shadow }
  <figcaption>The diagram redraws as the fields change, showing the direction of the forward.</figcaption>
</figure>

To start a forward on demand instead, without opening a terminal, save it as a
[tunnel](tunnels.md).

## Login sequence

Many devices need a few interactive steps before a session is usable: pressing RETURN on a
banner, `enable` and a second password, `terminal length 0`, or picking a port from a console
server's menu. A **login sequence** types them for you. It runs once each time the session
connects, and again after every reconnect, for SSH, Telnet and serial hosts alike. The
**Login sequence** section of the SSH, Telnet and serial editors holds it.

| Step | What it does |
| --- | --- |
| **Wait for** | Waits until the text appears in the output. With **.\*** turned on, the text is a JavaScript regular expression. The sequence stops when nothing matches before the timeout, 10 seconds unless changed. |
| **Send text** | Types the text, then presses Enter unless the ⏎ toggle is off. Empty text with Enter only presses Enter. |
| **Send secret** | Types a [named secret](settings.md#passwords) from the encrypted password vault, then presses Enter unless the ⏎ toggle is off. The sequence keeps only which secret it types, never the value. |

Both send steps press Enter as the host's [Enter key](terminal.md#keys-and-echo) sends it, a
carriage return unless the host says otherwise.

The arrows on each row reorder the steps. Matching ignores colours and other escape
sequences, treats every line ending as one newline, and finds text that arrives in several
pieces. A wait only looks at output after the previous match, so two waits for the same
prompt wait for it twice. Regular expressions are checked when the host is saved, and they
run against the newest 8,192 characters of output; a pattern that takes too long stops the
sequence instead of slowing Muxus down.

The list at the top decides where the host's sequence comes from:

- **Use the folder's login sequence**, the default, runs the sequence of the nearest
  [folder](hosts.md#shared-login-sequence) that sets one. The section lists those steps and
  names the folder.
- **No login sequence** switches an inherited sequence off for this host.
- **Run these steps** gives the host its own sequence.

While a sequence runs, the tab shows a login icon and the terminal a progress line with
**Cancel**. The tab's menu and the **Cancel login sequence** command stop it too. When a step
times out, the terminal names it, for example
`[login sequence stopped: Step 2 timed out after 10 s waiting for “Password:”]`, and the
session stays open for you to carry on by hand.

A secret is typed by the backend straight into the connection. It never reaches the window,
[session history](session-history.md) or log files; only what the remote side echoes back is
recorded, and a password prompt echoes nothing. **Send text** steps count as typed input, so
they are recorded when the host's logging captures keystrokes. When the vault asks for its
master password before each use, the sequence asks when it reaches a secret step, and
**Stop login sequence** ends it there.

A host with a startup command (`RemoteCommand`) runs the sequence against that command's
output. When a session reconnects into tmux or screen, the reattach waits until the
sequence has finished.

## Session logging & highlighting

Two per-host overrides of the global [settings](settings.md):

- **Session logging** inherits the global policy, or forces retention on or off for this
  host, including whether keystrokes are recorded and whether every session writes a
  [log file](session-history.md#log-files).
- **Highlighting** assigns a reusable profile, such as the built-in Nokia SR OS or SR Linux
  profile, and adds keyword or regex rules for this host's terminals, either in addition to
  or instead of the global rules.

## Advanced

Muxus does not request SFTP unless its initial probe identifies a supported Unix shell. If a
console server disconnects when it sees even that probe, Muxus reconnects once in plain-console
mode and remembers the compatibility choice until the app restarts. No manual setting is required
for the session to connect. A host that has answered the probe since the app started is not
taken for a console server: when the network drops its connection while a session starts, that
session fails like any other lost connection, and the next one gets its shell integration. When
such a host is slow to answer because the network stalled, Muxus waits for the answer for up to
a minute before it opens the shell without integration.

For known-sensitive SSH console servers and network appliances, **Enable console compatibility
mode** skips the initial probe as well, and stops sending `SendEnv`/`SetEnv` values that these
devices have no environment for. This persistent override avoids the first reconnect entirely.
Terminal allocation follows the host's TTY setting either way: Muxus asks for a terminal and
continues without one when the device rejects `pty-req`. The file-browser controls are unavailable
for plain-console sessions.

For an otherwise normal SSH server that only lacks SFTP or cannot use Muxus shell integration,
**Disable SFTP and shell integration only** keeps environment requests and normal terminal
allocation intact. This remains separate from console compatibility so existing disabled-SFTP
hosts keep their previous session behavior.

**Use system OpenSSH** connects with this computer's `ssh` program instead of the built-in SSH
client, for what the built-in client does not support, such as
[Kerberos (GSSAPI)](../reference/ssh-config.md#system-openssh). Prompts and errors appear in the
terminal, exactly as `ssh` prints them.

**Find containers, clusters and VMs** decides for this host whether Muxus lists its
[containers and VMs](environments.md) while a session is connected: **Like Settings**
(the default) follows the global switch in Settings → Sidebar & files, **On** and **Off** override it.

Any other keyword OpenSSH understands is entered here as free-form option/value pairs. The
panel shows the **exact block** that will be written.

<figure markdown="span">
  ![The exact ssh_config block preview](../assets/screenshots/host-editor-preview.png#only-light){ .shadow }
  ![The exact ssh_config block preview](../assets/screenshots/host-editor-preview-dark.png#only-dark){ .shadow }
  <figcaption>Free-form keywords, with a preview of the resulting block.</figcaption>
</figure>

A host saved in Muxus app data has no block. Under **Algorithms**, its Advanced section has one
field each for `KexAlgorithms`, `HostKeyAlgorithms`, `Ciphers` and `MACs`, written as in
`ssh_config`: a leading `+` adds names to the defaults, `^` puts them first, `-` removes them,
and a list without one replaces the defaults. A device that fails with *no matching key
exchange algorithm* and offers only `diffie-hellman-group14-sha1` connects once
**KexAlgorithms** reads `+diffie-hellman-group14-sha1`. **Legacy device algorithms** fills in
what old console servers and network gear usually need, for either kind of host. Names the
built-in SSH client does not support are flagged as you type and skipped when connecting.

## Saving

The footer offers **Save** and **Save & connect**. The second persists the selected storage
type and opens a session immediately.

Duplicating a host keeps its storage type. Deleting an OpenSSH host removes only its block;
deleting a Muxus-only host removes only its database profile.
