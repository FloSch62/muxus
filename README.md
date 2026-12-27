# Muxus

Muxus is a free, open-source alternative to MobaXterm and SecureCRT for Windows, macOS and Linux.
Open SSH terminals, files and remote desktops side by side, then save the layout as a workspace.
No account required.

**[Try the browser demo](https://muxus.app/#demo)** · **[Install Muxus](https://muxus.app/install/)** · [Quickstart](https://muxus.app/quickstart/) · [Release notes](https://muxus.app/release-notes/)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/grouped-panes-dark.png">
  <img src="docs/assets/screenshots/grouped-panes.png" alt="An SSH terminal and file browser side by side on web-01">
</picture>

## What you can do

- **Work on a server.** The SSH client shares one login between your shell and the
  [SFTP file browser](https://muxus.app/guide/files/). [Edit a remote file](https://muxus.app/guide/editor/),
  [copy files between hosts](https://muxus.app/guide/files/#two-sides) or
  [review Git changes](https://muxus.app/guide/source-control/) before committing.
- **Manage network devices.** Open [serial or Telnet consoles](https://muxus.app/guide/telnet-serial/),
  [run a command on several switches](https://muxus.app/guide/commands/#multi-execution)
  or [watch gNMI telemetry and edit NETCONF configuration](https://muxus.app/guide/netconf-gnmi/) beside a router's CLI.
- **Explore a lab.** Connect to one host over SSH to [open Containerlab nodes](https://muxus.app/guide/environments/#containers-and-labs),
  Docker containers, Kubernetes pods and virtual machines.
  Reach a [web dashboard](https://muxus.app/guide/web-pages/) or an
  [RDP or VNC desktop](https://muxus.app/guide/remote-desktop/) through an SSH gateway.
- **Pick up where you left off.** [Reopen your tabs and splits](https://muxus.app/guide/workspaces/).
  Use [Rex](https://muxus.app/guide/rex/) or [tmux](https://muxus.app/guide/tmux/) to keep
  a remote shell running between connections.

## Install

**macOS and Linux**

```bash
curl -fsSL https://muxus.app/install.sh | sh
```

**Windows PowerShell**

```powershell
irm https://muxus.app/install.ps1 | iex
```

See [Install Muxus](https://muxus.app/install/) for WinGet, the Microsoft Store and installers to download.

## Documentation

- [User guide](https://muxus.app/guide/) for SSH, workspaces, port forwarding, X11, gNOI and gNSI
- Import sessions from [MobaXterm](https://muxus.app/migrate/mobaxterm/) or [SecureCRT](https://muxus.app/migrate/securecrt/), or use [`~/.ssh/config`](https://muxus.app/reference/ssh-config/) directly
- [Reference](https://muxus.app/reference/) for shortcuts and command-line flags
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
