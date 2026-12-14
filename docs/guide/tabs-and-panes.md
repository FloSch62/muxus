---
icon: lucide/columns-3
---

# Tabs & panes

By default, one row shows every tab in the [workspace](workspaces.md). Tabs use a
muted shade of their host or flag colour, with a deeper tint on the active tab.

Click **Show tab groups** at the right end of the strip to group tabs by target.
Each Rex or tmux session gets its own group. Click the button again to
**Show all tabs ungrouped**. Switching views preserves your splits and folded groups.

<figure markdown="span">
  ![The web-01 group with a terminal beside its SFTP browser](../assets/screenshots/grouped-panes.png#only-light){ .shadow }
  ![The web-01 group with a terminal beside its SFTP browser](../assets/screenshots/grouped-panes-dark.png#only-dark){ .shadow }
  <figcaption>Click web-02 to switch hosts, or the split button beside its name to keep web-01 in view.</figcaption>
</figure>

Each group opens with its host's icon, or the tmux or Rex mark for a persistent session.
Its name and tabs share a rounded background, with the selected tab raised inside it. Click the group name to restore the split or a tab to
focus one pane. Standalone views such as Sessions and Host monitor appear outside the groups.

Each tab's icon shows what its pane holds: a terminal, files, port forwarding, source
control, workloads or host statistics. Hover over the group name to see what kind of
group it is: a tmux or Rex session, or the protocol of a desktop, workbench or console.

Closing an RDP or VNC desktop, a gNMI or NETCONF workbench, or a Telnet or serial
console disconnects that tab. The [Tabs & panes settings](settings.md#tabs-panes)
let you control the disconnect prompt separately from the terminal warning.

By default, **×** on a connected tmux or Rex tab or pane asks what to do. Choose
**Detach** to leave the terminal running, or **End terminal** to stop just that terminal
for everyone. Press ++enter++ to detach or ++esc++ to keep the tab open.

For one-click detach, set **Close button on tabs and panes** to **Detach** in
[Settings → Rex & tmux](settings.md#rex-tmux). The tab's right-click menu always offers
both actions.

Use the **…** beside a Rex or tmux group name to act on the whole session.

- **Detach session** closes the group's tabs in this window. The session keeps running.
- **End session…** stops the whole session for everyone, including terminals you
  haven't opened here. At least one tab in the group must be connected.

## Starting a session

Use **+** or ++ctrl+shift+t++ to open a **New tab**. Its search field has the keyboard:
type to narrow the list, or enter a destination such as `user@host:2222`. Move with
++arrow-up++ and ++arrow-down++, and press ++enter++ to open what is marked.

- The cards open something on this computer: a terminal, files, source control, workloads
  or a host monitor. Where Rex or tmux is installed, a card starts a session there.
- **Sessions** lets you resume a running Rex or tmux session.
- **Hosts** lists your saved hosts. A click opens a terminal, or the matching
  [RDP or VNC desktop](remote-desktop.md), [gNMI or NETCONF workbench](netconf-gnmi.md),
  or Telnet or serial console. Web hosts open in a separate window. A host marked
  **open** is brought to the front.

To start a new session on an SSH host, click the **Rex** or **tmux** icon at the end
of its row. Muxus keeps the icons visible for servers it has detected. Before the
first connection, hover over the host or type its address to see both options.
Hovering also reveals the file browser and port forwarding controls.

++esc++ clears what you typed, and closes the tab when the field is empty.

## Comparing hosts

If both hosts are open, select **Show tab groups** and click the split button beside the
second group's name to show it to the right of the focused group. Its **…** menu offers **Show to the right**
and **Show below**. Each group on screen keeps its tabs visible as you switch focus.

To put a group away, click the crossed-out eye beside its name or choose
**… → Move to background**. Its tabs stay open and the split button brings back
its layout. Clicking a background group's name replaces the focused group and
leaves its neighbours in place.

To connect to another host, click **Add pane to the right** or **Add pane below**
at the right end of the strip. In the new pane, choose a host under **Hosts** or
a session under **Sessions**. A host marked **open** keeps its current layout.

## Arranging panes

**Add pane to the right** and **Add pane below** open a **New pane** beside the focused
one, in the same group. Its cards are what the group's host offers: choose **SFTP** to
browse the host's files beside its shell, for example. What you choose takes the pane's
place. ++esc++ gives the pane back. A new pane in a Rex or tmux session offers another
terminal of the session, and the host's tools open in the host's own group.

**Layout**, beside the two, appears once there is more than one pane and previews the result before you choose. **Groups on screen**
rearranges whole groups in the workspace. The section named for the focused group rearranges
its panes. **Show panes as tabs** shows one member at a time. Click the group name or choose
**Show panes side by side** to restore the split layout with the last-used pane focused. This also works when a
pane is maximized. Drag a pane header onto another to swap positions. Dragging between
hosts swaps the two groups together with their panes.

Turn off **Use one tab strip for all panes** in [Settings → Tabs & panes](settings.md#tabs-panes)
for independent strips in each pane, as shown here.

<figure markdown="span">
  ![Three panes, each with its own tab strip](../assets/screenshots/panes.png#only-light){ .shadow }
  ![Three panes, each with its own tab strip](../assets/screenshots/panes-dark.png#only-dark){ .shadow }
  <figcaption>Three panes in one window, each with its own tab strip.</figcaption>
</figure>

## Splitting

++ctrl+shift+left++ / ++ctrl+shift+right++ / ++ctrl+shift+up++ / ++ctrl+shift+down++ splits
the focused pane toward that side. SSH can reuse the connection. For RDP, VNC, gNMI,
NETCONF and Telnet, the new pane starts a separate connection to the same target.
Turn off **New splits continue the current session** in
[Settings → Tabs & panes](settings.md#tabs-panes) to choose what to start.
Serial consoles always ask because a serial port supports one reader.

++alt+shift+equal++ and ++alt+shift+minus++ are alternative chords for the two most common
splits on Windows and Linux, and the two **Add pane** buttons do the same with the mouse.

## Moving around

| Chord | What happens |
| --- | --- |
| ++alt+left++ / ++alt+right++ / ++alt+up++ / ++alt+down++ (++cmd+option++ and an arrow on macOS) | Focus the pane in that direction, geometrically |
| ++ctrl+shift+o++ | Focus the next pane |
| ++alt+shift+left++ … | Swap neighbouring panes or groups in grouped mode, or move a tab between independent strips |
| ++ctrl+shift+z++ | Zoom the focused pane to the whole canvas, and back |
| ++ctrl+shift+period++ / ++ctrl+shift+comma++ | Grow / shrink the focused pane |
| ++ctrl+shift+x++ | Close the pane |

!!! tip "Focus keys fall through to the shell"

    ++alt+left++ moves focus **only when a pane sits to the left**. When there is none, the
    key is passed to the shell, so ++alt+left++ still moves a word in readline. On macOS,
    where ++option+left++ and ++option+right++ [jump by word](terminal.md#protocols) in
    every pane, focus moves with ++cmd+option+left++ … instead.

Drag a divider to resize it, double-click it to even the split, or give it focus and use
the arrows. **Even out panes** in **Layout** evens out the layout.

## Independent tab strips

The following tiling commands describe the window with grouping disabled.

**Arrange tabs**, the button after the split buttons in each tab strip, lays out all the
tabs of the window at once, and keeps them that way. The pane menu offers the same, also in
a pane too narrow for the button. Tiling gives each tab a pane of its own; the panes fill a
column from the top, then the next column, in the order of the tab numbers, so the numbers
stay the same. **Tile tabs vertically** sets them side by side, **Tile tabs horizontally**
stacks them, and both wrap into a grid as tabs are added:

| Open tabs | Tile tabs vertically | Tile tabs horizontally |
| --- | --- | --- |
| 2 or 3 | Side by side | Stacked |
| 4 | 2 columns of 2 | 2 columns of 2 |
| 6 | 3 columns of 2 | 2 columns of 3 |
| 8 | 4 columns of 2 | 2 columns of 4 |
| 10 | 3 columns: 3, 3 and 4 | 3 columns: 3, 3 and 4 |
| 12 | 4 columns of 3 | 3 columns of 4 |

Columns share the width evenly and the panes of a column share its height; when the tabs do
not divide evenly, the last columns take one more.

Tiling stays on, checked in both menus. A session opened from the sidebar, the quick
launcher or ++ctrl+shift+t++ gets a pane of its own at the end and the grid is laid out
again, as it is when a tab or a pane closes; a zoomed pane then goes back into the grid.
Zooming keeps tiling on. Adding a tab to a pane yourself, with the **+** of its strip or by
dropping a host or a tab on it, ends tiling, and so do splitting, moving a tab, dragging a
divider, growing or shrinking a pane, **Even out panes** and launching a host group: new
sessions join the focused pane again. **Tabs** puts all the tabs back in one pane, pinned
tabs first, and ends tiling too. A saved workspace keeps it.

Sessions keep running through all of this, and the focused tab keeps the focus. The three
commands are in the [quick launcher](quick-launcher.md) too; give them a chord in the
keyboard sheet.

## Tabs

A tab opens a session or a tool. To save space in the strip, choose **… → Hide tabs**
on any visible group with several tabs. Its name shows a pane count and its panes
stay on screen. **Show tabs** expands just that group again.

<figure markdown="span">
  ![The tab context menu](../assets/screenshots/tab-menu.png#only-light){ .shadow }
  ![The tab context menu](../assets/screenshots/tab-menu-dark.png#only-dark){ .shadow }
  <figcaption>The tab menu: pin, rename, duplicate, colour flag, open in a window, add to multi-exec, and reconnect.</figcaption>
</figure>

- **New tab**: ++ctrl+shift+t++, or the **+** in the strip.
- **Close** with ++ctrl+shift+w++ (++cmd+w++ on macOS). For tmux and Rex this shortcut
  detaches the tab, as does a middle-click. With **Close the tab when its shell exits** under
  [Settings → Tabs & panes](settings.md#tabs-panes), `exit` or ++ctrl+d++ closes the tab too.
- **Switch**: hold ++alt++ to reveal each tab's window-wide number, then use ++alt+1++ …
  ++alt+9++ to activate that exact tab wherever it lives. On macOS the key is ++cmd++:
  hold it for the numbers and use ++cmd+1++ … ++cmd+9++, because ++option++ with a number
  types a character on many keyboards. **Settings → Tabs & panes** can keep the numbers visible
  all the time. ++ctrl+pgup++ / ++ctrl+pgdn++ cycle through grouped tabs across the window, or within the focused independent strip.
- **Reorder or move**: ++ctrl+shift+pgup++ / ++ctrl+shift+pgdn++ reorders in the current
  strip. Drag a tab to an exact position in this strip, another split, or another Muxus
  window. A cross-window drop hands off the live terminal and restores its scrollback.
- **Pin**: choose **Pin tab** from the right-click menu. Pinned tabs stay at the left of the
  strip, keep their own drag order, and are preserved by **Close other tabs**.
- **Rename**: double-click the title. An empty name gives the tab back the one Muxus has
  for it.
- **Duplicate**: ++ctrl+shift+d++ opens a second session on the same host.
- **Colour flags** are available from the right-click menu. Tabs start with their host's
  colour if it has one. The colour tints each tab in an ungrouped strip and the group
  label in grouped view.
- **Open in new window**: opens the same profile as a fresh session in its own window.

A connected tab shows nothing about its connection. A ring takes the place of the icon
while a tab connects, an amber dot marks an interrupted connection, and a red dot with a
dimmed title one whose transport is gone. A dot at the tab's right edge marks output that
arrived while the tab was in the background; it gives way to the close button under the
pointer.

### Names of tabs opened by address

A tab of a saved host or an OpenSSH alias is called what the host is called. One opened by
its address, from a [link](hosts.md#opening-ssh-and-telnet-links) or by
[quick connect](hosts.md#search-and-quick-connect), has only the address, until the far end
says what it is called:

- **Telnet**: the title the far end sets for the terminal. The consoles of network labs
  such as PNETLab and EVE-NG set it to the name of the node, so the tab says **R3** in place
  of `192.168.1.10:30013`.
- **SSH**: the host in the title a shell sets at its prompt, `web01` for
  `alice@web01: ~/src`. Titles other programs set are left out.

Hover the tab for the address. Session history, log files and saved workspaces keep the
address, and a name you give the tab comes before all of this. A console that sends no title
keeps its address.

### Program status

Programs that report their state with OSC 7501, the Program Status Protocol, mark their
tab next to the title. Coding agents and some build and package tools do this:

| Mark | Meaning |
| --- | --- |
| A blue ring | The program is working; it fills up when the program reports progress |
| An amber question mark | The program is waiting for you: a permission, an answer or a sign-in |
| A green check | The program finished; shown until you switch to the tab |
| A red cross | The program failed; shown until you switch to the tab |

Hover the mark for what the program reported. Working and waiting end at the next shell
prompt or when the session ends. When several programs in one tab report, the tab shows the
most urgent one. Muxus answers the protocol's support query only while the feature is on;
turn it off with **Show program status on tabs** under
[Settings → Tabs & panes](settings.md#tabs-panes).

Grouped tabs are numbered in group order, including background groups. With independent
strips, the left or top branch comes first at every split, then tabs are numbered from left
to right in each strip.
Splitting, moving, reordering or closing tabs and panes recalculates the sequence immediately.
Every tab displays its sequential number; the first nine have default single-digit shortcuts.

## Interaction between panes and tabs

- Closing the **last tab of a split pane** closes the pane.
- In independent strips, moving a tab toward an empty side creates a pane.
- Layout changes never remount a terminal, so the shell, scrollback and SSH channel survive
  every split, close and move.
- Dragging a connected tab between **Muxus windows** transfers ownership of its running
  backend session; it does not start a second login.
- Keystrokes typed into a pane that is **still connecting** are delivered once it is ready.

## Default chord selection

Muxus takes as few keys from the shell as possible:

- ++ctrl+w++ deletes a word, and ++ctrl+2++ … ++ctrl+8++ send their control characters.
  Closing is therefore ++ctrl+shift+w++, and window-wide tab selection uses
  ++alt+1++ … ++alt+9++.
- On macOS, ++option++ with a character key types: `#` is ++option+3++ on a British
  keyboard, and `{` is ++option+8++ on a German one. Tab selection is therefore
  ++cmd+1++ … ++cmd+9++ there, and no default uses ++option++ with a character key.
- Chords follow the **character printed on the key cap**, so ++ctrl+shift+z++ is the key
  labelled `Z` on QWERTZ and AZERTY. Arrows and keys whose character a modifier mangles use
  their physical position.
- ++ctrl+plus++ / ++ctrl+minus++ / ++ctrl+0++ zoom the **terminal font** only. The interface
  scale is a [preference](settings.md) rather than a chord.

All commands share one keymap. Search it in the [quick launcher](quick-launcher.md), or
review and rebind it in the keyboard sheet (++ctrl+shift+slash++).

[The full list :octicons-arrow-right-24:](../reference/keyboard-shortcuts.md)
