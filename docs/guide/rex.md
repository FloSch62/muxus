---
icon: lucide/square-terminal
---

# Rex sessions

[Rex](https://www.superlogical.com/rex/) is a terminal server: it keeps shells and the
programs in them running on a host, grouped into sessions, whether or not anything is
looking at them. Muxus lists those sessions in the sidebar, beneath the host they run on,
and opens their terminals as tabs. Detaching a tab or losing the connection leaves the
terminal running, and opening it again shows its screen as it is now.

Muxus is a client only. It does not ship Rex and installs nothing: you install Rex
yourself, on a host or on this computer, and Muxus finds it there.

The sessions of [tmux](tmux.md) are listed and opened the same way, beside those of Rex
on a host that has both. That page says what is different for them.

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
  its terminals, so a glance tells you which one needs you. Point at the state to read
  what the program said, and what it waits for when it told: your permission, an answer,
  or a sign-in.
- A session with one terminal is one row, with what runs in it and its directory. A
  session with several says how many, and its chevron unfolds them. A terminal goes by
  the [name it was given](#names), or else by the [title its program set](#titles), or
  else by the program. A title that is only the shell prompt's `user@host: directory`
  is left out: the row is beneath its host already, with the directory beside it.
- A session that has several tabs open in this window shows their number.
- The small Rex mark at the end of a row tells a Rex session from an ordinary tab to the
  host: the session keeps running when you detach its tabs.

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
host. The search box finds sessions by their name and by the name, program, title and
directory of their terminals, and shows them under their host.

A host where Rex is installed but no server runs says **Start Rex** on its row. It starts
the server, as `rex server start` would.

The same sessions are in the [Workloads](environments.md) panel, beside the host's
containers and ports, with their windows and every action on them, and in the
[quick launcher](quick-launcher.md): ++ctrl+k++ and a session name opens it.

## Names

Everything in Rex can be named, by you or by a program that runs in a terminal, and
Muxus shows those names wherever it lists a session:

- **A session** has the name it was started with, or one Rex made up for it. A program
  can rename the session it runs in with `rex session rename 'fix-login-redirect'`, and
  tools that were set up with `rex skill setup --session-naming` do that by themselves
  once they know what they are working on.
- **A window** is named with `rex window new Tests` or `rex window rename`. A terminal
  that has such a window to itself is listed under the window's name.
- **A terminal** is named with `rex split --label Logs` or `rex block rename`.

A name comes before anything the program in the terminal says about itself: the row and
the tab of a terminal named **Logs** say Logs, whatever runs in it. What Rex calls a
window or a terminal nobody named (`Window ddea9ec8`, `shell`) is not shown as a name.
The Workloads panel numbers such windows in the order the session has them, and the
terminal goes by its program.

**Rename…** in the menu of a session, a window or a terminal names it from Muxus, for
every client. An empty name takes a window's or a terminal's name away again.

### Titles

A program that sets the title of its terminal says what it is doing, the way it does for
the tab of any terminal program: an editor its file, a tool the task it is working on.
Muxus shows that title where the terminal has no name of its own: on its row, and in its
tab after the session's name, as in **polished-forest · Fix the login redirect**. A tool
that was not set up to rename its session is still told apart by what it works on.

- The Rex server says who set a title. One a shell wrote at its prompt, `user@host:
  directory` or the directory alone, only says where the shell is and is left out, and
  the row shows the program and the directory. The same words from another program are
  kept: in a terminal where you ran `ssh`, `alice@db-01: ~` is where that terminal is
  now.
- A mark a program puts ahead of its title to show how it stands, such as a star while
  it rests and a spinner while it works, is left out. What the program reports about
  itself is on the row [as its state](#in-the-sidebar).
- A title that says the same as the session's name is not repeated after it.

**A program is called by the name it was started by.** Many tools are a link in a `bin`
directory to a file kept under its version number, and `vim` is often `vim.basic`. The
row says `vim` and the tool's name, not `vim.basic` or `2.1.340`, and for a script an
interpreter runs it names the script.

**A rename shows at once.** While a tab is attached to a session, the Rex server tells
Muxus what changes in it as it happens: a new name for the session, a window or a
terminal, a program that starts or ends, a title, what a program reports. The tab's
title, the rows beneath the host and the hosts tab follow within a moment, also while the
sidebar is hidden or the window is in the background. A tab you gave a title of your own
keeps it. Sessions that have no tab open are read every few seconds while a list shows
them.

## Adding a host

Muxus looks for Rex whenever it [looks at a host](environments.md#when-muxus-looks): on
this computer when the window opens, and on an SSH host when a session to it connects. A
host it finds Rex on lists its sessions from then on.

To read a host without connecting first:

- :material-plus: **→ New host… → Rex / tmux**, beside SSH, Telnet and the other kinds.
  Name **This computer**, pick an SSH host of the sidebar, or type a destination the way
  you would for `ssh`, such as `alice@build-01`. Muxus connects, asking what the login
  needs, reads the Rex server and the host's [tmux](tmux.md), and lists their sessions.
  A host that has neither, or a tmux that keeps no session, is said to have none and is
  not added.
- **Look for Rex and tmux sessions** in a host's context menu does the same for that
  host.

A destination that was only typed is no host of the sidebar, so it has no folder to be
in. It is listed above the folders, under **Session hosts not saved**, with its sessions
beneath it like any other host. **Save as host** on its row opens the
[host editor](adding-hosts.md) filled in with it, and once saved the host and its
sessions move to the folder you gave it.

A destination typed here uses your SSH configuration and nothing else. A host that needs
a key, a port or a jump host of its own is saved as an SSH host first and then picked by
name.

**Hide its Rex sessions** in a host's context menu takes its sessions out of the list
and lets go of the connection. Nothing changes on the host. **Show its Rex sessions** in
the same menu brings them back, and so does the pin on the host's Rex line in the
Workloads panel. On a host that keeps sessions in tmux, the entries name tmux, or both. A host that is not saved has **Remove from the sidebar** in its place.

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

**Settings → Rex & tmux → Keep Rex and tmux sessions up to date** turns the background connections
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

A tab is titled after its session, and after what its terminal is called: the
[name](#names) the terminal or its window was given, or else the [title](#titles) its
program set. A terminal that is called nothing is told from the others of its session by
its program, and one that has the session to itself needs no telling. The title follows
the session when it is renamed, by you or by a program in it, and the program's title
and the program as they change, until you give the tab a title of your own; renaming the
tab to nothing takes yours away again.

What the programs in a terminal [report about themselves](terminal.md) is on the tab
from the moment it attaches: a tab opened on a terminal whose program has been waiting
for you for an hour says so, without the program having to report again.

**From a list that is not current.** When nothing is connected to the host, Muxus
connects and reads it before it opens anything. A session that has ended since is said
to be gone, and nothing is started under its name. One that changed opens as it is now.

**Splitting and duplicating.** Two tabs on one terminal would only mirror each other, so
splitting the pane of a Rex tab asks the server for a new terminal on that side of the
one you are in, and opens it in the new pane. The split exists on the server too, so
another client sees the same two terminals side by side. **Duplicate** opens a new
terminal in a window of its own in the same session. With
[Settings → Tabs & panes](settings.md#tabs-panes) → **New splits continue the current session**
off, a split opens an empty pane as it does for any other tab.

## Links a program asks to open

A terminal on a far host has no browser to open. Rex gives the programs in its terminals
one: `rex open https://example.com` asks the client that shows the terminal to open the
link, and every Rex terminal has `rex-open` set as its `$BROWSER`, so a command-line tool
that opens a page to sign you in asks the same way without knowing about Rex.

Muxus opens such a link in the browser of this computer, after asking:

- The question names the tab, the site the link leads to and the whole link. **Open**
  opens it. Tick **Open links from Rex terminals without asking** to skip the question
  from then on.
- **A link to the host itself**, such as `http://localhost:3000` or
  `http://0.0.0.0:8001`, would lead nowhere on this computer, as with a
  [link a server prints](tunnels.md#links-a-server-prints) and you click. Muxus first
  [forwards](tunnels.md) that port of the host over
  the tab's SSH connection, under the same number where it is free here, and opens the
  link where the forward answers. It does the same for the port a sign-in page is told to
  come back to (`redirect_uri=http://localhost:8976/callback`), so signing in to a tool
  on a far host ends where the tool waits for it. When that number is taken on this
  computer the page still opens, and Muxus says that the way back may not work. The
  forwards are listed with the others and stop with the connection.
- Only `http` and `https` links are opened. A file of the host (`rex open report.html`)
  and links of other kinds are refused, and the program is told so in its terminal.
- The program does not wait for your answer to the question: it is told that the link was
  handed over. With **Open in the browser** it is told once the page was opened, and why
  not when a port could not be forwarded.

[Settings → Rex & tmux](settings.md#rex-tmux) → **Links programs ask to open** chooses
between **Ask first** (the default), **Open in the browser** and **Never**, which tells
the program that links are turned off, so it can print the link instead.

The link goes to the client that holds the terminal, which is the window you typed in
last. A terminal no tab is attached to has nobody to open a link for it, and Rex tells
the program so.

## Closing tabs

By default, **×** on a connected tab or pane offers **Detach** and **End terminal**.
Detach keeps the terminal running so you can reconnect later. End terminal stops the
program in that terminal for everyone. Other terminals in the session keep running.

Use the gear beside the title to set what **×** does in [Settings → Rex & tmux](settings.md#rex-tmux).
You can always detach directly by middle-clicking the tab, pressing ++ctrl+shift+w++ or
choosing **Detach tab** from the tab's right-click menu. Losing the connection or quitting
Muxus also leaves the terminal running.

You can detach several tabs together from the sidebar or tab menu.

- The :material-close: on the session's row closes its tabs.
- Right-click a tab and choose **Detach all … tabs of this Rex session**.
- The :material-close: on a host's row closes every tab open to the host. Its Rex
  sessions keep running. An ordinary session to the host ends with its tab, so Muxus asks
  first when one is still connected.

From the group's **…** menu, **Detach session** closes all its tabs in this window.
**End session…** stops the whole Rex session for everyone. You can also
[manage sessions](#managing-sessions) from the sidebar.

## Connecting straight into Rex

Once Muxus has found Rex on a host, the host's context menu in the sidebar offers
**Connect in Rex session**. It connects and attaches to the host's first session instead
of opening a login shell, starting the server and a session when there is none. The
result is a shell that survives the connection: reconnect, or open the host this way
again tomorrow, and you are back in the same terminal with the same program running.

## New terminals as Rex sessions

[Settings → Rex & tmux](settings.md#rex-tmux) → **New terminals** decides what opening a
terminal starts, and what the :material-plus: on a row does:

| New terminals | A click on a host, and every other way to open a terminal | The :material-plus: on a row |
| --- | --- | --- |
| **Ask** (the default) | A normal terminal | Asks, where the host can start a Rex session: **New session** or **New Rex session…** |
| **Normal** | A normal terminal | A normal terminal |
| **Rex sessions, where available** | A Rex session where Rex was found | A Rex session where Rex was found |
| **tmux sessions, where available** | A [tmux session](tmux.md#connecting-straight-into-tmux) where tmux was found | A tmux session where tmux was found |

A host Muxus has found neither Rex nor tmux on has one kind of terminal, so its
:material-plus: never asks and always opens a normal one.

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

The choice is one for the whole app, is kept in [backups](settings.md#backup-import) and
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
| Window, in the Workloads panel | **Rename…**, **Close window…** |
| Terminal | **Rename…**, **Close terminal…**, and in the Workloads panel **New terminal to the right** and **New terminal below** |

**Rename…** on a terminal that has its window to itself names the window, which is what
Rex's own clients show for it. A terminal that shares its window gets the name itself.
See [Names](#names).

A new terminal split off from one that is open in a tab opens in a pane beside that tab.
Ending a session, closing a window and closing a terminal end the programs in them, so
Muxus asks first. The tabs that showed them close. Tick **Don't ask again** in the
question to end them without it from then on;
[**Confirm before ending a Rex or tmux session or terminal**](settings.md#rex-tmux) brings it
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
- Rex can also ask its client to do other things for a program, such as to answer a
  question in a dialog of its own. Muxus opens links and declines the rest at once, so
  the program is told instead of left waiting.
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

A link a program asks to open is opened in your browser only after you agreed, unless
you turned the question off, and a port of the host is forwarded for it only then.
