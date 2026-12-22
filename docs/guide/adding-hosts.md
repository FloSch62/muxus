---
icon: lucide/square-pen
---

# Adding & editing hosts

1. In the sidebar, choose **+ → New host… → SSH**.
2. Enter an **Alias**, the **HostName** or IP address, and your **User**.
3. Choose how to sign in under **Sign in with**, and a **Folder** if you use them.
4. Click **Save & connect**. To change it later, right-click the host → **Edit host…**.

Further down, choose where to save the host.

| Save host in | Who can use it |
| --- | --- |
| **OpenSSH config** (default) | Muxus and command-line tools such as `ssh`, `scp` and `rsync` |
| **Muxus app data only** | Muxus on this computer. The OpenSSH file stays unchanged. |

Change the default in **Settings → SSH → Save new SSH hosts in**.
Folder, colour, icon, highlighting, logging and login steps always stay in Muxus.

<figure markdown="span">
  ![The host editor, General section](../assets/screenshots/host-editor.png#only-light){ .shadow }
  ![The host editor, General section](../assets/screenshots/host-editor-dark.png#only-dark){ .shadow }
  <figcaption>Check the destination file in the footer before saving an OpenSSH host.</figcaption>
</figure>

!!! info "What a save rewrites"

    This applies only to hosts stored in OpenSSH config. Saving rewrites **only that block**.
    Comments, ordering, `Match` blocks and every other
    host in the file are left untouched. The write is atomic, and the previous contents are
    kept next to it as `<file>.muxus.bak`.

## General

| Field | Writes |
| --- | --- |
| **Alias** | The `Host` line. Several aliases separated by spaces are accepted; the first one names the session. |
| **HostName** | `HostName`. Empty means the alias is used as the hostname, as in OpenSSH. |
| **Port** | `Port`, omitted when it is 22. |
| **User** | `User`, omitted to use the local username. |
| **Sign in with** | The most common choices of the [Authentication](#authentication) section. |
| **Folder** | Muxus's own database. A host added from a folder's menu starts in that folder. |
| **Save host in** | Selects Muxus app data or an OpenSSH configuration file for a new SSH host. |
| **Config file** | Which file the block lands in: the main config, an existing `Include`d file, or a new group file that Muxus creates and includes. |
| **Description** | A `#` comment above the block, shown in the sidebar's hover card. |
| **Display name**, **colour**, **icon** | Muxus's own database, not the configuration file. The [icon](hosts.md#host-icons) replaces the one for the connection kind. |

## Authentication

**Sign in with** in the General section covers the agent and default keys, one key file, a
password and an [entry of a password manager](connecting.md#passwords-from-a-password-manager). This
section shows the same choice with every detail, such as several keys, certificates
and the agent.

| Choose | What Muxus tries |
| --- | --- |
| **Agent & default keys** | Agent certificates, agent keys, then `~/.ssh/id_*` |
| **Specific key file** | The selected `IdentityFile` with `IdentitiesOnly yes`. Skips the agent. |
| **Password / interactive** | Prompt at login. Writes `PubkeyAuthentication no`. |

The key picker shows the key type, comment, passphrase protection and agent status.
For a CA-signed key, add its `CertificateFile` under **User certificates**.

Press ++enter++ to add a key or certificate you typed. The host cannot be saved until
you add or clear it.

An existing `IdentityFile` keeps its `IdentitiesOnly` setting until you add
or remove a key or certificate.

## Connection route

Choose **Direct connection** to connect straight to the host. For a route through another
server, select **Jump hosts** and add the hops in connection order.

<figure markdown="span">
  ![The jump-chain builder](../assets/screenshots/host-editor-route.png#only-light){ .shadow }
  ![The jump-chain builder](../assets/screenshots/host-editor-route-dark.png#only-dark){ .shadow }
  <figcaption>Direct, through a chain of jump hosts, or through a command that provides the transport.</figcaption>
</figure>

- **Jump hosts** accepts aliases or `user@host:port`. A two-hop route writes
  `ProxyJump a,b`. Muxus rejects loops.
- **Add fallback route** sets another host or comma-separated chain to try
  if a jump fails. Only the first route goes into OpenSSH. Muxus stores the rest.
- **ProxyCommand** takes a command such as `cloudflared access ssh --hostname %h`.
  Muxus expands `%h`, `%p` and `%r` when connecting.

Press ++enter++ or **+** to add the jump host or route you typed, or several jump hosts
with commas between them. The host cannot be saved until you add or clear what you typed.
With no jump host in the list, choose **Direct connection**.

Fallbacks cover unreachable hosts, rejected jump logins and failed onward connections.
A rejected login at the final destination ends the attempt. New tabs reuse a
working route. See [Connecting](connecting.md#jump-chains-and-proxycommand).

## Port forwarding

The **Forwarding** section holds the host's [X11 forwarding](x11.md) choice and its port
forwards. Choose a [forwarding type](tunnels.md#adding-a-forward), fill in the ports
and click **Add rule**. Save the host to start those rules with each new session.
It cannot be saved while a port you typed is neither added nor cleared.
For hosts stored in SSH config, Muxus writes the rules as `LocalForward`,
`RemoteForward` or `DynamicForward`.

<figure markdown="span">
  ![Port forwarding with the live tunnel diagram](../assets/screenshots/host-editor-forwards.png#only-light){ .shadow }
  ![Port forwarding with the live tunnel diagram](../assets/screenshots/host-editor-forwards-dark.png#only-dark){ .shadow }
  <figcaption>The diagram redraws as the fields change, showing the direction of the forward.</figcaption>
</figure>

To start a forward on demand instead, without opening a terminal, save it as a
[tunnel](tunnels.md).

## Login sequence

Use **Login sequence** to handle a banner, answer a second prompt or choose
a console port. The sequence runs after each SSH, Telnet or serial connection,
including reconnects.

Select **Run these steps** to define a sequence. Use the arrows to reorder steps.

| Step | What it does |
| --- | --- |
| **Wait for** | Waits until the text appears in the output. With **.\*** turned on, the text is a JavaScript regular expression. The sequence stops when nothing matches before the timeout, 10 seconds unless changed. |
| **Send text** | Types the text, then presses Enter unless the ⏎ toggle is off. Empty text with Enter only presses Enter. |
| **Send secret** | Types a [named secret](settings.md#passwords) from the encrypted password vault, then presses Enter unless the ⏎ toggle is off. The sequence keeps only which secret it types, never the value. |

Both send steps use the host's [Enter key](terminal.md#keys-and-echo).
The default **Use the folder's login sequence** takes steps from the
[nearest folder](hosts.md#shared-login-sequence). Choose **No login sequence**
to ignore inherited steps.

Use **Cancel** to take over manually. A timeout stops the sequence and identifies
the failed step. The session stays open.

!!! tip "Use Send secret for passwords"

    **Send text** can appear in keystroke logs. **Send secret** sends the value
    directly to the connection. Output echoed by the host can still be recorded.
    The vault may ask you to unlock it when the step runs.

??? info "How matching works"

    Muxus ignores colours and escape sequences, normalises line endings and
    matches across output chunks. Each wait starts after the previous match.
    Regex checks use the latest 8,192 characters. A slow pattern stops the sequence.

    A startup command (`RemoteCommand`) supplies the output for matching.
    Reattaching to tmux or screen waits until the sequence finishes.

## Session logging & highlighting

Two per-host overrides of the global [settings](settings.md):

- **Session logging** inherits the global policy, or forces retention on or off for this
  host, including whether keystrokes are recorded and whether every session writes a
  [log file](session-history.md#log-files).
- **Highlighting** assigns a reusable profile, such as the built-in Nokia SR OS or SR Linux
  profile, and adds keyword or regex rules for this host's terminals, either in addition to
  or instead of the global rules.

## Advanced

| If you need to | Choose |
| --- | --- |
| Connect to an appliance that drops the initial shell check | **Enable console compatibility mode**. Skips the probe, SFTP and `SendEnv`/`SetEnv`. |
| Disable file browsing but keep environment and terminal requests | **Disable SFTP and shell integration only** |
| Use Kerberos or another feature of the installed `ssh` | [**Use system OpenSSH**](../reference/ssh-config.md#system-openssh). Prompts and errors appear in the terminal. |
| Set [workload discovery](environments.md) for one host | **Find containers, clusters and VMs** → **Like Settings**, **On** or **Off** |

??? info "Automatic console detection"

    Muxus checks for a supported Unix shell before requesting SFTP.
    If the device disconnects during the check, Muxus retries once in
    plain-console mode and remembers that choice until the app restarts.
    Terminal allocation follows the TTY setting. If the device rejects
    `pty-req`, Muxus continues without a terminal.

    If the host already answered a probe this run, a dropped connection
    counts as a network failure. A stalled probe gets up to a minute to
    answer before Muxus opens the shell without integration.

For OpenSSH hosts, enter other keyword/value pairs here. Review the resulting
block before saving.

<figure markdown="span">
  ![The exact ssh_config block preview](../assets/screenshots/host-editor-preview.png#only-light){ .shadow }
  ![The exact ssh_config block preview](../assets/screenshots/host-editor-preview-dark.png#only-dark){ .shadow }
  <figcaption>Free-form keywords, with a preview of the resulting block.</figcaption>
</figure>

For a Muxus-only host, **Algorithms** has fields for `KexAlgorithms`,
`HostKeyAlgorithms`, `Ciphers` and `MACs`. A leading `+` adds names, `^`
puts them first and `-` removes them. An unprefixed list replaces the defaults.

**Legacy device algorithms** fills in common options for older equipment.
Muxus flags and skips names the built-in SSH client doesn't support.

## Saving

The footer offers **Save** and **Save & connect**. The second persists the selected storage
type and opens a session immediately.

**Cancel**, ++esc++ and a click beside the dialog ask before they discard changes.
Nothing is asked when nothing was changed.

Duplicating a host keeps its storage type. Deleting an OpenSSH host removes only its block;
deleting a Muxus-only host removes only its database profile.
