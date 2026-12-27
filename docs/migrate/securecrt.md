---
title: From SecureCRT
seo_title: "Muxus | Free SecureCRT alternative for Windows, macOS and Linux"
description: "Import SecureCRT sessions, folders and button bars into Muxus. Check SSH, Telnet and serial settings and see how Send String buttons become commands."
icon: lucide/folder-input
---

# Move from SecureCRT to Muxus

Muxus is a free, open-source alternative to SecureCRT for Windows, macOS and Linux.
Bring your session folders and button bars together so each router opens with
its own set of commands.

[:lucide-download: Install Muxus](../install/index.md){ .md-button .md-button--primary }
[Try the browser demo :lucide-arrow-right:](../index.md#demo){ .md-button }
{ .muxus-actions }

## Export your settings

1. In SecureCRT, choose [**Tools → Export Settings**](https://www.vandyke.com/support/tips/backupsessions.html).
2. Include **Sessions** and **Button Bars**. Leave out passwords, private keys
   and personal configuration data. Check command text for embedded credentials.
3. Save the XML file on the computer running Muxus. The importer accepts files
   up to 20 MB.

## Choose sessions and button bars

1. In Muxus, open **Settings → Backup & import**. Click **Import hosts** beside
   **SecureCRT**, then **Choose file** and select the XML.
2. To try one device, click **Clear selection** and tick its session. Select
   button bars separately. Check the notes for skipped entries and commands
   that changed during conversion.
3. For SSH sessions, choose **Muxus app data only** to keep `~/.ssh/config`
   unchanged, or **OpenSSH config** to use the imported hosts with `ssh` too.
4. For matches, choose **Keep existing** or **Replace existing**. Check both
   counts on the **Import** button and click it.

<figure markdown="span">
  ![SecureCRT import review showing an SSH session, a serial console and a button bar with two commands](../assets/screenshots/securecrt-import.png#only-light)
  ![SecureCRT import review showing an SSH session, a serial console and a button bar with two commands](../assets/screenshots/securecrt-import-dark.png#only-dark)
  <figcaption>Leaf 1 and Console share a folder. The Fabric checks bar becomes a command group with two buttons.</figcaption>
</figure>

## What carries over

Muxus keeps session names and nested folders. Check paths and device names
when moving between operating systems.

| SecureCRT session | In Muxus |
| --- | --- |
| SSH | Host, port, username when present and preference for a password or key |
| Telnet | Host and port |
| Serial | Device path, baud rate, data bits, stop bits, parity and flow control |
| Local Shell | [Profile](../guide/settings.md#local-shells) with its executable, arguments and starting directory. A blank path uses the default terminal. |

Saved passwords, private keys and key paths stay in SecureCRT. To pick a key,
right-click the imported host and choose
[**Edit host… → Sign in with**](../guide/adding-hosts.md#authentication).
Muxus skips default session templates, logon actions, embedded files, scripts,
appearance and global settings.

## Button bars

Each bar becomes a [command group](../guide/commands.md#groups). When you import
a session and its bar together, Muxus remembers [which group to show](../guide/commands.md#a-group-per-host).
An empty **Default** group can take the default bar. Name conflicts add `(SecureCRT)`.

Check **Send String** buttons before using them on a device. For example,
`show version\r` runs immediately. Without the final `\r`, the text waits at the
prompt for you to press ++enter++. Right-click a button and choose **Edit**
to change **Run immediately**. Imported buttons start without shortcuts.
You can [assign shortcuts](../guide/commands.md#button-shortcuts) in Muxus.

??? info "Send String conversions and repeat imports"

    | SecureCRT | Muxus |
    | --- | --- |
    | `\r`, `\n`, `\r\n` | Enter |
    | `\t`, `\b`, `\e`, `\\`, `\nnn` | Tab, backspace, escape, backslash or an octal character |
    | `\p`, `\v`, `\u`, `\c`, `\i`, `\a`, `\m`, `\l` | Removed and flagged in the review |

    The review lists menu actions, scripts and applications as skipped.
    Replacing a previously imported bar replaces only its imported commands.
    Buttons you added in Muxus stay in place.

## Open your first device

Click its name in **Hosts** and check the command bar. For a serial console,
verify the [local port and line settings](../guide/telnet-serial.md#serial).
For a router with telemetry, right-click its SSH host and choose
**Tools → Add gNMI host for it…** to [watch live data](../guide/netconf-gnmi.md)
beside the terminal.
