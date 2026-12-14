---
icon: lucide/settings
---

# Settings

Settings are opened with ++ctrl+comma++ or the gear icon in the sidebar rail. In the desktop
app they open in a window of their own, centered over the window you opened them from and
at the size you left it. You can keep it beside the main window or drag it onto another
display while it is open. Opening settings again brings the window to the front. On Linux
under Wayland the compositor decides where windows open. In a browser, settings open as a
dialog over the page.

The sections are listed on the left under four headings: **Interface** (how the window
looks and behaves), **Terminal** (what a terminal shows and does), **Connections** (SSH,
Rex and tmux, and passwords) and **Data** (history, logging and backups), with **About**
last. Each section is a list of settings with a short explanation on the left and the
control on the right, grouped under small headings. In a narrow window the section list
becomes a picker at the top. Close the settings window or dialog with ++esc++, or with its
close button.

**Search settings**, above the section list, finds a setting by its name or by what it is
about: `font`, `dark mode`, `keepalive`, `ctrl+d` or `osc52`. Results list as you type, each
with its section and heading. Choose one with a click, or with the arrow keys and ++enter++,
to open its section, scrolled to the setting and outlined for a moment. ++ctrl+f++
(++cmd+f++ on macOS) moves to the search field from anywhere in Settings.

Most changes apply immediately to open terminals, in every Muxus window. SSH keepalive
changes apply on the next connection; session logging saves explicitly because storage
policy should not change under a running recorder.

<figure markdown="span">
  ![The settings dialog](../assets/screenshots/settings.png#only-light){ .shadow }
  ![The settings dialog](../assets/screenshots/settings-dark.png#only-dark){ .shadow }
  <figcaption>Fourteen sections under four headings, listed on the left.</figcaption>
</figure>

## Appearance

- **Application theme**: light, dark, or follow the system.
- **Interface scale**: the size of the whole window. Terminal text has a separate zoom
  (++ctrl+shift+equal++ / ++ctrl+shift+minus++ / ++ctrl+wheel++).
- **Layout**: dock the sidebar on the left (default) or right, and place the
  [command bar](commands.md) at the top (default) or bottom. A miniature of the window
  previews the arrangement.
- **Status bar**: **Show status bar** adds the [status bar](the-window.md#status-bar) with
  the active session's host statistics along the bottom of the window. On by default.
  **Items** picks what it shows: host name, operating system, CPU, memory, disk, network
  traffic, uptime and logged-in users. All are on until you turn one off.

## Tabs & panes

**Use one tab strip for all panes** is on by default. The strip starts with all tabs
ungrouped. Click **Show tab groups** on the strip to group tabs by target or persistent
session. Turn the setting off for independent strips in each pane.
See [Comparing hosts](tabs-and-panes.md#comparing-hosts).

**Confirm before closing a live terminal** asks before ending a local or SSH shell.
For persistent sessions, see [Rex & tmux](#rex-tmux).

**Confirm before closing a desktop or device connection** asks before disconnecting
RDP, VNC, gNMI, NETCONF, Telnet and serial tabs. Both switches are on by default.
**Don’t ask again** changes only the switch for the kind of tab you closed.

**Close the tab when its shell exits** is off by default. Turned on, a local, SSH or Telnet
tab closes when its shell exits by itself with status 0, for example after `exit`, `logout`
or ++ctrl+d++, instead of waiting with *Press any key to reconnect*. A shell that exits with
another status, a failed or lost connection, a serial console and a pinned tab stay open
with the usual prompt, and a tab with unsaved remote files asks first. Most shells exit with
the status of the last command, so ++ctrl+d++ right after a failed command keeps the tab.

**Show program status on tabs** is on by default. Programs that report their state with
OSC 7501 mark their tab while they work, when they wait for you, and when they finish or
fail. See [Program status](tabs-and-panes.md#program-status).

**Show tab numbers** numbers tabs across the whole window, **while Alt is held** (Command
on macOS, the default) or **always**.

**New splits continue the current session** is on by default: splitting opens a second
session on the same host, and SSH reuses the live connection. Off, the new pane asks what
to start. Serial consoles always ask.

**Dim inactive panes** fades every pane but the focused one, and **Outline the focused
pane** draws a thin theme-aware accent around it. Both are off by default; dimming starts
at 15% and is adjustable. Multi-exec panes stay emphasized. These effects are
presentation-only and do not alter terminal colours or output.

## Sidebar & files

**Open hosts with** chooses how sidebar entries open: a **Single click** (the default) or a
**Double-click**. With a double-click, a single click selects a host as in a file manager;
the local terminal rows follow the same choice, and ++enter++ opens either way. See
[Opening with a double-click](hosts.md#opening-with-a-double-click).

**Open files and folders with** chooses the same for the [file browser](files.md): a
**Single click** (the default) or a **Double-click**. With a single click, a file opens in
a temporary tab that the next file takes over, and a double-click keeps it. With a
double-click, a click only selects. See
[Opening with a double-click](files.md#opening-with-a-double-click).

**Find containers, clusters and VMs** is on by default. Muxus asks `docker`, `podman`,
`kubectl`, `pvesh` and `virsh` what runs on this computer when the window opens, and on
an SSH host when a session to it connects, and marks it beside the host in the sidebar.
Hosts that cannot run commands are never asked, and a host's own editor can switch it on
or off for that host. **Refresh containers, clusters and VMs** asks again while sessions
stay connected: every 30 seconds by default, from every 15 seconds to every 5 minutes, or
**Only when connecting**. See [Workloads](environments.md).

**Check SR OS and SR Linux configs** is on by default: Nokia router configs open in the
[editor](editor.md#nokia-sr-os-and-sr-linux-configs) with completions and checks against
the YANG models of their release, once you have chosen **Set up checking** there. Off,
srpls is never started. **Downloaded for checking** lists the models on this computer with
their sizes, and removes a release when its chip is closed.

**Show source control** is on by default and puts the [source control](source-control.md)
view and its count of changed files on the rail. **Read repositories on SSH hosts** lets
it run git over the session's connection. **Refresh source control** updates the view
and its badge every 10 seconds while the window has focus. Choose an interval from 5
seconds to a minute, or **Only when asked** to skip checks while the view is closed.
**Hosts without source control** lists the hosts turned off from the view.
Remove one to turn it on again.

## Keyboard

Every command's shortcut, grouped into **Panes**, **Tabs**, **Terminal**, **Application**
and, once a [command button](commands.md) has a shortcut, **Command buttons**. Click a chord
to record a new one in its place; the :material-plus: on a row adds a second chord, the
cross on a chord removes it, and the arrow restores the command's default. **Filter
shortcuts** narrows the list by command name, keyword or chord, and **Restore defaults**
resets every command. Two commands that share a chord are marked, and the first one that
applies wins. **Mouse and other gestures** and **File editor** list the fixed bindings
below them. Settings search finds every command too: `split right` or `close tab` opens
its row.

On macOS, **Option key** chooses what ++option++ does in the terminal:

| Choice | Effect |
| --- | --- |
| **Types characters** | The default. ++option++ types what the keyboard layout has on the key, such as `#` or `{` |
| **Left Option is Meta** | The left key sends Meta, the shell's ++alt++; the right one keeps typing |
| **Right Option is Meta** | The right key sends Meta; the left one keeps typing |
| **Both are Meta** | Neither key types characters |

Meta is what ++alt+b++, ++alt+f++ and ++alt+period++ are on other platforms. While both keys
are held, the one that types wins.

<figure markdown="span">
  ![The keyboard shortcut sheet](../assets/screenshots/shortcuts.png#only-light){ .shadow }
  ![The keyboard shortcut sheet](../assets/screenshots/shortcuts-dark.png#only-dark){ .shadow }
  <figcaption>The shortcut sheet: search commands, add or replace chords, and view conflicts.</figcaption>
</figure>

The same editor opens over the window as the shortcut sheet with ++ctrl+shift+slash++,
from anywhere in the app.

[Every default chord :octicons-arrow-right-24:](../reference/keyboard-shortcuts.md)

## Terminal display

<figure markdown="span">
  ![Terminal display settings](../assets/screenshots/settings-terminal.png#only-light){ .shadow }
  ![Terminal display settings](../assets/screenshots/settings-terminal-dark.png#only-dark){ .shadow }
  <figcaption>Terminal colors, schemes, font, cursor and scrollback.</figcaption>
</figure>

- **Terminal colors**: a **Light terminal theme** and a **Dark terminal theme**, separate
  colour schemes that follow the effective application appearance, including system
  appearance changes. Fifteen schemes are grouped into light and dark sets. **Text color**
  and **Background color** optionally replace the scheme's own for every terminal; **Use
  scheme color** goes back.
- **Custom color schemes**: your own terminal colour schemes, created from a copy of any
  scheme or imported from a Windows Terminal or iTerm2 file. See
  [Custom colour schemes](terminal.md#custom-colour-schemes).
- **Terminal font**: family, size and line height. The desktop selector includes JetBrains Mono,
  which is bundled, plus the font families installed for the current operating-system
  user. Nerd Font symbols remain an automatic bundled fallback.
- **Cursor**: block, underline or bar, blinking or not.
- **Scrollback lines** kept per terminal, and the **GPU renderer (WebGL)**, which paints
  terminals on the GPU; where WebGL is unavailable, terminals keep the standard renderer.

## Input & clipboard

- **Right-click**: copy-selection-otherwise-paste (the terminal convention), always paste,
  or a context menu.
- **Open terminal links**: choose Alt or direct left click on every platform, plus Ctrl on
  Linux and Windows or Cmd on macOS. Choose **Direct left click** to open
  [file paths](editor.md) and web URLs with a plain click. This includes OSC 8 links
  with a label such as “read more”. Hover over the label to see its destination.
  A web link to a far host's own port, such as `http://localhost:3000`, has that port
  [forwarded first](tunnels.md#links-a-server-prints).
  Alt + left click is the default so ordinary clicks and double-clicks remain available for
  terminal text selection.
- **Copy on select**, **OSC 52 clipboard writes** from terminal programs such as tmux and
  Zellij, and the **multiline paste confirmation**. OSC 52 reads remain blocked so a
  terminal program cannot retrieve the local clipboard.
- **Confirm pastes with look-alike characters** opens the paste preview for any paste,
  even a single line, that contains no-break spaces, zero-width characters, smart quotes,
  dashes or letters that look like Latin ones. See
  [Invisible and look-alike characters](terminal.md#invisible-and-look-alike-characters).
- **Paste pacing**: a delay after each pasted line and, optionally, after each character,
  for consoles that drop input sent all at once. Hosts can set their own. See
  [Pasting into slow consoles](terminal.md#pasting-into-slow-consoles).

## Highlighting

Global keyword rules apply to every terminal: an optional name, keyword or regular
expression, foreground, optional background, case sensitivity and whole-word matching. Any
rule list can also be edited as JSON. **Reusable profiles** keep
named, platform-specific rule sets that can be assigned to several SSH, Telnet or serial
hosts; Nokia SR OS and SR Linux profiles are included, and **Built-in** restores them.
Profiles have stable IDs and can be imported or exported as JSON, so importing an updated
copy refreshes existing assignments. Hosts can add their own rules and choose whether to
include the global set. See [keyword highlighting](terminal.md#keyword-highlighting).

<figure markdown="span">
  ![Keyword highlighting rules](../assets/screenshots/settings-highlighting.png#only-light){ .shadow }
  ![Keyword highlighting rules](../assets/screenshots/settings-highlighting-dark.png#only-dark){ .shadow }
</figure>

## Local shells

The automatic local terminal keeps the previous behaviour: `auto` uses the login shell,
or an executable can override it. Saved profiles make several local environments available
at once. Each profile has a display name, executable, structured argument list, starting
directory and optional startup commands.

Arguments are entered one per line, so a value containing spaces stays one argument. For
example, a Windows profile with executable `wsl.exe` and arguments `-d` and `Ubuntu`
opens that distribution; another profile can select Debian, PowerShell or `cmd.exe`.
Profiles appear below **Local terminal** in the sidebar and in the quick launcher. One can
be selected as the default used by the sidebar, empty-pane shortcut and generic local
terminal action. Startup commands are entered into the interactive shell whenever the
profile starts, including when it is restored in a workspace.

On Windows, installed WSL distributions are listed as well, without any setup: each one
appears below **Local terminal** and in the quick launcher, and opens with
`wsl.exe -d <name> --cd ~`, in its Linux home directory. The list is read from the same
registry entries Windows Terminal uses, so a distribution installed while Muxus runs appears
once the window is focused again, and the engine distributions of Docker Desktop and
Rancher Desktop are left out. A distribution that ships its own icon, as recent releases
installed with `wsl --install` do, shows it in the sidebar, the quick launcher and its tabs:
the same icon its Start menu shortcut and Windows Terminal profile use.
**Save as profile** copies a distribution into the saved profiles, where its arguments,
starting directory and startup commands can be changed and it can be made the default; a
distribution a saved profile already opens is listed only once. **List installed
distributions** turns the automatic entries off. Right-clicking a local shell row in the
sidebar and choosing **WSL settings…** or **Local shell settings…** opens this section with
that entry highlighted.

## SSH

**Save new SSH hosts in** chooses where the host editor starts a new SSH host: **OpenSSH
config** (the default) or **Muxus app data only**. The editor's **Save host in** field can
still pick the other one for a single host. Session imports keep their own choice. See
[Adding & editing hosts](adding-hosts.md).

**Show a summary when an SSH session connects** is off by default. Turned on, each new SSH
session starts with a short list above the remote shell's output: the route (direct, or
through which jump hosts), the server software, the login method, the negotiated cipher and
key exchange, and whether compression, the SFTP browser, X11 forwarding and agent forwarding
are active. A feature that is off says why, for example when the server refused X11 or
offered no compression. Port forwards from the host's configuration are listed when there
are any. The switch applies to the next connection.

**SSH keepalive interval** defaults to 30 seconds. It sends a protocol-level probe while an
SSH connection is idle so firewalls, NATs and VPNs do not silently discard it. An explicit
`ServerAliveInterval` in the host's OpenSSH configuration takes precedence; choose **SSH
configuration only** to disable the Muxus fallback. A changed interval applies when a
connection is dialed fresh; tabs that share an existing transport keep its keepalive until
it is replaced, for example by **Force reconnect all** in the workspace dialog.

**Automatically reconnect remote sessions** is on by default. It dials remote tabs (SSH,
Telnet, serial and remote desktop) when restoring a workspace and retries a dropped
connection a few times. Turn it off to restore remote tabs without logging in.

**Enable X11 forwarding** lets graphical programs started in SSH sessions open their
windows locally. It is on by default except on macOS, which needs XQuartz first; while it
is off, Muxus never requests X11 and shows no X11 hints. **Forward X11 by default** covers
hosts without a `ForwardX11` of their own, and on Windows **Share the clipboard with X11
apps** connects the built-in X server to the Windows clipboard. See
[Graphical apps (X11)](x11.md#settings).

In the desktop app, **Links** has **Use Muxus for ssh:// links** and **Use Muxus for
telnet:// links**. Each makes Muxus the system's handler for that kind of link and shows
which program handles it now. See
[Opening ssh:// and telnet:// links](hosts.md#opening-ssh-and-telnet-links).

## Rex & tmux

**Keep Rex and tmux sessions up to date** is on by default. Muxus connects in the
background to the hosts whose [Rex](rex.md) and [tmux](tmux.md) sessions are in the
sidebar, so the list shows what runs there now and a session opens at once. It never asks
for a password or a host key that way: a host that would ask is connected when you open
one of its sessions or click **Sign in** on its row.
See [Staying up to date](rex.md#staying-up-to-date).

**New terminals** chooses what opening a terminal starts, on this computer and on a host:

- **Ask** (the default) opens a normal terminal, and the :material-plus: on a row asks
  whether it should be a normal one, a Rex session or a tmux session. It asks only where
  the host can start one of those; everywhere else it opens a normal terminal.
- **Normal** opens a normal terminal, from the :material-plus: too.
- **Rex sessions, where available** makes a terminal opened on a host Muxus has found Rex
  on a Rex session of its own, which keeps running when you detach. The
  :material-plus: starts one without asking. Everywhere else it is a normal terminal.
- **tmux sessions, where available** does the same with [tmux](tmux.md), on the hosts
  Muxus has found tmux on.

See [New terminals as Rex sessions](rex.md#new-terminals-as-rex-sessions) and
[Connecting straight into tmux](tmux.md#connecting-straight-into-tmux).

**Close button on tabs and panes** controls **×** on connected Rex and tmux terminals.

- **Ask every time** (the default) offers both actions. Press ++enter++ to detach or
  ++esc++ to leave the terminal open. The gear beside the title opens this setting.
- **Detach** closes the tab in one click and keeps the terminal running on its host.
- **End terminal** stops that terminal for everyone. Other terminals keep running.

Middle-click and the close shortcut always detach. Right-click a tab for both actions.

**Confirm before ending a Rex or tmux session or terminal** is on by default. Muxus asks
before ending a session, window or terminal on the host, including when you set **×**
to **End terminal**. With **Ask every time**, choosing **End terminal** confirms the
action in the same step. Turning off confirmations still leaves that choice available.
See [Managing sessions](rex.md#managing-sessions).

**Links programs ask to open** chooses what happens when a program in a Rex terminal asks
for a link to be opened on this computer, with `rex open` or by starting the terminal's
`$BROWSER`, as command-line tools do to sign you in:

- **Ask first** (the default) shows the link and the site it leads to, and opens it in
  your browser when you agree. The question can be turned off from itself.
- **Open in the browser** opens it without a question.
- **Never** opens nothing and tells the program so.

A port of a far host the link needs is forwarded to this computer for it. Only `http`
and `https` links are ever opened. See
[Links a program asks to open](rex.md#links-a-program-asks-to-open).

## Passwords

The password vault is optional. New vaults default to the never-prompt policy, which uses
the operating-system credential store.

- **Remember passwords by default** opens every password prompt with **Remember this
  password** already selected, so a password is saved without ticking it each time. It is
  off by default. Clear the box on a prompt to keep that one login transient. Without a
  vault, the first saved password creates it.
- **Create password vault** sets a master password of at least 8 characters.
- **Change prompt policy** chooses when routine SSH use needs the master password:
  **Never for saved credentials** stores the vault key in the OS credential store,
  **When Muxus starts** unlocks it into memory once, and **Whenever a saved credential is
  needed** prompts for each use.
- **Secrets** are passwords and PINs that are not a login, such as an `enable` or `sudo`
  password; a user name is optional. **Add secret** saves one, and
  [command buttons](commands.md#buttons-that-send-a-secret), **Send secret…** and
  [login sequences](adding-hosts.md#login-sequence) type them into a session. Adding, viewing
  and editing a secret take the master password; typing one follows the prompt policy.
  Deleting a secret that command buttons or login sequences still use warns first and names
  them.
- **Password managers** lists the managers Muxus can read login passwords from: KeePass
  and KeePassXC databases, 1Password, Bitwarden, Proton Pass, LastPass, Dashlane and pass.
  **Connect** adds one; a KeePass database or Bitwarden vault can be unlocked and locked
  here. Hosts and folders then
  [pick an entry](connecting.md#passwords-from-a-password-manager) to log in with. This
  works without a Muxus vault.
- **View or edit password** asks for the master password before revealing the saved value.
- **Change master password** changes that management password without rewriting every
  credential.
- **Restore OS access** appears if the never-prompt policy is selected but the credential
  store entry is missing.
- Saved-password rows can be forgotten individually. **Delete vault** forgets all of them
  without removing hosts, keys or other settings. Reset intentionally needs no master
  password, so a forgotten password cannot make the vault impossible to remove.

The master password cannot be recovered. Saved-password and secret ciphertext is local to
the application database and is not included in Muxus backups; a backed-up command button
keeps only which secret it types. The raw vault key is never
stored in the application-data directory.

## History & logging

**Restore terminal history** is on by default. It saves recent output locally every few
seconds and replays it above the new session after a restore or reconnect. It applies at
once, like the rest of Settings.

Session logging is off by default. This section enables retention globally, controls whether input is
captured, and sets the storage policy: **location**, **maximum total size**, **minimum free
space** (absolute and percentage), **maximum age**, and the number of parts each session
keeps. Current usage against the quota is displayed here.

**Write log files** in a policy starts a plain-text [log file](session-history.md#log-files)
for every new session. **Log files** sets their folder, their file name pattern and whether
each line carries a timestamp.

Unlike the rest of Settings, recording and log file changes apply once saved. The default policy, the local
terminal override, the log file settings and the storage limits each end in their own
**Save** button, which says **Unsaved changes** beside it while there are edits. Leaving the
section or closing the dialog with unsaved edits asks first.

<figure markdown="span">
  ![Session logging settings](../assets/screenshots/settings-logging.png#only-light){ .shadow }
  ![Session logging settings](../assets/screenshots/settings-logging-dark.png#only-dark){ .shadow }
  <figcaption>The only section with explicit Save buttons, marked with a dot in the section list when it has unsaved edits.</figcaption>
</figure>

[More on session history :octicons-arrow-right-24:](session-history.md)

## Backup & import

**Create backup** writes the Muxus-side data to one file:

- every host with its folder, colour, icon and other Muxus-only settings, the order of the
  sidebar, and folder defaults,
- workspaces, tunnels and login sequences,
- saved scripts and saved NETCONF and gNMI requests,
- connected password managers and which entry a host or folder logs in with,
- shared session links and logging settings,
- your settings, keyboard shortcuts and command buttons included.

**Restore a backup** merges a file back in, all of it or only the parts you tick; items
absent from the file are not deleted. For an item that already exists you choose whether
it is kept or replaced with the file's version. A workspace that is open in a window is
always left as it is, because that window keeps saving its own tabs and panes: switch the
window to another workspace first to restore over it. A login sequence's secret steps keep
only which vault secret they type.

**Export OpenSSH** writes the SSH hosts out as a standard `ssh_config` for use with another
client. Non-secret shared folder defaults are copied into each affected host block so the
export remains usable outside Muxus. Folder and host passwords are omitted; other
Muxus-only settings remain in the backup.

**Import from other clients** reviews and imports sessions from **MobaXterm** (a local
Windows installation or a session file) and **SecureCRT** (an XML settings export).

**Shared sessions** lists the session lists you follow, each read from a link or a file on
a shared drive, with their state and the actions that are also on each one's folder in the
sidebar. See [shared sessions](hosts.md#shared-sessions).

!!! info "What a backup excludes"

    Private key files, passwords and recorded session history are never part of a backup.
    The links of your shared sessions are, including a personal one. A connected password
    manager is kept as the path of its database or program, without anything that unlocks
    it.

    What belongs to one computer stays there: the interface zoom, debug mode, the folders
    that logs and history are written to, the remote desktop certificates you accepted,
    and when each host was last used.

    Saved scripts and command buttons are copied as you wrote them, so a password typed
    into one ends up in the file. A command button can type a
    [secret from the vault](#passwords) instead, which a backup names but never holds.

    A backup can contain a saved SSH `ProxyCommand`. Restoring it does not run the command,
    but opening that connection later does. Restore backups only from sources you trust.

## About

Shows the version you are running, with buttons to the documentation, the release notes of
this version, the GitHub repository and a new issue. Below that:

- **Updates** turns notifications about new versions on or off and checks on request.
  The desktop app downloads and installs updates itself: **Download update** fetches the
  new version in the background, and **Restart to update** installs it. In the Microsoft
  Store version, **Update now** asks the Store to install it. The web app and Linux `.deb`
  installs instead show **Download**, which opens the GitHub release. See
  [Updating Muxus](../install/index.md#updating-muxus).
- **This installation** lists the facts a bug report needs: version, whether you run the
  desktop app or the web app, the operating system, the Electron and Chromium versions (or
  your browser), and in the web app the server address and its platform. **Copy
  diagnostics** copies them as text. It never includes your API token, home directory or
  hosts.
- **Troubleshooting** holds the app's own diagnostic log, described below.
- **Made by** has links to the author and ways to support the project.

### Troubleshooting

**Capture verbose diagnostic logs** (debug mode) raises the app's logging to
connection-level detail: every dial, each authentication method as it is tried, waits on the SSH agent, host key verification, and
the raw error behind a failed connection. Warnings and errors are always captured, even
while debug mode is off. A failure can therefore be inspected after the fact. Turn on
debug mode only when the next attempt needs verbose detail.

**View logs** opens a live viewer with level and text filters; **Export logs** saves
everything as a text file. Logs live in a small, bounded in-memory buffer on this machine.
They reset when the app quits and are never written to disk or sent anywhere unless
exported.

!!! tip "When the app will not start"

    The desktop shell also writes startup milestones and crashes to `logs/main.log` in
    its application-data directory (for example `~/.config/Muxus` on Linux,
    `~/Library/Application Support/Muxus` on macOS, `%APPDATA%\Muxus` on Windows).
    A failed launch shows a dialog pointing at this file.
