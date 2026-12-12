---
description: "The Muxus user guide: hosts, SSH, Telnet, serial, RDP and VNC, split panes, workspaces, SFTP, the remote editor, tunnels and multi-host commands."
icon: lucide/book-open
---

# User guide

Each page covers one part of Muxus, with screenshots and the reasoning behind its
behaviour. The pages are independent and can be read in any order.

## Connect, arrange, keep

=== "Connect"

    `~/.ssh/config` is the host list. Click a host, type `user@host` in the search box, or
    press ++ctrl+k++ and search every category at once.

    ![The hosts sidebar](../assets/screenshots/sidebar.png#only-light){ .shadow }
    ![The hosts sidebar](../assets/screenshots/sidebar-dark.png#only-dark){ .shadow }

=== "Arrange"

    Split panes in any direction, move tabs between them, and zoom one pane to the whole
    window. Layout changes do not disturb a running session.

    ![Split panes](../assets/screenshots/panes.png#only-light){ .shadow }
    ![Split panes](../assets/screenshots/panes-dark.png#only-dark){ .shadow }

=== "Keep"

    Save the layout as a workspace, save recurring tunnels, and enable session history to
    retain output beyond the scrollback.

    ![Saved tunnels](../assets/screenshots/tunnels.png#only-light){ .shadow }
    ![Saved tunnels](../assets/screenshots/tunnels-dark.png#only-dark){ .shadow }

## Start here

<div class="grid cards" markdown>

-   :material-application-outline: **The Muxus window**

    ---

    Top bar, sidebar, pane canvas, tab strips and side panels.

    [:octicons-arrow-right-24: The window](the-window.md)

-   :material-server-network: **Your hosts**

    ---

    The sidebar: OpenSSH blocks, folders, colours, live dots, search and quick connect.

    [:octicons-arrow-right-24: Hosts](hosts.md)

</div>

## Hosts & connections

<div class="grid cards" markdown>

-   :material-playlist-edit: **[Adding & editing hosts](adding-hosts.md)**: the session editor that writes real `Host` blocks
-   :material-serial-port: **[Telnet & serial](telnet-serial.md)**: non-SSH consoles in the same list
-   :material-monitor: **[Remote desktop](remote-desktop.md)**: RDP and VNC sessions as tabs, directly or through SSH
-   :material-lan: **[NETCONF & gNMI](netconf-gnmi.md)**: browse, change and stream device data, with review and commit; gNOI operations and gNSI security
-   :material-transit-connection-variant: **[Connecting](connecting.md)**: auth order, host keys, jump chains, recovery

</div>

## Working in the terminal

<div class="grid cards" markdown>

-   :material-view-split-vertical: **[Tabs & panes](tabs-and-panes.md)**: splitting, moving tabs, chord selection
-   :material-console: **[The terminal](terminal.md)**: colours, search, export, zoom, paste safety, highlighting
-   :material-image-outline: **[Images in the terminal](graphics.md)**: kitty graphics, sixel, iTerm2
-   :material-lightning-bolt: **[Command buttons & multi-exec](commands.md)**: saved commands and mirrored input

</div>

## Files, tunnels, memory

<div class="grid cards" markdown>

-   :material-folder-network-outline: **[File browser (SFTP)](files.md)**: browse, copy between this computer and a host, upload, download, rename, delete
-   :material-file-document-edit-outline: **[Remote editor](editor.md)**: Monaco over the live SSH transport
-   :material-source-branch: **[Source control](source-control.md)**: the git repositories your local and SSH sessions are in, their changes and commits, compared side by side
-   :material-swap-horizontal: **[Tunnels & port forwarding](tunnels.md)**: saved `-L`, `-R`, `-D` without a terminal
-   :material-cube-outline: **[Workloads](environments.md)**: Docker, Podman, Containerlab, Kubernetes, Proxmox and libvirt on your hosts, and the ports they listen on
-   :material-console: **[Rex sessions](rex.md)**: the terminals a Rex server keeps running, on a host or on this computer, listed in the sidebar and opened as tabs
-   :material-view-split-vertical: **[tmux sessions](tmux.md)**: the sessions tmux keeps on a host, listed the same way, their panes opened as tabs and split as they are in tmux
-   :material-pulse: **[Host monitor](host-monitor.md)**: CPU, memory, disk, traffic and latency of every connected host in one table
-   :material-view-dashboard-outline: **[Workspaces](workspaces.md)**: save, reopen, reconnect a whole layout
-   :material-history: **[Session history](session-history.md)**: opt-in retention, search, replay
-   :material-magnify: **[Quick launcher](quick-launcher.md)**: ++ctrl+k++ for every category
-   :material-cog: **[Settings](settings.md)**: appearance, terminal, logging, highlighting, behaviour, keyboard

</div>
