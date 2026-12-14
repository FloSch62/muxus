---
description: "Open a second shell, put hosts side by side, move tabs between panes and choose a layout."
icon: lucide/columns-3
---

# Tabs & panes

A **tab** opens a session or tool. A **pane** gives it space on screen.
Split the window to watch a log while you work in another shell.

| I want to | How |
| --- | --- |
| Open a second shell on this host | ++ctrl+shift+right++ (++cmd+shift+right++ on macOS) |
| Browse files beside a shell | **Add pane to the right → SFTP** |
| Connect to a different host beside this one | **Add pane to the right → Hosts**, then choose the host |
| Focus one pane temporarily | ++ctrl+shift+z++ to zoom, again to restore |
| Keep the layout | [Save a workspace](workspaces.md) |

Use ++cmd++ in place of ++ctrl++ on macOS unless a shortcut says otherwise.

<figure markdown="span">
  ![The web-01 group with a terminal beside its SFTP browser](../assets/screenshots/grouped-panes.png#only-light){ .shadow }
  ![The web-01 group with a terminal beside its SFTP browser](../assets/screenshots/grouped-panes-dark.png#only-dark){ .shadow }
  <figcaption>Click web-02 to switch hosts. Use the split button beside it to keep web-01 in view.</figcaption>
</figure>

## Starting a session

Click **+** or press ++ctrl+shift+t++. In **New tab**, type a name or an address
such as `user@host:2222`. Use the arrow keys to select a result and press ++enter++.
Press ++esc++ to clear the search, then again to close the empty tab.

- The cards open local tools, including a terminal, files and the host monitor.
- **Sessions** resumes a [Rex](rex.md) or [tmux](tmux.md) session.
- **Hosts** opens a saved connection. A host marked **open** brings its tab to the
  front. [Web pages](web-pages.md) open in a separate window.

Hover over an SSH host for file and port forwarding actions. Use the **Rex** or
**tmux** icon to start a persistent session. Detected servers keep their icons visible.

## Comparing hosts

1. Open both hosts.
2. Click **Show tab groups** at the right of the tab strip. Each host, Rex session
   or tmux session gets a group.
3. Click the split button beside the second group's name. For a vertical stack,
   choose **… → Show below**.

Select a group name to restore its layout, or a tab to focus one pane.
**… → Move to background** hides a group and keeps its tabs running. Click
the group's name to replace the focused group, or its split button to bring it back alongside.

Choose **Show all tabs ungrouped** to return to a single row of tabs.
Your splits and collapsed groups stay in place.

## Splitting

Use ++ctrl+shift++ and an arrow key to split in that direction.
On Windows and Linux, ++alt+shift+equal++ splits right and ++alt+shift+minus++ splits down.

| Active session | What opens by default |
| --- | --- |
| SSH | Another shell, usually on the [same connection](connecting.md#one-connection-per-host) |
| Telnet, RDP, VNC, NETCONF or gNMI | A separate connection to the same target |
| Serial | A prompt to choose a different session. A port has one reader. |
| Rex or tmux | Another terminal in the session |

To choose every time, turn off **New splits continue the current session** in
[Settings → Tabs & panes](settings.md#tabs-panes).

## Arranging panes

**Add pane to the right** and **Add pane below** let you pick a tool on the
current host, a different host or a running session. Press ++esc++ to cancel.
Tools opened from Rex or tmux belong to the host's group.

With two or more panes, open **Layout** to preview arrangements.

- **Groups on screen** rearranges whole groups. Choose the focused group's
  name to rearrange only its panes.
- **Show panes as tabs** shows one pane at a time. Choose **Show panes side by side**
  or click the group name to restore the split.
- Drag a pane header onto another to swap them. Across hosts, the two groups swap.
- Drag a divider to resize. Double-click to even out a split, or use **Layout →
  Even out panes** for the whole layout. A focused divider also accepts arrow keys.

## Moving around

| Shortcut | Action |
| --- | --- |
| ++alt++ + arrow (++cmd+option++ + arrow on macOS) | Focus a neighbouring pane |
| ++ctrl+shift+o++ | Focus the next pane |
| ++alt+shift++ + arrow | Swap panes or groups, or move a tab between independent strips |
| ++ctrl+shift+z++ | Zoom or restore the focused pane |
| ++ctrl+shift+period++ / ++ctrl+shift+comma++ | Grow or shrink the focused pane |
| ++ctrl+shift+x++ | Close the pane |

If there is no pane in that direction, the shell receives the key.
On macOS, ++option+left++ and ++option+right++ always [move by word](terminal.md#protocols).

## Tabs

| Action | How |
| --- | --- |
| Choose by number | Hold ++alt++ to see the numbers, then press 1–9. Use ++cmd++ on macOS. |
| Next or previous tab | ++ctrl+page-down++ / ++ctrl+page-up++ |
| Reorder | Drag the tab or use ++ctrl+shift+page-up++ / ++ctrl+shift+page-down++ |
| Rename | Double-click the title. Clear the name to restore the default. |
| Duplicate | ++ctrl+shift+d++ opens another session on that host |
| Pin or add a colour flag | Right-click the tab. Pinned tabs stay left and survive **Close other tabs**. |
| Move to another window | Drag the tab there to keep the live session and scrollback |
| Start fresh in another window | Right-click → **Open in new window** |
| Close | ++ctrl+shift+w++ or ++cmd+w++ on macOS |

<figure markdown="span">
  ![Right-click menu for a terminal tab](../assets/screenshots/tab-menu.png#only-light){ .shadow }
  ![Right-click menu for a terminal tab](../assets/screenshots/tab-menu-dark.png#only-dark){ .shadow }
</figure>

Choose **… → Hide tabs** on a group to keep its panes visible and replace its
tabs with a count. **Show tabs** brings them back.

A ring means the tab is connecting. An amber dot means the connection is
interrupted. A red dot and dimmed title mean it's closed. A dot at the right
edge marks new output in a background tab.

### Names of tabs opened by address

Saved hosts use their names. [Quick connect](hosts.md#search-and-quick-connect)
and [links](hosts.md#opening-ssh-and-telnet-links) start with the address.

- SSH can pick up the hostname from a shell title, such as `web01` in `alice@web01: ~/src`.
- Telnet uses the terminal title set by the device. A lab console might show
  **R3** in place of `192.168.1.10:30013`.

Your own title takes priority. Hover to see the address, which stays in workspaces,
history and logs.

### Program status

Programs that support OSC 7501 can show their status beside the tab title.
Hover for details.

| Mark | Meaning |
| --- | --- |
| Blue ring | Working. The ring fills as progress is reported. |
| Amber question mark | Waiting for input, permission or a sign-in |
| Green check | Finished |
| Red cross | Failed |

When several programs report, the most urgent status wins. A new prompt clears
working and waiting states. Visiting a tab clears its completion or failure mark.
Turn off **Show program status on tabs** in [Settings](settings.md#tabs-panes)
to disable status reporting.

## Interaction between panes and tabs

- Moving or resizing panes keeps the shells and their scrollback.
  Closing the last tab in a pane removes that pane.
- Input typed while connecting reaches the session once it's ready.
- Closing a remote desktop, device workbench or console disconnects it.
  [Settings → Tabs & panes](settings.md#tabs-panes) has separate confirmation
  switches for these sessions and ordinary terminals.

### Closing Rex and tmux tabs

**×** asks whether to **Detach** (leave it running) or **End terminal** (stop
that terminal for everyone). ++enter++ detaches and ++esc++ cancels. The close-tab
shortcut and middle-click detach. For one-click detach, change
[Settings → Rex & tmux](settings.md#rex-tmux).

The **…** menu beside the group name acts on the entire session.
**Detach session** closes its tabs in this window. **End session…** stops every
terminal in the session, including ones you haven't opened. This requires a connected tab.

## Independent tab strips

Turn off **Use one tab strip for all panes** in [Settings](settings.md#tabs-panes).
Now each pane has its own strip. Moving a tab towards an empty side creates a pane.

<figure markdown="span">
  ![Three panes with separate tab strips](../assets/screenshots/panes.png#only-light){ .shadow }
  ![Three panes with separate tab strips](../assets/screenshots/panes-dark.png#only-dark){ .shadow }
</figure>

**Arrange tabs** gives each tab its own pane. Use the pane menu or the
[quick launcher](quick-launcher.md) if the button doesn't fit.

??? info "How automatic tiling works"

    | Open tabs | Tile tabs vertically | Tile tabs horizontally |
    | --- | --- | --- |
    | 2 or 3 | Side by side | Stacked |
    | 4 | 2 columns of 2 | 2 columns of 2 |
    | 6 | 3 columns of 2 | 2 columns of 3 |
    | 8 | 4 columns of 2 | 2 columns of 4 |
    | 10 | Columns of 3, 3 and 4 | Columns of 3, 3 and 4 |
    | 12 | 4 columns of 3 | 3 columns of 4 |

    Tabs fill each column from the top in number order. Extra tabs go in the
    last columns. Adding or closing sessions recalculates the grid. A zoomed pane
    returns to the grid when this happens.

    Tiling persists in saved workspaces. Placing a tab manually, splitting,
    resizing, evening out panes or launching a host group ends automatic tiling.
    Choose **Tabs** to return to one pane with pinned tabs first.

## Default chord selection

Muxus leaves ++ctrl+w++ available to delete a word in the shell. On macOS,
++option++ with a character key still types the character for your keyboard layout.

Tab numbers follow group order, including background groups. With independent
strips, the top or left pane comes first and each strip counts from left to right.
Use **Settings → Tabs & panes** to keep numbers visible.

Press ++ctrl+shift+slash++ to look up or change a shortcut.
See [keyboard shortcuts](../reference/keyboard-shortcuts.md) for all defaults.
