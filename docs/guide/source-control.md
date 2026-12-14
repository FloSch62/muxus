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

From the view you stage and unstage changes, discard them, commit, push and pull, and
keep work aside in stashes. Everything else, such as switching branches or rebasing,
stays in your terminal.

## Opening it

The :material-source-branch: icon in the sidebar rail opens the view. A badge on the
icon counts changed files across the session's repositories, even with the view closed.
A file with both staged and unstaged changes counts once. The badge disappears when
all the repositories are clean.

Switch to another session and the view follows it. While a different kind of tab is
in front, such as a remote desktop or the settings, it keeps showing the last local
or SSH session.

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
The green **+** and red **−** numbers on the row show lines added and deleted in that
repository, including both staged and unstaged edits. Files without line counts, such
as binary and untracked files, still count toward the file badge.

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

## Staging and discarding

Resting the pointer on a file shows its buttons:

| Button | What it does |
| --- | --- |
| :material-plus: **Stage** | Takes the change into the next commit. A new file is added, a deleted one removed. In **Merge conflicts** it marks the file resolved. |
| :material-minus: **Unstage** | Takes a staged change back out of the next commit. Your edits stay. |
| :material-undo: **Discard changes** | Puts the file back to what is staged, or to the last commit. A file git does not track is deleted. |

The same buttons on **Changes**, **Staged changes** and **Merge conflicts** act on every
file in the group, and the file's right-click menu has them too. A renamed file is staged
and unstaged under both its names, so it moves as one.

Discarding asks first, as it cannot be undone. It acts on the files you see listed: a
file that appeared after the view last read the repository is left alone. Only in a tree
with more changes than are listed does **Discard all** take every change, and its
question says so.

## Committing

Beneath the repository's row is a box for the commit message and the **Commit** button.
Write the message and click **Commit**, or press ++ctrl+enter++ (++cmd+enter++ on macOS)
in the box. With nothing staged the button reads **Commit all**: it stages every change,
files git does not track included, and commits them, as editors do. The message's first
line is the commit's subject; it is committed exactly as written.

The arrow beside the button has the rest:

| Entry | What it does |
| --- | --- |
| **Commit staged** | Commits only what is staged |
| **Commit all** | Stages every change and commits it |
| **Commit and push** | Commits, then pushes; a branch without an upstream is published |
| **Amend last commit** | Adds what is staged to the last commit; an empty box keeps its message |
| **Undo last commit** | Takes the last commit back and leaves its changes staged |

Commit hooks run as they would in a terminal. When a hook, or git, refuses, the view
says why beneath the button, with **Copy** for the whole output; rest the pointer on the
line to read it. Note that **Commit all** has staged the changes by then, as an editor's
would. A message you are writing is kept while you switch between sessions.

## Pushing and pulling

With nothing to commit, the repository shows what would bring its branch and upstream
together: **Push ↑2** when you have commits to send, **Pull ↓1** when the upstream has
new ones, **Sync ↓1 ↑2** for both, which pulls and then pushes, and **Publish branch**
for a branch that has no upstream yet: it is pushed to the repository's remote and
tracks it from then on. The repository's menu (:material-dots-vertical: or right-click)
has **Pull**, **Push** and **Fetch** at any time.

Pull follows the repository's own settings, such as `pull.rebase`. Git runs where the
repository is, so a repository on an SSH host pushes with that host's credentials: its
keys, a credential helper, or your own agent when the host has agent forwarding on.
Git never stops to ask for a password or a passphrase; when it would need one, the push
fails and says so. A push, pull or commit that runs for more than five minutes is given
up on, though git may still finish on the host.

## Stashes

**Stash changes…** in the repository's menu puts your changes away under a message you
may give, and leaves the working tree clean; **Stash all, untracked files too…** takes
the files git does not track as well. **Pop latest stash** brings the newest back.

Right-click a stash under **Stashes** to **Apply** it (it stays in the list), **Pop** it
(it is removed once applied) or **Drop** it, which asks first. A stash is only acted on
while it is still the one you clicked: if the list changed in a terminal meanwhile, the
view asks you to look again.

## Merges and rebases

While a merge, rebase, cherry-pick or revert is under way, the repository says so above
the message box, with its conflicts listed under **Merge conflicts**. Resolve a file,
then stage it to mark it resolved. To finish:

- a merge, click **Commit**: an empty message keeps the one git prepared,
- a rebase, cherry-pick or revert, click **Continue**.

**Abort** goes back to where the repository was before it started, after asking. A bisect
has **Reset**.

## When git runs

While the window has focus, the badge checks for changed files when you switch sessions
or folders and every 10 seconds by default. With the view closed, it skips diffs, history
and remotes. Choose **Only when asked** to skip these checks and keep the last count
from the view.

Opening the view reads the full status, which also updates the badge. The view refreshes
when the session changes folder, when the window gets focus back and at the selected
interval while the window has focus. The refresh button reads it at once.

Each reading is one short script per host. It does not take git's index lock, so a
commit in a terminal at the same moment never finds the repository locked, and it runs
no external diff or textconv programs. An action and the reading after it are one script
too, so a click costs one round trip to the host, and the actions on one repository run
one after another. In a tree with more than 300 changed files the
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
