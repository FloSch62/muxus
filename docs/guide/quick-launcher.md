---
icon: lucide/search
---

# Quick launcher

Press ++ctrl+k++ (++cmd+k++ on macOS), type a few words and press ++enter++
to use the highlighted result. For example, `prod db` finds `db-01` in
`Production/Data`. This works even when the sidebar is hidden.
The :material-magnify: button in the top bar opens it too.

Before you type, the list starts with the window's other tabs, the last used
first, so ++ctrl+k++ ++enter++ takes you back to the tab you came from. Then come
the hosts you used last that aren't open, and your other workspaces.

<figure markdown="span">
  ![The quick launcher](../assets/screenshots/quick-launcher.png#only-light){ .shadow }
  ![The quick launcher](../assets/screenshots/quick-launcher-dark.png#only-dark){ .shadow }
  <figcaption>Hosts, tabs, files, workspaces, commands, tunnels and history in one result list.</figcaption>
</figure>

## What it searches

| Category | Action |
| --- | --- |
| **Saved hosts** | Connect to a terminal, remote desktop or network device, or open a [web page](web-pages.md) |
| [Rex](rex.md) and [tmux](tmux.md) terminals | Resume a running terminal by name, program or directory |
| [Workloads](environments.md) | Open a container, lab node, VM or Kubernetes context |
| **Open tabs**, shown with their folder | Switch to it, or reconnect if it dropped |
| **Editor files** open in a session | Jump to a file or [Git diff](source-control.md#comparing) |
| **Workspaces** | Open it |
| **Saved command buttons**, also by group name | Send the command, or type its secret, in the focused terminal |
| **Keyboard commands** (the whole keymap) | Run it, with its chord shown |
| **Tunnels** | Start or stop it in place |
| **Session history** | Open the retained session |
| **App actions** (settings, history, workspaces, shortcuts) | Open it |
| **Anything that looks like a target** | Connect ad-hoc to `user@host:port`. For a single word, the hosts, tabs, panels and commands with that name come first. |

Every search word must match somewhere in the entry. Check the action beside
the result before pressing ++enter++.

## Keys

| Key | Action |
| --- | --- |
| ++ctrl+k++ | Open (and close) |
| ++up++ / ++down++ | Move through results |
| ++enter++ | Run the highlighted result |
| ++esc++ | Close |

For hosts only, use the [sidebar search](hosts.md#search-and-quick-connect).
