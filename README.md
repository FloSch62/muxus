# Muxus

Muxus is a free, open-source SSH, Telnet and serial client with RDP and VNC remote desktops
and a NETCONF, gNMI, gNOI and gNSI workbench for network devices.
Split panes, saved workspaces, SFTP, a remote editor, saved tunnels, and images in the terminal.

**The docs are the main entry point:** [muxus.app](https://muxus.app/)

![The Muxus window](docs/assets/screenshots/overview.png)

## Start Here

- [Install Muxus](https://muxus.app/install/)
- [Quickstart](https://muxus.app/quickstart/)
- [User guide](https://muxus.app/guide/)
- [Reference](https://muxus.app/reference/)
- [Contributing and development](https://muxus.app/community/)
- [Desktop releases](https://github.com/FloSch62/muxus/releases)

## Run From Source

Requires Node.js >= 24.17, pnpm and Rust (for the SSH engine):

```bash
pnpm install
pnpm build
pnpm start
```

For development setup, architecture, the security model and how the screenshots are
generated, use the docs.

## Support

<a href="https://www.buymeacoffee.com/FloSch62">
  <img src="https://cdn.buymeacoffee.com/buttons/v2/default-blue.png" alt="Buy Me a Coffee" height="60">
</a>

## License

[Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) for attribution; releases up to 0.16.x were MIT-licensed.
