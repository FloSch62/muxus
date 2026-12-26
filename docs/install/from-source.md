---
description: "Build and run Muxus from source: requirements, pnpm workspace setup and serving the UI to a browser from a local server."
icon: lucide/terminal
---

# From source

Muxus is a pnpm workspace of TypeScript packages. Running it from source serves the same UI
to a browser from a local Fastify server.

## Requirements

- **Node.js ≥ 24.20**
- **pnpm**, with the version pinned by `packageManager` in the repository
- A C/C++ toolchain for the two native modules (`node-pty`, `serialport`). On Debian and
  Ubuntu, `build-essential` and `python3` are sufficient.
- **Rust**, through [rustup](https://rustup.rs), for the SSH engine in `engine/`. The version
  is pinned in `engine/rust-toolchain.toml`, and rustup installs it on the first build. On
  Windows the build also needs [NASM](https://www.nasm.us).

Serial ports and SSH agents need the same setup as in the desktop app; see the
[platform notes](index.md#platform-notes).

## Build and run

```bash
git clone https://github.com/FloSch62/muxus.git
cd muxus
pnpm install
pnpm build
pnpm start
```

`pnpm start` serves the built client from the server and opens a browser. The server binds
`127.0.0.1` only and mints a random bearer token for that run. The browser receives it in
the URL fragment, which the client removes immediately.

For [web pages in tabs](../guide/web-pages.md) and the native
[file save dialog](../guide/files.md#transfer-safety), run `pnpm electron`.
When using `pnpm start`, [web pages](../guide/web-pages.md#in-the-browser-version-of-muxus)
and [downloads](../guide/files.md#transferring) depend on your browser.

!!! warning "Not a shared service"

    Muxus is a single-user local tool, not a hosted terminal. Do not put it behind a
    reverse proxy or expose the port. See the
    [security model](../reference/security.md).

## Development mode

```bash
pnpm dev        # shared tsc --watch + server on :3002 + Vite client on :5174
```

Open <http://localhost:5174>. In dev the token is the fixed string `dev`, because the Vite
client cannot learn a random one at startup. The server still listens on loopback only.

```bash
pnpm build      # build every package
pnpm start      # serve the built client from the server
pnpm electron   # run the desktop shell in dev
pnpm test       # vitest unit tests
pnpm lint       # oxlint
pnpm typecheck
```

`pnpm electron` uses a separate `Muxus-development` user-data directory. At every launch,
it refreshes its database from the installed Muxus database when one exists. It also
brings over folder colours and icons for folders you haven't styled in development.
The installed application's database and preferences stay read-only.
Session history and automatic password-vault keys are also placed in development-only
storage, so cleanup or settings changes cannot affect the installed application.

!!! note "Native modules and Electron"

    `pnpm electron` runs against Electron's ABI, so the native bindings must be rebuilt for
    it once:

    ```bash
    pnpm --filter @muxus/electron rebuild
    ```

## Desktop installers

```bash
make deb    # Linux .deb
make rpm    # Linux .rpm, needs rpmbuild
make win    # Windows NSIS installer
make dmg    # macOS .dmg
make all    # the default installers for this system
```

Artifacts are written to `electron/release/`.

## Command-line flags

| Flag | Meaning |
| --- | --- |
| `--port <n>` | Port to bind on `127.0.0.1` (default `3002`, or `$PORT`) |
| `--no-open` | Do not open a browser on start (also `MUXUS_NO_OPEN=1`) |
| `--history-path <dir>` | Where session history is written (also `MUXUS_HISTORY_PATH`) |

The full list, including environment variables, is in the
[command-line reference](../reference/cli.md).
