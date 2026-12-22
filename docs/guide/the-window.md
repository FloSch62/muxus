---
icon: lucide/app-window
---

# The Muxus window

Pick a host in the sidebar. Its terminal opens in the centre of the window.
The top bar controls the layout and the bottom bar shows the active host's statistics.

[Try the browser demo](../index.md#demo) · [Connect to a host](../quickstart.md)

<figure markdown="span">
  ![The Muxus window](../assets/screenshots/overview.png#only-light){ .shadow }
  ![The Muxus window](../assets/screenshots/overview-dark.png#only-dark){ .shadow }
  <figcaption>Choose a host in Hosts. Its tab opens in the strip above the terminal.</figcaption>
</figure>

## Top bar

Drag the top bar to move the desktop window.

| Control | What it does |
| --- | --- |
| :material-menu: | Show/hide the sidebar, rail included (++ctrl+alt+b++, ++cmd+b++ on macOS) |
| **Workspace name** | Switch to another [workspace](workspaces.md), or make, copy, rename and manage them |
| :material-magnify: | The [quick launcher](quick-launcher.md) (++ctrl+k++) |
| :material-checkbox-multiple-marked-outline: **Multi-exec** | Type once into several sessions at once. See [multi-exec](commands.md#multi-execution) |
| :material-flash: | [Saved command buttons](commands.md) |
| :material-console: | Terminal actions include find, select all, copy all, export, logging, [send special key](terminal.md#sending-a-special-key), [send text file](terminal.md#sending-a-text-file), clear and zoom |
| :material-image-filter-center-focus: | Focus mode: hide everything but the panes. The multi-exec control stays while it mirrors input. |

Once you save a [command button](commands.md), its bar can appear above or below
the terminal. A button sends its command to the focused terminal.

### Always on top { #always-on-top }

To keep Muxus in front while you work in another program, open the
[quick launcher](quick-launcher.md) and run **Toggle always on top**. On macOS it is also under
**Window → Always on Top**. Run it again to turn it off. You can
[give it a shortcut](settings.md#keyboard).

It applies to one window and ends when that window closes. Settings and windows opened from
the one on top stay in front with it. On macOS the window stays on its own desktop: it does
not float over another app in full screen.

??? info "On Linux with Wayland"

    Wayland does not let a program keep its own window on top, so Muxus leaves the command
    out. Use the desktop instead: on GNOME press ++alt+space++ and choose
    **Always on Top**, on KDE Plasma right-click the window in the taskbar and look for
    **Keep Above Others**. Under X11 the command is there.

## Sidebar

Click an icon to open a panel. Click it again to keep just the icons.
Use ++ctrl+alt+b++ (++cmd+b++ on macOS) to hide or restore the entire sidebar.

| Rail | What it does |
| --- | --- |
| :material-server-outline: **Hosts** | Saved hosts, open tabs and running [Rex](rex.md) and [tmux](tmux.md) sessions |
| :material-folder-outline: **File browser** | The [file browser](files.md) of the active SSH or local session, which can also [fill the window](files.md#full-size) |
| :material-source-branch: **Source control** | The [git repositories](source-control.md) your sessions are in, with their changes, stashes and commits |
| :material-cube-outline: **Workloads** | The [containers, clusters and VMs](environments.md) of this computer and every connected host, with each host's listening ports |
| :material-swap-horizontal: **Port forwarding** | Saved [tunnels](tunnels.md) and the forwards on live connections; the badge counts forwards and turns amber while a tunnel [reconnects or could not start](tunnels.md#starting-with-muxus-and-reconnecting) |
| :material-pulse: **Host monitor** | The [host monitor](host-monitor.md): statistics of every connected host in one tab |
| :material-history: **Session history** | [Session history](session-history.md) |
| :material-weather-night: **Appearance** | Switch [themes](settings.md#appearance) or follow the system |
| :material-keyboard: **Keyboard shortcuts** | [Keyboard shortcuts](../reference/keyboard-shortcuts.md), searchable and rebindable |
| :material-cog: **Settings** | [Settings](settings.md) |
| :material-pin-outline: **Pin labels** | Widen the rail so every icon keeps its label beside it |

Hover over an icon to see its label. Use the arrow keys to switch panels
while an icon has focus. In a short window the rail leaves out its last icons, **Pin labels**
first. The panels and **Settings** always stay.

### Hosts { #sessions }

- Click a host to connect, or to go to its tab if it is open.
  Expand a host to see [its tabs and sessions](hosts.md#what-runs-on-a-host).
- Type a name to filter the list or use [quick connect](hosts.md#search-and-quick-connect)
  with `user@host:port`.
- Choose **_n_ active** to filter by activity, or [open the hosts tab](hosts.md#the-hosts-tab)
  for a wider view.

### Move or resize

Drag the panel edge to change its width. Hosts, files, source control and port
forwarding share one width. Workloads remembers its own.

To dock on the right, right-click empty space in Hosts → **Move sidebar to the right**.
You can also use **Settings → Appearance → Layout**.

## Pane canvas

| Action | How |
| --- | --- |
| Put two hosts side by side | [Drag one tab onto the side of the other's pane](tabs-and-panes.md#comparing-hosts) |
| Open another shell on the host | Click **Split right** or **Split down** at the end of the tab strip |
| Keep a tab in view while you switch between the others | Drag it to the left or right side of the window for a [tab view](tabs-and-panes.md#tab-views) of its own |
| Open another tool | Right-click the tab → **Pane layout** → **Add pane to the right** or **Add pane below** |
| Resize a split | Drag the divider. Double-click to even out the panes. |
| Remove a pane and keep its tab | Drag its heading to the sidebar |
| Rearrange panes or save the split as a workspace | Open **Pane layout** |
| Rename a tab | Double-click its title |
| Duplicate, flag, move or reconnect a tab | Right-click the tab |

For separate tab strips in each pane, turn off **Use one tab strip for all panes**
in [Settings → Tabs & panes](settings.md#tabs-panes).

## Side panels

Drag **File browser**, **Source control**, **Workloads** or **Port forwarding**
onto a session tab to open the tool for that host. Drop the icon on the
[side of a pane](tabs-and-panes.md#moving-a-tab-or-pane) to see both at once.

The [file browser](files.md#in-the-sidebar) follows the active SSH or local tab.
Both the file browser and [Workloads](environments.md) can **Fill the window**
without resizing the panes. Press ++esc++ to return to the sidebar.
The file browser can also **Open in new window**.

## Status bar

A bar along the bottom of the window describes the host of the active tab and refreshes
every few seconds:

| Item | Shows |
| --- | --- |
| **Host name** | The name the host gives itself |
| **Operating system** | Distribution and version, such as Ubuntu 24.04.1 LTS; the kernel in its tooltip |
| **CPU** | Usage across all cores since the last refresh; the core count and load average in its tooltip |
| **RAM** | Memory in use out of the total; available memory and swap in its tooltip |
| **Disk** | How full the filesystem holding `/` is (the system drive on Windows) |
| **↓ ↑** | Traffic received and sent per second on the interface of the default route |
| **Up** | Time since the host booted |
| **Users** | Login sessions, as `who` lists them; the names in its tooltip |

In a narrow window the last items in the bar are left out, and the operating system shows only
where there is room for it.

CPU, memory and disk meters turn amber at 80% and red at 95%. Right-click
the bar to choose items or hide it. Bring it back under **Settings → Appearance
→ Status bar**. Open [Host monitor](host-monitor.md) to compare all hosts.

??? info "When statistics are available"

    - SSH uses a short read-only script on the current connection. Linux reports
      every item. macOS and BSD report load average in place of CPU usage, and
      BSD omits memory.
    - Muxus only checks hosts that have already run a command successfully
      during connection. Plain consoles and hosts with shell integration disabled
      are skipped. A failed check isn't retried on that connection.
    - Local terminals report this computer's statistics. Windows omits logged-in
      users and network traffic. Telnet, serial, remote desktop and web tabs show
      no statistics.
    - Only the active tab is polled. Refreshes slow to every 15 seconds when the
      window loses focus and stop when it's minimised or the bar is hidden.

## Empty panes

Choose a local tool, search for a host, add one or resume a session.
See [Starting a session](tabs-and-panes.md#starting-a-session).

## Taskbar and Dock

The Muxus icon in the taskbar or the Dock opens another window, a recent host or a recent
workspace without going through a window first.

=== ":material-microsoft-windows: Windows"

    Right-click Muxus in the taskbar:

    - **New window** opens another, empty window, or starts Muxus.
    - **Recent hosts** lists the five hosts connected most recently, and **Recent
      workspaces** the three workspaces opened most recently.

    To keep an entry at the top under **Pinned**, hover it and click the pin, or right-click
    it and choose **Pin to this list**. **Remove from this list** takes an entry out until
    Muxus restarts. The entries also work while Muxus is closed. The Microsoft Store version
    does not add them.

=== ":material-apple: macOS"

    Right-click or Control-click Muxus in the Dock. **New Window** opens another, empty
    window; **Recent Hosts** and **Recent Workspaces** list the five hosts connected and the
    three workspaces opened most recently.

=== ":material-linux: Linux"

    The launcher's menu for Muxus, in GNOME and KDE for example, offers **New Window**.

A recent host opens as a new tab in the window used last. A recent workspace opens in a
window of its own, or brings forward the window that already shows it, as the
[`--host` and `--workspace` flags](../reference/cli.md#desktop-launch-targets) do. The
lists follow new connections, renames and deletions within fifteen seconds. Saved hosts
and workspaces are opened by ID, so their entries, pinned ones included, keep working after
a rename. An entry whose host or workspace no longer exists shows a notification instead.
