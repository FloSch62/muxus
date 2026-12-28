---
icon: lucide/square-split-horizontal
---

# tmux sessions

[tmux](https://github.com/tmux/tmux/wiki) keeps programs running on the host
when you disconnect. Muxus uses your existing tmux configuration and can
open sessions you started with `tmux new`.

1. Connect to the host and expand it in **Hosts**.
2. Click the tmux session to open its panes as tabs.
3. Click **× → Detach** to leave the terminal running. Reopen it from the
   sidebar or use `tmux attach` from another terminal.

**End terminal** stops that pane for everyone. In the group's **…** menu,
**Detach session** closes the tabs here and **End session…** stops the whole session.

For one-click detach, change **Close button on tabs and panes** under
[Settings → Rex & tmux](settings.md#rex-tmux). Both session types use the
same [sidebar](rex.md#in-the-sidebar) and [refresh controls](rex.md#staying-up-to-date).

## What it needs

- **tmux 3.2 or newer on the host**, on the `PATH` or in `~/.local/bin`. Muxus was tested
  with tmux 3.2a, 3.4 and 3.8. An older tmux is listed with its sessions and says why
  tabs cannot attach to them.
- **An SSH host that Muxus connects to itself**, this computer, or on Windows a
  [WSL distribution](terminal.md#sessions-and-workloads-in-a-distribution). A host set to
  [system OpenSSH](../reference/ssh-config.md#system-openssh) lists its sessions, but a
  tab cannot attach to them: Muxus has no connection of its own to hold a pane open
  over, and the host says so in the Workloads panel.

Muxus runs `tmux` on the host as a command, as the user it logs in as, and talks to that
user's default server. A tab is shown through a client in control mode (`tmux -C`), the
way iTerm2 shows tmux: no port is opened on the host and no socket is forwarded. Servers
started with `tmux -L` or `tmux -S` are not looked for.

## What is what

| In tmux | In Muxus |
| --- | --- |
| A session | A session, listed beneath its host |
| A window | A window of the session in the [Workloads](environments.md) panel. In the sidebar, a window with one pane is its terminal |
| A pane | A terminal, which opens as a tab |

## In the sidebar

The **Hosts** panel lists a host's tmux sessions beneath the host, in the rows
[described for Rex](rex.md#in-the-sidebar). Each terminal shows its directory
while idle and a status icon when a program reports activity.

- The mark at the end of a row says what keeps the session: a grey tile with a green
  line for tmux, an amber tile with a prompt for Rex. A host that has both lists the
  sessions of both.
- tmux is installed nearly everywhere, so a host is listed for it only when its tmux
  keeps a session. A host with tmux and no session looks like any other host, and its
  context menu offers **Tools → New tmux session…**.
- While a tab is attached to a session, tmux tells Muxus what changes in it as it
  happens: a new name, a new window, a program that starts or ends. Once you close
  the last tab, the sidebar shows the last known sessions. To keep them up to date
  over SSH, enable [background monitoring](rex.md#staying-up-to-date) for the host.
- When tmux retains [program status](tabs-and-panes.md#program-status), the sidebar
  can show it even while detached. With tmux 3.8 and older, Muxus uses reports
  from attached tabs while program status is enabled.

**Tools → Look for Rex and tmux sessions** in a host's context menu reads a host without
connecting first, and :material-plus: **→ Add host… → Rex / tmux** adds one by name. See
[Adding a host](rex.md#adding-a-host).

## Opening a session

Click a session, or double-click it when hosts
[open with a double-click](hosts.md#opening-with-a-double-click). Every pane of the
session opens as a tab, with its screen and the scrollback tmux holds for it, drawn in
this window's colours and font. A full-screen program such as an editor is drawn as it
stands, with the shell's screen beneath it for when it exits.

**A window that is split opens split.** Its panes are laid out in Muxus as they are in
tmux, side by side or one above the other, at the same proportions. The panes of the
session's other windows open as tabs behind it. Of several split windows, the one tmux
has in front is laid out, or else the first.

The arrangement is taken once. Panes you move in Muxus afterwards stay where you put
them. Unfold the session to open one terminal alone.

## Splitting and duplicating

Splitting the pane of a tmux tab, with **Split right** or **Split down**, splits the
pane in tmux and opens the new half in the new pane of Muxus. Its shell starts in the
folder the pane you split is in. The split is tmux's own:

- Close the tabs, or quit Muxus, and open the session again: it comes back split the
  same way.
- `tmux attach` in another terminal shows the same panes in the same arrangement.

**Duplicate** opens a new terminal in a window of its own in the same session, and so
does **New terminal** in the session's menu. In the Workloads panel a terminal has **New
terminal to the right** and **New terminal below**.

tmux refuses to split a pane that is too small to be halved, and Muxus says so. With
[Settings → Tabs & panes](settings.md#tabs-panes) → **New splits continue the current session**
off, a split opens an empty pane as it does for any other tab.

## Sizes

A tmux window has one size, and its panes divide it among them. Muxus asks tmux to give
each pane the size of the tab that shows it:

- **A window with one pane** takes the size of its tab.
- **Panes of one window** are fitted to each other so that none is larger than its tab.
  Panes side by side are as tall as the one with the least room. A tab that has more
  room than its pane leaves the rest empty: beside two panes that are stacked, a tall
  pane ends a few lines above the bottom of its tab, because each of the two has a strip
  of tabs of its own.
- **Dragging a border** in Muxus resizes the panes in tmux.

When a pane's size is far from its tab's, the tab says so with the size in its corner,
such as `80×24`, and a pane larger than its tab scrolls. That happens when:

- **Another tmux client is attached** to the session. tmux gives a window the size of
  the client that was typed in last, so a terminal with `tmux attach` in it decides once
  you type there. The window is the tab's own again when that client detaches.
- **Panes of one window are far apart** in Muxus, such as one dragged into a small pane
  or another window. They still share one tmux window, and the smallest decides.
- **The host has tmux 3.2**, where a client has one size for all the windows it shows.
  From tmux 3.3 on, each window has the size of its own tabs.

## Names

- **A session** has the name it was started with, or the number tmux gave it. **Rename…**
  in its menu renames it for every client.
- **A window** is named after the program in it until it is given a name, as in tmux.
  **Rename…** on a window in the Workloads panel names it, and an empty name lets tmux
  name it after its program again.
- **A terminal** that has its window to itself is named through the window. A pane that
  shares a window has no name of its own in tmux, and goes by its program or the title
  its program set.

tmux reads `#` in a name as the start of a format, so Muxus asks for a name without it.

## Managing sessions

These act in tmux, so the changes are there for every client:

| Where | Action |
| --- | --- |
| Host | **Tools → New tmux session…** in the host's context menu starts a session with one shell and opens it. A name is optional. It starts the tmux server when none runs |
| Session | **New terminal**, **Rename…**, **End session…** |
| Window, in the Workloads panel | **Rename…**, **Close window…** |
| Terminal | **Close terminal…**, **Rename…** where it has its window to itself, and in the Workloads panel **New terminal to the right** and **New terminal below** |

Ending a session, closing a window and closing a terminal end the programs in them, so
Muxus asks first, and the tabs that showed them close.
[**Confirm before ending a Rex or tmux session or terminal**](settings.md#rex-tmux)
turns the question off and on.

## Connecting straight into tmux

**Tools → Connect in tmux session** in a host's context menu connects and attaches to the host's
first tmux session instead of opening a login shell, and starts a session when there is
none. Reconnect, or open the host this way again tomorrow, and you are back in the same
shell.

[Settings → Rex & tmux](settings.md#rex-tmux) → **New terminals** → **tmux sessions, where
available** makes every new terminal on a host with tmux a tmux session of its own, as
[**Rex sessions, where available**](rex.md#new-terminals-as-rex-sessions) does for Rex.
Each of the two applies where its server was found, and with **Ask** the
:material-plus: on a row offers every kind the host has: **New session**, **New Rex
session…** and **New tmux session…**. A normal session to a host whose terminals are
tmux sessions is **Connect without tmux** in its context menu.

## Coming back

A tab remembers which pane it shows. **Reconnect**, automatic reconnection and restoring
a [workspace](workspaces.md) return to that pane, with its program where it was. A tab
that comes back by itself only attaches: when its pane or its session has ended
meanwhile, it says so and waits for you, and a key or **Reconnect** gives it a shell
again, in a new window of the session, or in a new session of the same name when the
session is gone.

After the host restarted, tmux has a new server and nothing of the old one. A tab finds
its session again by its name when one of that name was started since.

## Beside other tmux clients

Muxus is one more client of the session, and the others keep working:

- What you type in a tab and what you type in a terminal with `tmux attach` reach the
  same pane, and both show what it prints.
- Muxus does not move the window tmux has in front, nor the pane other clients type
  into: a split or a new window it makes stays in the background there.
- `tmux list-clients` lists Muxus's client for each session it has tabs on. It ends when
  the last of those tabs closes.

## What is different in a tmux tab

- The shell runs inside tmux, not in a session Muxus started. The host's remote command,
  startup command and login sequence do not apply, and neither does Muxus's shell
  integration: command marks only show when the shell in the pane reports them itself.
- The current directory comes from tmux, which knows the folder of the program in each
  pane. The [file browser](files.md) and [source control](source-control.md) follow it
  in any shell, up to a second after the shell changed directory.
- tmux's prefix key, its key bindings and its status line belong to its own clients. In
  a tab every key goes to the program, and scrolling back, selecting and searching are
  Muxus's.
- Programs see the terminal tmux gives them (`TERM` is tmux's), and what they ask the
  terminal is answered by tmux. A shell that Muxus starts in tmux, in a new session,
  window or pane, has `COLORTERM=truecolor` set, because a tab draws 24-bit colour
  whatever tmux's `TERM` says. Muxus also defaults `PI_IMAGE_PROTOCOL=kitty` and
  `PI_HYPERLINKS=1` for [inline images and links](graphics.md#inline-previews-in-full-screen-programs).
  Values set in the tmux server or session take precedence. Existing panes keep
  their environment. Some programs hold back to 256 colours whenever they run inside tmux, and have
  a variable of their own that says more get through. Muxus sets the one it knows of for
  the shells it starts.
- The scrollback drawn when attaching is what tmux holds for the pane, which its
  `history-limit` decides.
- A pane whose program ends is closed by tmux, and its tab says that it has ended. The
  program's exit status is not shown.
- Each session with a tab open takes one channel of the SSH connection, shared by all
  its tabs. A host that allows very few (`MaxSessions`) says so when a session cannot be
  attached, and still lists what it has.

## Permissions and privacy

Muxus runs `tmux` on the host as the user it logs in as. Looking at a host never starts
a tmux server: one is started with **New tmux session…**, with **Connect in tmux
session**, and when a tmux tab connects and finds none. On a session it starts for a
tab, Muxus sets one option of its own, `@muxus-start`, so that a tab that asks twice
gets one session. The list of sessions is kept on this computer with the rest of the
window's state: names, titles, programs and directories, never what a pane printed.
Nothing is sent anywhere but to the host.
