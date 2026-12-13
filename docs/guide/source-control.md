---
icon: lucide/git-branch
---

# Source control

The source control view shows the git repositories of the session in front, the way an
editor's source control panel shows its workspace's: each repository with its branch,
how far it is ahead of or behind its upstream, and what changed. It finds them on its
own: where the session's terminal is, local or on an SSH host, and where its
[file browser](files.md) was left. Git runs on the computer the folder is on, over the
SSH connection that is already open. Nothing is installed on the host.

The view only reads. It never stages, commits, pushes or changes anything in a
repository; that stays in your terminal.

## Opening it

The :material-source-branch: icon in the sidebar rail opens the view. It follows the
active tab: switch to another session and it shows that session's repositories. While
a tab that is not a local or SSH session is in front, such as a remote desktop or the
settings, it keeps showing the last session.

The top of the view names the session and its folder: the terminal's, as the shell last
reported it, and the file browser's when that is a different folder. Right-click it to
copy a folder's path. A session whose shell has not reported its folder yet shows
nothing until it does, or until you browse to a folder in its file browser. A repository
is listed once, even when both folders are in it.

A folder that holds repositories, such as `~/projects`, lists each repository directly
inside it, up to 30. Only that one level is looked at, so a large tree costs no more
than a look at its first level.

## A repository

A repository's row gives its name and its branch, with ↑ and ↓ for the commits it is
ahead of and behind its upstream. The number at the end counts the changed files.
Resting the pointer on the row shows the full path, the upstream branch and the remote;
a user name or password written into a remote URL is never shown. A merge, rebase,
cherry-pick, revert or bisect under way is said beneath it.

Beneath it the changes are grouped:

| Group | What it lists |
| --- | --- |
| **Merge conflicts** | Files still to be resolved |
| **Staged changes** | What the next commit would hold |
| **Changes** | Changes not staged, and files git does not track yet |
| **Stashes** | Your stashes; each opens to the files it changed |
| **Commits** | The latest 25 commits with their branches and tags; each opens to its message and the files it changed |

Each file shows its kind of change as a letter, as editors do: **M** modified, **A**
added, **D** deleted, **R** renamed, **C** copied, **T** type changed, **U** not tracked,
**!** in conflict. Lines added and removed follow it.

## Comparing

Clicking a file opens its two versions as a tab in the session's [editor](editor.md),
beside its open files, as VS Code opens a change. The comparison is read-only and shows:

- a staged change: the last commit against what is staged,
- a change not staged: what is staged against the working tree,
- a file not tracked: nothing against the working tree,
- a conflict: the last commit against the working tree with its markers,
- a file in a commit or stash: its first parent against the commit.

Its tab is named after the file and what is compared, such as `app.ts (staged)`, and
clicking the same change again goes back to it. Like a file clicked in the file browser,
it opens in a temporary tab, its name in italics, which the next change or file you click
takes over; double-click the change or its tab to keep it. The bar above it switches between
**Side by side** and **Inline**, and for a change in the working tree its file button
opens the file itself for editing. Right-click a file for **Copy path** and **Copy relative path**, a
repository for its path, branch name and remote URL, and a commit for its hash and
message. The remote is the one the branch tracks, else `origin`, so a remote added for
one pull request is never taken for the repository's own.

## When git runs

Git runs only while the view is on screen: when it opens, when a session changes folder,
when the window gets focus back, and every 10 seconds while the window has focus. The
refresh button reads it at once. Hidden, or with the window in the background, the view
runs nothing.

Each reading is one short script per host. It does not take git's index lock, so a
commit in a terminal at the same moment never finds the repository locked, and it runs
no external diff or textconv programs. In a tree with more than 300 changed files the
line counts are left out, since counting them costs as much again as the status itself.
Hosts that cannot run commands, such as routers, are never asked.

## Turning it off

[Settings → Sidebar & files](settings.md#sidebar-files) → **Source control** has:

- **Show source control**: off, the view leaves the rail and git is never run.
- **Read repositories on SSH hosts**: off, only this computer's folders are read.
- **Refresh source control**: every 5, 10 or 30 seconds, every minute, or **Only when
  asked**.
- **Hosts without source control**: hosts git is never run on; remove one to follow
  these settings again.

To leave one host alone, right-click the session at the top of the view and choose
**Turn off for this host**, or set **Source control** under **Advanced** in the
[host's editor](adding-hosts.md): **Like Settings**, **On** or **Off**. The choice is kept
with the host, so it holds for every session to it, and **On** reads it even while
**Read repositories on SSH hosts** is off. A session to a host that is off says so, with
**Turn on** beside it.
