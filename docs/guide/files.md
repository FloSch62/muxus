---
description: "Upload, download and edit files over SFTP. Copy between local folders and SSH hosts using two file listings."
icon: lucide/folder-tree
---

# File browser (SFTP)

Click :material-folder-outline: **File browser** in the sidebar. An SSH tab shows
the host's files over the same connection. A local terminal shows this computer's files.

| I want to | How |
| --- | --- |
| Upload | Drag files into a folder or [onto the terminal](#dropping-files-onto-the-terminal) |
| Download | Select files or folders and click :material-download: **Download** |
| Edit | Click a text file to open the [editor](editor.md) |
| Copy between hosts | Choose [Show other files beside](#two-sides) |
| Compare files | Right-click → [**Compare with…**](session-history.md#comparing) |

<figure markdown="span">
  ![The SFTP browser beside an SSH terminal](../assets/screenshots/sftp.png#only-light){ .shadow }
  ![The SFTP browser beside an SSH terminal](../assets/screenshots/sftp-dark.png#only-dark){ .shadow }
  <figcaption>By default the file browser follows <code>cd</code> in the terminal.</figcaption>
</figure>

## Transferring

- **Upload** with :material-upload: or drag files into the listing. Muxus asks before
  replacing a file.
- **Download** with :material-download: or drag a single file out. In the desktop app
  and Chromium browsers, choose where to save before the transfer starts. Muxus
  writes to disk as the data arrives. For several files or a folder, choose the
  destination once. Existing names get a number, such as `report (1).txt`.
- **Cancel** stops a transfer. Losing the connection or closing the window also
  stops it. [Some interrupted transfers can resume](#transfer-safety).
- A transfer keeps running when you switch tabs or sidebar panels. While its
  file browser is not on screen, the progress and **Cancel** are at the bottom
  left of the window. A transfer started in the file browser also outlasts the
  session's tab: the connection stays open until the transfer is done.

You can keep typing in the terminal during a transfer. If the bar reaches 100%
and still says **Saving**, wait for **Downloaded** before closing the window.

??? info "Folder downloads and limits"

    Muxus counts files and shows the total size before you confirm. One progress bar
    covers the download. Files already saved stay in place if you cancel or a file
    cannot be read or written.

    - Hidden files and empty folders are included.
    - Symbolic links, special files and unsupported names such as `aux.c`,
      `con.txt` or `desktop.ini` are skipped. A skipped folder includes all its
      contents. Check **Details** for the list and reasons.
    - Downloads that include folders accept up to 10,000 files and folders and 10 GiB.
      Download subfolders separately for larger transfers.
    - When running from source in a browser without folder access, such as
      Firefox or Safari, files go to Downloads and folder downloads are unavailable.

## Two sides

1. Click :material-view-split-vertical: **Show other files beside** in the header.
2. Choose **This computer** or **Same server, another folder**. To copy between
   hosts, search for an open session or saved SSH host and click its name.
3. Open the source and destination folders. Select the items to copy.

<figure markdown="span">
  ![Two files selected on web-01 for copying to web-02](../assets/screenshots/sftp-sides.png#only-light){ .shadow }
  ![Two files selected on web-01 for copying to web-02](../assets/screenshots/sftp-sides-dark.png#only-dark){ .shadow }
  <figcaption>The session stays on the right. Click the left arrow to copy the selection to web-02.</figcaption>
</figure>

### Copying between the sides

Use the arrow pointing towards the destination, right-click → **Copy to …**,
or drag items across. Double-clicking a file on the second side copies it
to the session's side. On the same server, double-click opens the editor.

- Muxus asks before replacing files. **Replace every file that already exists**
  applies to the remaining conflicts. Existing folders receive missing items.
- Copies between servers pass through your computer. The servers don't need
  to reach each other.
- New files inherit source permissions, subject to the destination's `umask`.
  Replaced files keep their permissions.
- Inside folders, symbolic links and special files are skipped. If you select
  a link itself, Muxus copies its target.

??? info "Switching tabs with two sides open"

    The browser expands to fill the window. In a narrow sidebar the second listing
    sits above the first. Each side has its own folder, filter and selection.
    View and sort settings are shared.

    The session's side follows the active tab. The other side keeps its connection
    until you hide it or the connection drops. Choose **Reconnect** to recover it.

    **Show other files beside** remembers your preference. A fresh window starts
    with this computer as the second side. For a host using
    [system OpenSSH](../reference/ssh-config.md#system-openssh), open a session first.

## Dropping files onto the terminal

Drop files or folders onto an SSH terminal to upload them. Check the target
shown while dragging. Muxus uses the shell's last reported directory or the
home directory if the shell hasn't reported one.

Hold ++shift++ in the desktop app to insert the local paths at the prompt instead.
Dropping onto a [local terminal](terminal.md#dropping-files) always inserts paths.

??? info "Where did the upload go?"

    Bash and zsh report the working directory through shell integration. Other
    shells can report it with OSC 7. In a [tmux](tmux.md) tab, tmux tells Muxus the
    pane's directory, whatever the shell. Folder uploads include empty subfolders.
    Progress appears in the file browser or at the bottom left of the window.

    Telnet, serial and remote desktop tabs don't accept files. SSH needs SFTP.
    Check [console compatibility and SFTP settings](adding-hosts.md#advanced).
    On Windows, [system OpenSSH](../reference/ssh-config.md#system-openssh)
    doesn't support the file browser or dropped files.

## Navigating

| Action | How |
| --- | --- |
| Go to a folder | Click it or type its path and press ++enter++ |
| Go up, go home or refresh | Use :material-arrow-up:, :material-home: or :material-refresh: |
| Search this folder | Type in **Filter by name**. Matching ignores case. Press ++esc++ to clear. |
| Show or hide dotfiles | Click the eye beside the filter. Muxus remembers this for all listings. |
| Browse independently of the shell | Clear **Follow terminal folder** |
| Sort | Click **Name**, **Size** or **Modified**. Click again to reverse. Folders stay first. |

### With the keyboard

Click the listing or use ++tab++ to focus it.

| Key | Action |
| --- | --- |
| Arrow keys, ++home++, ++end++, ++page-up++, ++page-down++ | Move through the listing |
| ++right++ / ++left++ in the tree | Expand, enter, collapse or move to the parent |
| Type a name | Jump to a matching entry |
| ++enter++ | Open a file or folder |
| ++backspace++ | Go up one folder |
| ++f2++ | Rename |
| ++delete++ (++cmd+backspace++ on macOS) | Delete the selection |

## Selecting several files

- ++ctrl++ + click (++cmd++ + click on macOS) toggles an item.
- ++shift++ + click selects a range. Hold ++shift++ while moving with the keyboard
  to extend the selection.
- ++ctrl+a++ (++cmd+a++ on macOS) selects all visible rows.
- ++esc++ or a click below the rows clears the selection.

The toolbar shows the count. Filtering out a selected row removes it from the
selection. Download and delete apply only to selected rows you can see.

## Opening files

One click opens a preview. The tab name appears in italics, and the next
preview replaces it. To keep it open, double-click the file or its tab, press
++enter++ on the selected file, or start editing.

### Files shown as themselves

| Preview | Formats |
| --- | --- |
| Image with click-to-zoom | PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG. SVG also supports **Edit as text**. |
| Audio player | MP3, WAV, Ogg, Opus, FLAC, M4A, AAC |
| Video player | MP4, M4V, MOV, WebM, depending on the codec |
| Document viewer | PDF |
| Font sample | TTF, OTF, WOFF, WOFF2 |

Muxus loads the whole file, up to 256 MiB. Use the preview toolbar to reload,
download or open the file in another program.

### Files that are neither

For archives, office documents, non-UTF-8 text or files too large to edit,
choose **Download** for remote files or **Show in file manager** for local ones.
The desktop app can also [use a local program](#opening-files-with-local-programs).
If a media preview fails, **Open as text** is available too.

### Opening with a double-click

Set **Settings → Sidebar & files → File browser → Open files and folders with**
to **Double-click**. A single click now selects. A double-click opens a folder
or keeps a file open in its own tab.

## Views

Use **Change view**. Your choice applies to every file browser.

| View | What it shows |
| --- | --- |
| **Details** | Name, size and modification time. The default. |
| **Tree** | Expand folders in place. The filter also searches expanded folders. |
| **Icons** | A grid of names and icons |
| **Large icons** | Bigger icons and image thumbnails |

Use **Sort by** in the same menu when there are no column headings.
Thumbnails cover supported images up to 4 MiB, or 512 KiB for SVG.

## In the sidebar

Click the folder icon again to close the panel. Drag the sidebar's edge to
make room for the **Modified** column and drag hint.

Each SSH or local tab remembers its folder and expanded tree, even after reconnecting.
By default **Follow terminal folder** changes that folder when the shell changes directory.
Switching sidebar panels keeps the current folder, and a
[transfer](#transferring) keeps running.

## Full size

- :material-arrow-expand: **Fill the window** covers the terminals without resizing
  them. Press ++esc++, open a file or switch sidebar panels to return.
- :material-open-in-new: **Open in new window** moves the browser to another window
  on the same connection.

## Local sessions

A local terminal opens the files on this computer. Use **Show in file manager**
to reveal a file or [two sides](#two-sides) in an SSH session to copy between computers.

On Windows, `/` lists drives and paths look like `/C:/Users/me`. The files of WSL
distributions are in `/wsl.localhost/<name>`. Opening one starts the distribution.
Windows cannot follow symbolic links inside a distribution. Other network shares
don't appear in the listing.

## Managing

Right-click a row to open, rename, delete, copy, download or
[compare](session-history.md#comparing) the selection. **Copy path** copies the full
path, one to a line for several files.
Use **New folder** on the toolbar to create a directory.

**Delete** removes a folder and its contents after confirmation.
Local deletes bypass the trash.

## Opening files with local programs

In the desktop app, right-click a file and choose **Open with default program**
or **Open with…**. On Linux, **Browse…** lets you choose a program outside
the installed list. The same actions are in the preview toolbar.

A local file opens in place. Muxus downloads a remote file to a private folder
and opens that copy.

### Uploading your changes

After saving, confirm **Upload changes** to write the copy back to its original path.
Select **Upload later changes to this file without asking** to skip future prompts
for that file. Unchanged saves are ignored.

If the remote file changed, Muxus asks before replacing it. If the session has
closed, Muxus shows where to find the copy so you can upload it yourself.

??? info "Where local copies are kept"

    Linux uses `Downloads/.muxus-open` so sandboxed applications can access the copy.
    Windows and macOS use the temporary folder and mark the copy as downloaded.
    Muxus removes copies untouched for a day on the next launch or file open.

## Transfer safety

Muxus uploads to a temporary file ending in `.upload` in the destination
directory. Once complete, it renames the file, using atomic `posix-rename` when
available. An interrupted upload leaves the destination intact.

The desktop app downloads a single file to a temporary file ending in `.part`
next to the name you chose. Once complete, it renames the file. A download that
fails or is cancelled leaves a file you chose to replace intact. When running
from source in a Chromium browser, the browser empties that file as soon as the
save dialog closes.

| After a connection drops | How to resume |
| --- | --- |
| Upload | Upload the same local file to the same folder again. Files of at least 1 MiB can resume. |
| Download | Reconnect and download the same file again in the same window. Muxus keeps up to 256 MiB in total across interrupted downloads, starting with the most recent. |

**Cancel** removes the temporary upload or discards the partial download.
Closing the window also discards partial downloads.

??? info "When a transfer starts over"

    Uploads resume only if the size, modification time, content samples and
    last bytes received still match. If the source changed, remove the old
    `.upload` file like any other file.

    If more than 256 MiB had arrived when the connection dropped, retrying starts
    the file from the beginning. A change to its size or modification time also
    restarts the download. Dragging a file out always downloads it in full.
    Retrying a folder can resume the interrupted file and downloads the others in full.
