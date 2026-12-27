---
title: From MobaXterm
seo_title: "Muxus | Free MobaXterm alternative for Windows, macOS and Linux"
description: "Import MobaXterm SSH, RDP and VNC sessions into Muxus. Keep folders and jump hosts, check key paths and open an SFTP browser beside your terminal."
icon: lucide/folder-input
---

# Move from MobaXterm to Muxus

Muxus is a free, open-source alternative to MobaXterm for Windows, macOS and Linux.
You can try it with one folder of SSH, RDP or VNC sessions. Your original bookmarks
stay in MobaXterm.

[:lucide-download: Install Muxus](../install/index.md){ .md-button .md-button--primary }
[Try the browser demo :lucide-arrow-right:](../index.md#demo){ .md-button }
{ .muxus-actions }

## Find your sessions

In Muxus, open **Settings → Backup & import** and click **Import hosts** beside
**MobaXterm**. If your host list is empty, **Import hosts…** in the sidebar
also takes you there.

- **On the same Windows computer**, click **Find sessions** to search for installed
  or portable MobaXterm bookmarks.
- **On another computer or for a single folder**, right-click the folder in MobaXterm
  and choose [**Export sessions from this folder**](https://mobaxterm.mobatek.net/documentation.html#6_7_5).
  Transfer the file to the computer running Muxus and click **Choose file**.

Muxus accepts `.mxtsessions`, `MobaXterm.ini`, `.mobaconf` and text exports
in MobaXterm's bookmark format, up to 10 MB.

## Review the import

!!! warning "Check startup commands before importing"

    An **Execute command** entry runs when you connect. Muxus imports the command
    text, including any credentials typed into it. Remove sensitive commands from
    the export or leave those sessions unchecked.

1. Click **Clear selection** to start with a single host. **Filter sessions**
   narrows the list without changing which boxes are ticked.
2. Select the bookmarks you want. Check the address, port and any gateway shown
   after **via**. The review lists skipped entries with the reason.
3. For SSH hosts and gateways, leave **Muxus app data only** selected to keep
   `~/.ssh/config` unchanged. Choose **OpenSSH config** to make those hosts
   available to command-line tools such as `ssh` and `scp`.
4. For matches, choose **Keep existing** or **Replace existing**. Check the
   session count on the **Import** button before clicking it.

<figure markdown="span">
  ![MobaXterm import review with two SSH hosts, an RDP desktop and a VNC desktop](../assets/screenshots/mobaxterm-import.png#only-light)
  ![MobaXterm import review with two SSH hosts, an RDP desktop and a VNC desktop](../assets/screenshots/mobaxterm-import-dark.png#only-dark)
  <figcaption>In this example, Database connects through the bastion. The other three sessions connect directly.</figcaption>
</figure>

## What carries over

| MobaXterm | In Muxus |
| --- | --- |
| SSH, RDP and VNC bookmarks | Display names, folders, addresses, ports and applicable usernames. Other session types are skipped. |
| SSH gateways | Each distinct gateway appears once in **MobaXterm jump hosts**. Multi-hop routes keep their order, including for RDP and VNC. |
| Private keys | Muxus keeps the path. The key file stays on the original computer. |
| Saved passwords | Stay in MobaXterm. Sign in again when prompted. |
| **Do not exit after command ends** | A login shell opens after the startup command finishes. |

Moving to macOS or Linux? Check the key path on both the host and its gateways.
Muxus maps `_ProfileDir_`, `_MyDocuments_` and `_CurrentDrive_:` to `~`,
`~/Documents` and `C:`. To select a different key, right-click the host and
choose [**Edit host… → Sign in with**](../guide/adding-hosts.md#authentication).

## Open your first workspace

Click an SSH host in **Hosts**. To get the file browser beside your terminal,
right-click its tab and choose **Pane layout → Add pane to the right → File browser**.
The [SFTP browser](../guide/files.md) uses the same SSH connection. Open an
[RDP or VNC session](../guide/remote-desktop.md) in another tab and
[save the workspace](../guide/workspaces.md) to reopen that layout.

- For graphical apps over SSH, check the [X11 forwarding settings](../guide/x11.md).
  Muxus includes an X server on Windows. On macOS it uses XQuartz, and on Linux
  it uses your desktop's X server.
- If your team publishes a `.mxtsessions` file, [follow the shared list](../guide/hosts.md#shared-sessions)
  to pick up changes without repeating the import.
