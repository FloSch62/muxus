---
icon: lucide/square-terminal
---

# Rex sessions

[Rex](https://www.superlogical.com/rex/) is a terminal server: it keeps shells and the
programs in them running on a host, grouped into sessions, whether or not anything is
looking at them. Muxus lists those sessions in the sidebar, like saved hosts, and opens
their terminals as tabs. Closing a tab, or losing the connection, leaves the terminal
running, and opening it again shows its screen as it is now.

Muxus is a client only. It does not ship Rex and installs nothing: you install Rex
yourself, on a host or on this computer, and Muxus finds it there.

<figure markdown="span">
  ![The Sessions panel listing the Rex sessions of build-01 above the saved hosts](../assets/screenshots/rex.png#only-light){ .shadow }
  ![The Sessions panel listing the Rex sessions of build-01 above the saved hosts](../assets/screenshots/rex-dark.png#only-dark){ .shadow }
  <figcaption>The Rex sessions of a host in the sidebar, with what the programs in them report.</figcaption>
</figure>

## What it needs

- **Rex on the host**, with `rex` on the `PATH` or in `~/.local/bin`. Muxus speaks
  revision 37 of Rex's API and was tested with the Rex 1.0.2 preview. A server that speaks
  no revision Muxus does is listed with that as its error.
- **An SSH host that Muxus connects to itself**, or this computer. A host set to
  [system OpenSSH](../reference/ssh-config.md#system-openssh) cannot be used: Muxus has no
  connection of its own to it.
- **An SSH server that allows connections to Unix sockets**, which OpenSSH does unless
  `AllowStreamLocalForwarding` is turned off. When it is, the host says so in place of
  its sessions.

Rex listens on a Unix socket in the user's home. Muxus reaches it through an SSH
connection, the way `ssh -L` reaches a socket, so no port is opened on the host and
nothing is exposed to the network. Each user has their own server, and Muxus sees the one
of the user it logs in as. On this computer it opens the socket directly.

## In the sidebar

The **Sessions** panel lists Rex sessions above the saved hosts, one group per host that
has Rex, **This computer** included. They stay there: a Rex session runs on whether or not
anything is connected to its host, so Muxus keeps the list between runs and shows it
again the moment the window opens.

- A session with one terminal is one row, with the program that runs in it and its
  directory. A session with several says how many, and its chevron unfolds them.
- Programs that report their state with the [Program Status Protocol](terminal.md)
  (OSC 7501) show it on the row: **waiting for you** in amber, **working** with its
  progress, **failed** or **done**. A session shows the most urgent state among its
  terminals, so a glance tells you which one needs you.
- A session that has several tabs open in this window shows their number.
- The chevron beside a host folds its sessions away, and the search box filters sessions
  along with hosts.

A host where Rex is installed but no server runs says **The Rex server is not running**.
**Start** starts it, as `rex server start` would.

The same sessions are in the [Workloads](environments.md) panel, beside the host's
containers and ports, with their windows and every action on them, and in the
[quick launcher](quick-launcher.md): ++ctrl+k++ and a session name opens it.

## Adding a host

Muxus looks for Rex whenever it [looks at a host](environments.md#when-muxus-looks): on
this computer when the window opens, and on an SSH host when a session to it connects. A
host it finds Rex on is added to the list by itself.

To add one without connecting first:

- :material-plus: **→ New host… → Rex**, beside SSH, Telnet and the other kinds. Name
  **This computer**, pick an SSH host of the sidebar, or type a destination the way you
  would for `ssh`, such as `alice@build-01`. Muxus connects, asking what the login needs,
  reads the Rex server and lists its sessions. A host without Rex is said to have none
  and is not added.
- **Look for Rex sessions** in a host's context menu does the same for that host.

A destination typed here uses your SSH configuration and nothing else. A host that needs
a key, a port or a jump host of its own is saved as an SSH host first and then picked by
name.

**Remove from the sidebar** in a host's :material-dots-horizontal: menu takes its
sessions out of the list and lets go of the connection. Nothing changes on the host.
**Show its Rex sessions in the sidebar** in the host's context menu brings them back, and
so does the pin on the host's Rex line in the Workloads panel.

## Staying up to date

To show sessions as they are now, Muxus keeps a connection to each listed host. It has no
terminal, and it is shared with the tabs you open, so opening a session starts at once
and does not log in again.

- **A host whose login asks nothing**, such as one with a key in the agent, is connected
  in the background when the window opens and again whenever the connection drops.
- **A host whose login needs you** (a password, a one-time code, a passphrase, a new host
  key, a security key to touch) is never connected in the background, so no prompt appears
  that you did not ask for. Its row shows :material-key-outline:. Click it, choose
  **Sign in…**, or open one of its sessions, and Muxus asks once in the window. A login
  you made in a tab or in the Workloads panel is kept for the list as well.
- **A host that cannot be reached** shows :material-cloud-off-outline: with the reason.
  Muxus tries it again by itself, after 15 seconds at first and then less and less often,
  and at once when the computer comes back online or you return to the window, for
  instance after joining a VPN. **Try again** in the host's menu does it now.

A host that is not connected keeps its sessions in the list, greyed, with how long ago
they were read: **Rex · 5 min ago**.

**Disconnect** in the host's menu closes the connection and leaves it closed until you
ask for the host again. Tabs keep their own connection, and the list stays current
through it while one is open.

**Settings → Behavior → Keep Rex sessions up to date** turns the background connections
off. The list then follows the tabs you have open and the hosts you connect to by hand.

## Opening a session

Click a session, or double-click it when hosts
[open with a double-click](hosts.md#opening-with-a-double-click). The tab shows the
terminal's screen and its scrollback, drawn in this window's colours and font, and from
then on everything the program prints. What you type goes to the program. The tab is an
ordinary Muxus tab: it splits, searches, logs, mirrors input and is saved with the
[workspace](workspaces.md).

**A session with several terminals** opens with its layout: each terminal of the
session's active window gets a pane, split and sized as on the server. The arrangement is
taken once. Panes you move in Muxus afterwards stay where you put them, and so do the
ones other clients move on the server. Unfold the session to open one terminal alone.

A session that is already open in this window comes to the front instead of opening a
second time.

A tab is titled after its session, and after the program in its terminal too when the
session has several. The title follows the session when it is renamed and the program
when another one runs, until you give the tab a title of your own.

**From a list that is not current.** When nothing is connected to the host, Muxus
connects and reads it before it opens anything. A session that has ended since is said
to be gone, and nothing is started under its name. One that changed opens as it is now.

**Splitting and duplicating.** Two tabs on one terminal would only mirror each other, so
splitting the pane of a Rex tab asks the server for a new terminal on that side of the
one you are in, and opens it in the new pane. The split exists on the server too, so
another client sees the same two terminals side by side. **Duplicate** opens a new
terminal in a window of its own in the same session. With
[Settings → Keyboard](settings.md#keyboard) → **New splits continue the current session**
off, a split opens an empty pane as it does for any other tab.

## Closing tabs

**Closing a tab detaches.** The terminal and its program keep running on the host. The
same holds when the connection drops or Muxus quits.

A session opened with its layout is several tabs, and they close together:

- The :material-close: on the session's row closes its tabs.
- The context menu of one of its tabs has **Close the tabs of this Rex session**.
- The :material-close: on a host's row closes the tabs of all its sessions.

None of these ends anything on the server. To end a terminal or a session, see
[Managing sessions](#managing-sessions).

## Connecting straight into Rex

Once Muxus has found Rex on a host, the host's context menu in the sidebar offers
**Connect in Rex session**. It connects and attaches to the host's first session instead
of opening a login shell, starting the server and a session when there is none. The
result is a shell that survives the connection: reconnect, or open the host this way
again tomorrow, and you are back in the same terminal with the same program running.

## Coming back

A tab remembers which terminal it shows. **Reconnect**, automatic reconnection and
restoring a [workspace](workspaces.md) all return to that terminal, with its program
where it was. This is the difference from a plain SSH tab, which gets a new shell. A
workspace with Rex tabs is a view of sessions that run without it: open it on Monday and
the panes show what the programs did over the weekend.

A tab that comes back by itself, with its workspace or after the connection dropped,
only attaches. It starts nothing on the server. When its terminal or its whole session
has ended meanwhile, the tab says so and waits for you, so a session you ended somewhere
else is not started again behind your back. Pressing a key in the tab, or **Reconnect**,
gives it a shell again:

- The program in it exited, or the terminal was closed on the server: a new terminal in
  the same session.
- The whole session ended, or the host was restarted: the session is started again
  under its name, and each of its tabs that you reconnect gets a terminal in it.

After a host restart, **Reconnect all** in the workspace dialog brings every session of
the workspace back at once.

## Managing sessions

These act on the server, so the changes are there for every client:

| Where | Action |
| --- | --- |
| Host | :material-plus: **New session** starts a session with one shell and opens it. A name is optional |
| Session | **New terminal**, **Rename…**, **End session…** |
| Window, in the Workloads panel | **Close window…** |
| Terminal | **Close terminal…**, and in the Workloads panel **New terminal to the right** and **New terminal below** |

A new terminal split off from one that is open in a tab opens in a pane beside that tab.
Ending a session, closing a window and closing a terminal end the programs in them, so
Muxus asks first. The tabs that showed them close.

## Sharing a terminal with other clients

A terminal on the server has one size, and one client at a time decides it. Muxus takes
the terminal when a tab attaches, when the pane is resized and when you type, so the
window you are working in is the one the program is laid out for. Another client that
shows the same terminal, such as Rex's own app, sees the same screen and may show it
letterboxed or wrapped until it takes the terminal back.

The colours travel the same way: the server tells programs that ask for the foreground
and background colour what this window uses, so a program that picks a light or dark
theme picks the right one.

## What is different in a Rex tab

- The shell runs inside Rex, not in a session Muxus started. The host's remote command,
  startup command and login sequence do not apply, and neither does Muxus's shell
  integration: command marks and the current directory only show when the shell in the
  terminal reports them itself.
- `LocalForward` and the other forwards of the host's SSH configuration are started by
  an ordinary session to the host, not by a Rex tab.
- Questions a program asks the terminal, such as its name or the cursor position, are
  answered by the Rex server. Muxus stays silent, so the program gets one answer.
- Scrollback up to about 3 MB is drawn when attaching. A longer history stays on the
  server; its newest part is what you see.
- **Send BREAK** is not available.
- A status a program reported stays until the program reports another. A program that
  ends while it said it was waiting leaves its terminal marked as waiting.
- Reading the sessions takes a channel of the SSH connection beside the terminals. A host
  that allows very few (`MaxSessions`) may show its sessions as last read while tabs are
  open, and says so.
- Only the server on the host itself is reached, through SSH or on this computer. A Rex
  server published under a URL is not something Muxus connects to.

## Permissions and privacy

Muxus asks the host's `rex` where its server listens (`rex server status`) as the user
it logs in as, and talks to that user's server only. Looking at a host never starts a
server. One is started with **Start**, with **Connect in Rex session**, and when a Rex
tab connects and finds none running. The list of sessions is kept on this computer with
the rest of the window's state: names, titles, programs and directories, never what a
terminal printed. Nothing is sent anywhere but to the host.
