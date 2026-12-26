---
icon: lucide/hammer
---

# Building from source

## Requirements

- **Node.js ≥ 24.20**
- **pnpm**, with the version pinned in `package.json` through `packageManager`
- A C/C++ toolchain for the two native modules (`node-pty`, `serialport`)
- **Rust**, through [rustup](https://rustup.rs), for the SSH engine in `engine/` (and
  [NASM](https://www.nasm.us) on Windows)
- **Docker**, only for `pnpm test:openssh`

## Setup

```bash
git clone https://github.com/FloSch62/muxus.git
cd muxus
pnpm install
pnpm dev
```

`pnpm dev` builds the SSH engine if it has changed, then runs three processes in parallel:
`shared` in `tsc --watch`, the server on **:3002**, and the Vite client on **:5174**. Open
<http://localhost:5174>.

In dev the API token is the fixed string `dev`, because the Vite client cannot learn a
random one at startup. The server still binds loopback only.

## Project layout

```text
shared/     REST DTOs + the zod WebSocket protocol
server/     Fastify server: ssh_config engine, leases, SFTP, forwards, history
client/     React 19 + MUI, pane canvas, keymap, xterm.js
electron/   Desktop shell (embeds the server in-process)
tests/      vitest units
hack/       Documentation sandbox and screenshot capture
```

[The architecture in more detail :octicons-arrow-right-24:](../reference/architecture.md)

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm build` | Build every package |
| `pnpm start` | Serve the built client from the server |
| `pnpm electron` | Run the desktop shell in dev |
| `pnpm test`, `pnpm test:watch` | vitest |
| `pnpm test:engine`, `pnpm lint:engine` | The SSH engine's own tests, and `cargo fmt` plus clippy |
| `pnpm test:openssh` | The connection stack against a real OpenSSH server in a container: logins, sessions, forwards, files and X11. Needs Docker |
| `pnpm lint` | oxlint (`--deny-warnings`) |
| `pnpm typecheck` | Types across the workspace |

## Native modules and Electron

The desktop build rebuilds `node-pty` and `serialport` against Electron's ABI. Before a
`pnpm electron` dev run:

```bash
pnpm --filter @muxus/electron run rebuild
```

The SSH engine needs no rebuild for Electron: it is an N-API addon, and the same binary loads
in Node and in Electron. `pnpm build` builds it for the computer it runs on and the desktop
bundle carries it beside `main.js`.

## Installers

```bash
make deb    # Linux .deb
make rpm    # Linux .rpm, needs rpmbuild
make win    # Windows NSIS installers (x64 and ARM64)
make dmg    # macOS .dmg
make all    # the default installers for this system
```

The Windows and macOS installers cover two CPUs each, so `make win` and `make dmg` build the
SSH engine for both. Add the Rust targets once:

```bash
rustup target add x86_64-pc-windows-msvc aarch64-pc-windows-msvc   # for make win
rustup target add aarch64-apple-darwin x86_64-apple-darwin         # for make dmg
```

A Windows installer is built on Windows: it compiles `node-pty` and `serialport` from source,
and `node-pty` needs the **MSVC Spectre-mitigated libs** component of the Visual Studio Build
Tools on top of the C++ tools. For one CPU only:

```bash
pnpm build
pnpm --filter @muxus/electron dist --win nsis --x64
```

`make rpm` takes `rpmbuild` from `rpm-build` on Fedora or `rpm` on Debian and Ubuntu.
`hack/verify-rpm.sh electron/release/*.rpm` installs the result in clean Fedora, Rocky Linux
and openSUSE containers.

Artifacts are written to `electron/release/`.

Windows builds bundle VcXsrv as the X server for [X11 forwarding](../guide/x11.md).
`electron/scripts/vcxsrv.mjs` downloads the pinned upstream installer, checks its
SHA-256 and keeps the files Muxus needs in `electron/vendor/vcxsrv`. Unpacking the
installer needs 7-Zip (`7z` or `7zz` on `PATH`, or `MUXUS_7ZIP`); GitHub's Windows
runners already have it. `dist` prepares the X server itself; run
`node electron/scripts/vcxsrv.mjs` before `pack:dir`.

Publishing a GitHub release runs the installer workflow. After the installers are
attached, that workflow redeploys the documentation site with a `latest.json` generated
from the newest release. The browser-hosted UI, development builds and `.deb` and `.rpm` installs
use that manifest for their update checks; installed desktop releases update in the app
from the release's `latest*.yml` feeds (see [Updating Muxus](../install/index.md#updating-muxus)).

The [install commands](../install/index.md#install-from-the-command-line) run `docs/install.sh`
and `docs/install.ps1`, which the site serves as they are. They download the release files by
name, so a renamed installer needs a change there too. `pnpm test:release` checks that they
refuse files that were tampered with, and the **Install commands** workflow installs the
newest release with them on Linux, macOS and Windows.

## The RDP client (IronRDP)

The RDP client is [IronRDP](https://github.com/Devolutions/IronRDP) compiled to
WebAssembly. Its build output is committed in `client/src/vendor/ironrdp`, so a normal
build can use the bundled RDP client. The published npm package lags upstream fixes that xrdp and Windows
servers rely on, so Muxus builds a pinned commit, with the small patches in
`client/scripts/ironrdp/`. To move the pin or change a patch:

```bash
cargo install wasm-pack --version 0.15.0 --locked   # once; rustup provides the pinned toolchain
node client/scripts/build-ironrdp.mjs
```

The script clones IronRDP into `node_modules/.cache/ironrdp`, applies the patches, runs `wasm-pack` with
IronRDP's release flags and rewrites `client/src/vendor/ironrdp`, including its README with
the commit and patch list.

## Serial devices on Linux

Serial ports usually require group membership:

```bash
sudo usermod -aG dialout "$USER"   # or uucp, depending on the distribution
```

Log out and back in afterwards.

## Documentation and screenshots

After `pnpm install`, these scripts build the browser demo with Vite and run
[Zensical](https://zensical.org) through `uvx`.

```bash
pnpm serve-docs    # live preview on :8000, opens a browser
pnpm build-docs    # writes site/
```

A pull request that changes the documentation gets a preview of the built site, linked
in a comment on the pull request. The site at muxus.app is published with each release
(see [Installers](#installers)); a merge into `main` alone does not change it.

The screenshot tools run against local sample hosts. To refresh just the screens
you changed, pass a regular expression matching their names and run it in both
themes. This keeps unrelated timestamp changes out of the commit.

```bash
pnpm build         # the capture drives the built client
shots='^(sftp-sides|source-control|web-editor-route|tab-menu)$'
node hack/capture.mjs "$shots"             # light → docs/assets/screenshots/*.png
THEME=dark node hack/capture.mjs "$shots"  # dark  → *-dark.png

pnpm capture-docs  # full set in both themes
```

`hack/capture.mjs` boots the sandbox in `hack/demo-env.mjs` first, which provides:

- a throwaway `HOME` under `/tmp` with its own `~/.ssh/config`, keys and `known_hosts`;
- one small in-process SSH server per demo host (shell, SFTP, port forwarding), so
  connections, jump chains, the file browser and the editor are all real;
- a minimal VNC server (`hack/demo-vnc.mjs`) that draws an invented desktop for the
  remote-desktop screenshots;
- demo hostnames mapped onto loopback ports by a `--import` hook, so the screenshots show
  `web-01.prod.internal` while talking to `127.0.0.1`.

The demo hosts run on your computer. `hack/capture-fakes.mjs` supplies sample
readings for the status bar, host monitor, containers and listening ports. It also
provides the Rex sessions on `build-01` and the sample Git repository for the
source control screenshot.

The images-in-the-terminal shot browses a folder of generated pictures
(`hack/demo-gallery.mjs`) with [yazi](https://yazi-rs.github.io). The sandbox does not
install it: have `yazi` on `PATH` or point `MUXUS_DEMO_YAZI` at a release binary. Without
it, that shot draws a chart with a shell script instead.

Capture drives a real browser through `playwright-core`, a dev dependency, and expects
Chrome at `/usr/bin/google-chrome`. Set `CHROME` to override the path.

The recording that stands in for the browser demo while it loads, and where
JavaScript is off, uses the same sandbox.

```bash
pnpm record-docs   # both themes → docs/assets/screenshots/tour[-dark].mp4

node hack/record.mjs               # light only, plus tour-poster.png
THEME=dark node hack/record.mjs    # dark only
KEEP=1 node hack/record.mjs        # leave the frames in /tmp to re-encode by hand
node hack/social-card.mjs          # rebuild the link preview from the dark poster
```

`hack/record.mjs` opens a host, splits the terminal and previews a picture
with yazi. It then opens the quick launcher, file browser and editor.
Without yazi, the recording shows a chart instead.

The script draws a pointer and captions over the window and captures frames
from Chrome at device resolution. Make sure `ffmpeg` is on `PATH` to encode the video.

### Browser demo

The [embedded demo](../index.md#demo) loads the Muxus client with an in-memory
server. The entry point is `client/docs-demo/main.js`.
It shares hosts and files with the screenshot tools. It never starts SSH.

Its tour plays in the client itself, or lets the visitor do each step:
`chapters.js` holds what it shows and how it tells that a step is done,
`actor.js` moves the pointer and types, and `tour.js` is the player bar.
A chapter finds controls by their accessible names, so renaming one can break it.

- Run `pnpm build-docs-demo` after changing the client or tour. Vite writes
  the standalone demo to `docs/demo/`, which Git ignores.
- Run `node hack/docs-demo-smoke.mjs` after `pnpm build-docs` to test the built
  site in Chrome. Set `CHROME` to use another executable.

Running `node hack/demo-env.mjs` on its own starts the sandbox and prints a URL, which is
also a way to test a change without touching the real `~/.ssh`.

## CI

Every push runs typecheck, lint, tests and bundle safety checks, then builds unpacked desktop
packages on Linux, macOS and Windows. Pull requests also compare their bundle with the base
commit and fail only when a loading graph grows beyond its configured tolerance.
