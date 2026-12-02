---
description: "An SFTP file browser in the Muxus sidebar for every SSH session, using the session's existing connection with no second login."
icon: lucide/folder-tree
---

# File browser (SFTP)

The file browser shows the remote filesystem of the active SSH session in the sidebar,
beside the terminal. It uses the session's existing SSH transport, with one SFTP channel per
connection shared by every file operation, so no second connection or authentication is
required.

<figure markdown="span">
  ![The file browser in the sidebar, next to a terminal](../assets/screenshots/sftp.png#only-light){ .shadow }
  ![The file browser in the sidebar, next to a terminal](../assets/screenshots/sftp-dark.png#only-dark){ .shadow }
  <figcaption>The browser is opened with the folder icon in the sidebar rail and sized by dragging the sidebar's edge.</figcaption>
</figure>

## Navigating

- The path field is editable. Enter a path and press ++enter++.
- :material-arrow-up: goes to the parent directory, :material-home: to the remote home
  directory, and :material-refresh: re-reads the current directory.
- Double-click a directory to enter it.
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

## In the sidebar

The browser is a panel of the [sidebar](the-window.md#sidebar), one for the whole window,
and shows the files of whichever SSH session is active:

- The folder icon in the sidebar rail opens it, like the hosts. Click the icon, or use the
  arrow keys once a rail icon has focus; click it again to close the panel.
- Switching to another SSH tab shows that session's files. A local, Telnet, serial or remote
  desktop tab has none, and the browser says so.
- The browser stays where it was while another panel is in front, so an upload keeps running
  and the folder is unchanged when you switch back.

In a narrow sidebar the **Modified** column and the drag hint are hidden and the filter gets
a row of its own; widen the sidebar by dragging its edge to bring them back.

## Full size

When the sidebar is too narrow for a long listing, the browser's header has two ways out of
it:

- :material-arrow-expand: **Fill the window** spreads the browser over the terminals, from
  the rail to the far edge of the window. The terminals behind it keep their size, so nothing
  reflows. The same button or ++esc++ shrinks it back to the sidebar; so does opening a file,
  which appears in the session's tab, and switching to another panel of the sidebar.
- :material-open-in-new: **Open in new window** moves the browser into its own window on the
  same connection, to keep beside the terminals or on another screen.

## Transferring

| Gesture | What it does |
| --- | --- |
| **Drag files in** | Upload them to the current directory |
| **Drag a file out** | Download it to the drop location |
| :material-upload: | Upload with a file picker |
| :material-download: | Download the selected files and folders |
| Double-click a file | Open it in the [remote editor](editor.md) |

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

Click a row to select it. ++ctrl++ + click (++cmd++ + click on macOS) adds a row or takes it
out again, ++shift++ + click selects every row from the one clicked last, and ++ctrl+a++
(++cmd+a++) selects every row shown. ++esc++ or a click on the empty space below the rows
clears the selection. The toolbar shows how many rows are selected.

Only rows on show can be selected. A row that the filter or the hidden-files button hides
leaves the selection, so downloads and deletes never reach a file you cannot see.

With several rows selected, :material-download: downloads every selected file and folder,
and the row menu of a selected row offers **Download** for the files and folders and
**Delete** for all of them. ++delete++ (++cmd+backspace++ on macOS) deletes the selection
too.

## Managing

The row menu, opened with right-click, has **Open in editor**, **Open with default
program**, **Open with…**, **Download**, **Compare with…**, **Rename** and **Delete**. The
toolbar adds **New folder**. Deleting a directory removes its contents and is confirmed first.

**Compare with…** compares the file with another file on a connected session, a local file,
a terminal's output or a history record. See [Comparing](session-history.md#comparing).

## Opening files with local programs

In the desktop app, a file can be opened with a program on your computer without
downloading it by hand first: an HTML page in the browser, an image in a viewer, a
`.drawio` diagram in draw.io.

- **Open with default program** uses the program your system opens that type of file with.
- **Open with…** lets you choose. Windows shows its own *How do you want to open this
  file?* dialog, and macOS asks for an application. On Linux, Muxus lists the installed
  programs, with those that handle the file's type at the top; **Browse…** picks any other
  program, such as an AppImage.

The file is downloaded with the usual progress bar into a private folder of its own, then
handed to the program. On Linux these copies are kept under `.muxus-open` in your Downloads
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
