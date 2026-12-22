---
description: "Edit remote files over SSH in Monaco, the VS Code editor, straight from a terminal path or the file browser in Muxus."
icon: lucide/file-pen
---

# File editor

1. Click a text file in the [file browser](files.md#opening-files) or hold
   ++alt++ and click an underlined path in a terminal.
2. Edit the file. **Save** writes it over SFTP for an SSH session or directly
   to disk for a local session.
3. Choose **Terminal** or press ++ctrl+grave++ to go back to the shell.
   Press it again to return to the last file.

Paths such as `src/main.ts:42:7` and `src/main.ts#L42C7` jump to line 42,
column 7. Relative paths start at the shell's working directory. Rex and tmux
can query the pane for its directory if the shell hasn't reported one.

Change the click modifier under **Settings → Input & clipboard → Open terminal
links**. For a full-screen program that handles mouse input, a plain click
opens the program's own preview.

<figure markdown="span">
  ![Editing a remote file with Monaco](../assets/screenshots/remote-editor.png#only-light){ .shadow }
  ![Editing a remote file with Monaco](../assets/screenshots/remote-editor-dark.png#only-dark){ .shadow }
  <figcaption>A remote file edited in place, without a sync folder or an scp round-trip.</figcaption>
</figure>

## Features

[Monaco](https://microsoft.github.io/monaco-editor/), the editor used by VS Code,
includes syntax highlighting, folding, multiple cursors and find and replace.
Press ++f1++ for its command palette.

- JavaScript, TypeScript, JSON, HTML and CSS also support diagnostics,
  completion, hover information and formatting.
- Use the status bar to change language, indentation and line endings.
- A preview tab has an italic title. Double-click to keep it. Editing or
  opening a terminal path keeps the tab automatically.
- Each open file keeps its edits, undo history and scroll position.
  Use **Save all** for multiple files.
- Closing an edited file offers to save it. Closing a tab or pane with several edited
  files names them before their changes are discarded. If you type while the file is
  being saved, it stays open with the new text.
- Closing or reloading a window, quitting and **Restart to update** ask in the same way
  and wait for your answer. **Cancel** keeps the window open.

See [Opening files](files.md#opening-files) for images, recordings, PDFs and fonts.

## Nokia SR OS and SR Linux configs

Config files of Nokia routers are checked as you write them, against the YANG models of
the release they are for, by [srpls](https://github.com/srl-labs/srpls), the language
server the Nokia SR VS Code extension uses too:

- **Completions** for the next keyword, list key or value, and a block in braces for a
  container. They open on their own after a space and on a new line in a block.
- **Descriptions** of a keyword on hover. On SR Linux, an interface also shows where its
  port is on the front panel of the platform.
- **Problems** marked in the text: an element the release does not have, a value out of
  range, an interface the platform does not have.
- **Outline and sticky scroll** that follow the config's own blocks, folding, and
  formatting with **Format document** (++shift+alt+f++).

A file is taken for SR OS when it ends in `.sros.cfg`, or when a `.cfg`, `.cli` or `.txt`
file (or one without a dot) starts the way a router saves its config, with `# TiMOS-`,
`configure {` or classic CLI. It is taken for SR Linux when it ends in `.srl.cfg`, or has
`set /` lines, a `# version=… platform=…` first line or SR Linux's own lists in braces.
The language mode in the status bar changes it by hand.

### Setting it up

Nothing is downloaded until you ask. The first SR config you open says **Set up
checking** in the editor's status bar; choose it there to download srpls (8 MB, checked
against the digest Muxus was built with) and then the models the file needs, from Nokia's
repositories on GitHub: about 6 MB for an SR OS release and 1.5 MB for SR Linux. A
release whose models are missing later shows **No models**, with its download in the same
menu.

An update of Muxus can come with a newer srpls. Once you have set up checking, that srpls
is downloaded the next time an SR config opens (**Updating srpls…** in the status bar),
and the one before it is deleted. If it can't be downloaded, for example offline, the one
before keeps checking and the download is tried again a quarter of an hour later, or on
**Restart srpls**.

The release comes from the file: the `# TiMOS-` banner a router writes into a saved
config, or a `# version=` first line. A file without one is checked against the newest
models on the computer. **Check against release…** in the status bar menu writes a
release into the first line, and **Platform…** does the same for an SR Linux platform.

### In the status bar menu

- **Convert to flat paths** and **Convert to braces** rewrite the file from one form to
  the other, keeping the cursor at the same path. ++ctrl+z++ undoes it.
- **Go to path…** jumps to a path written flat, such as
  `/configure router "Base" interface "system"`, in a file written in braces, or to the
  nearest configured part of it.
- **Show SR Tree** (SR OS) lists the hardware, LAGs, routing instances and services of the
  config with their admin state, beside the text. A click goes to where each is set.

Classic CLI configs get highlighting, the outline and folding, but no checks: there is no
YANG model for them.

### Memory and disk

A running check of SR OS holds about half a gigabyte of memory, SR Linux about a fifth of
that. It starts with the first such file and stops three minutes after the last one
closes, in any window. The models are kept in `~/.srpls`, the folder the VS Code
extension uses, so models either of them downloaded serve both: about 85 MB on disk for
an SR OS release and 10 MB for SR Linux.
[Settings → Sidebar & files](settings.md#sidebar-files) lists them with their sizes and
removes the ones no longer needed, and turns checking off.

Without access to GitHub, copy a release's models into `~/.srpls/sros/yang/latest_sros_<release>`
or `~/.srpls/srlinux/yang/srlinux_<release>`, and point the `MUXUS_SRPLS_PATH`
environment variable at an srpls program before starting Muxus.

## Conflict protection

Saving carries the modification time the file had when it was read. If it changes on disk
or on the remote host in the meantime, the save is refused and the editor offers to reload
the newer version.

## Scope

The editor targets single-file edits: a config change, a compose file, a systemd unit, a
router's config. For project-level work requiring a test runner or language servers
beyond the ones above, use an editor's own project support. Muxus provides a file editor,
not a full IDE.
