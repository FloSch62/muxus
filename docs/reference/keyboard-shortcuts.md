---
icon: lucide/keyboard
---

# Keyboard shortcuts

All commands share one keymap. This page lists the defaults. The in-app sheet
(++ctrl+shift+slash++, or **Settings → Keyboard**) supports searching, rebinding and
resetting them.

<figure markdown="span">
  ![The keyboard shortcut sheet](../assets/screenshots/shortcuts.png#only-light){ .shadow }
  ![The keyboard shortcut sheet](../assets/screenshots/shortcuts-dark.png#only-dark){ .shadow }
  <figcaption>A shortcut is recorded by pressing it. Conflicts are flagged, and defaults are restored in one click.</figcaption>
</figure>

!!! info "`Mod` is Ctrl, or Command on macOS"

    One default table serves every platform. Chords marked ++ctrl++ below are ++cmd++ on
    macOS. A few extra Command-only chords exist on macOS where Ctrl belongs to the shell:
    ++cmd+w++ closes a tab, and ++cmd+1++ … ++cmd+9++ select one. Moving focus between
    panes takes ++cmd+option++ and an arrow on macOS, because ++option+left++ and
    ++option+right++ jump by word there.

    ++option++ with a character key types on macOS: `#` is ++option+3++ on a British
    keyboard, and `{` is ++option+8++ on a German one. No default sits on such a key, so
    the ++alt++ number row and the ++alt+shift++ split chords below do not apply there.

## Panes

| Command | Chord |
| --- | --- |
| Split pane right | ++ctrl+shift+right++, ++alt+shift+equal++ (not on macOS) |
| Split pane down | ++ctrl+shift+down++, ++alt+shift+minus++ (not on macOS) |
| Split pane left / up | ++ctrl+shift+left++, ++ctrl+shift+up++ |
| Focus pane left / right / up / down | ++alt+left++, ++alt+right++, ++alt+up++, ++alt+down++ (++cmd+option+left++ … on macOS) |
| Focus next pane | ++ctrl+shift+o++ |
| Maximize pane / restore panes | ++ctrl+shift+z++ |
| Grow / shrink pane | ++ctrl+shift+period++, ++ctrl+shift+comma++ |
| Even out panes | *(unbound by default)* |
| Tile tabs vertically / horizontally | *(unbound by default)* |
| Gather tabs into one pane | *(unbound by default)* |
| Close pane | ++ctrl+shift+x++ |

## Tabs

| Command | Chord |
| --- | --- |
| New tab | ++ctrl+shift+t++ |
| New tab view | *(unbound by default)* |
| Split tab view | *(unbound by default)* |
| Duplicate tab | ++ctrl+shift+d++ |
| Close tab | ++ctrl+shift+w++ |
| Next / previous tab | ++ctrl+page-down++, ++ctrl+page-up++ (also ++ctrl+shift+bracket-right++ / ++ctrl+shift+bracket-left++) |
| Move tab left / right in the strip | ++ctrl+shift+page-up++, ++ctrl+shift+page-down++ |
| Move tab to pane left / right / up / down | ++alt+shift+left++, ++alt+shift+right++, ++alt+shift+up++, ++alt+shift+down++ |
| Go to window-wide tab 1 … 9 | ++alt+1++ … ++alt+9++ (++cmd+1++ … ++cmd+9++ on macOS) |

## Terminal

| Command | Chord |
| --- | --- |
| Copy selection | ++ctrl+shift+c++ |
| Paste | ++ctrl+shift+v++ |
| [Jump to line start / end](../guide/terminal.md#protocols) | ++cmd+left++, ++cmd+right++ on macOS; *(unbound by default elsewhere)* |
| Show [saved command menu](../guide/commands.md#keyboard-menu) | ++ctrl+space++ |
| Run a [command button](../guide/commands.md#button-shortcuts) | *(unbound; recorded per button)* |
| [Send secret…](../guide/commands.md#send-secret) | ++ctrl+shift+p++ |
| Switch between terminal and [open files](../guide/editor.md) | ++ctrl+grave++ (Control on macOS too) |
| Find in terminal | ++ctrl+shift+f++ |
| Select all output | ++ctrl+shift+a++ |
| Clear scrollback | ++ctrl+shift+k++ |
| [Save terminal output](../guide/terminal.md#copy-paste-and-export) as text / as HTML | *(unbound by default)* |
| Toggle [multi-execution](../guide/commands.md#multi-execution) | ++ctrl+shift+m++ |
| [Send a special key](../guide/terminal.md#sending-a-special-key) (`Ctrl+C`, `Ctrl+D`, `Ctrl+Z`, `Ctrl+]`, `Ctrl+^` or `Escape`) | *(unbound by default)* |
| [Send BREAK](../guide/telnet-serial.md#send-break) to a serial or Telnet session | *(unbound by default)* |
| [Send text file…](../guide/terminal.md#sending-a-text-file) to a serial, Telnet or SSH session | *(unbound by default)* |
| Cancel the running [login sequence](../guide/adding-hosts.md#login-sequence) | *(unbound by default)* |
| Increase / decrease font size | ++ctrl+shift+equal++, ++ctrl+shift+minus++ (also ++ctrl+equal++ / ++ctrl+minus++) |
| Reset font size | ++ctrl+shift+0++, ++ctrl+0++ |

## Application

| Command | Chord |
| --- | --- |
| Quick launcher | ++ctrl+k++ |
| Toggle sidebar | ++ctrl+alt+b++ (++cmd+b++ on macOS) |
| Toggle focus mode | ++ctrl+shift+b++ |
| Toggle [always on top](../guide/the-window.md#always-on-top) (not on Linux with Wayland) | *(unbound by default)* |
| Toggle [status bar](../guide/the-window.md#status-bar) | *(unbound by default)* |
| Open [host monitor](../guide/host-monitor.md) | *(unbound by default)* |
| Open [hosts tab](../guide/hosts.md#the-hosts-tab) | *(unbound by default)* |
| Settings | ++ctrl+comma++ |
| Keyboard shortcuts | ++ctrl+shift+slash++ |

## Mouse and other gestures

| Action | Gesture |
| --- | --- |
| Zoom the terminal | ++ctrl++ + scroll wheel |
| Open a terminal path in the editor | Hold ++alt++ and click an underlined path by default |
| Paste into a terminal | Middle-click it. [Settings → Input & clipboard](../guide/settings.md#input-clipboard) can turn this off. |
| Resize a split, reset it to half | Drag the divider, double-click it |
| Split a pane | **Split right** or **Split down** at the end of the tab strip, or right-click the tab |
| Pane actions (split, show alone, hide) | Right-click a tab |
| Pane actions (split, maximize, tile, close) with **Use one tab strip for all panes** turned off | Right-click the tab strip |
| Rename a tab, close a tab | Double-click it, middle-click it |
| New session to a host that already has one open | Middle-click it in the sidebar |
| Select hosts in the sidebar to [edit, move or delete them together](../guide/hosts.md#editing-several-hosts-at-once) | ++ctrl++ + click (++cmd++ + click on macOS) for one, ++shift++ + click for a range from the last host clicked |
| [Upload files into an SSH session's directory](../guide/files.md#dropping-files-onto-the-terminal), or type the local paths | Drop them on the terminal; hold ++shift++ while dropping to type the paths |
| [Select files in the file browser](../guide/files.md#selecting-several-files) to download or delete them together | ++ctrl++ + click (++cmd++ + click on macOS) for one, ++shift++ + click for a range, ++ctrl+a++ for all, ++delete++ to delete |
| [Move through a file listing](../guide/files.md#with-the-keyboard) | The arrow keys, ++home++, ++end++, ++page-up++, ++page-down++; ++enter++ opens, ++backspace++ goes up a folder, ++f2++ renames, typing a name jumps to it |
| Find the older, the newer match | ++enter++, ++shift+enter++ |

## File editor

Monaco's own bindings apply inside the [file editor](../guide/editor.md):

| Action | Chord |
| --- | --- |
| Save file, save all | ++ctrl+s++, ++ctrl+k++ then ++s++ |
| Back to the session's terminal | ++ctrl+grave++ |
| Find, replace | ++ctrl+f++, ++ctrl+h++ |
| Command palette | ++f1++, ++ctrl+shift+p++ |
| Go to line | ++ctrl+g++ |
| Format document | ++shift+alt+f++ |

## Default binding rules

- **The shell keeps its keys.** ++ctrl+w++ deletes a word, ++ctrl+b++ is the prefix key of
  tmux and ++ctrl+2++ … ++ctrl+8++ send their control characters, so Muxus uses
  ++ctrl+shift+w++, ++ctrl+alt+b++ and the ++alt++ number row.
- **A web page keeps its keys.** Inside a [web page](../guide/web-pages.md#keys-inside-a-page)
  the shortcuts for tabs and panes still work, except those on ++ctrl++ + one letter, on
  ++ctrl+shift++ + an arrow key and on ++ctrl+shift+z++, which pages use for their text.
  ++ctrl+w++ closes a page's tab.
- **A text field keeps its keys.** No shortcut runs while you type in one. The search
  fields of the sidebar and of a new tab are the exception: shortcuts for panes, tabs and
  the application work there, except those that edit text, such as ++ctrl+shift+left++
  and ++ctrl+shift+z++.
- **Numbered tabs are window-wide.** Hold ++alt++ to reveal the number on every tab;
  ++alt+1++ … ++alt+9++ activate those exact tabs across all panes. On macOS the key is
  ++cmd++, for the numbers and for the chords.
- **Option keeps typing on macOS.** Keyboard layouts put characters on ++option++, so no
  default takes ++option++ with a character key. A shortcut you record there yourself replaces
  the character it types. To send the shell's ++alt++ chords, make an Option key Meta with
  **Option key** under [Settings → Keyboard](../guide/settings.md#keyboard).
- **Keys fall through when they do not apply.** ++alt+left++ moves focus only when a pane
  is to the left; otherwise the shell receives it. On macOS, ++option+left++ and
  ++option+right++ always go to the shell as word jumps.
- **Chords follow the printed key cap.** ++ctrl+shift+z++ is the key labelled `Z` on QWERTZ
  and AZERTY. Arrows and keys whose character a modifier mangles use their physical
  position.
- **Rebinding is supported.** A command can take a second shortcut, replace one, or
  have none. Conflicts are flagged during recording.
