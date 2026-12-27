---
icon: lucide/git-branch
---

# Source control

Use **Source control** to review Git changes, stage files, commit and sync.
Git runs on the computer that holds the repository, using the existing
connection for SSH hosts.

## Opening it

Click :material-source-branch: **Source control** in the sidebar.
The badge counts changed files once, even if a file has both staged and unstaged edits.

- Muxus checks the active terminal's directory and the [file browser](files.md)
  folder. For a folder like `~/projects`, it checks up to 30 repositories
  directly beneath it.
- If the shell hasn't reported a directory, browse to one in the file browser.
  Right-click the panel header to copy a path.
- Switching local or SSH tabs updates the view. Other tab types leave the last
  session visible.
- To keep a repository visible while you work, drag **Source control** onto a
  session tab or [the side of a pane](tabs-and-panes.md#moving-a-tab-or-pane).

## A repository

The repository row shows the branch, commits ahead (↑) and behind (↓), changed
files and lines added or deleted. Hover for the full path, upstream and remote
with credentials removed. Active Git operations appear below the row.

| Group | What it lists |
| --- | --- |
| **Merge conflicts** | Files still to be resolved |
| **Staged changes** | What the next commit would hold |
| **Changes** | Changes not staged, and files git does not track yet |
| **Stashes** | Your stashes; each opens to the files it changed |
| **Commits** | The latest 25 commits with their branches and tags; each opens to its message and the files it changed |

**M** means modified, **A** added, **D** deleted, **R** renamed, **C** copied,
**T** type changed, **U** untracked and **!** conflicted.

## Comparing

Click a file to open a read-only comparison. Choose **Side by side** or **Inline**.
Double-click to keep the tab. Use the file button to edit a working copy.

Images, audio, video, PDFs and fonts use the [file browser's previews](files.md#files-shown-as-themselves)
up to 8 MiB per version. Click an image to zoom. **Inline** stacks the two versions.
An added or deleted file shows the one available preview. SVG files open as text.

<figure markdown="span">
  ![Git changes on web-01 with a side-by-side diff of docker-compose.yml](../assets/screenshots/source-control.png#only-light){ .shadow }
  ![Git changes on web-01 with a side-by-side diff of docker-compose.yml](../assets/screenshots/source-control-dark.png#only-dark){ .shadow }
  <figcaption>Only deploy.sh is staged. The changes to docker-compose.yml are still in the working tree.</figcaption>
</figure>

| File | Compared versions |
| --- | --- |
| Staged | Last commit and index |
| Unstaged | Index and working tree |
| Untracked | Empty file and working tree |
| Conflict | Last commit and working tree with conflict markers |
| Commit or stash | First parent and selected commit |

Right-click files to copy paths, commits for hashes and messages, and repositories
for paths, branches and remote URLs. Muxus uses the tracked remote or `origin`.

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

Enter a message below the repository and click **Commit** or press
++ctrl+enter++ (++cmd+enter++ on macOS). The first line is the subject.
A draft stays in place if you switch sessions.

**Check the button label.** With nothing staged, **Commit all** stages and
commits every change, including untracked files. Use the arrow for other actions.

| Entry | What it does |
| --- | --- |
| **Commit staged** | Commits only what is staged |
| **Commit all** | Stages every change and commits it |
| **Commit and push** | Commits, then pushes; a branch without an upstream is published |
| **Amend last commit** | Adds what is staged to the last commit; an empty box keeps its message |
| **Undo last commit** | Takes the last commit back and leaves its changes staged |

Git runs the usual commit hooks. If the commit fails, hover over the error or
choose **Copy** to read the full output. **Commit all** leaves the files staged.

## Pushing and pulling

When there are no pending edits, Muxus shows the next sync action.

| Button | Action |
| --- | --- |
| **Push ↑2** | Send two local commits |
| **Pull ↓1** | Get one upstream commit using the repository's pull settings |
| **Sync ↓1 ↑2** | Pull first, then push |
| **Publish branch** | Push a new branch and set its upstream |

The repository menu always offers **Pull**, **Push** and **Fetch**.
A remote repository uses the host's keys, credential helper or forwarded agent.
If Git needs an interactive password or passphrase, the action fails.

Muxus stops waiting for a push, pull or commit after five minutes.
Check the repository before retrying because Git may still finish on the host.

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

By default, Muxus refreshes every 10 seconds while focused, on a folder or
session change, and when focus returns. Use the refresh button to check immediately.

A closed panel checks only the file count. Choose **Only when asked** to
keep the last count without polling in the background.

??? info "How status checks work"

    Each host runs one script per refresh. Status checks avoid Git's index lock
    and skip external diff and textconv programs. An action and its refresh share
    a request. Operations on a repository run in order.

    Line counts are omitted above 300 changed files. Devices that can't run
    commands are skipped.

## Turning it off

Under [Settings → Sidebar & files](settings.md#sidebar-files) choose **Source control**.

- Turn off **Show source control** to hide the panel and stop Git checks.
- Turn off **Read repositories on SSH hosts** for local repositories only.
- Set **Refresh source control** to 5, 10, 30 or 60 seconds, or **Only when asked**.

For one host, right-click the session header → **Turn off for this host**.
Remove it from **Hosts without source control** to restore the default.
You can also override the remote setting in the host editor under
**Advanced → Source control**.
