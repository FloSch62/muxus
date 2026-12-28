---
description: "Start, detach and reopen persistent Rex terminals in Muxus. Find running sessions and choose what happens when you close a tab."
icon: lucide/square-terminal
---

# Rex sessions

[Rex](https://www.superlogical.com/rex/) keeps a shell and its programs running
after you close Muxus or lose your connection. Install Rex on the computer where
the shell should run. If you already use [tmux](tmux.md), Muxus can open those
sessions too.

1. Connect to the host and expand it in **Hosts**.
2. Click a Rex session to resume it, or right-click the host →
   **Tools → New Rex session…**.
3. When you finish, click **× → Detach** to leave the program running.

<figure markdown="span">
  ![Rex sessions listed under build-01 in the sidebar](../assets/screenshots/rex.png#only-light){ .shadow }
  ![Rex sessions listed under build-01 in the sidebar](../assets/screenshots/rex-dark.png#only-dark){ .shadow }
</figure>

## What it needs

- Install `rex` on the host's `PATH` or in `~/.local/bin`. On a Mac, Muxus also
  finds the `rex` that comes with the Rex app and adds it to the `PATH` of
  local terminals, so you can run `rex` there as in the Rex app. Muxus uses API
  revision 37, tested with the Rex 1.0.2 preview.
- For remote hosts, use Muxus's built-in SSH client. [System OpenSSH](../reference/ssh-config.md#system-openssh)
  can't attach a Rex tab.
- The SSH server must allow Unix socket forwarding. Check `AllowStreamLocalForwarding`
  if the host reports that it is disabled.

Muxus reaches your Rex socket over SSH, or directly for a local session.
You don't need to open a network port. Muxus can't connect to a published Rex URL.

On Windows, Rex runs inside a [WSL distribution](terminal.md#sessions-and-workloads-in-a-distribution).
Install it there: each distribution is a host of its own in the sidebar, and its
sessions are listed beneath it. Muxus also works with the stable Rex 1.0.1 there.

## Adding a host

Muxus [checks for Rex](environments.md#when-muxus-looks) locally at startup
and remotely when you connect. To check a host yourself, right-click it and
choose **Tools → Look for Rex and tmux sessions**.

For a new address, choose **+ → Add host… → Rex / tmux**. Pick **This computer**,
select a saved host or enter a destination such as `alice@build-01`.
Muxus checks for Rex and tmux and lists available sessions.

- Typed destinations use your SSH config. For a different key, port or jump host,
  [save an SSH host](adding-hosts.md) first.
- Unsaved addresses appear under **Session hosts not saved**.
  Choose **Save as host** to move one into a folder.
- **Hide its Rex sessions** removes the listing and releases its connection.
  To restore it, choose **Show its Rex sessions** or use the pin in [Workloads](environments.md).
  Unsaved hosts offer **Remove from the sidebar**.

## In the sidebar

Expand a host or **Local terminal** to see its sessions.

| Indicator | Meaning |
| --- | --- |
| Terminal icon | Open in this window |
| Broken link icon | Running without a tab here. Hover to see **Detached**. |
| **Last seen** | Last known state. Click to reconnect and refresh. |
| Progress ring | Working. The ring fills when the program reports a percentage. |
| **Needs approval**, **Needs input**, **Sign in** or **Waiting for you** | Open the terminal to respond to the program. |
| **Done** or **Failed** | The program reported a result. |
| **Start Rex** | Rex is installed but stopped. Click to start the server. |
| **Sign in** on a host | Login requires your input |
| **Unreachable · retry** | Hover to see the reason. Click to retry now. |

The **Rex** or **tmux** label identifies the server keeping a session.
[Program status](tabs-and-panes.md#program-status) replaces the terminal icon
when a program reports activity. Expand the session to see each terminal's
status, or collapse it to see the most urgent one. Hover over the icon for details.

- Search by session, terminal name, title, program or directory.
  **_n_ active** filters the list to hosts with sessions or open tabs.
- Drag sessions within a host or press ++alt+up++ / ++alt+down++ to reorder them.
  The [hosts tab](hosts.md#the-hosts-tab) uses the same order.
- Use [Workloads](environments.md) for all windows and terminals, or the
  [quick launcher](quick-launcher.md) to open a session by name.

## Opening a session

Click a session to open all its terminals. If you use
[double-click](hosts.md#opening-with-a-double-click) for hosts, double-click sessions too.
To open one terminal, expand the session and pick that row.

| When you open | What Muxus does |
| --- | --- |
| A session with multiple windows | Recreates the active window's split layout and opens the others as background tabs |
| A session already open | Focuses it and opens any missing terminals |
| A greyed session | Refreshes the list first. If the session has ended, it tells you. |

Muxus copies the layout once. Moving panes locally leaves other clients' layouts
alone. You can search, log, mirror input and save the tabs in a [workspace](workspaces.md).

### Split or duplicate

**Split** creates a terminal beside the current one on the Rex server, in the
folder the current one is in. Other clients can see that split. **Duplicate**
creates a terminal in a separate Rex window in the same session.

Turn off **New splits continue the current session** in
[Settings → Tabs & panes](settings.md#tabs-panes) to open an empty pane.

## Closing tabs

| Action | Effect |
| --- | --- |
| **Detach**, middle-click or ++ctrl+shift+w++ | Close the tab here. The terminal keeps running. |
| **End terminal** | Stop the program in this terminal for everyone |
| Group **… → Detach session** | Close this session's tabs in the current window |
| Group **… → End session…** | Stop every terminal in the session for everyone |

Change what **×** does under [Settings → Rex & tmux](settings.md#rex-tmux).
The tab menu always offers both actions.

**×** on a session row detaches its tabs. **×** on a host row also closes regular
tabs. Those shells end when their tabs close. Quitting Muxus or losing the
connection leaves Rex running.

## Coming back

Restoring a [workspace](workspaces.md) or reconnecting automatically attaches
to the original terminal. If it has ended, Muxus waits for you.

Press a key in the tab or choose **Reconnect** to start a replacement.

- If only the terminal ended, you get a new shell in the same session.
- If the session ended or the host restarted, Muxus recreates the session by
  name and opens a new terminal for each tab you reconnect.

Use **Reconnect all** in the workspace dialog to reconnect the whole layout.

## Connecting straight into Rex

Right-click a host where Rex was detected and choose
**Tools → Connect in Rex session**. This attaches to its first session, starting
the server and a session if necessary. To return to a specific session, click its name under the host.

## New terminals as Rex sessions

Choose [Settings → Rex & tmux → New terminals](settings.md#rex-tmux).
The choice applies to every window and is included in [backups](settings.md#backup-import).

| Choice | Open a terminal | Click **+** |
| --- | --- | --- |
| **Ask** (default) | Regular terminal | Pick an available type |
| **Normal** | Regular terminal | Regular terminal |
| **Rex sessions, where available** | New Rex session | New Rex session |
| **tmux sessions, where available** | New [tmux session](tmux.md#connecting-straight-into-tmux) | New tmux session |

If Muxus hasn't detected the selected server, you get a regular terminal.
This includes the first connection to a host and hosts whose sessions you hid.

??? info "Which terminals use the default?"

    The default covers the sidebar, **Local terminal**, search, the quick launcher,
    new tabs, **New session** and folder launches. Each new Rex terminal starts its
    own session, starting the server if needed. Click an existing session to resume it.

    Choose **Connect without Rex** or right-click **Local terminal → New terminal**
    for a regular shell. Saved local profiles, containers, VMs, file browser
    connections and non-SSH hosts keep their usual behaviour.

## Managing sessions

Right-click a row to change the server session. These changes affect every client.

| Row | Available actions |
| --- | --- |
| Host | **New Rex session…** starts a shell with an optional session name |
| Session | **New terminal**, **Rename…**, **End session…** |
| Window in Workloads | **Rename…**, **Close window…** |
| Terminal | **Rename…**, **Close terminal…**. Workloads also offers **New terminal to the right** and **New terminal below**. |

Closing a terminal, window or session ends the programs inside it.
Muxus asks first unless you've disabled
[confirmation](settings.md#rex-tmux).

## Names

Choose **Rename…** to set a name for all clients. Renaming the only terminal
in a window names the window. In a split, it names the terminal itself.
Clear a window or terminal name to restore the automatic label.

| Name | Rex command |
| --- | --- |
| Session | `rex session rename 'fix-login-redirect'` |
| Window | `rex window new Tests` or `rex window rename` |
| Terminal | `rex split --label Logs` or `rex block rename` |

### Titles

An explicit name takes priority over a title set by a program. Otherwise
Muxus shows the program's title or name alongside the session name.
Double-click a tab title to set your own label in Muxus.

??? info "How automatic titles work"

    Programs can rename their session, including tools configured with
    `rex skill setup --session-naming`. Muxus follows name, title, program and
    status changes while attached. Visible lists refresh sessions on connected hosts every few seconds.

    Muxus omits generated labels such as `Window ddea9ec8`, shell prompt titles,
    duplicate session names and leading status symbols. It keeps titles set by
    other programs, including an SSH client running inside the terminal.

    Program names use the launch command, such as `vim`, or the script name
    for an interpreted script. Workloads numbers unnamed windows in session order.

## Staying up to date

Muxus remembers the last session list for each host. At startup you can see those
sessions without logging in. The sidebar shows when it last read a disconnected
host. Click the broken link beside the host to refresh once, or open a session
to check it still exists and attach to it.

While a terminal is connected, the sidebar refreshes through that connection.
Closing the last tab or pane releases SSH unless another feature, such as a
saved tunnel, still needs it. Detached Rex and tmux sessions keep running
on the server.

To keep the list current even with no tabs open, right-click a host in the
sidebar and choose **Tools → Monitor Rex in the background**. The label reflects
whether the host uses Rex, tmux or both. To monitor every listed SSH host,
enable **Monitor Rex and tmux on all listed hosts** in
[Settings](settings.md#rex-tmux). Both options are off by default.

Monitored hosts can reconnect at startup and after a dropped connection.
If the login requires input, click **Sign in** or open a session. Choose
**Disconnect from Rex** to pause monitoring for this run, or uncheck the
monitoring option to turn it off.

## Links a program asks to open

Rex sets `$BROWSER` to `rex-open`. A program can request a link on this computer,
for example `rex open https://example.com`. The last client you typed in handles it.

By default, Muxus shows the tab, site and full URL. Review it before choosing
**Open**. [Settings → Rex & tmux](settings.md#rex-tmux) also offers
**Open in the browser** and **Never**. Only HTTP and HTTPS links are supported.

??? info "Localhost links and sign-in callbacks"

    For a remote `http://localhost:3000` or `http://0.0.0.0:8001` URL, Muxus
    [forwards the port](tunnels.md#links-a-server-prints) over the tab's SSH connection.
    It tries the same port locally. For sign-in links it also forwards a local callback
    in `redirect_uri`. If that port is busy, Muxus warns that the callback may fail.
    These forwards end with the connection.

    With **Ask first**, Rex tells the program the request was handed off before
    you respond. With automatic opening, it reports success or a forwarding error.
    If no client is attached, Rex reports that it can't open the link.

## Sharing a terminal with other clients

Rex has one size per terminal. Attaching, typing or resizing makes Muxus the
client that sets it. Other clients see the same screen and may wrap or letterbox it.
Programs asking for foreground and background colours get the active client's colours.

## What is different in a Rex tab

- Rex owns the shell. Muxus startup commands, login sequences and shell integration
  don't run. Command marks and directories depend on the shell reporting them.
- To start configured SSH forwards, open an ordinary session.
- Rex answers terminal queries. **Send BREAK** is unavailable.
- Attaching shows up to about 3 MB of recent scrollback. Older output stays on the server.
- Program status stays until the next report. Muxus declines client requests
  other than opening links, such as custom dialogs.
- Listing sessions uses an SSH channel. A low `MaxSessions` limit can leave
  the list showing cached results while tabs are open.

## Permissions and privacy

Muxus uses `rex server status` as the logged-in user and talks only to that
user's server. Checking a host leaves stopped servers alone.

The local session list stores names, titles, programs and directories.
For recording terminal output, see [session history](session-history.md).
