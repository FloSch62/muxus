---
icon: lucide/layout-dashboard
---

# Workspaces

Save a workspace to reopen the same tabs, tools and pane layout.
To keep a program running while you're away, use a [tmux](tmux.md)
or [Rex](rex.md) session in that layout.

<figure markdown="span">
  ![The workspace dialog](../assets/screenshots/workspaces.png#only-light){ .shadow }
  ![The workspace dialog](../assets/screenshots/workspaces-dark.png#only-dark){ .shadow }
  <figcaption>The workspace dialog: save, lock, open, rename, delete, and select a startup workspace.</figcaption>
</figure>

## Saving and switching

Click the workspace name in the top bar. The menu lists the workspaces you opened
last, with a tick at the open one and a lock at locked ones. Choose one to
switch to it. Muxus asks first if that would end sessions.

| Choose | What happens |
| --- | --- |
| **New workspace…** | Start an empty workspace in a new window |
| **Save a copy as…** | Save all open tabs and splits under a new name |
| **Rename…** | Give the open workspace another name |
| **Manage workspaces…** | Open the workspace dialog with all of them |

In the workspace dialog you can also:

| Choose | What happens |
| --- | --- |
| **Save** | Replace the saved layout with the current one |
| **Lock** | Keep the saved layout fixed until you choose **Save** or unlock it |
| **Open** | Switch to another workspace |
| **Startup workspace** | Choose the layout for new windows |

To save a single split, open **Pane layout** at the end of the tab strip or in the
right-click menu of a visible tab in the split, and choose **Save split as workspace…**.
Give the copy a name and click **Save**.
The copy keeps the panes in that split, their sizes and their positions.
Your original workspace stays open.

Muxus saves the active layout automatically, including when you switch or close
the window. A locked workspace skips both automatic saves. Without a named
workspace, Muxus can still restore the last layout.

Search the list or sort by recent activity, name or creation date.
A right-click on a workspace also offers **Rename…** and **Delete…**.

## What restore does

Muxus restores pane sizes, splits (including background splits),
[tab views](tabs-and-panes.md#tab-views), standalone tabs, tool types, focus,
titles and colours.

| Tab | What returns |
| --- | --- |
| Local terminal | A fresh shell |
| SSH, Telnet, serial or remote desktop | A new connection. Sign in if prompted. |
| [Web page](web-pages.md) in the desktop app | The page opens at its saved address and uses its own stored cookies. |
| Rex or tmux | The original terminal if it's still running |
| Terminal scrollback | About 1,000 recent lines above a divider, with new output below |

### Change the defaults

- To open a layout without logging in, turn off **Settings → SSH → Automatically
  reconnect remote sessions**. This also disables retries after a connection drops.
  Use **Reconnect** on individual tabs or select several in the workspace dialog,
  which then stays open after you open a workspace.
- To keep scrollback out of local storage, turn off **Settings → History & logging
  → Restore terminal history**. This is separate from [session logging](session-history.md).

!!! warning "Force reconnect all ends live shells"

    **Force reconnect all** replaces every SSH, Telnet, serial and remote desktop
    session in the workspace, including healthy connections. Saved tunnels keep
    their existing connections.

## Launching a set at once

Use **Launch _n_ hosts…** on a folder to open all of its hosts as tabs, columns,
rows or a grid. For another session on the same host, choose **Duplicate tab**
(++ctrl+shift+d++).

<figure markdown="span">
  ![Launching a folder of hosts](../assets/screenshots/launch-group.png#only-light){ .shadow }
  ![Launching a folder of hosts](../assets/screenshots/launch-group-dark.png#only-dark){ .shadow }
  <figcaption>Selecting a layout shape when launching a folder.</figcaption>
</figure>

## Multi-exec groups

A saved workspace carries its [multi-execution](commands.md#multi-execution) groups, and
restores each group whose layout still contains at least two of its tabs.

## Storage

The local database holds workspace layouts and recent terminal output.
A [backup](settings.md#backup-import) includes the layouts and excludes the
output. A tab's saved output is removed once it no longer belongs to any
stored workspace.
