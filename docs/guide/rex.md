---
icon: lucide/square-terminal
---

# Rex sessions

[Rex](https://www.superlogical.com/rex/) is a terminal server: it keeps shells and the
programs in them running on a host, grouped into sessions, whether or not anything is
looking at them. Muxus lists those sessions in the sidebar, beneath the host they run on,
and opens their terminals as tabs. Closing a tab, or losing the connection, leaves the
terminal running, and opening it again shows its screen as it is now.

Muxus is a client only. It does not ship Rex and installs nothing: you install Rex
yourself, on a host or on this computer, and Muxus finds it there.

<figure markdown="span">
  ![The Sessions panel listing the Rex sessions of build-01 beneath the host](../assets/screenshots/rex.png#only-light){ .shadow }
  ![The Sessions panel listing the Rex sessions of build-01 beneath the host](../assets/screenshots/rex-dark.png#only-dark){ .shadow }
  <figcaption>The Rex sessions of a host beneath it in the sidebar, with what the programs in them report.</figcaption>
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

The **Sessions** panel lists what runs on a host beneath the host: its Rex sessions, and
the [tabs open to it](hosts.md#what-runs-on-a-host), as rows of one kind in the host's
folder. **Local terminal** lists the Rex sessions of this computer the same way. The
chevron beside a host folds its rows away, and the fold is kept.

Rex sessions stay listed: a session runs on whether or not anything is connected to its
host, so Muxus keeps the list between runs and shows it again the moment the window
opens.

- The mark before a name says how the row stands: a green dot when it is open in a tab of
  this window, a green ring when it runs without one, and a grey ring when it is shown as
  it was last read.
- Programs that report their state with the [Program Status Protocol](terminal.md)
  (OSC 7501) show it on the row: **waiting for you** in amber, **working** with its
  progress as a ring, **failed** or **done**. A session shows the most urgent state among
  its terminals, so a glance tells you which one needs you.
- A session with one terminal is one row, with the program that runs in it and its
  directory. A session with several says how many, and its chevron unfolds them. A
  terminal is named after the title its program gave it, or else after the program. A
  title that is only the shell prompt's `user@host: directory` is left out: the row is
  beneath its host already, with the directory beside it.
- A session that has several tabs open in this window shows their number.
- The small Rex mark at the end of a row tells a Rex session from an ordinary tab to the
  host: the session keeps running when its tab closes.

A narrow sidebar keeps the names. What follows a name is left out, whole, when there is
no room for it, and the colour of the mark still says what the program reports.

The sessions of a host are listed in the order the server has them until you arrange
them: drag a session above or below another one of the same host, press ++alt+up++ or
++alt+down++ on it, or choose **Move up** or **Move down** in its menu. The order is
kept for that host, and a session started later is listed after the ones you arranged.

The [hosts tab](hosts.md#the-hosts-tab) lists the same sessions, in the same order, on
the card or beneath the table row of their host.

**_n_ active** in the strip under the search box counts the hosts something runs on, a
Rex session or a tab of this window. Click it to show only those, and again for every
host. The search box finds sessions by their name and by the program, title and
directory of their terminals, and shows them under their host.

A host where Rex is installed but no server runs says **Start Rex** on its row. It starts
the server, as `rex server start` would.

The same sessions are in the [Workloads](environments.md) panel, beside the host's
containers and ports, with their windows and every action on them, and in the
[quick launcher](quick-launcher.md): ++ctrl+k++ and a session name opens it.

## Adding a host

Muxus looks for Rex whenever it [looks at a host](environments.md#when-muxus-looks): on
this computer when the window opens, and on an SSH host when a session to it connects. A
host it finds Rex on lists its sessions from then on.

To read a host without connecting first:

- :material-plus: **→ New host… → Rex**, beside SSH, Telnet and the other kinds. Name
  **This computer**, pick an SSH host of the sidebar, or type a destination the way you
  would for `ssh`, such as `alice@build-01`. Muxus connects, asking what the login needs,
  reads the Rex server and lists its sessions. A host without Rex is said to have none
  and is not added.
- **Look for Rex sessions** in a host's context menu does the same for that host.

A destination that was only typed is no host of the sidebar, so it has no folder to be
in. It is listed above the folders, under **Rex hosts not saved**, with its sessions
beneath it like any other host. **Save as host** on its row opens the
[host editor](adding-hosts.md) filled in with it, and once saved the host and its
sessions move to the folder you gave it.

A destination typed here uses your SSH configuration and nothing else. A host that needs
a key, a port or a jump host of its own is saved as an SSH host first and then picked by
name.

**Hide its Rex sessions** in a host's context menu takes its sessions out of the list
and lets go of the connection. Nothing changes on the host. **Show its Rex sessions** in
the same menu brings them back, and so does the pin on the host's Rex line in the
Workloads panel. A host that is not saved has **Remove from the sidebar** in its place.

## Staying up to date

To show sessions as they are now, Muxus keeps a connection to each host that lists some.
It has no terminal, and it is shared with the tabs you open, so opening a session starts
at once and does not log in again. You do not connect to the host first.

- **A host whose login asks nothing**, such as one with a key in the agent, is connected
  in the background when the window opens and again whenever the connection drops.
- **A host whose login needs you** (a password, a one-time code, a passphrase, a new host
  key, a security key to touch) is never connected in the background, so no prompt appears
  that you did not ask for. Its row says **Sign in**. Click that, or open one of its
  sessions, and Muxus asks once in the window. A login you made in a tab or in the
  Workloads panel is kept for the list as well.
- **A host that cannot be reached** says **Unreachable · retry** in amber, with the
  reason when you point at it. Muxus tries it again by itself, after 15 seconds at first
  and then less and less often, and at once when the computer comes back online or you
  return to the window, for instance after joining a VPN. Click **retry** to try now.

A host that is not connected keeps its sessions beneath it, greyed, and its row says how
long ago they were read: **read 5 min ago**. One that has simply not been connected yet
shows :material-link-off: at the end of its row, which connects and reads it. While a
connection is being made the row shows a spinner, and a click on it stops the attempt.

Opening a greyed session needs no step before it: Muxus connects, reads the host and
attaches, as described under [Opening a session](#opening-a-session).

**Disconnect from Rex** in the host's context menu closes the connection and leaves it
closed until you ask for the host again. Tabs keep their own connection, and the list
stays current through it while one is open.

**Settings → Behavior → Keep Rex sessions up to date** turns the background connections
off. The list then follows the tabs you have open and the hosts you connect to by hand.

## Opening a session

Click a session, or double-click it when hosts
[open with a double-click](hosts.md#opening-with-a-double-click). The tab shows the
terminal's screen and its scrollback, drawn in this window's colours and font, and from
then on everything the program prints. What you type goes to the program. The tab is an
ordinary Muxus tab: it splits, searches, logs, mirrors input and is saved with the
[workspace](workspaces.md).

**A session with several terminals** opens all of them. The window the session shows on
the server opens with its layout: each of its terminals gets a pane, split and sized as
on the server. The terminals of the session's other windows open as tabs behind it, in
the server's order, as those windows are behind the one in front there too. The
arrangement is taken once. Panes you move in Muxus afterwards stay where you put them,
and so do the ones other clients move on the server. Unfold the session to open one
terminal alone.

A session that is already open in this window comes to the front instead of opening a
second time. When only some of its terminals are open, a click on the session opens the
rest beside them.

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
- The :material-close: on a host's row closes every tab open to the host. Its Rex
  sessions keep running. An ordinary session to the host ends with its tab, so Muxus asks
  first when one is still connected.

Closing the tab of a Rex session ends nothing on the server. To end a terminal or a
session, see [Managing sessions](#managing-sessions).

## Connecting straight into Rex

Once Muxus has found Rex on a host, the host's context menu in the sidebar offers
**Connect in Rex session**. It connects and attaches to the host's first session instead
of opening a login shell, starting the server and a session when there is none. The
result is a shell that survives the connection: reconnect, or open the host this way
again tomorrow, and you are back in the same terminal with the same program running.

## New terminals as Rex sessions

[Settings → Behavior](settings.md#behavior) → **New terminals** decides what opening a
terminal starts, and what the :material-plus: on a row does:

| New terminals | A click on a host, and every other way to open a terminal | The :material-plus: on a row |
| --- | --- | --- |
| **Ask** (the default) | A normal terminal | Asks, where the host can start a Rex session: **New session** or **New Rex session…** |
| **Normal** | A normal terminal | A normal terminal |
| **Rex sessions, where available** | A Rex session where Rex was found | A Rex session where Rex was found |

A host Muxus has not found Rex on has one kind of terminal, so its :material-plus: never
asks and always opens a normal one.

Set to **Rex sessions, where available**, every new terminal on a host Muxus has found
Rex on is a Rex session:

- A click on the host or on **Local terminal**, ++enter++ in the search field, the
  [quick launcher](quick-launcher.md), the choices of an empty tab, **New session** in the
  list of a host's open tabs and launching a folder all start a session of its own on the
  host's Rex server, and start the server when it is not running. The server names the
  session, and the tab takes that name. Each new terminal is another session. To go back
  into one that already runs, click it beneath its host.
- A host Muxus has not found Rex on gets a normal terminal. That includes a host you
  connect to for the first time: Rex is looked for once a session is connected, so the
  first terminal there is a normal one. It also includes a host whose Rex sessions you
  [took out of the list](#adding-a-host).
- The :material-plus: on a row starts a Rex session too, without a question. A normal
  session to such a host is **Connect without Rex** in the host's context menu, and on
  this computer **New terminal** in the context menu of **Local terminal**.
- A saved [local shell](settings.md#local-shells), a host that opens in a container or a
  virtual machine, the connection the file browser opens for itself and every host that
  is not an SSH host are left as they are.

The choice is one for the whole app, is kept in [backups](settings.md#backup-data) and
applies to every window.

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
| Host | **New Rex session…** in the host's context menu starts a session with one shell and opens it. A name is optional. The :material-plus: on the host's row offers it too, beside **New session** (**New terminal** on this computer), unless [new terminals](#new-terminals-as-rex-sessions) are set to one kind: then it opens that kind without asking |
| Session | **New terminal**, **Rename…**, **End session…** |
| Window, in the Workloads panel | **Close window…** |
| Terminal | **Close terminal…**, and in the Workloads panel **New terminal to the right** and **New terminal below** |

A new terminal split off from one that is open in a tab opens in a pane beside that tab.
Ending a session, closing a window and closing a terminal end the programs in them, so
Muxus asks first. The tabs that showed them close. Tick **Don't ask again** in the
question to end them without it from then on;
[**Confirm before ending a Rex session or terminal**](settings.md#behavior) brings it
back.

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
server. One is started with **Start Rex**, with **Connect in Rex session**, and when a
Rex tab connects and finds none running. The list of sessions is kept on this computer with
the rest of the window's state: names, titles, programs and directories, never what a
terminal printed. Nothing is sent anywhere but to the host.
