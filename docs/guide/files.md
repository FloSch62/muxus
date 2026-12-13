---
description: "A file browser in the Muxus sidebar for every SSH and local session: SFTP over the session's own connection, this computer's files beside it, and four views."
icon: lucide/folder-tree
---

# File browser (SFTP)

The file browser shows the files of the active session in the sidebar, beside the terminal:
the remote filesystem of an SSH session, or this computer's files for a
[local session](#local-sessions). For an SSH session it uses the session's existing SSH
transport, with one SFTP channel per connection shared by every file operation, so no second
connection or authentication is required.

It can show [this computer's files beside the host's](#two-sides), to copy between the two,
and lays a folder out as a list, a tree or a grid of icons, whichever
[view](#views) you choose.

<figure markdown="span">
  ![The file browser in the sidebar, next to a terminal](../assets/screenshots/sftp.png#only-light){ .shadow }
  ![The file browser in the sidebar, next to a terminal](../assets/screenshots/sftp-dark.png#only-dark){ .shadow }
  <figcaption>The browser is opened with the folder icon in the sidebar rail and sized by dragging the sidebar's edge.</figcaption>
</figure>

## Navigating

- The path field is editable. Enter a path and press ++enter++.
- :material-arrow-up: goes to the parent directory, :material-home: to the remote home
  directory, and :material-refresh: re-reads the current directory.
- Click a directory to enter it. A symbolic link that leads to a directory opens like
  one, and is drawn as a folder with a small link mark. To open with a double-click
  instead, see [Opening with a double-click](#opening-with-a-double-click).
- Click **Name**, **Size** or **Modified** to sort by that column, and click it again to
  reverse the order. **Size** and **Modified** start with the largest and newest. Folders
  always stay above files, and the browser opens sorted by name.
- Type in **Filter by name**, at the end of the toolbar, to show only the entries whose
  names contain the text, ignoring case. The filter clears when you change folders, and
  ++esc++ clears it too. When nothing on show matches, the list says *No files match*, or
  *Only hidden files match* when a hidden one does.
- Hidden files and folders, whose names start with a dot such as `.bashrc`, are listed while
  the button beside the filter shows :material-eye-outline:. Click it to hide them; it then
  shows :material-eye-off-outline:, and a folder holding nothing else says *Only hidden
  files*. Every file browser follows the choice, and Muxus remembers it.
- **Follow terminal folder** is enabled by default. The browser opens at the shell's current
  directory and follows later `cd` commands; clear it to browse independently.

### With the keyboard

Click a listing, or reach it with ++tab++, and it takes the keyboard:

| Key | What it does |
| --- | --- |
| ++up++ ++down++, and ++left++ ++right++ in the icon views | Move to the next entry and select it; with ++shift++, extend the selection |
| ++home++ ++end++ ++page-up++ ++page-down++ | Jump to the first or last entry, or by a screenful |
| ++enter++ | Open the entry |
| ++backspace++ | Go to the parent directory |
| ++right++ ++left++ in the tree | Open or close the folder. ++right++ on an open folder moves to its first entry, and ++left++ on anything else to the folder it is in |
| A letter or the start of a name | Jump to the next entry whose name starts with it |
| ++f2++ | Rename the selected entry |
| ++delete++ (++cmd+backspace++ on macOS) | Delete the selection |

## Views

**Change view**, the button beside the filter that shows the icon of the view in use,
chooses how a folder is laid out. Every file browser follows the choice, and Muxus
remembers it.

| View | What it shows |
| --- | --- |
| **Details** | One row per entry with its size and modification time. The default |
| **Tree** | The same rows, with an arrow before each folder that opens it in place, so several levels are on show at once |
| **Icons** | A grid of small icons with the names beneath |
| **Large icons** | A grid of large icons; image files are shown as small pictures of themselves |

The same menu has **Sort by** for the views without column headers. In the tree, the filter
keeps a folder on show while something inside an opened folder matches, and selecting,
copying, renaming and deleting work on the rows of every opened level.

Only the entries in view are drawn, so a folder of tens of thousands of files opens and
scrolls like a small one. Pictures are made for PNG, JPEG, GIF, WebP, BMP, AVIF and ICO
files of up to 4 MiB and for SVG files of up to 512 KiB; larger images keep their icon,
since fetching them would cost more than a thumbnail shows.

## Local sessions

A [local terminal](terminal.md) has a file browser too. It shows this computer's files,
starts in the shell's current directory and follows `cd` like the browser of an SSH session.
Everything in this guide that is not a transfer works the same way: the views, the filter,
**New folder**, **Rename**, **Delete**, **Compare with…** and the
[editor](editor.md), which opens the file in the session's tab.

- There is nothing to upload or download, so those buttons are absent. To copy between
  this computer and a host, use [two sides](#two-sides) from the host's session.
- In the desktop app the row menu has **Show in file manager**, and
  [**Open with default program** and **Open with…**](#opening-files-with-local-programs)
  open a file where it is, without a copy.
- **Delete** removes the file or folder from the disk. It is not moved to the trash, and
  the confirmation says so.
- On Windows the path is written with forward slashes and one root, as in `/C:/Users/me`;
  `/` lists the drives. Files inside WSL and on network shares are not listed.

## Two sides

:material-view-split-vertical: **Show other files beside**, in the browser's header, adds a
second listing next to the session's, as in a classic two-pane file transfer program. It
asks what to show there:

- **This computer**, to copy between it and the host.
- **The same server**, listed by the session's name, to copy between two folders of it. The
  second listing starts at the folder the first one shows.
- **An open session**, to copy from one server straight to the other.
- **Any saved SSH host.** Muxus connects to it for its files, without opening a tab, and
  asks for a sign-in where one is needed. Hosts that use
  [system OpenSSH](../reference/ssh-config.md#system-openssh) are offered while they have a session open.

Type to search the list; ++enter++ takes the first match. The name above the second listing
opens the same list, to show something else there.

- Turning it on in the sidebar also [fills the window](#full-size), where the two sides
  stand side by side, the second one on the left. In a narrow sidebar they are stacked, the
  second one on top.
- Each side has its own path, filter, selection and **New folder**, and shares the
  [view](#views). The session's side keeps following the terminal folder.
- The second side stays as it is while you switch tabs, so the files of one session can be
  copied to the next, and it keeps the folder it was left in. It also keeps its connection
  when the session's tab closes, until you hide it or show something else. If the connection
  is lost, **Reconnect** brings it back; a session that reconnects brings it back by itself.
- For a local session **This computer** is the same files a second time, for another folder.

The button itself is a setting that every file browser follows. Muxus remembers it, and
starts again with this computer's files.

### Copying between the sides

| Gesture | What it does |
| --- | --- |
| :material-arrow-right: or :material-arrow-left: in a side's toolbar | Copy the selected files and folders to the folder the other side shows |
| **Copy to …** in the row menu | The same, for the row or the selection |
| Drag rows to the other side | Copy them into the folder shown there, or into the folder they are dropped on |
| Double-click a file on the second side | Copy it to the session's side. The editor in the tab edits the session's files, so another computer's file is sent across instead of opened. Where both sides show the same server, it opens in the editor |

A folder is copied with everything inside it, hidden files and empty subfolders included.
One progress bar on the receiving side covers the whole copy, with **Cancel**; what has
arrived until then stays.

- A file that already exists on the other side is kept until you agree to replace it.
  **Replace every file that already exists** in that question answers it for the rest of
  the copy. A folder that already exists takes in what it lacks.
- Symbolic links and special files inside a folder are skipped, and the notification at
  the end counts them. A link you select yourself is copied as the file or folder it leads
  to.
- A new file gets the permissions of its source, as far as the receiving side's umask
  allows; a replaced file keeps its own.
- The bytes go from one connection to the other on the computer Muxus runs on, without
  passing through the window, and are written under a temporary name first like any
  [upload](#transfer-safety). Two servers therefore need not reach each other.

## In the sidebar

The browser is a panel of the [sidebar](the-window.md#sidebar), one for the whole window,
and shows the files of whichever SSH or local session is active:

- The folder icon in the sidebar rail opens it, like the hosts. Click the icon, or use the
  arrow keys once a rail icon has focus; click it again to close the panel.
- Switching to another SSH or local tab shows that session's files. A Telnet, serial or
  remote desktop tab has none, and the browser says so.
- Every tab keeps its own folder. Coming back to a tab, also after reconnecting it, shows
  the folder you left there, and in the tree the folders you had open. Only a tab that
  follows its terminal goes to the shell's directory instead, when that has changed
  meanwhile.
- The browser stays where it was while another panel is in front, so an upload keeps running
  and the folder is unchanged when you switch back.

In a narrow sidebar the **Modified** column and the drag hint are hidden and the filter gets
a row of its own; widen the sidebar by dragging its edge to bring them back. The icon views
fit as many columns as the width has room for.

## Full size

When the sidebar is too narrow for a long listing, the browser's header has two ways out of
it:

- :material-arrow-expand: **Fill the window** spreads the browser over the terminals, from
  the rail to the far edge of the window. The terminals behind it keep their size, so nothing
  reflows. The same button or ++esc++ shrinks it back to the sidebar; so does opening a file,
  which appears in the session's tab, and switching to another panel of the sidebar.
- :material-open-in-new: **Open in new window** moves the browser into its own window on the
  same connection, to keep beside the terminals or on another screen. A local session's
  browser opens in a window titled **Files**.

## Transferring

These are the transfers between a host and wherever you drop or save a file. To copy
between a host and a folder of this computer, or between two hosts, see
[two sides](#two-sides).

| Gesture | What it does |
| --- | --- |
| **Drag files in** | Upload them to the current directory |
| **Drag a file out** | Download it to the drop location |
| :material-upload: | Upload with a file picker |
| :material-download: | Download the selected files and folders |
| Click a file | [Open it](#opening-files): text in the [editor](editor.md), a picture, a PDF and other files Muxus can show as themselves |

Uploads and downloads report progress, and large transfers do not block the terminal in the
same tab.

**Cancel** stops a transfer. So does closing or moving the browser, or switching away from
its tab. A lost connection ends a transfer with an error, such as *Upload stopped:
connection lost*.

Downloading several files or a folder asks once for a folder and saves everything there. A
file or folder of the same name already there is kept, and the new one is numbered, as in
`report (1).txt` or `logs (1)`. Browsers that cannot write to a folder, such as Firefox and
Safari, save the files to their downloads folder instead and cannot download folders.
Dragging out takes one file at a time; folders cannot be dragged out.

A folder arrives with everything inside it, hidden files and empty subfolders included:

1. Muxus first lists the folder and everything below it.
2. It asks before downloading, with the totals, for example *Download 46 files (120 MiB)?*
3. One progress bar covers the whole download. **Cancel** stops it; the files and folders
   saved so far stay, and the notification counts them.

Symbolic links and special files inside a folder are skipped, so a link cannot bring a
folder in twice. So are names that cannot be created in a local folder, on Linux and macOS
too, such as `aux.c`, `con.txt` or `desktop.ini`; a folder with such a name is skipped with
everything inside it. The notification at the end lists what was skipped under **Details**,
each with the reason. A folder or file that cannot be read or saved stops the download
instead, and the notification names it, as in *Could not list logs/private: Permission
denied*; what was saved stays. A download with folders takes at most 10,000 files and
folders, and at most 10 GiB. For more, download the subfolders one at a time.

A download stopped by a lost connection continues where it stopped when you download the
same file again in the same window once the session is back, and only the missing part
crosses the network. The window keeps up to 256 MiB of what interrupted downloads received;
a download that had received more than 256 MiB is not kept at all and starts over.
**Cancel**, closing the window or quitting Muxus discards what was kept. A file whose size
or modification time changed on the server is downloaded whole, and so is a file dragged
out. Downloading a folder again continues the file that was cut off; its other files are
downloaded whole again.

!!! warning "Overwrite confirmation"

    Uploading onto an existing path asks for confirmation and names the file it would
    replace.

## Dropping files onto the terminal

Files and folders dropped onto an SSH terminal are uploaded into the shell's current
directory, without opening the file browser. While you drag, the terminal names the target,
for example *Upload to /home/admin/project*.

- The directory is the one the shell last reported, so it follows `cd`. Bash and zsh report
  it through Muxus's shell integration, and any shell that sends OSC 7 works too. Without a
  report, files go to the home directory.
- Several files and whole folders can be dropped at once; folders arrive with everything
  inside them, empty subfolders included.
- The upload uses the session's own connection, so there is no second login. Progress shows
  in the file browser when it is open for that session, otherwise in a card in the
  bottom-left corner of the window, with **Cancel**. The usual overwrite confirmation
  applies.
- A host without SFTP ([console compatibility mode or **Disable SFTP and shell integration
  only**](adding-hosts.md#advanced)) shows *SFTP is disabled for this host* instead of
  uploading.
- Hosts with [**Use system OpenSSH**](../reference/ssh-config.md#system-openssh) have no file
  browser on Windows, and do not take dropped files there.
- Telnet, serial and remote desktop tabs do not take dropped files.

In the desktop app, hold ++shift++ while dropping onto an SSH terminal to type the local
paths at the prompt instead of uploading. Shift is used on every platform because ++ctrl++,
++alt++, ++option++ and ++cmd++ already choose between copying, moving and linking in file
managers. Dropping onto a [local terminal](terminal.md#dropping-files) always types the paths.

## Selecting several files

++ctrl++ + click (++cmd++ + click on macOS) selects a row, adds it to the selection or takes
it out again, ++shift++ + click selects every row from the one clicked last, and ++ctrl+a++
(++cmd+a++) selects every row shown. A plain click opens a folder or a file; it only
selects what a click does not open, and everything when files
[open with a double-click](#opening-with-a-double-click). ++esc++ or a click on the empty space below the rows
clears the selection. The toolbar shows how many rows are selected.

Only rows on show can be selected. A row that the filter or the hidden-files button hides
leaves the selection, so downloads and deletes never reach a file you cannot see.

With several rows selected, :material-download: downloads every selected file and folder,
and the row menu of a selected row offers **Download** for the files and folders and
**Delete** for all of them. ++delete++ (++cmd+backspace++ on macOS) deletes the selection
too.

## Opening files

Click a file to open it in the session's tab, beside the terminal. A text file opens in the
[editor](editor.md). The tab it opens in is temporary: its name is in italics, and the next
file you click takes its place, so looking through a folder does not leave a tab behind for
every file. To keep a file open:

- double-click it in the listing,
- double-click its tab, or
- change it: a file with unsaved changes always keeps its tab.

++enter++ opens the selected file to stay.

### Files shown as themselves

Some files are shown instead of being read as text:

| Files | What you get |
| --- | --- |
| Pictures: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG | The picture, with its size in pixels in the bar above. Click it to enlarge it, and again to fit it to the pane. An SVG also has **Edit as text** |
| Sound: MP3, WAV, Ogg, Opus, FLAC, M4A, AAC | A player |
| Video: MP4, M4V, MOV, WebM | A player. Which recordings play depends on how they were encoded, as in a browser |
| PDF | The document, in a viewer with its own page and zoom controls |
| Fonts: TTF, OTF, WOFF, WOFF2 | A specimen: the alphabet, digits, punctuation and a sentence in several sizes |

The file is fetched whole, with a progress bar, and files of up to 256 MiB are shown. The
bar above has **Reload**, **Download** for a remote file and, in the desktop app, **Open
with default program**.

### Files that are neither

A file that is not text and that Muxus cannot show, such as an archive, an executable or
an office document, opens to a page that says so and offers what does work:
**Open with default program** and **Open with…** in the desktop app, **Show in file
manager** for a file of this computer, and **Download** for a remote one. The same page
appears for a text file that is not UTF-8, for one too large for the editor, and for a
picture or recording that turns out to be damaged or in a format that cannot be played,
which also offers **Open as text**.

### Opening with a double-click

**Settings → Sidebar & files → File browser → Open files and folders with** chooses between a
**Single click** (the default) and a **Double-click**. With a double-click, a click only
selects, as in a file manager, and a double-click opens a folder or opens a file to stay.
++ctrl++ + click and ++shift++ + click select either way.

## Managing

The row menu, opened with right-click, has **Open** for a folder, **Open in editor** (or
**Preview** for a file Muxus [shows as itself](#files-shown-as-themselves)),
**Open with default program**, **Open with…**, **Download**, **Compare with…**, **Rename**
and **Delete**, and **Copy to …** while [two sides](#two-sides) are shown. The toolbar adds
**New folder**. Deleting a directory removes its contents and is confirmed first.

**Compare with…** compares the file with another file on a connected session, a local file,
a terminal's output or a history record. See [Comparing](session-history.md#comparing).

## Opening files with local programs

In the desktop app, a file can be opened with a program on your computer without
downloading it by hand first: an HTML page in the browser, an image in a viewer, a
`.drawio` diagram in draw.io.

Both are in a file's row menu and, for a file that is open, in the bar above it.

- **Open with default program** uses the program your system opens that type of file with.
- **Open with…** lets you choose. Windows shows its own *How do you want to open this
  file?* dialog, and macOS asks for an application. On Linux, Muxus lists the installed
  programs, with those that handle the file's type at the top; **Browse…** picks any other
  program, such as an AppImage.

A file of this computer, in a [local session](#local-sessions), is opened where it is: the
program gets the file itself, and saves in it need no upload. A remote file is downloaded
with the usual progress bar into a private folder of its own, then handed to the program. On Linux these copies are kept under `.muxus-open` in your Downloads
folder, where sandboxed snap applications can read them; on Windows and macOS they are kept
in the temporary folder. On Windows and macOS, the copy carries the same
downloaded-from-the-internet mark as a browser download. Copies untouched for a day are
removed the next time Muxus starts or opens a file.

### Uploading your changes

When the program saves the file, Muxus asks **Upload changes to *file*?** and uploads it
back to the same path, with a progress card in the bottom-left corner of the window. Tick
**Upload later changes to this file without asking** to have later saves uploaded straight
away. Saves that leave the contents unchanged are not offered.

If the file on the server changed after you opened it, Muxus does not overwrite it
silently: it asks before replacing that version with yours. The upload needs the session
that opened the file; once that connection has closed, Muxus tells you where your copy is
so you can upload it by hand.

## Transfer safety

Uploads are written to a temporary name in the destination directory and then renamed into
place, so an interrupted transfer cannot leave a partially written file at the destination
path. Where the server supports it, the atomic `posix-rename` extension is used.

A lost connection leaves the temporary file behind, named after the destination and ending
in `.upload`. For a file of 1 MiB or more, uploading the same local file to the same folder
again, from the file browser or onto the terminal, continues it, and only the missing part
crosses the network. Muxus continues only when the file's size, modification time and
samples of its contents are unchanged and the last bytes that reached the server match it;
otherwise the file is uploaded from the start. The temporary file of a file that changed
since is not reused: delete it like any other file. **Cancel** removes the temporary file.

The SFTP channel belongs to the connection rather than the panel. Closing the browser
leaves it available for the [remote editor](editor.md), and closing the tab releases it
with the rest of the session's lease.
