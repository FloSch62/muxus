---
icon: lucide/terminal-square
---

# Command-line flags

## Desktop launch targets

The desktop executable can open a saved host, a folder of hosts, a workspace or another
window directly:

```bash
muxus --host edge-router
muxus --folder "Production/EU"
muxus --workspace "Night shift"
muxus --new-window
```

Names are matched case-insensitively. A host accepts an OpenSSH alias, a saved-host name or
ID, or an unambiguous display name. A folder accepts its full path, an unambiguous leaf
name, or an `ssh_config` file-group label or filename. Folder launches use tabs and replace
the current pane layout, matching the sidebar's default **Launch hosts** action. A workspace
accepts its name or ID.

Only one launch target may be supplied at a time. If Muxus is already running, the new
invocation is forwarded to its existing process. A workspace that is not already open uses
a new window, preserving live sessions in the current one. Windows installations are not
added to `PATH`; AutoHotkey, Stream Deck, PowerShell, and shortcuts can invoke `muxus.exe`
by its full installation path.

Flags accept both `--host edge-router` and `--host=edge-router`.

`--new-window` takes no value. A running Muxus opens another, empty window; otherwise Muxus
starts as usual, with its startup workspace. The
[Windows taskbar entries](../guide/the-window.md#taskbar-and-dock) start Muxus with these
flags.

## Ad-hoc SSH connections

`--connect` opens an SSH session to a host that does not need to be in Muxus or
`~/.ssh/config`, so a network monitoring system, inventory or other tool with its own device
list can hand a device straight to Muxus:

```bash
muxus --connect admin@10.10.10.1
muxus --connect admin@10.10.10.1:2222
muxus --connect 10.10.10.1 --user admin --port 2222
muxus --connect "[2001:db8::1]:830"
```

The target is dialed like `ssh <target>`, the same as typing it into the
[sidebar search](../guide/hosts.md#search-and-quick-connect), so matching `ssh_config`
blocks still supply keys, jump hosts and other options. `--user` and `--port` are only
accepted together with `--connect`, and only when the target does not already name a user
or port. An IPv6 address with a port is written in brackets; `--port` adds them where they
are needed. As with the other targets, a running Muxus opens the session as a new tab.

Passwords are never passed on the command line. The session asks for them in the terminal
as usual and can use the [password vault](security.md#password-vault) for later
connections to the same account.

Hosts and users are limited to letters, digits and `.`, `_`, `-` (plus `@` and `+` in user
names, and an IPv6 zone such as `%eth0`), because they can reach a `ProxyCommand` shell. A
target that does not fit is ignored and Muxus just starts or comes to the front.

## Links

An `ssh://` or `telnet://` link given as an argument opens like a link clicked in a browser
once Muxus is the [handler for those links](../guide/hosts.md#opening-ssh-and-telnet-links):

```bash
muxus "ssh://admin@10.0.0.1:2222"
muxus "telnet://switch-01"
```

This is how the system passes a clicked link on Linux and Windows; macOS delivers it
through Launch Services instead. A link counts as the one launch target, and it is checked
in the window that opens it, so a malformed link shows an error notification there.

## Server flags

The server is `server/dist/index.js`, started by `pnpm start` or embedded in the desktop
app. It always binds `127.0.0.1`.

```bash
node server/dist/index.js [--port <n>] [--no-open] [--history-path <dir>]
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--port <n>` | `3002` | Port on `127.0.0.1`. Must be 1-65535. |
| `--no-open` | off | Do not open a browser after starting. |
| `--history-path <dir>` | platform data dir | Where [session history](../guide/session-history.md) segments and index are written. Also settable in Settings. |

Flags accept both `--port 3010` and `--port=3010`.

## Environment variables

| Variable | Meaning |
| --- | --- |
| `PORT` | Same as `--port`; the flag wins. |
| `MUXUS_NO_OPEN=1` | Same as `--no-open`. |
| `MUXUS_HISTORY_PATH` | Same as `--history-path`; the flag wins. |
| `MUXUS_DEV=1` | Development mode: the API token is the fixed string `dev` instead of a random one. Only honoured when `NODE_ENV` is not `production`. |
| `XDG_DATA_HOME` | Linux: where the application database lives (`$XDG_DATA_HOME/muxus/`). |
| `APPDATA` | Windows: same role (`%APPDATA%\Muxus\`). |

!!! danger "`MUXUS_DEV=1` is for development only"

    It replaces the per-run random token with a well-known one. The server still listens on
    loopback only, but any process on the machine can then reach the API.

## Data locations

The standalone server and the desktop app keep separate databases, because the desktop
build uses Electron's per-app directory:

| Platform | `pnpm start` (server) | Desktop app |
| --- | --- | --- |
| Linux | `$XDG_DATA_HOME/muxus/muxus.sqlite3` (default `~/.local/share/muxus/`) | `~/.config/Muxus/muxus.sqlite3` |
| macOS | `~/Library/Application Support/Muxus/muxus.sqlite3` | `~/Library/Application Support/Muxus/muxus.sqlite3` |
| Windows | `%APPDATA%\Muxus\muxus.sqlite3` | `%APPDATA%\Muxus\muxus.sqlite3` |

Muxus-only SSH, Telnet, serial, RDP and VNC connection settings are stored there; OpenSSH-backed
hosts remain in `~/.ssh/config`. Moving between the two builds is done with
[backup and restore](../guide/settings.md#backup-import).

## Workspace scripts

From a source checkout:

| Command | What it does |
| --- | --- |
| `pnpm dev` | shared `tsc --watch` + server on `:3002` + Vite client on `:5174` |
| `pnpm build` | Build every package |
| `pnpm start` | Serve the built client from the server |
| `pnpm electron` | Run the desktop shell in dev |
| `pnpm test` | vitest unit tests |
| `pnpm test:openssh` | The connection stack against an OpenSSH server in a container (needs Docker) |
| `pnpm lint` | oxlint |
| `pnpm typecheck` | Types across the workspace |
| `make deb`, `make win`, `make dmg`, `make all` | Desktop installers via electron-builder |

## Documentation tooling

The site uses [Zensical](https://zensical.org) for the docs and Vite for the browser demo.

| Command | What it does |
| --- | --- |
| `pnpm serve-docs` | Live preview on <http://localhost:8000>, opens a browser |
| `pnpm build-docs` | Builds the demo and writes the full site to `site/` |
| `pnpm build-docs-demo` | Refreshes the embedded client in `docs/demo/` during a live preview |
| `node hack/docs-demo-smoke.mjs` | Tests the built demo in Chrome |
| `pnpm capture-docs` | Regenerates every screenshot, light and dark |
| `pnpm record-docs` | Updates the desktop recording on the landing page |

To capture just one theme, build the app and run the [screenshot tools](../community/development.md#documentation-and-screenshots).

```bash
pnpm build
node hack/capture.mjs      # light theme
THEME=dark node hack/capture.mjs
node hack/record.mjs       # light theme recording (needs ffmpeg)
```

These scripts run Muxus in a temporary home directory with local SSH servers.
Run `node hack/demo-env.mjs` to explore that workspace yourself.
