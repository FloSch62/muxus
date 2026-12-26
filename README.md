# Muxus

Muxus is a free, open-source SSH client for Windows, macOS and Linux.
Open a host from `~/.ssh/config`, split the terminal and edit files over SFTP
with one login.

[Try the browser demo](https://muxus.app/#demo) · [Install Muxus](https://muxus.app/install/) · [Quickstart](https://muxus.app/quickstart/) · [Release notes](https://muxus.app/release-notes/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/grouped-panes-dark.png">
  <img src="docs/assets/screenshots/grouped-panes.png" alt="An SSH terminal and file browser side by side on web-01">
</picture>

## Install

macOS and Linux:

```bash
curl -fsSL https://muxus.app/install.sh | sh
```

Windows PowerShell:

```powershell
irm https://muxus.app/install.ps1 | iex
```

See [Install Muxus](https://muxus.app/install/) for WinGet, the Microsoft Store and installers to download.

## Documentation

- [Resume a Rex session](https://muxus.app/guide/rex/) or [attach to tmux](https://muxus.app/guide/tmux/) after disconnecting
- [Copy files between hosts](https://muxus.app/guide/files/#two-sides), [review Git changes](https://muxus.app/guide/source-control/) or [open a web page through SSH](https://muxus.app/guide/web-pages/)
- [User guide](https://muxus.app/guide/) for workspaces, tunnels, Telnet, serial, RDP, VNC and device management with NETCONF, gNMI, gNOI and gNSI
- [Reference](https://muxus.app/reference/) for shortcuts, command-line flags and OpenSSH options
- [Contributing and development](https://muxus.app/community/)
- [Desktop releases](https://github.com/FloSch62/muxus/releases)

## Run from source

You'll need Node.js 24.20 or newer, pnpm, Rust and a C/C++ toolchain.
See the [build requirements](https://muxus.app/install/from-source/#requirements) for platform details.

```bash
pnpm install
pnpm build
pnpm start
```

## Support

<a href="https://www.buymeacoffee.com/FloSch62">
  <img src="https://cdn.buymeacoffee.com/buttons/v2/default-blue.png" alt="Buy Me a Coffee" height="60">
</a>

## License

[Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) for attribution; releases up to 0.16.x were MIT-licensed.
