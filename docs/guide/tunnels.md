---
description: "SSH tunnels and port forwarding in Muxus: saved persistent tunnels plus local, remote and dynamic forwards on each live connection."
icon: lucide/arrow-left-right
---

# Tunnels & port forwarding

The forwarding panel is the :material-swap-horizontal: icon in the sidebar rail, badged with
the number of active forwards. It has two sections: **persistent tunnels** that have been
saved, and the forwards running on each **live connection**.

<figure markdown="span">
  ![The forwarding panel](../assets/screenshots/tunnels.png#only-light){ .shadow }
  ![The forwarding panel](../assets/screenshots/tunnels-dark.png#only-dark){ .shadow }
  <figcaption>Saved tunnels in the upper section, per-connection forwards in the lower one.</figcaption>
</figure>

## Persistent tunnels

A saved tunnel consists of a name, a target host and a rule. Starting it with
:material-play: runs it without a terminal. Muxus reuses a live connection to that host if
one exists, or dials a shell-less transport with the full interactive authentication flow:
host-key check, key passphrase and 2FA prompt.

| Type | Flag | What it does |
| --- | --- | --- |
| Local | `-L` | A port on the local machine reaches a host and port on the far side |
| Remote | `-R` | A port on the remote reaches a local target |
| Dynamic | `-D` | A local SOCKS5 proxy through the remote |

Tunnels hold their own transport lease, so closing every terminal to that host does not
stop the tunnel.

### Starting with Muxus and reconnecting

Two switches, in the tunnel editor or the tunnel's :material-dots-vertical: menu, run a
tunnel without anyone pressing :material-play:. Both are off for new tunnels.

- **Start when Muxus starts** brings the tunnel up as Muxus opens, without a terminal.
  Such tunnels show :material-power: next to their name.
- **Reconnect automatically** brings the tunnel back after its SSH connection drops. Such
  tunnels show :material-autorenew: next to their name.

When the connection is lost, the forwarded port closes and the tunnel's dot turns amber
while Muxus connects again: after 2 seconds, then 5, 15 and 30, and once a minute after
that, until the host answers or the tunnel is stopped. Once the connection is back, the
rule starts on it with the same port. A drop after at least 30 seconds of uptime starts
again from the shortest wait. A tunnel with both switches on also keeps trying when the
host cannot be reached at startup, for example before the VPN is up. With only **Start
when Muxus starts** on, a failed start turns the dot red and shows the reason.

These automatic starts never show a prompt. Keys, the SSH agent and passwords kept in the
[password vault](settings.md#passwords) sign in as usual. If the login needs anything else,
such as a key passphrase, a 2FA code, an unsaved password or a new or changed host key, the
tunnel stops trying and shows **Sign-in needed**. :material-play: then starts it with the
usual prompts, and :material-close: dismisses the message.

## Forwards on a live connection

The lower section lists each connected host and the forwards running on it:

- **`config`-badged** forwards come from the host's `LocalForward`, `RemoteForward` or
  `DynamicForward` lines. They start and stop with the session. Stopping one manually
  affects only the current session; the configuration rule is unchanged.
- **Ad-hoc** forwards are those started from the panel with **+**, from a host's
  [listening ports](environments.md#listening-ports), or by opening a
  [link to the host](#links-a-server-prints) in its terminal. Two actions make them
  durable:
    - :material-content-save: **Save as tunnel** moves it into the persistent list, so it
      can be started later without a terminal;
    - :material-bookmark-plus: **Save to ssh config** writes it into that host's `Host`
      block, so every future connection starts it, including from `ssh` on the command
      line.

## Links a server prints

A server started in a terminal prints where it listens as the host sees it:
`http://localhost:3000`, `http://0.0.0.0:8001`. On a far host that address leads nowhere
on this computer. When you open such a link in the terminal, with ++alt++ and a click
unless you [chose another gesture](settings.md#input-clipboard), Muxus forwards that port of the
host over the tab's SSH connection first and opens the link where the forward answers.

- The forward takes the same port number here where that is free, so the address in the
  browser is the one the server printed. Otherwise it takes a free one and the link is
  opened on that.
- A link counts as one to the host when it names `localhost` or a name beneath it,
  `127.0.0.1`, `[::1]`, or `0.0.0.0` and `[::]`, which a server prints that listens on
  every address. Every other link opens as it is.
- This applies to a terminal that is a shell on the host: an SSH tab, and a
  [Rex session](rex.md) on an SSH host. In a container, a pod or a guest, `localhost` is
  not the host, and the link opens as it is, as it does in a terminal on this computer.
- The forward is listed above with the others, is reused the next time, and stops with
  the connection.
- When the port cannot be forwarded, as on a host with
  [**Use system OpenSSH**](../reference/ssh-config.md#system-openssh), Muxus says so and
  opens the link as it is.

## Adding a forward

Use **+ Tunnel** in the panel header, or **+** on a live connection. Both require a bind
port, a target host and a target port, and the
[host editor's](adding-hosts.md#port-forwarding) diagram shows the resulting direction.

!!! tip "Choosing between the two"

    - A forward needed while working on that host belongs on the host, so it starts with
      the session.
    - A forward needed independently of a terminal session, such as one used by a database
      GUI or a browser, belongs in the persistent tunnel list.

## Reaching a tunnel

Bindings are on `127.0.0.1`. A local forward on port 3000 is reachable at
`http://127.0.0.1:3000`. A dynamic forward on 1080 is a SOCKS5 proxy at `127.0.0.1:1080`,
usable from a browser's proxy settings or `curl --socks5-hostname`.

Tunnels are also reachable from the [quick launcher](quick-launcher.md): press ++ctrl+k++,
type the name, and the tunnel starts or stops in place.
