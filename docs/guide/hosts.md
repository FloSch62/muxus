---
description: "Connect by name or address, organise hosts in folders, import them from other clients and share a host list."
icon: lucide/server
---

# Your hosts

Click a host in **Hosts** to connect. Muxus reads named hosts directly from
`~/.ssh/config` and files it includes. You can also [save a host in Muxus](adding-hosts.md)
without changing OpenSSH.

Moving from another client? Import [MobaXterm](#import-from-mobaxterm) or
[SecureCRT](#import-from-securecrt) sessions. For a team list, use
[Shared hosts](#shared-sessions).

## Search and quick connect

Type in the sidebar search box and press ++enter++.

| Type | What happens |
| --- | --- |
| `web-01` | Connect to the highlighted host, or go to its open tab. Exact names rank first, then prefixes and partial matches. |
| `prod db` | Find hosts matching both words, such as `db-01` in `Production`. |
| `user@host`, `host:port` or `user@host:port` | If no saved host matches, connect directly. |

Search checks aliases, addresses, users, descriptions, display names and folders.
It also checks tab titles and working directories, plus [Rex](rex.md) and
[tmux](tmux.md) session names, programs and directories. Type `tmux` to see
tmux sessions across hosts. Clear the search with **×** or ++esc++ to restore the
previous folder view.

<figure markdown="span">
  ![An unsaved SSH address in the sidebar search box](../assets/screenshots/quick-connect.png#only-light){ .shadow }
  ![An unsaved SSH address in the sidebar search box](../assets/screenshots/quick-connect-dark.png#only-dark){ .shadow }
  <figcaption>Choose the option to add the address if you want to save it for later.</figcaption>
</figure>

## Host rows

A green dot on the host icon means at least one session is connected.
Collapse the host to see the connection count. Hover over the row to see the address,
jump hosts, key, password setting and number of automatic forwards. A long name in a
narrow row leaves out its middle, so `customer-east-prod-web-01` still ends in `web-01`.

| Action | How |
| --- | --- |
| Return to an open session | Click the host. With several sessions open, pick a tab by title, directory or recent output. |
| Start another session | Click **+** on the host, middle-click the row or press ++shift+enter++ on it |
| Edit the connection | Right-click → [**Edit host…**](adding-hosts.md) |
| Copy the SSH command | Right-click → **Copy ssh command** |
| Show only busy hosts | Click **_n_ active** below search. Click again to show all hosts. |

<figure markdown="span">
  ![Hosts grouped in folders with live sessions marked in green](../assets/screenshots/sidebar.png#only-light){ .shadow }
  ![Hosts grouped in folders with live sessions marked in green](../assets/screenshots/sidebar-dark.png#only-dark){ .shadow }
</figure>

### What runs on a host

Expand the host to see its tabs, [Rex sessions](rex.md) and [tmux sessions](tmux.md).
Click a tab to focus it or reconnect an ended session. Muxus remembers which
hosts you collapse.

**×** on a tab row closes that tab. **×** on the host row closes all its tabs.
Right-click the host for more actions, including opening a new window. **Move** holds the
folder and the order, **Tools** holds workloads, scripts, Rex, tmux, gNMI and NETCONF.

### Host icons

By default, the icon shows the connection type. To choose another, right-click
the host and select **Color & icon…**. You can pick an operating system,
device, service or vendor icon. The same icon and colour appear in tabs and the
quick launcher.

### Opening with a double-click

Set **Settings → Sidebar & files → Open hosts with** to **Double-click**.
One click now selects a host. Double-click to open it, including on **Local terminal**.
Folders still open with one click.

### Create a series of hosts

Choose **Duplicate…** on a host or **Add host…** and enter a range in the alias.

- `grvdgmapp[2-10]` creates hosts numbered 2 through 10.
- `web-[01-04]` keeps the leading zeros. You can also use `..` or `:` as the separator.
- If the hostname or display name contains the original name, Muxus updates that part.
  Otherwise, enter a matching range for each field you want to vary.

Muxus rejects duplicate names. For OpenSSH, it writes the file once and keeps
a backup from before the operation. If a Muxus-only setting such as a folder
cannot be saved, the new hosts still exist and can be edited.

## Local terminal

Select **Local terminal** to open a shell on this computer.
[Local shell profiles](settings.md#local-shells) let you choose the shell and starting directory.

If Muxus detects Rex or tmux, **+** offers a regular terminal and the available
session types. Set [New terminals](rex.md#new-terminals-as-rex-sessions)
to skip the prompt.

## Folders

1. Choose **+ → Add folder…** in the sidebar. Use a folder's menu to add one inside it.
2. Drag hosts into it or right-click a host → **Move → To folder…**.
3. Right-click the folder and choose **Rename, move & style…** to change its name,
   colour or icon.

Drag rows or press ++alt+up++ / ++alt+down++ to reorder them. Folders sort
alphabetically until you move them. Deleting a folder moves its hosts to the parent
folder and removes its shared credentials.

Muxus stores folders locally. Hosts that are in no folder follow the folders
directly, without a heading: only a folder you made is one. To take a host out of
its folder, drag it beside a host that is in none, or choose **Move → To folder…** and
clear the folder.

### Launching a folder

Choose **Launch _n_ hosts…** from the folder menu, then select **tabs**, **columns**,
**rows** or a **grid**. This includes hosts in subfolders.

<figure markdown="span">
  ![Choosing a grid layout for a folder of hosts](../assets/screenshots/launch-group.png#only-light){ .shadow }
  ![Choosing a grid layout for a folder of hosts](../assets/screenshots/launch-group-dark.png#only-dark){ .shadow }
</figure>

### Shared credentials

Open **Rename, move & style… → Shared SSH credentials** to set a username, port,
private key or password for a folder.

- Host settings take priority, including matching OpenSSH defaults such as `Host *`.
  Missing values come from the nearest folder, then its parents.
- Muxus-only hosts use their own settings and folder defaults. Named `ProxyJump`
  hosts can still resolve through OpenSSH.
- A saved host password takes priority over a shared one. For the shared password,
  a [password manager](connecting.md#passwords-from-a-password-manager) entry takes
  priority over the [vault](settings.md#passwords).

### Shared login sequence

Use **Rename, move & style… → Login sequence** to set
[login steps](adding-hosts.md#login-sequence) for SSH, Telnet and serial hosts.
The nearest folder's sequence applies unless the host has its own. Choose **No login
sequence** on a host or subfolder to stop inheritance.

Hosts from a [shared list](#shared-sessions) only inherit the folder's username,
port and keys.

## Editing several hosts at once

1. Use ++ctrl++ + click (++cmd++ + click on macOS) to select hosts or ++shift++ + click
   to select a range. You can keep selecting across searches.
2. Click **Edit…** under the list. To include a folder and all its subfolders,
   use **Edit _n_ hosts…** on the folder.
3. Change the fields you want to apply to all selected hosts. **Multiple values**
   keeps each host's current value until you change it. Check the count beside each
   change and use **Undo** if needed.

Right-click one of the selected hosts to open, edit, move or delete all of them, or to run
a script on them. **Open _n_ hosts** gives each a tab of its own, except hosts that have
one already, and asks first when it would open more than ten.

Press ++esc++ to clear the selection. Moving, dragging or deleting a selection
includes hosts in collapsed folders. Muxus lists the hosts before deleting them.

??? info "Settings you can change together"

    | Applies to | Settings |
    | --- | --- |
    | All hosts | Folder, colour and icon |
    | SSH | User, port, host verification, agent and X11 forwarding, system OpenSSH, console compatibility and SFTP |
    | SSH, Telnet and serial | Terminal appearance, command group, paste delays, prompt waits, anti-idle, keys, echo, highlighting, logging and login sequence |

    Clearing the SSH user or port restores inherited defaults. Switching highlighting
    profiles preserves individual keyword rules.

    Bulk edits change only the affected option lines. Bulk deletes remove the
    selected blocks. Muxus writes each OpenSSH file once, so `.muxus.bak` contains
    the file as it was before the whole operation.

## Other layouts

Choose a view below the search box.

| View | Best for |
| --- | --- |
| **Folder tree** | Nested folders and manual ordering |
| **Flat list** | Grouping by **Recent**, **A–Z** or **Kind** |
| **One folder at a time** | Long names or deep folders. Click a folder to enter it. Use the breadcrumb or ++backspace++ to go up. |

Search covers all folders in every view. Drag to reorder in **Folder tree**.

## The hosts tab

Choose **Open hosts tab** in the [quick launcher](quick-launcher.md) or click
the last button below the sidebar search box. The tab stays in your [workspace](workspaces.md).

<figure markdown="span">
  ![The hosts tab with cards grouped by folder](../assets/screenshots/hosts-tab.png#only-light){ .shadow }
  ![The hosts tab with cards grouped by folder](../assets/screenshots/hosts-tab-dark.png#only-dark){ .shadow }
</figure>

- **Cards** shows names and addresses by folder. **Table** adds the jump host,
  connection type and last use. Click a column to sort, reverse and clear the sort.
- Filter by connection type or search for a host, tab or session. **This computer**
  lists local sessions. Under **Session hosts not saved**, choose **Save as host**
  to keep an address.
- Right-click a folder heading for the same menu the folder has in the sidebar.
- Drag cards or rows between folders, the sidebar and the hosts tab. Drop them on
  another pane or on a tab strip to open them there.
- Clear filters and choose **Arrange by folder** before reordering hosts.

## Import from MobaXterm

1. Go to **Settings → Backup & import** and choose **Import hosts** beside MobaXterm.
   While you have no hosts, **Import hosts…** in the sidebar and the hosts tab leads there too.
2. Choose `MobaXterm.ini`, `.mxtsessions`, `.mobaconf` or a text export.
   On Windows, **Find sessions** can read the local installation.
3. Review the SSH, RDP and VNC bookmarks. Choose which to import, whether to
   replace matches and whether to save SSH hosts in Muxus or OpenSSH.

Review startup commands before importing. Muxus copies them verbatim, including
any credentials in the command. Saved passwords stay in MobaXterm. Private keys
are referenced by path.

??? info "Folders, commands and gateways"

    Muxus keeps display names, addresses, users, ports, key paths and `SubRep` folders.
    Sessions without a key ask for a password. With **Do not exit after command ends**,
    the login shell takes over after the startup command.

    Each SSH gateway appears once in **MobaXterm jump hosts**, with its user, port
    and key. Multi-hop routes keep their order. RDP and VNC use the SSH gateway too.

    `_ProfileDir_`, `_MyDocuments_` and `_CurrentDrive_` in key paths become `~`,
    `~/Documents` and `C:`.

## Import from SecureCRT

1. In SecureCRT, choose **Tools → Export Settings**. Include **Sessions** and
   **Button Bars**. Leave out saved credentials, keys and passwords.
2. In Muxus, open **Settings → Backup & import**, choose **Import hosts** beside SecureCRT
   and select the XML.
3. Choose sessions and button bars, how to handle matches and where to store SSH hosts.

| Session | What carries over |
| --- | --- |
| SSH | Name, host, port, username and password or key preference |
| Telnet | Host and port |
| Serial | Device path, baud rate, data bits, stop bits, parity and flow control |
| Local shell | [Profile](settings.md#local-shells) name, folder, executable, arguments and starting directory. A blank path uses the default terminal. |

Nested folders are preserved. The review lists incomplete or unsupported sessions
as skipped. Muxus ignores `Default` session templates, logon actions, key paths,
passwords, embedded files, scripts, appearance and global settings.

### Button bars

Each `ButtonBarV5` bar becomes a [command group](commands.md#groups).
Hosts keep their [assigned group](commands.md#a-group-per-host).
Name conflicts add `(SecureCRT)`. An empty **Default** group can take the imported
default buttons directly.

??? info "Send String conversions and repeat imports"

    | SecureCRT | Muxus |
    | --- | --- |
    | `\r`, `\n`, `\r\n` | Enter. A final line break enables **Run immediately**. Otherwise the command stays at the prompt. |
    | `\t`, `\b`, `\e`, `\\`, `\nnn` | Tab, backspace, escape, backslash or an octal character |
    | `\p`, `\v`, `\u`, `\c`, `\i`, `\a`, `\m`, `\l` | Removed and flagged in the review |

    Menu actions, scripts and applications appear as skipped. Replacing a previously
    imported bar replaces only its imported commands. Your own buttons stay in place.

## Shared hosts { #shared-sessions }

Follow a shared file to keep a team folder up to date. Muxus stores these hosts
in its own database. You can use a colleague's [export](#share-a-folder) or a
MobaXterm session file from a lab portal.

### Follow a list

1. Choose **+ → Shared hosts link…** or **Follow shared hosts…** in the quick launcher.
2. Enter an HTTP or HTTPS URL, a local path, a network share or a `file://` URL.
3. Choose a name, folder and refresh interval. Muxus checks at startup and can
   refresh every 15 minutes, hourly, daily or on demand.

Right-click the folder to **Refresh shared hosts**, edit the link or **Stop following…**.
When you stop, choose whether to keep the hosts. A red mark means the last check failed.
Manage all links under **Settings → Backup & import → Shared hosts**.

| When the list changes | Result |
| --- | --- |
| A field changes | Only that field updates. Changing a port leaves your edited username intact. |
| A host disappears | Muxus removes the host. A host you delete locally returns at the next refresh if it's still listed. |
| The list is empty or unreadable | Existing hosts stay as they are. |

??? info "Local changes and credentials"

    Renaming or moving the shared folder moves its hosts. A host moved out stays
    where you put it until the list changes its folder. A [backup](settings.md#backup-import)
    includes the links, so a restored installation continues to follow them.

    Saved passwords are keyed by user, host and port. Shared hosts inherit only
    the folder's username, port and keys. They skip folder passwords, password
    managers, agent forwarding and login sequences.

    Muxus rejects URLs containing credentials. It ignores `ProxyCommand`, agent and X11
    forwarding, remote forwards, host key policy and algorithm lists from shared files.

### Share a folder

1. Right-click the folder and choose **Share folder…**. Review **Include user names**
   (on by default) and **Include key file paths** (off by default).
2. Put the file on a shared drive, web server or Git repository.
3. Give your team the path or direct file URL. To publish changes, replace the file
   with a fresh export.

The export includes subfolders, host styles and resolved connection settings.
External jump hosts appear in a **Jump hosts** folder. Passwords and private keys
stay on your computer.

### List formats

- **Muxus host list** from **Share folder…** or a portal.
- **MobaXterm `.mxtsessions`** with SSH, RDP and VNC bookmarks. The folder and name
  identify each session, so moving or renaming it creates a new host.
- **Muxus backup** from **Create backup**. Only the hosts are read.

??? example "Generate a list for a lab portal"

    ```json
    {
      "format": "muxus-shared-sessions",
      "version": 1,
      "hosts": [
        {
          "id": "node0",
          "name": "node0",
          "folder": "clab",
          "profile": { "kind": "ssh", "target": "node0.lab.example.net", "user": "alice" }
        },
        {
          "name": "node0 console",
          "folder": "clab/consoles",
          "color": "#a855f7",
          "profile": { "kind": "telnet", "host": "console.lab.example.net", "port": 2001 }
        }
      ]
    }
    ```

    Any saved host type is supported. Give a host a stable `id` to keep it through
    renames or refer to it in `"proxyJump": ["muxus-host:node0"]`. Optional `color`
    and `icon` fields control the [host icon](#host-icons). Export a folder to look
    up an icon ID.

## Opening ssh:// and telnet:// links

In **Settings → SSH**, choose **Use Muxus for ssh:// links** or
**Use Muxus for telnet:// links**. This changes your system's default app for
the selected protocol. To undo it, choose another app in your system settings.

| Link | Opens |
| --- | --- |
| `ssh://admin@10.0.0.1:2222` | SSH to port 2222 as `admin` |
| `ssh://edge-router` | The `edge-router` alias from OpenSSH |
| `ssh://[2001:db8::1]:830` | SSH to an IPv6 address |
| `ssh://admin;fingerprint=SHA256:…@10.0.0.1` | SSH with an extra [host key check](connecting.md#fingerprints-in-ssh-links) |
| `telnet://switch-01:2323` | Telnet to port 2323 |

Links open in the last active window or start Muxus. Leave passwords out of URLs.
Muxus rejects embedded passwords and prompts for credentials when needed.

??? info "How Muxus matches links to hosts"

    1. An OpenSSH alias uses its `Host` block. The link can override the user and port.
    2. Otherwise Muxus checks the hostname and port, then the username to resolve ties.
       The default ports are 22 for SSH and 23 for Telnet. Muxus-only hosts must
       match the saved user and port.
    3. Without a unique match, Muxus uses [quick connect](#search-and-quick-connect).
       A [tab opened by address](tabs-and-panes.md#names-of-tabs-opened-by-address)
       can pick up the host's name after login.

    The same name restrictions as [`--connect`](../reference/cli.md#ad-hoc-ssh-connections)
    apply. Paths, queries, fragments and parameters other than `fingerprint` are ignored.
    Malformed links and other schemes produce an error.

??? info "Registering links on Linux and Windows"

    Linux `.deb` and `.rpm` packages install a desktop file. For an AppImage or source build,
    Muxus creates `~/.local/share/applications/muxus-url-handler.desktop` and uses
    `xdg-mime`. Paths containing spaces use a `muxus-link-handler` symlink under
    `~/.config/Muxus`. Register again if you move the AppImage.

    On Windows, the installer registers Muxus under **Default apps**. The Store
    version opens those settings, as does the installer version when another choice
    is already set.

## Keyboard

| Key | Action |
| --- | --- |
| ++down++ from search | Go to the best match, or the first row |
| Arrow keys | Move between rows, expand or collapse |
| ++enter++ | Connect, show a tab or open a session |
| ++shift+space++ | Toggle selection of the focused host |
| ++shift+up++ / ++shift+down++ | Extend the selection |
| ++ctrl+a++ | Select all visible hosts |
| ++alt+up++ / ++alt+down++ | Reorder hosts, folders or Rex sessions |
| ++esc++ | Clear the selection, then return to search |
| ++ctrl+alt+b++ (++cmd+b++ on macOS) | Toggle the sidebar |

With the sidebar hidden, use the [quick launcher](quick-launcher.md) or
[hosts tab](#the-hosts-tab).
