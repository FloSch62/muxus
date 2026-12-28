---
description: "Find a Muxus setting, change terminal and SSH defaults, manage credentials and back up your configuration."
icon: lucide/settings
---

# Settings

Click the :material-cog: gear or press ++ctrl+comma++ (++cmd+comma++ on macOS).
Use **Search settings** to find a control by name or topic. Try `font`, `keepalive`
or `close tab`.

Press ++ctrl+f++ (++cmd+f++ on macOS) to return to search and ++esc++ to close
Settings. The desktop app uses a separate window. In a narrow window, choose a
section from the picker at the top.

Most changes apply immediately across all windows. [Logging](#history-logging)
requires **Save**. SSH keepalive changes apply to new connections.

<figure markdown="span">
  ![Settings with search above the section list](../assets/screenshots/settings.png#only-light){ .shadow }
  ![Settings with search above the section list](../assets/screenshots/settings-dark.png#only-dark){ .shadow }
</figure>

## Appearance

Muxus follows your device by default, switching between the original **Light**
and **Dark** themes. Preview themes in **Settings → Appearance** or switch from
the sidebar's **Appearance** menu.

- Other light themes include **Cloud** (cool white and blue), **Linen** (warm
  paper and copper) and **Latte** (Catppuccin's soft greys and violet).
- Other dark themes include **Fjord** (navy and teal), **Dracula** (purple and
  pink) and **Nord** (slate and ice blue).

| Setting | What to change |
| --- | --- |
| **Theme** | Pick a preview for a fixed theme. With **System**, choose one light and one dark theme. Muxus switches between them with your device. |
| **Interface scale** | Resize the whole interface. Use [per-tab zoom](terminal.md#per-tab-zoom) for terminal text. |
| **Layout** | Dock the sidebar left or right and the [command bar](commands.md) at the top or bottom |
| **Status bar** | Hide the [host statistics](the-window.md#status-bar) or select individual items. All are visible by default. |

## Tabs & panes

| Setting | Default behaviour |
| --- | --- |
| **Use one tab strip for all panes** | One row of tabs, which splits into [tab views](tabs-and-panes.md#tab-views). Choose [Show tab groups](tabs-and-panes.md#comparing-hosts) to group by host or session. Turn the setting off for independent strips. |
| **New splits continue the current session** | Open another session on the same host. Serial consoles always ask. |
| **Show tab numbers** | Hold ++alt++ (++cmd++ on macOS) to see the tab shortcuts or choose **Always**. |
| **Show program status on tabs** | Programs can [signal progress or request input](tabs-and-panes.md#program-status). |
| **Dim inactive panes** and **Outline the focused pane** | Both off. Dimming starts at 15% and keeps multi-exec panes visible. |

### Closing tabs

- Confirmation is on for live terminals and for desktop or device connections.
  **Don’t ask again** changes only that type of warning. Persistent sessions have
  [separate choices](#rex-tmux).
- **Close the tab when its shell exits** is off. Enable it to close local, SSH
  and Telnet tabs after a successful exit. Pinned tabs, serial consoles,
  dropped connections and nonzero exit codes keep the reconnect prompt.
  Muxus asks about [unsaved files](editor.md#features) first.

## Sidebar & files

**Open hosts with** and **Open files and folders with** both default to a
single click. Choose **Double-click** to select with one click and open with
two. Set this independently for [hosts](hosts.md#opening-with-a-double-click)
and [files](files.md#opening-with-a-double-click).

| Feature | Controls |
| --- | --- |
| [Workloads](environments.md) | **Find containers, clusters and VMs** checks locally at startup and on supported SSH hosts at login. Refresh every 15 seconds to 5 minutes, or only on connection. Default interval is 30 seconds. |
| [Router configs](editor.md#nokia-sr-os-and-sr-linux-configs) | **Check SR OS and SR Linux configs** enables checks after setup. Remove downloaded models under **Downloaded for checking**. |
| [Git](source-control.md) | **Show source control** displays the sidebar icon and change count. **Read repositories on SSH hosts** allows remote checks. Remove a host from **Hosts without source control** to re-enable it. |

Git refreshes every 10 seconds while the window has focus. Set **Refresh source control**
to 5–60 seconds or **Only when asked** to skip background checks with the panel closed.

## Keyboard

1. Search for a command or shortcut in **Filter shortcuts**.
2. Click the current shortcut to replace it, **+** to add another or **×** to remove it.
3. Check for conflicts. If two commands share a shortcut, the first applicable one runs.
   Hover the warning sign to see which other command uses it.

Use the arrow to restore one command or **Restore defaults** for the full keymap.
The [shortcut sheet](../reference/keyboard-shortcuts.md) opens with ++ctrl+shift+slash++.

On macOS, **Option key** normally types characters such as `#` and `{`.
Set either or both sides to **Meta** for shell shortcuts. If both keys are held,
the side that types characters takes priority.

**Command shortcuts in RDP sessions**, also on macOS only, sends ++cmd+c++, ++cmd+x++,
++cmd+v++, ++cmd+a++, ++cmd+z++ and ++cmd+f++ to a
[remote desktop](remote-desktop.md#in-the-tab) as ++ctrl++ with the same key. It is on by
default. Turn it off if you need ++cmd++ as the Windows key with those keys, for
++windows+v++ or ++windows+x++.

<figure markdown="span">
  ![Finding a shortcut and checking for conflicts](../assets/screenshots/shortcuts.png#only-light){ .shadow }
  ![Finding a shortcut and checking for conflicts](../assets/screenshots/shortcuts-dark.png#only-dark){ .shadow }
</figure>

## Display { #terminal-display }

- **Light terminal theme** and **Dark terminal theme** each follow the window
  theme by default. Choose a specific scheme to keep it when you switch themes
  in that mode. The **Match** option restores automatic colours.
- Override text or background colours individually.
  **Use scheme color** restores each default.
- [Create or import a colour scheme](terminal.md#custom-colour-schemes).
- Set font, size, line height, cursor shape, blinking and scrollback length.
  JetBrains Mono and Nerd Font symbols are included.
- **GPU renderer (WebGL)** uses the GPU where available. Otherwise Muxus uses
  the standard renderer.

## Input & clipboard

| Setting | Options |
| --- | --- |
| **Right-click** | Copy a selection or paste if empty, always paste, or show a menu |
| **Middle-click** | Paste, or do nothing. On macOS and Windows it pastes the clipboard. On Linux it pastes the text you selected last. |
| **Open terminal links** | Alt + click by default. Choose a plain click, Ctrl + click on Windows or Linux, or Cmd + click on macOS. |
| **Copy on select** | Copy text as soon as you select it |
| **OSC 52 clipboard writes** | Let terminal programs write to the clipboard. Reads stay blocked. |
| **Multiline paste confirmation** | Review text that could run several commands |
| **Confirm pastes with look-alike characters** | Preview [hidden or ambiguous characters](terminal.md#invisible-and-look-alike-characters), even on one line |
| **Paste pacing** | [Slow down pastes](terminal.md#pasting-into-slow-consoles) per line or character. Hosts can override the default. |

The link setting covers [file paths](editor.md), web URLs and labelled OSC 8 links.
Hover to see the destination. [Links to remote localhost ports](tunnels.md#links-a-server-prints)
can open a forward.

## Highlighting

Add global [keyword rules](terminal.md#keyword-highlighting) or save a profile
for specific SSH, Telnet and serial hosts. Profiles support JSON import and export.
Importing an updated profile keeps existing assignments.

Use **Built-in** to restore the Nokia SR OS and SR Linux profiles.
Hosts can add rules and turn off global rules individually.

## Local shells

Use `auto` for the login shell or choose an executable.
Save profiles to use different shells from **Local terminal** or the quick launcher.

- Enter one argument per line. An argument containing spaces stays together.
- Choose a starting directory and optional startup commands. They also run when
  you restore that profile in a workspace.
- Select a default for the sidebar, empty panes and the local terminal command.

??? info "Windows and WSL"

    Muxus lists installed distributions automatically as hosts in the sidebar,
    with your other hosts, excluding the internal Docker Desktop and Rancher
    Desktop distributions, and shows which are running.
    Each opens with `wsl.exe -d <name> --cd ~` and starts first if it is stopped.
    See [WSL terminals](terminal.md#wsl) to start and stop them and to use their
    Rex and tmux sessions.

    Choose **Save as profile** to customise a distribution or make it the default.
    For example, use `wsl.exe` with `-d` and `Ubuntu` on separate argument lines.
    Saved distributions appear only once. Turn off **List installed distributions**
    to hide automatic entries.

    Right-click the sidebar entry → **WSL settings…** or **Local shell settings…**
    to open the corresponding profile.

## SSH

| Setting | What it controls |
| --- | --- |
| **Save new SSH hosts in** | [OpenSSH config or Muxus app data](adding-hosts.md). OpenSSH is the default. The editor can override this per host. |
| **Show a summary when an SSH session connects** | Print the negotiated [connection details](connecting.md#connection-summary) at login. Off by default. |
| **SSH keepalive interval** | Probe idle connections after 30 seconds by default. An explicit `ServerAliveInterval` takes priority. Choose **SSH configuration only** to disable the fallback. |
| **Automatically reconnect remote sessions** | Reconnect remote tabs when [restoring a workspace](workspaces.md#what-restore-does) and retry dropped sessions. On by default. |
| **Enable X11 forwarding** | Allow [graphical apps](x11.md#settings) over SSH. Windows forwards by default. On Linux, enable it per host. On macOS, install XQuartz and turn on this switch first. |
| **Links** | Set the desktop app as the [SSH or Telnet link handler](hosts.md#opening-ssh-and-telnet-links). |

Tabs sharing a connection keep its original keepalive interval until the
connection is replaced. **Forward X11 by default** covers hosts without a
`ForwardX11` setting. Windows also offers **Share the clipboard with X11 apps**.

## Rex & tmux

**Monitor Rex and tmux on all listed hosts** is off by default. Muxus remembers
sessions locally and refreshes them through open connections. To enable background
SSH for just one host, use its [sidebar menu](rex.md#staying-up-to-date).
This setting is independent of **Automatically reconnect remote sessions**.

| Setting | Choices |
| --- | --- |
| **New terminals** | **Ask** (default), **Normal**, [Rex](rex.md#new-terminals-as-rex-sessions) or [tmux](tmux.md#connecting-straight-into-tmux) where available |
| **Close button on tabs and panes** | Ask every time, detach and leave running, or end the terminal for everyone |
| **Confirm before ending a Rex or tmux session or terminal** | Ask before stopping programs on the server. On by default. |
| **Links programs ask to open** | [Rex links](rex.md#links-a-program-asks-to-open) can ask first, open automatically in the browser or never open |

With **Ask**, opening a host gives you a regular terminal and **+** offers
available session types. The close shortcut and middle-click always detach
persistent tabs.

## Passwords

Enable **Remember passwords by default** to preselect the checkbox on login.
It starts off. Clear the checkbox on any prompt to keep that login temporary.

**Create password vault** sets a master password of at least eight characters.
The first saved password also offers to create the vault.

| Prompt policy | When you enter the master password |
| --- | --- |
| **Never for saved credentials** (default) | Routine logins use the OS credential store. Use **Restore OS access** if that entry is missing. |
| **When Muxus starts** | Once at startup |
| **Whenever a saved credential is needed** | Each use |

- **Secrets** stores named PINs and passwords for [command buttons](commands.md#buttons-that-send-a-secret),
  **Send secret…** and [login sequences](adding-hosts.md#login-sequence).
  Adding, viewing and editing secrets requires the master password. Typing them
  follows the prompt policy.
- **Password managers → Connect** lets a host or folder
  [use an external entry](connecting.md#passwords-from-a-password-manager)
  without a Muxus vault. Lock or unlock KeePass and Bitwarden here.
- **View or edit password** requires the master password. You can also change
  the master password or forget individual credentials.

!!! warning "A forgotten master password cannot be recovered"

    **Delete vault** removes all saved passwords and secrets without requiring
    the master password. Hosts, keys and other settings stay in place.
    [Backups](#backup-import) exclude vault contents.

## History & logging

| Setting | Default | What it keeps |
| --- | --- | --- |
| **Restore terminal history** | On | Recent output saved locally every few seconds for reconnect and workspace restore |
| **Session logging** | Off | [Searchable recordings](session-history.md) with optional input capture |
| **Write log files** | Optional per policy | [Plain-text logs](session-history.md#log-files) for new sessions, with a folder, naming pattern and optional timestamps |

Set storage limits by total size, free space, age or parts per session.
Use **Save** under each changed recording policy, log file setting or storage limit.
Scrollback restoration changes immediately.

<figure markdown="span">
  ![Recording options and storage limits](../assets/screenshots/settings-logging.png#only-light){ .shadow }
  ![Recording options and storage limits](../assets/screenshots/settings-logging-dark.png#only-dark){ .shadow }
</figure>

## Backup & import

| Task | Choose |
| --- | --- |
| Move your setup to another computer | **Create backup** |
| Merge all or part of a backup | **Restore a backup**. Choose what to keep or replace. Items absent from the file stay in place. |
| Share SSH settings with another client | **Export OpenSSH**. Includes non-secret folder defaults and omits passwords. |
| Import existing sessions | [MobaXterm](../migrate/mobaxterm.md) or [SecureCRT](../migrate/securecrt.md) |
| Follow or refresh a team list | [Shared hosts](hosts.md#shared-sessions) |

Switch away from an open workspace before restoring over it. Muxus leaves
workspaces currently open in any window unchanged.

!!! warning "Check a backup before sharing or restoring it"

    Scripts and command buttons include their literal text, even a password
    typed into a command. Use [vault secrets](#passwords) to keep those values
    out of backups. Personal shared hosts links are included too.

    Only restore trusted files. A saved `ProxyCommand` runs the next time you
    open that connection.

??? info "What's in the file?"

    Backups include hosts, folder defaults and styles, sidebar order, workspaces,
    tunnels, login sequences, scripts, NETCONF and gNMI requests, logging preferences,
    shortcuts and command buttons.

    They include password manager paths and entry references. Private keys, vault
    passwords and secrets, unlock information and session recordings stay out.

    Machine-specific settings such as interface scale, debug mode, log and history
    folders, accepted desktop certificates and recent host timestamps stay local.

## About

Check your version, [update Muxus](../install/index.md#updating-muxus), read the
[release notes](../release-notes/index.md) or report an issue.

**This installation → Copy diagnostics** copies version, platform and runtime
information. The browser build also includes the server address and platform.
The report excludes the API token, home directory and hosts.

### Troubleshooting

1. Choose **View logs** to filter warnings and errors.
2. If you need more detail, turn on **Capture verbose diagnostic logs** and
   repeat the connection. The log shows login methods, agent waits, key checks
   and connection errors.
3. Use **Export logs** before quitting. The in-memory log clears on exit.

If the desktop app fails to start, check `logs/main.log` in the
[application data folder](../install/index.md#where-your-data-lives).
The launch error dialog shows the path.
