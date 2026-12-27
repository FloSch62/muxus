---
description: "Connect to an SSH host, open a second shell, browse remote files and save the layout in Muxus."
icon: lucide/rocket
---

# Your first SSH session

[Install Muxus](install/index.md) and open it. If you don't have a server handy,
[try the browser demo](index.md#demo) with sample hosts.

## 1. Connect

- **Moving from another client?** Import [MobaXterm sessions](migrate/mobaxterm.md) or
  [SecureCRT sessions and button bars](migrate/securecrt.md). Click an imported host to connect.
- **Already use SSH?** Click a host in the sidebar. Muxus reads named hosts from
  `~/.ssh/config`, including files listed with `Include`.
- **Have a new address?** Type `user@host` in the sidebar search box and press ++enter++.
  For a different port, use `user@host:2222`.

If Muxus asks you to trust a host key, check the fingerprint with the server owner
before accepting. Muxus saves the key in `~/.ssh/known_hosts`.

[Save a new host](guide/adding-hosts.md) · [Troubleshoot a failed login](guide/connecting.md#diagnosing-a-failed-connection)

## 2. Open a second shell

Click **Split right** at the end of the tab strip, or press ++ctrl+shift+right++
(++cmd+shift+right++ on macOS).
The new pane opens a second shell on the same host. Both shells normally share
one SSH login.

Run `pwd` in one pane and `ls` in the other. Each shell has its own working directory.

<figure markdown="span">
  ![Two panes on web-01 with a second host available in the tab strip](assets/screenshots/grouped-panes.png#only-light){ .shadow }
  ![Two panes on web-01 with a second host available in the tab strip](assets/screenshots/grouped-panes-dark.png#only-dark){ .shadow }
  <figcaption>To put files beside a shell, right-click the tab and choose <strong>Pane layout → Add pane to the right → File browser</strong>.</figcaption>
</figure>

## 3. Open a file

1. Click the :material-folder-outline: **File browser** icon in the sidebar.
2. Click a text file to preview it in the [editor](guide/editor.md).
3. Select **Terminal** to return to the shell. If you made changes, **Save** writes
   them to the host.

## 4. Save the layout

Click the workspace name in the top bar, choose **Save a copy as…** and enter a name.

When you reopen the [workspace](guide/workspaces.md), Muxus reconnects remote tabs
by default. To keep a program running between logins, use [tmux](guide/tmux.md)
or [Rex](guide/rex.md).

[Arrange panes](guide/tabs-and-panes.md) · [Transfer files](guide/files.md#transferring) · [Keyboard shortcuts](reference/keyboard-shortcuts.md)
