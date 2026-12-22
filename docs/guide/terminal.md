---
description: "Search and export terminal output, control pastes, customise colours and adjust keyboard behaviour for SSH, Telnet and serial consoles."
icon: lucide/square-terminal
---

# The terminal

| Action | Windows and Linux | macOS |
| --- | --- | --- |
| Find text | ++ctrl+shift+f++ | ++cmd+shift+f++ |
| Copy selection | ++ctrl+shift+c++ | ++cmd+shift+c++ |
| Paste | ++ctrl+shift+v++ | ++cmd+shift+v++ |
| Select all | ++ctrl+shift+a++ | ++cmd+shift+a++ |
| Clear scrollback | ++ctrl+shift+k++ | ++cmd+shift+k++ |

[All shortcuts](../reference/keyboard-shortcuts.md) · [Terminal colours](#fonts-and-colours) · [Slow consoles](#pasting-into-slow-consoles) · [Images](graphics.md)

## Search the scrollback

Open Find and start typing. It goes to the newest match, and all matches appear in the scrollbar.
++enter++ goes up to the older ones, ++shift+enter++ back down.
You can match case, whole words or a regular expression.

<figure markdown="span">
  ![Search results with markers in the scrollbar](../assets/screenshots/terminal-search.png#only-light){ .shadow }
  ![Search results with markers in the scrollbar](../assets/screenshots/terminal-search-dark.png#only-dark){ .shadow }
</figure>

## Copy, paste and export

Open the terminal actions menu in the top bar to copy all output or save it.
**Save output as text…** exports plain text. **Save output as HTML…** keeps the
colours. Both include the screen and scrollback, even after the session ends.
You can also find them in the [quick launcher](quick-launcher.md).

Use **Compare with…** in the context menu to compare a selection or the whole
buffer with [another terminal, a file or a recording](session-history.md#comparing).

A middle-click pastes. On macOS and Windows it pastes the clipboard. On Linux it
pastes the text you selected last, in Muxus or in another program.

[Settings → Input & clipboard](settings.md#input-clipboard) controls copy on
selection, right-click and middle-click behaviour and paste previews.

!!! warning "Review multiline pastes"

    A line break can run a command. By default Muxus shows a preview first.
    Check the text and the target before choosing **Paste**.

??? info "Right-click and middle-click in a full-screen program"

    Right-click can copy a selection and otherwise paste, always paste, or open a
    menu. A middle-click pastes. A program that handles mouse input gets either
    click first. Hold ++shift++ to use the Muxus action. On macOS, the program
    keeps the click.

    The desktop app handles a right-click paste of a copied picture itself.
    It saves the picture where the session runs and pastes the file path.

### Invisible and look-alike characters

A paste from a wiki or document may contain characters a console won't accept.
The preview shows the first three locations of each suspect character and counts
any others. This check is on by default, even for one line.

**Replace with ASCII** edits the preview. Check the result before you paste.

| Detected | Replacement |
| --- | --- |
| No-break space, narrow no-break space | Space |
| Zero-width spaces, joiners, non-joiners, word joiners and byte order marks | Removed |
| Smart quotes | Straight quotes |
| En dash, em dash | `-`, `--` |
| Greek or Cyrillic look-alikes in a word containing Latin letters | Matching Latin letter |

Words entirely in Greek or Cyrillic stay as written.

### Pasting into slow consoles

If a device drops lines or characters, slow down the paste.

1. Open the host editor and go to **Terminal appearance → Paste pacing**.
2. Set **Delay after each line** in milliseconds.
3. If characters still go missing, add **Delay after each character**.

An empty field follows [Settings → Input & clipboard](settings.md#input-clipboard).
Both delays default to zero. A change in the multiline preview applies to that
paste only. The preview also estimates the duration.

Click **Cancel** or the progress ring on the tab to stop. A second paste waits
for the first to finish. Closing the tab or losing the connection stops the paste.

??? info "How pacing works"

    - Each CRLF, LF or CR becomes one press of the host's [Enter key](#keys-and-echo).
      Line breaks add the line delay to the character delay, except after the final line.
    - The delay starts once the connection accepts the text. On a serial port,
      the line must finish transmitting first. Minimising the window keeps the pace.
    - In bracketed paste mode, one pair of markers surrounds the paste.
      Cancelling closes the pair. Keys pressed while the paste runs are sent
      after it, so they don't end up in the pasted text.
    - Local terminals follow the global settings. [Command buttons](commands.md)
      use the host's pace. With [multi-execution](commands.md#multi-execution),
      each host uses its own settings.

#### Waiting for the prompt

If each command takes a different amount of time, enable **Wait for the prompt
after each line** under **Paste pacing**. This option is off by default for
SSH, Telnet and serial hosts. Changes apply to the next paste.

| Setting | Default | Meaning |
| --- | --- | --- |
| **Prompt pattern** | `[>#$]\s*$` | A line ending in `>`, `#` or `$`, with optional spaces |
| **Timeout** | 5000 ms | Wait 100 ms to 60 seconds before falling back to the line delay |
| **Error pattern** | See below | Stop when the device reports an error |

The default error pattern, `^%\s*(Invalid|Incomplete|Ambiguous)`, catches
replies such as `% Invalid input detected`.

For a prompt like `R1(config)#`, escape the parentheses as `R1\(config\)#`.
For prompts like `[switch]`, try `[>#$\]]\s*$`.

A matching error stops the paste and clears queued pastes for that terminal.
The terminal and [session history](session-history.md) show the rejected line
and the device's reply.

??? info "Timeouts and error detection"

    Muxus strips escape sequences and waits for a new prompt line. An echoed
    command ending in `#` doesn't count. After a timeout, the next line goes out
    once the line delay has also passed. Character delays still apply.

    Only completed lines in the first 64 KiB of a reply are checked for errors.
    Prompt detection continues beyond that limit. A late error still counts
    against the previous line until the next line break is sent. A pattern
    taking over 100 ms for a batch of output stops the paste.

    Bash and zsh can request bracketed paste. The program then receives one block
    and there are no prompts between lines, so only the delays apply.
    With multi-execution, each terminal waits and stops independently.
    **Cancel** stops all of them.

### Sending a text file

Right-click a tab and choose **Session actions → Send text file…**. You can
also find it in the terminal actions and the [quick launcher](quick-launcher.md).
This types the file into an SSH, Telnet or serial session. To transfer a file
without typing it, use [SFTP](files.md).

- Choose UTF-8 text up to 1 MB. Files containing NUL bytes or invalid UTF-8 are rejected.
- Each line break presses Enter. The last line runs only if it ends with a line break.
- Like a command button, the file follows pending pastes and uses the host's
  pacing and prompt settings without bracketed paste markers.
- Multi-execution sends the file to each selected terminal at its own pace.

### Dropping files

In the desktop app, drop a file on a local terminal to insert its full path.
Muxus quotes the path for the shell and translates Windows paths for WSL.
Press ++enter++ yourself to run the line.

On an SSH terminal, dropping files [uploads them](files.md#dropping-files-onto-the-terminal).
Hold ++shift++ to insert the local paths instead. A browser cannot provide local paths.

## Fonts and colours

Open [Settings → Display](settings.md#terminal-display) to change the font,
colour scheme, line height, cursor or scrollback length. Changes apply immediately.

Muxus includes JetBrains Mono, matching box-drawing characters and Nerd Font
and Powerline symbols. The desktop app also lists installed fonts. Missing
characters use the bundled fonts.

<figure markdown="span">
  ![Font and colour controls in Settings](../assets/screenshots/settings-terminal.png#only-light){ .shadow }
  ![Font and colour controls in Settings](../assets/screenshots/settings-terminal-dark.png#only-dark){ .shadow }
</figure>

### Per-tab zoom

Use ++ctrl+plus++, ++ctrl+minus++ or ++ctrl++ + scroll wheel to resize the text in one tab.
Reset with ++ctrl+0++. Use ++cmd++ on macOS.
[Interface scale](settings.md#appearance) resizes the whole window.

### Custom colour schemes

In **Settings → Display → Custom color schemes**, choose **New** to copy a
scheme or **Import** to load one or more files.

| Format | Accepted input |
| --- | --- |
| Windows Terminal | A JSON scheme, a list or `settings.json` with a `schemes` list |
| iTerm2 | An `.itermcolors` preset |
| Muxus | A file saved with **Export scheme** |

You can keep 100 custom schemes. The editor previews the text, background,
cursor, selection and 16 ANSI colours. Duplicate palettes are skipped.
Reimporting a Muxus export updates the existing scheme.

To distinguish hosts, set **Terminal appearance** in the host editor.
Individual schemes, text and background colours can override the app defaults.
Deleting a custom scheme restores defaults. [Backups](settings.md#backup-import)
include custom schemes.

## Keyword highlighting

Use **Settings → Highlighting** to colour terms such as `ERROR` and `WARN`.

1. Add a keyword and choose its colours from the preview.
2. Choose **Aa** for case sensitivity, **ab** for whole words or **.\*** for a
   JavaScript regular expression such as `\b(?:up|down)\b`.
3. To reuse rules, save a profile and assign it to hosts in
   [Highlighting](adding-hosts.md#session-logging-highlighting).

<figure markdown="span">
  ![Editing keyword colours and matching rules](../assets/screenshots/settings-highlighting.png#only-light){ .shadow }
  ![Editing keyword colours and matching rules](../assets/screenshots/settings-highlighting-dark.png#only-dark){ .shadow }
</figure>

**Nokia SR OS** and **Nokia SR Linux** profiles are included. They highlight
states, alarms, addresses, interfaces and prompts. **Built-in** restores their
original rules. Editing a profile updates all assigned terminals.

??? info "Importing rules and handling slow patterns"

    Use **Export all** to share profiles or **Edit as JSON** to update a rule list.
    Each rule needs `keyword` and `foreground`. Optional fields are `name`,
    `background`, `regex`, `caseSensitive` and `wholeWord`.
    **Apply** checks every rule before saving. Regex rules require a version 2 file.

    Invalid expressions are flagged. A rule that occupies the worker for over
    250 ms is paused for the session. Edit the expression to try it again.

## Local shell profiles

In [Settings → Local shells](settings.md#local-shells), save a shell with its
arguments, starting directory and startup commands. Launch the profile from
the sidebar or quick launcher.

bash and zsh on macOS and Linux, and Command Prompt and PowerShell on Windows,
report their folder to Muxus, so the [file browser](files.md#local-sessions),
file links and [source control](source-control.md) follow the terminal. Your
own startup files and prompt stay as they are.

??? info "PowerShell"

    PowerShell gets the report as a startup command that runs after your
    profile, so it starts without its version banner. A profile whose arguments
    run a command or script of their own, such as `-Command` or `-File`, starts
    as written and reports no folder. A prompt theme started later in the
    session keeps the report. Loading your profile again with `. $PROFILE` can
    end it until you open a new terminal.

## WSL

On Windows, installed WSL distributions are hosts of their own. They appear with your
other hosts in the sidebar and in the Hosts tab, in a new tab's list and in the quick
launcher. A green dot marks the ones that are running. Open a stopped distribution
and Muxus starts it first.

A distribution Muxus finds for the first time is listed at the top, after
**Local terminal**, until you move it. File it like any host: drag it into a
[folder](hosts.md#folders) or right-click it → **Move to folder…**, or drag it
among the other hosts to give it a place there.

Right-click a distribution to control it without a terminal:

- **Start in background** or **Keep running in background** keeps it running after you
  close its terminals, so containers and services stay up. Without this, WSL stops an
  idle distribution by itself. It lasts until you stop the distribution or quit Muxus.
- **Stop** ends everything running in the distribution. Its files are kept.
- **Save as profile** lets you change how it starts.

### Sessions and workloads in a distribution

A running distribution is read like an SSH host, with nothing to log in to:

- Its [Rex](rex.md) and [tmux](tmux.md) sessions are listed beneath it. Click one to
  resume it, or right-click the distribution → **New Rex session…** or
  **New tmux session…**. With [new terminals set to Rex or tmux](rex.md#new-terminals-as-rex-sessions),
  opening the distribution starts such a session.
- Its containers, labs and clusters are in [Workloads](environments.md). Pick the
  distribution there to open a shell in one of its containers.

A distribution with a Rex or tmux session keeps running after you close its tabs
and after you quit Muxus, until its last session ends. The row then says
**Kept running for its session**. One with no session, no open terminal and no
**Keep running in background** stops by itself as WSL intends: Muxus reads it
at most once a minute so that looking at it does not keep it awake, and never
starts a stopped distribution just to read it.

Opening Muxus starts a distribution only for what was open in it when you
quit: a shell or a Rex or tmux session whose tab or pane comes back with the
window. The sessions the host list remembers start none. Quitting Muxus ends
its own terminals and stops nothing: a distribution that another program still
uses, such as Windows Terminal, keeps running.

Rex needs `socat`, `python3` or `perl` in the distribution, or a `rex` that
can bridge to its own server. The stable Rex release works; no preview is needed.

A saved profile that runs a command in a distribution, or enters it as another
user, stays under **Local terminal**: it is something in the distribution, not
the distribution itself.

bash and zsh report their folder to Muxus, as other local shells do. The
[file browser](files.md#local-sessions), file links and [source control](source-control.md)
then follow the terminal inside the distribution. Source control runs the
distribution's own `git`.

## Sending a special key

Open **Terminal actions → Send special key** or right-click a terminal tab.
Choose `Ctrl+C`, `Ctrl+D`, `Ctrl+Z`, `Ctrl+]`, `Ctrl+^` or `Escape` to send the
character directly, even if your keyboard layout or browser makes it hard to type.
Serial and Telnet sessions also offer [Send BREAK](telnet-serial.md#send-break).
The same menu appears inside the terminal if you enable the right-click menu
under [Input & clipboard](settings.md#input-clipboard).

Search for `send special key` in the [quick launcher](quick-launcher.md) to send a
key, or in [Settings → Keyboard](../reference/keyboard-shortcuts.md) to assign
a shortcut. Each action targets only the chosen session, even during
[multi-execution](commands.md#multi-execution).

## Keys and echo

For a device with different line endings or erase keys, open **Terminal
appearance → Keyboard and echo** in the SSH, Telnet or serial host editor.

| Symptom | Setting |
| --- | --- |
| Backspace prints a character | Switch **Backspace sends** from DEL to ^H |
| Enter fails to submit | Change **Enter sends** from CR to CR LF or LF |
| Output drifts to the right | Turn on **Implicit CR in every received LF** |
| The device doesn't display what you type | Turn on **Local echo**. Turn it off if characters appear twice. |

Changes apply to open sessions. SSH advertises the erase character (`VERASE`)
when it connects, so reconnect to update that value.

??? info "Which input changes"

    **Enter sends** also affects plain pastes, buttons, secrets, login sequences
    and anti-idle. Bracketed pastes keep CR. Telnet uses CR LF unless the server
    switches to binary mode. ++ctrl+backspace++ still sends ^H and
    ++alt+backspace++ sends ESC DEL.

    Local echo shows printable text, Enter and Backspace, including pastes and
    buttons. A paced paste appears immediately. Other control keys, arrows,
    function keys and vault secrets stay hidden.

    OpenSSH overrides apply when connecting by alias. An address such as
    `user@alias` or `alias:port` uses defaults. For duplicate aliases, the first
    host by sorted name supplies the settings. Multi-execution uses each host's
    own Backspace and Enter settings.

### Keeping idle sessions open

Some devices require keyboard input to keep a session open. SSH keepalives
alone won't satisfy that requirement.

1. Open the host editor and choose **Terminal appearance → Anti-idle**.
2. Enable **Type into idle sessions** and set **After** to 10–3600 seconds.
3. Enter the exact **Text**, including any spaces. Control characters are rejected.
4. Save and reconnect. Anti-idle is off by default.

!!! warning "Check what Enter could do"

    **Press Enter afterwards** can submit an unfinished command or accept a
    confirmation prompt. The text also reaches full-screen editors and pagers.

??? info "When the timer starts"

    On Telnet and serial connections, the timer starts after the first input
    so the text doesn't reach an unattended login prompt. Typing, pastes, buttons,
    secrets and login steps restart it. [Send BREAK](telnet-serial.md#send-break)
    leaves the timer unchanged. A paced paste or login sequence pauses it.

    Anti-idle continues while minimised. Multi-execution doesn't mirror the text.
    History captures it only when input capture is enabled. Like paste settings,
    you can [edit it in bulk](hosts.md#editing-several-hosts-at-once) and back it up.

## Command buttons

[Save a command](commands.md) to insert at the prompt or run immediately.
Group buttons by vendor or choose a group per host.

## Protocols

Muxus uses [xterm.js](https://xtermjs.org/), with Unicode 11 character widths,
a minimum contrast ratio and [kitty, sixel and iTerm2 graphics](graphics.md).
The kitty keyboard protocol distinguishes keys such as ++ctrl+enter++ and
++shift+enter++ and reports key releases to programs that request them.

### Moving by word and line on macOS

| Keys | Sent to the program |
| --- | --- |
| ++option+left++ / ++option+right++ | ++esc++ ++b++ / ++esc++ ++f++ to move by word |
| ++cmd+left++ / ++cmd+right++ | ++ctrl+a++ / ++ctrl+e++ to jump to the start or end of the line |
| ++cmd+option++ + arrow | Moves focus between panes in Muxus |

Full-screen programs can interpret those keys differently. Clear **Jump to line
start** and **Jump to line end** in [Keyboard shortcuts](../reference/keyboard-shortcuts.md)
to pass the original keys through.

To use Alt shortcuts in the shell, set **Option key** in
[Settings → Keyboard](settings.md#keyboard) to send Meta on one or both sides.
Leave one Option key unchanged if you need it to type characters such as `#` or `{`.

### Terminal environment

Local and SSH terminals use `TERM=xterm-256color`, `COLORTERM=truecolor`
and `TERM_PROGRAM=muxus-kitty`. Rex and [tmux](tmux.md#what-is-different-in-a-tmux-tab)
supply their own terminal names.

- The built-in SSH client requests these values and the
  [image and link defaults](graphics.md#inline-previews-in-full-screen-programs).
  Bash and zsh integration also sets them if the server drops the requests.
  Other shells depend on `AcceptEnv`. Explicit `SetEnv` and `SendEnv` take priority.
- Console compatibility mode skips these requests. System SSH uses its own configuration.
- Local shells and integrated SSH shells report commands with OSC 133/633.
  Failed commands get a red scrollbar mark. OSC 7501 reports
  [program status on tabs](tabs-and-panes.md#program-status).
- On macOS, local terminals get the system's language and region as `LANG`,
  as in Terminal, so letters such as `ä` and `ß` can be typed and read. For a
  combination macOS has no locale for, such as English in Germany, they get
  `LC_CTYPE=UTF-8` alone. A `LANG`, `LC_CTYPE` or `LC_ALL` that Muxus was
  started with, or that your shell's startup files set, is kept.

### Login messages

An SSH terminal starts with what the host says at a login: its message of the day
and, on Linux, the `Last login` line.

- In bash and zsh, Muxus starts the shell itself and prints both, since `sshd`
  only does so for a shell it starts. The message of the day is read from where
  `pam_motd` reads it: `/run/motd.dynamic`, then `/etc/motd` or, without it, `/run/motd`
  or `/usr/lib/motd`, then the files in `/etc/motd.d`, `/run/motd.d` and `/usr/lib/motd.d`.
- The last login is read from `/var/log/lastlog`. A host that keeps it elsewhere,
  such as macOS, shows no such line.
- To turn both off for a host, create `~/.hushlogin` on it.
