---
description: "Open a second shell, put hosts side by side, move tabs between panes and choose a layout."
icon: lucide/columns-3
---

# Tabs & panes

A **tab** opens a session or tool. A **pane** gives it space on screen.
Split the window to watch a log while you work in another shell.

| I want to | How |
| --- | --- |
| Open a second shell on this host | **Split right** at the end of the tab strip, or ++ctrl+shift+right++ (++cmd+shift+right++ on macOS) |
| Browse files beside a shell | Right-click the tab → **Pane layout → Add pane to the right → File browser** |
| Put two open hosts side by side | Drag one tab onto the side of the other's pane |
| Go back to one host | Right-click its tab → **Pane layout → Show alone** |
| Keep one tab in view while I switch between the others | Drag the tab to the left or right side of the window, or right-click it → **Tab views & windows → Move to a new tab view on the left** |
| Connect to a different host beside this one | Right-click the tab → **Pane layout → Add pane to the right → Hosts**, then choose the host |
| Let one pane fill the window for a while | ++ctrl+shift+z++ to maximize it, again to restore the panes |
| Keep just this split | **Pane layout → Save split as workspace…** |

Use ++cmd++ in place of ++ctrl++ on macOS unless a shortcut says otherwise.

A tab too narrow for a long host name leaves out the middle of it, so
`customer-east-prod-web-01` and `customer-east-prod-web-02` can still be told apart.

<figure markdown="span">
  ![The web-01 group with a terminal beside its file browser](../assets/screenshots/grouped-panes.png#only-light){ .shadow }
  ![The web-01 group with a terminal beside its file browser](../assets/screenshots/grouped-panes-dark.png#only-dark){ .shadow }
  <figcaption>Click web-02 to switch hosts. Use the split button beside it to keep web-01 in view.</figcaption>
</figure>

## Starting a session

Click **+** and choose **New tab**, or press ++ctrl+shift+t++. In **New tab**, type a name or an address
such as `user@host:2222`. Use the arrow keys to select a result and press ++enter++.
Press ++esc++ to clear the search, then again to close the empty tab.

- The cards open local tools, including a terminal, files and the host monitor.
- **Sessions** resumes a [Rex](rex.md) or [tmux](tmux.md) session.
- **Hosts** opens a saved connection. A host marked **open** brings its tab to the
  front. The desktop app also lists [web pages](web-pages.md). These open in a tab
  unless you set the page to [open in your browser](web-pages.md#always-in-the-browser).

Hover over an SSH host for file and port forwarding actions. Use the **Rex** or
**tmux** icon to start a persistent session. Detected servers keep their icons visible.

## Comparing hosts

Drag one tab onto the middle of another to see them side by side. With one
shared strip you can keep several splits open. A split can include ordinary
terminals, tools, Rex and tmux from different hosts.

- Click a standalone tab to use the whole window.
- Tabs in a split share an outline. Each keeps the icon and colour of its host,
  in the strip and on the heading of its pane. Click any member to bring back
  the entire split and focus that pane. Hover over a tab or a pane heading to
  highlight its match.
- Adjacent members form one outlined block in the ungrouped strip. If you move
  a tab away from its neighbours, the colour of its outline still shows where
  it belongs.

### Moving a tab or pane

Drag a tab or the heading above a pane. The highlight previews the result.
You can drop directly on a tab in a different split.

| Drop on | What happens |
| --- | --- |
| The middle third of another tab | Tile to its right, or swap positions if both tabs share a split. |
| Either outer third of a tab | Change the tab order. The panes stay in place. |
| The side, top or bottom of a pane | Take that half of the pane. |
| The middle or heading of a pane | Swap visible panes. A background tab replaces that pane and leaves the other tab open. Over a standalone terminal, the two open side by side. |
| The top or bottom edge of the layout | Take a full row above or below all the other panes. |
| The left or right side of the window | Get a [tab view](#tab-views) of its own. |
| Empty space in the strip or **Separate** | Remove the pane from its split and keep its tab open. |

You can also drag a session from the sidebar onto a tab or pane. A session
that is already open moves its front tab. Resuming a detached tmux or Rex
session brings its split with it.

Drag **Workloads**, **Port forwarding**, **File browser** or **Source control**
from the sidebar onto a session tab or group name to open the tool for that
host. Drop on empty space in the tab strip to use the focused session. If the
tool already has a tab for that host, Muxus brings it to the front.
To see a tool beside a terminal, drop its icon on the side of the pane.

### Going back to one

Drag a pane heading out of the layout onto the sidebar or top bar. The
remaining panes fill the space. The removed terminal stays connected in a
standalone tab. **Hide pane** does the same thing.

- Choose **Pane layout → Show alone** in a tab's menu to take that tab out and focus it.
- Choose **Pane layout → Separate tabs** to break up the current split.
- To see one pane alone for a while, double-click its heading to [maximize it](#moving-around).

Choose **Pane layout → Save split as workspace…** to keep just this split.
To save all the tabs and splits in the window, click the workspace name in the top bar and choose [**Save a copy as…**](workspaces.md).

### Tab views

Split the row of tabs to give the window two or more **tab views**. Each is a
part of the window with a row of tabs of its own, with its own **+**, its own
split buttons and its own panes. A log or a dashboard stays in one tab view
while you click through the tabs of another, and each of them still splits
into panes.

<figure markdown="span">
  ![Two tab views: a log on web-01 on the left, web-02 and cache-01 as tabs on the right](../assets/screenshots/tab-views.png#only-light){ .shadow }
  ![Two tab views: a log on web-01 on the left, web-02 and cache-01 as tabs on the right](../assets/screenshots/tab-views-dark.png#only-dark){ .shadow }
  <figcaption>The log on web-01 stays in view while the tab view on the right switches between its tabs.</figcaption>
</figure>

- Click **+** and choose **New tab view**. It opens on the right with a tab
  that asks what to show.
- **Split tab view** at the end of a row of tabs opens the session in focus
  again, in a new tab view beside its own. With **New splits continue the
  current session** turned off it asks what to show.
- Right-click a tab and open **Tab views & windows** to move it to a new tab
  view on the left or right. If there's already a tab view on that side, you
  can move the tab there too.
- Drag a tab to the left or the right side of the window to give it a tab view
  of its own. A tab that is alone in its tab view takes the tab view along.
  Drop a tab on another row of tabs or on a pane of another tab view to move
  it there.
- A host, a session or a tool dropped at the left or the right side of the
  window opens in a new tab view.
- Where two tab views meet, or with four of them open, a drop at the side
  takes a full column beside the panes of that tab view.
- What you open next opens in the tab view that has the focus, whether from
  the sidebar, from **+** or with a shortcut. Click a tab view or its row of
  tabs to give it the focus. Its tabs have the brighter titles.
- ++alt++ with an arrow key moves the focus to the tab view on that side.
  ++alt+shift++ with an arrow key moves the tab in focus there.
- **Next tab** and **Previous tab** stay in the tab view that has the focus.
  Tab numbers count through all tab views, from left to right.
- Drag the line between two tab views to resize them.
- A window holds up to four tab views.
- [Maximize pane](#moving-around) fills a tab view with one of its panes. The other tab
  views stay.
- A tab view closes with its last tab.

Tab views are saved with a [workspace](workspaces.md). They need the shared
strip: with [independent tab strips](#independent-tab-strips) every pane keeps
its own tabs.

### Tab groups

**Show tab groups** at the right of the strip collects each host's tabs under
its name. Each Rex or tmux session gets its own group. Click a group name to
focus its front tab. Click the tab count to see the members of a collapsed group.

Drag tabs within a group to put them in order. Drop a group name or one of
its tabs at the edge of another group to move the whole group. Drop a tab on
a pane to move just that tab. Drag a group name onto a pane or the middle of
a tab to place its front tab there.

The split button beside a background group shows its front tab to the right.
Choose **… → Place below** to put it underneath. Use **Hide** to hide the
group's visible panes or **Show alone** to hide the others.

Choose **Show all tabs ungrouped** to return to a single row. Switching between
the two views keeps your panes in place.

## Splitting

Click **Split right** or **Split down** at the end of the tab strip to split the
focused pane. Right-click a tab for the same two actions on that tab. They are
also in the terminal's own menu if right-click is set to
[show the context menu](settings.md#input-clipboard).

With the keyboard, use ++ctrl+shift++ and an arrow key to split in that direction.
On Windows and Linux, ++alt+shift+equal++ splits right and ++alt+shift+minus++ splits down.

| Active session | What opens by default |
| --- | --- |
| SSH | Another shell, usually on the [same connection](connecting.md#one-connection-per-host) |
| Telnet, RDP, VNC, NETCONF or gNMI | A separate connection to the same target |
| Serial | A prompt to choose a different session. A port has one reader. |
| Rex or tmux | Another terminal in the session |

The new shell starts in the folder of the pane you split, wherever Muxus knows
that folder and can start a shell in it:

| Session | Starts in the same folder |
| --- | --- |
| SSH | With bash or zsh on a host that has SFTP |
| Local terminal or WSL | With a shell that [reports its folder](terminal.md#local-shell-profiles) |
| Rex or tmux | Always. The server knows where each terminal is. |

Any other session starts where a new one does, and so does a split of a folder
that has been deleted. **Split tab view** follows the same rule. **Duplicate**
opens a session that starts as usual.

To choose every time, turn off **New splits continue the current session** in
[Settings → Tabs & panes](settings.md#tabs-panes). The buttons then read
**Add pane to the right** and **Add pane below**, as they do for a pane with no
session to continue, such as a file browser.

## Arranging panes

Right-click a tab and open **Pane layout**. Choose **Add pane to the right** or
**Add pane below** to pick a tool on the current host, a different host or a
running session. When a split already asks what to open, both **Add pane**
actions appear directly in the tab menu. With several panes on screen, **+**
on a pane's heading adds one beside that pane.
Press ++esc++ to cancel.
Tools opened from Rex or tmux belong to the host's group.

With two or more panes, open **Pane layout** to preview arrangements.

- **Columns** and **Rows** arrange the visible panes side by side or in a stack.
  **Main left** and **Main right** give the focused pane one side of the window.
  **Grid** is available with four or more panes.
- **Separate tabs** keeps the focused pane on screen. All tabs stay open.
- Drag a divider to resize. Double-click to even out a split, or use
  **Pane layout → Even out panes** for all of them. A focused divider also accepts arrow keys.

## Moving around

| Shortcut | Action |
| --- | --- |
| ++alt++ + arrow (++cmd+option++ + arrow on macOS) | Focus a neighbouring pane |
| ++ctrl+shift+o++ | Focus the next pane |
| ++alt+shift++ + arrow | Swap neighbouring panes, or move a tab to the next [tab view](#tab-views) or independent strip |
| ++ctrl+shift+z++ | Maximize the focused pane, or restore the panes |
| ++ctrl+shift+period++ / ++ctrl+shift+comma++ | Grow or shrink the focused pane |
| ++ctrl+shift+x++ | Close the pane |

If there is no pane in that direction, the shell receives the key.
On macOS, ++option+left++ and ++option+right++ always [move by word](terminal.md#protocols).

## Tabs

Right-click a tab or focus it and press ++shift+f10++. The menu acts on that
tab, even when another terminal is in front. Use ++right++ to open a submenu
and ++left++ to return. On the flag row, these keys move between colours.

| Action | How |
| --- | --- |
| Choose by number | Hold ++alt++ to see the numbers, then press 1–9. Use ++cmd++ on macOS. |
| Next or previous tab | ++ctrl+page-down++ / ++ctrl+page-up++ |
| Find a tab in a full strip | Right-click the arrow at either end of the strip to list all its tabs |
| Reorder | Drag the tab or use ++ctrl+shift+page-up++ / ++ctrl+shift+page-down++ |
| Rename | Double-click the title. Clear the name to restore the default. |
| Duplicate | ++ctrl+shift+d++ opens another session on that host |
| Pin or add a colour flag | Right-click the tab. Pinned tabs stay left and survive **Close other tabs**. |
| Move to another window with the live session and scrollback | Drag the tab there, or choose **Tab views & windows → Move to new window** |
| Start fresh in another window | Right-click → **Tab views & windows → Open in new window** |
| Close | ++ctrl+shift+w++ or ++cmd+w++ on macOS |

When there are no other tab views to move to or create, the window commands
are under **New window**. **Session actions** includes logging, saving output
and multi-execution. The numbers next to **Close other tabs** and **Close tabs
to the right** count the unpinned tabs each command will close.

<figure markdown="span">
  ![Terminal tab menu with Send special key expanded](../assets/screenshots/tab-menu.png#only-light){ .shadow }
  ![Terminal tab menu with Send special key expanded](../assets/screenshots/tab-menu-dark.png#only-dark){ .shadow }
  <figcaption>Send special key targets just this terminal, even during multi-execution.</figcaption>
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

Your own title takes priority. Hover to see the folder the terminal is in
and the address, which stays in workspaces, history and logs.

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
- Input typed while connecting reaches the session once it's ready. ++ctrl+c++
  [gives up connecting](connecting.md#connection-loss) instead.
- Closing a remote desktop, device workbench or console disconnects it.
  [Settings → Tabs & panes](settings.md#tabs-panes) has separate confirmation
  switches for these sessions and ordinary terminals.

### Closing Rex and tmux tabs

**×** asks whether to **Detach** (leave it running) or **End terminal** (stop
that terminal for everyone). ++enter++ detaches and ++esc++ cancels. The close-tab
shortcut and middle-click detach. For one-click detach, change
[Settings → Rex & tmux](settings.md#rex-tmux).

To detach all tabs of the same session in this window, right-click one of them
and open **Session actions**. **Detach all** shows how many tabs will detach.

The **…** menu beside the group name acts on the entire session.
**Detach session** closes its tabs in this window. **End session…** stops every
terminal in the session, including ones you haven't opened. This requires a connected tab.

## Independent tab strips

Turn off **Use one tab strip for all panes** in [Settings](settings.md#tabs-panes).
Now each pane has its own strip, and its **+** opens a new tab at once.
Moving a tab towards an empty side creates a pane,
and so does dropping it on the side of a pane. Drop it on a strip to add it there.

[Tab views](#tab-views) turn into panes when you turn the setting off. Each
pane a tab view showed keeps its place, and the other tabs of that tab view go
to its strip. A workspace saved with tab views opens the same way.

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
    last columns. Adding or closing sessions recalculates the grid. A maximized pane
    returns to the grid when this happens.

    Tiling persists in saved workspaces. Placing a tab manually, splitting,
    resizing, evening out panes or launching a host group ends automatic tiling.
    Choose **Tabs** to return to one pane with pinned tabs first.

## Default chord selection

Muxus leaves ++ctrl+w++ available to delete a word in the shell. On macOS,
++option++ with a character key still types the character for your keyboard layout.

Tab numbers follow strip order, including the tabs inside collapsed groups. With several
[tab views](#tab-views), the left one comes first. With independent
strips, the top or left pane comes first and each strip counts from left to right.
Use **Settings → Tabs & panes** to keep numbers visible.

Press ++ctrl+shift+slash++ to look up or change a shortcut.
See [keyboard shortcuts](../reference/keyboard-shortcuts.md) for all defaults.
