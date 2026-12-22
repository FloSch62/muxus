---
icon: lucide/zap
---

# Command buttons & multi-exec

Command buttons save a command for one-click execution. Multi-execution mirrors keystrokes
into several sessions at once.

## Command buttons

1. Click :material-flash: in the top bar. Give the button a label and a command.
2. Turn **Run immediately** off to review the command at the prompt before
   pressing ++enter++. You can also pick a colour or [shortcut](#button-shortcuts).
3. Click the saved button to send it to the focused terminal.
4. To change it later, right-click the button → **Edit “_label_”…**.

Right-click the command bar → **Move bar to the bottom** to keep it near the prompt.
You can also change the position in **Settings → Appearance → Layout**.

<figure markdown="span">
  ![The command button bar above a session](../assets/screenshots/command-buttons.png#only-light){ .shadow }
  ![The command button bar above a session](../assets/screenshots/command-buttons-dark.png#only-dark){ .shadow }
  <figcaption>The bar appears once at least one command has been saved. With several groups, the selector on the left switches between them.</figcaption>
</figure>

Buttons are disabled on disconnected tabs. Use the arrows in the manager to
reorder them or the copy button to duplicate one.

Commands use the host's [Enter key](terminal.md#keys-and-echo) and
[paste pacing](terminal.md#pasting-into-slow-consoles). They wait for pending
pastes, and cancelling a paste drops queued commands. They are sent as
keystrokes, including to other selected tabs during [multi-execution](#multi-execution).

### Buttons that send a secret

An `enable` or configure-mode password, a `sudo` password or a PIN does not belong in a
command, where it would be saved in plain text and copied into backups. Save it as a
[secret in the password vault](settings.md#passwords) instead and let a button type it:

1. In the command-button manager, switch the button from **Command** to **Secret**.
2. Pick the secret, or choose **New secret…** to add one on the spot.
3. Leave **Press Enter after it** on to answer a password prompt, or turn it off to type
   the secret without Enter.

The :material-key-outline: button stores a vault reference. Muxus asks
for the master password according to the vault policy. Deleting a secret
disables any buttons that use it until you choose a replacement.

**Check the active terminals first.** Multi-execution sends secrets to every
selected session. Muxus keeps the value out of input logs, but anything the
host echoes can still be recorded.

### Send secret…

++ctrl+shift+p++ (or **Send secret…** in the [quick launcher](quick-launcher.md)) opens a
menu of saved secrets beside the cursor. Type to search by name or user name, then press
++enter++ to type the secret and press Enter, or ++shift+enter++ to type it only. The menu
also links to **Manage secrets…** in **Settings → Passwords**.

The shortcut is rebindable under **Terminal → Send secret…** in the
[keyboard sheet](../reference/keyboard-shortcuts.md).

Turn off **Show command bar** in the command-button manager to reclaim the vertical space
and use only the keyboard menu. This hides the bar without deleting any saved commands.

### Groups

With many commands, for several vendors or tasks, sort them into groups. The bar shows one
group at a time, and the selector at its left end switches between them; each entry lists
how many commands it holds.

In the command-button manager, **New group** adds a group, and the list on the left
selects the group whose buttons are shown. A group can be renamed, moved up or down, or
deleted together with its buttons. A button's **Group** field moves it to another group.

Every installation has a **Default** group, which cannot be deleted and holds the
commands saved before groups existed. It can be renamed, for example to *General*. The
group selector only appears once there is a second group.

### A group per host

Pick a group in the command bar while connected to a host. Open the selector
again and tick **Always show _group_ for _host_**. Clear it to undo the assignment.

You can also set **Terminal appearance → Command button group** in the
[host editor](adding-hosts.md) or [bulk editor](hosts.md#editing-several-hosts-at-once).

| Active session | Group shown |
| --- | --- |
| Host with a group | The host's group |
| Host with a group, after picking another in the bar | The picked group, for that tab only |
| Any other session, or no session | The group last picked in the bar |

Picking a group while such a host's tab is active only changes that tab; the choice lasts
until the tab is closed. Picking one anywhere else becomes the group for every session
without its own.

### Keyboard menu

Press ++ctrl+space++ and type part of a label or command. The current group
appears first. Use the arrow keys to select a result and press ++enter++
to send it. Choose **Manage command buttons** to make changes.

### Button shortcuts

A button can have a key combination of its own that runs it in the focused session, exactly
as clicking it does. Buttons have none until one is recorded:

1. In the command-button manager, click the keyboard icon (**Add shortcut**) next to the
   button's move and delete icons.
2. Press the combination, for example ++alt+shift+1++. It needs ++ctrl++, ++alt++ or
   ++cmd++, or a function key, so ordinary typing never runs a button. ++esc++ cancels.

- Shortcuts must be unique. Muxus reserves shell keys such as ++ctrl+c++,
  ++ctrl+w++, ++ctrl+space++ and ++ctrl+2++ through ++ctrl+8++.
- On Windows, avoid ++ctrl+alt++ shortcuts if your keyboard uses ++altgr++
  to type characters such as `@`.
- A shortcut works across groups while a connected terminal has focus.
  Holding it runs the button once. Duplicating the button leaves the shortcut
  with the original.

Use the manager or [shortcut sheet](../reference/keyboard-shortcuts.md) to
replace or remove a shortcut. If a later binding conflicts, the app command wins.
**Restore defaults** leaves button shortcuts alone. Backups include them.

## Multi-execution

Multi-execution mirrors keystrokes into several live terminals at once.

<figure markdown="span">
  ![Selecting terminals for multi-execution](../assets/screenshots/multi-exec.png#only-light){ .shadow }
  ![Selecting terminals for multi-execution](../assets/screenshots/multi-exec-dark.png#only-dark){ .shadow }
  <figcaption>Selected sessions receive the input typed into any one of them.</figcaption>
</figure>

1. Open the multi-exec control in the top bar.
2. Select at least **two** connected sessions, either individually or with the presets
   **This split**, **Visible splits** and **All live**. With [tab views](tabs-and-panes.md#tab-views)
   side by side, **This split** takes the panes of the one in focus. The list shows each
   session's folder, to tell two on one host apart. The control turns **Active**.
3. Type in any selected terminal. Every selected terminal receives the same input, and so
   do a [command button](#command-buttons) and a [secret](#buttons-that-send-a-secret)
   sent into one of them.
4. **Clear selection** when finished.

A paste is mirrored as well. Each terminal types it in at its own host's
[paste pace](terminal.md#pasting-into-slow-consoles), so a slow serial console does not
hold up the others, and cancelling the paste in one terminal stops it in all of them.
Each terminal also sends ++backspace++ and ++enter++ as its own host's
[keys](terminal.md#keys-and-echo) say, whichever terminal they were typed in.

!!! danger "Mirrored input reaches every selected session"

    This includes any session where a prompt is waiting for confirmation. The control stays
    visibly **Active** while mirroring is on, in focus mode too.

[Send special key](terminal.md#sending-a-special-key) and [Send BREAK](telnet-serial.md#send-break)
reach only the chosen session. Keys you type directly into the terminal are still mirrored.

### Switching it off and on

++ctrl+shift+m++ toggles mirroring without opening the control, so a mirrored command can be
followed by a single-session one and back. Switching it on again restores the same
selection, minus any session that has since closed.

Pressed with nothing selected yet, it mirrors one session per split currently on screen.
With fewer than two of those, it says so and leaves mirroring off.

You can change the shortcut like every other, under **Terminal → Toggle multi-execution** in the
[keyboard sheet](../reference/keyboard-shortcuts.md).

### Saved groups

A selection of two or more sessions can be saved as a named **group** and re-activated in
one click. Groups are stored with the [workspace](workspaces.md#multi-exec-groups), and
each one reports how many of its tabs are currently connected.
