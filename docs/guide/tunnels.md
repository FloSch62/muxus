---
description: "SSH tunnels and port forwarding in Muxus: saved persistent tunnels plus local, remote and dynamic forwards on each live connection."
icon: lucide/arrow-left-right
---

# Tunnels & port forwarding

Click :material-swap-horizontal: **Port forwarding** in the sidebar.
The badge counts active forwards.

- Choose **+ Tunnel** for a connection you want to keep after closing your terminal.
- Click **+** beside a connected host for a forward that ends with the connection.
- To reach a [web page through an SSH gateway](web-pages.md#through-an-ssh-gateway-socks5),
  choose the gateway in the page's **Connection route**. Muxus manages the SOCKS5
  proxy for you.

<figure markdown="span">
  ![The forwarding panel](../assets/screenshots/tunnels.png#only-light){ .shadow }
  ![The forwarding panel](../assets/screenshots/tunnels-dark.png#only-dark){ .shadow }
  <figcaption>Saved tunnels in the upper section, per-connection forwards in the lower one.</figcaption>
</figure>

## Persistent tunnels

Choose an SSH host and enter the forwarding rule. The tunnel name is optional.
Click **Save** to keep it for later or **Save & start** to use it immediately.
Muxus reuses a live connection when possible.
Otherwise it asks you to sign in without opening a terminal.

| Type | Flag | What it does |
| --- | --- | --- |
| Local | `-L` | A port on the local machine reaches a host and port on the far side |
| Remote | `-R` | A port on the remote reaches a local target |
| Dynamic | `-D` | A local SOCKS5 proxy through the remote |

Closing terminal tabs leaves saved tunnels running.

### Starting with Muxus and reconnecting

Open the tunnel editor or the :material-dots-vertical: menu.
Both options start off.

| Option | What happens |
| --- | --- |
| **Start when Muxus starts** | Connect at launch. A failed start shows a red dot and a reason. |
| **Reconnect automatically** | Retry dropped connections. The dot stays amber while the forwarded port is closed. |
| Both | Also retry a failed startup, for example while you connect to a VPN |

**Sign-in needed** means Muxus needs your input, such as a host key check,
passphrase or 2FA code. Click :material-play: to continue. Automatic starts
can use saved passwords, keys and the SSH agent without prompting.

??? info "Retry timing"

    Retries wait 2, 5, 15 and 30 seconds, then one minute each until you stop
    the tunnel or the host responds. Reconnecting restores the same port.
    After 30 seconds of uptime the retry delay resets.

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

If a remote server prints `http://localhost:3000`, hold ++alt++ and click
the link in your terminal. Muxus forwards the remote port over SSH and opens
it in your browser. You can [change the click shortcut](settings.md#input-clipboard).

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

The tunnel editor, live connection dialog and [host editor](adding-hosts.md#port-forwarding)
show the same diagram. Follow the arrows from the app to its destination.

- **Local** listens on this computer. Enter the local port and the destination host
  and port as seen from the SSH server.
- **Remote** listens on the SSH server. Enter the server port and the destination
  host and port as seen from this computer.
- **SOCKS proxy** needs only a local port. Configure your app to use that SOCKS5
  proxy. The app chooses the destination for each connection.

!!! tip "Choosing between the two"

    - A forward needed while working on that host belongs on the host, so it starts with
      the session.
    - A forward needed independently of a terminal session, such as one used by a database
      GUI or a browser, belongs in the persistent tunnel list.

## Reaching a tunnel

Click the underlined address of a running local forward to open it in your browser. Its
right-click menu has **Open in browser** as well, and **Copy address** for other programs,
such as a database client. SOCKS and remote forwards only have **Copy address**.

Bindings are on `127.0.0.1`. A local forward on port 3000 is reachable at
`http://127.0.0.1:3000`. A dynamic forward on 1080 is a SOCKS5 proxy at `127.0.0.1:1080`,
usable from a browser's proxy settings or `curl --socks5-hostname`.

Tunnels are also reachable from the [quick launcher](quick-launcher.md): press ++ctrl+k++,
type the name, and the tunnel starts or stops in place.
