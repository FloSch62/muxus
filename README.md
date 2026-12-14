# Muxus

Muxus is a free, open-source SSH client for Windows, macOS and Linux.
Open a host from `~/.ssh/config`, split the terminal and edit files over SFTP
with one login.

[Try the browser demo](https://muxus.app/#demo) · [Install Muxus](https://muxus.app/install/) · [Quickstart](https://muxus.app/quickstart/)

![Two panes on the same SSH host in Muxus](docs/assets/screenshots/grouped-panes.png)

## Documentation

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
