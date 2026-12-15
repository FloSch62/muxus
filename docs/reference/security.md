---
icon: lucide/shield-check
---

# Security model

Muxus is a single-user tool. Its server runs on your computer and connects to the
hosts and services you choose.

## The boundary

- The server binds **`127.0.0.1` only**. No configuration makes it listen elsewhere.
- **Every `/api` request requires the per-run bearer token**, a random value minted at
  startup and compared in constant time. The check follows the route a request reaches,
  however its path is spelled or percent-encoded. The one exception is a native file-drag
  download, which uses a short-lived, path-bound ticket issued inside an
  already-authenticated SFTP listing.
- **Requests must be addressed to `127.0.0.1` or `localhost`.** Any other `Host` is refused,
  so a web page on a name that resolves to `127.0.0.1` cannot use the server.
- **WebSocket upgrades check both the token and the `Origin`** header. Only pages served
  from `127.0.0.1`/`localhost`, or non-browser clients with no `Origin`, may open a
  terminal socket. With the `Host` check, this is the DNS-rebinding defence. The one
  socket without the token is the RDP stream, which the built-in RDP client opens itself;
  it is still Origin-checked and must present a single-use ticket before it can reach
  anything (see [Remote desktops](#remote-desktops)).
- Responses carry a strict **Content-Security-Policy** (`default-src 'self'`,
  `frame-ancestors 'none'`, no `object-src`, no `form-action`), plus `X-Frame-Options`,
  `nosniff`, `no-referrer` and a `Permissions-Policy` that leaves only same-origin
  clipboard access.

## Bootstrap credentials never travel in a URL

| Client | How it gets the token |
| --- | --- |
| Browser | In the URL **fragment**, which browsers never send to servers; the client removes it from the address bar immediately |
| Desktop app | An isolated **preload bridge**, so the renderer never sees a URL containing it |
| Terminal sockets | A **WebSocket subprotocol**, not a query parameter |

`?token=…` is not accepted for terminal sockets, because query strings are recorded in logs
and history.

## What is stored, and what is refused

The local SQLite database holds folders, colours, display names, sidebar order, workspaces,
saved tunnels, Muxus-only hosts (including web pages), per-host highlighting and logging
policy, connection timestamps, the fingerprints of trusted RDP certificates and VNC server
keys, and encrypted
passwords and secrets when the user opts in. It is created
`0600` in a `0700` directory.

**Credential material is rejected from ordinary profile, tunnel and workspace data.**
Objects whose field names include `password`, `passphrase`, `secret`, `token` or
`privateKey` are refused at those persistence boundaries. The dedicated password-vault
tables are the only place credential ciphertext can be written.

OpenSSH-backed connection settings remain in [`~/.ssh/config`](ssh-config.md). When a user
explicitly chooses **Muxus only**, the SSH profile is stored in the database instead. A
saved `ProxyCommand` is executable configuration: restoring a backup does not execute it,
but opening that connection later does, so portable backups must be treated as trusted
configuration rather than passive data.

## Password vault

Password saving is off until a vault is created. On a normal SSH password prompt, or a
single hidden keyboard-interactive field explicitly labelled as a password, **Remember
this password** saves the password only after the server accepts it. Private-key
passphrases, 2FA codes and all other keyboard-interactive answers are never remembered.

New vaults default to **Never**, using the platform credential store. The vault works as
follows:

- a random 256-bit vault key encrypts each password with AES-256-GCM and a fresh nonce;
- the master password is processed with scrypt (`N=131072`, `r=8`, `p=1`, and a random
  128-bit salt) to wrap the vault key in the database;
- **Never** stores the raw vault key in Windows Credential Manager, macOS Keychain, or
  Linux Secret Service/kernel keyring;
- **When Muxus starts** keeps the unwrapped key only in process memory after one prompt;
- **Whenever a saved credential is needed** unwraps the key for one operation and then
  clears it;
- revealing or editing a saved value and changing the master password always require the
  master password;
- changing the master password re-wraps the random vault key without decrypting and
  rewriting every saved password;
- the master password itself is never stored. It cannot be recovered; resetting the vault
  deliberately requires no master password and deletes every saved password.

There is no application-owned key file. A copied database does not contain a directly
usable vault key and can be unlocked only with the master password. On Linux, **Never**
requires an available OS keyring implementation; desktop environments commonly provide
one through GNOME Keyring, KWallet or another Secret Service-compatible daemon. Muxus does
not fall back to a plaintext or application-owned key file.

!!! warning "Never-prompt use changes the threat model"

    Software running as the same logged-in user may be able to ask the OS credential store
    for the vault key. The master password protects the normal **view and edit** interface;
    it is not a defence against malware controlling the user session or Muxus itself.
    Choose a prompt policy that matches the local-account threat model.

Vault keys are cleared from process memory at shutdown and after each operation under the
per-credential policy. JavaScript strings cannot be reliably erased, so a password may
remain in garbage-collected memory for an unspecified short period after use. Malware
controlling the logged-in session or Muxus can capture credentials while they are used.

Deleting a credential enables SQLite secure deletion, checkpoints and truncates the WAL.
Deleting the whole vault also compacts the active database and attempts to remove its OS
credential-store entry. Reset still completes if the credential store is
unavailable, because the orphaned random key has no ciphertext or vault metadata to open.
An existing backup paired with an entry that could not be removed may still be usable;
backups, filesystem snapshots, storage-device remapping and forensic copies are outside
the deletion guarantee.

The portable Muxus backup format deliberately excludes the vault and all password
ciphertext.

### Named secrets

The vault also holds named secrets that belong to no login, such as an `enable` password.
They are encrypted like saved passwords; the name and optional user name are plain
metadata. Saving or editing one, like revealing it, takes the master password.

A command button or **Send secret…** stores and sends only the secret's ID. The backend
decrypts the value under the vault's prompt policy and writes it straight to each target
session's transport, the same bytes a keypress would send, but past the session recorder:
it is never returned to the window and never reaches session history, log files or the
diagnostic log, even with input capture on. Only output the remote side echoes back is
recorded. Saved commands, preferences and backups contain the ID alone, so a command
button restored on another machine shows its secret as missing.

[Login sequences](../guide/adding-hosts.md#login-sequence) work the same way: a secret step
stores the ID, the backend types the value into the session it runs in, and a sequence in a
backup or on another machine refers to a secret that is not there and stops at that step.
Patterns are matched in the backend against a bounded window of output, and a regular
expression is abandoned after a short time limit, so a pathological pattern cannot stall
other sessions.

### External password managers

A host or folder linked to a [password-manager entry](../guide/connecting.md#passwords-from-a-password-manager)
stores a reference: which connected manager, the entry's ID, and its title and user name
for display. The password is never written to the database, the ssh config or a backup. A
backup holds the reference and how the manager is reached, such as the path of a KeePass
database, so the link works again after a restore.

- The entry picker receives titles, user names, addresses and groups. No API route returns
  a password; the backend reads it at the moment a login asks and hands it to that login.
- Muxus only reads. It never creates, changes or deletes anything in a password manager.
- A KeePass database is decrypted in the backend with the password you type. The open
  database and that password stay in memory until it is locked or Muxus quits, and are
  never stored. The file is re-read when KeePass saves it.
- For Bitwarden, the master password is passed to `bw unlock` in the environment, and the
  session key it returns is kept in memory and passed to later runs the same way, so
  neither appears in a process list. **Lock** runs `bw lock`.
- The command-line programs are started directly, without a shell and without a terminal,
  and are killed if they do not answer: 2 minutes where an approval prompt may be open,
  otherwise 1 minute. Entries are always addressed by ID, never by a name the program
  would search for.
- Listing Bitwarden and Dashlane entries makes their programs print decrypted items to
  Muxus; the passwords in that output are dropped as it is parsed.

## Host keys

Verification uses `~/.ssh/known_hosts` and the read-only `/etc/ssh/ssh_known_hosts`, hashed
entries included, applying the same rules as OpenSSH:

- an unknown host prompts with its fingerprint, and accepting **appends** to
  `known_hosts`;
- a changed key produces a warning, and accepting performs the `ssh-keygen -R`-style
  replacement;
- a key with a matching `@revoked` entry is refused, wherever that entry stands in
  either file.

Only a plain host name or address is ever written. A name with a comma, a space, a
wildcard or a line break, which `known_hosts` would read as further host patterns, is not
recorded, and the connection is refused.

A fingerprint in an `ssh://` link is an additional check: a key that does not match it is
refused whatever `known_hosts` says, and a matching key still goes through `known_hosts`
and the trust prompt. See [Fingerprints in ssh:// links](../guide/connecting.md#fingerprints-in-ssh-links).

Config edits are atomic and leave a `.muxus.bak` of the previous contents.

## Session logging

Off unless enabled. When enabled:

- **remote output** is recorded;
- **input is not recorded**, unless input capture is explicitly enabled for that session;
- logging can be paused and resumed mid-session.

!!! warning "Echoed commands are still remote output"

    Typed text returns from the remote as output, so it is recorded even with input capture
    off. **Pause logging before displaying secrets.**

Retention is bounded by a quota with a free-space reserve, and exhausted storage suspends
logging rather than filling the disk. See
[session history](../guide/session-history.md).

## Terminal clipboard access

Terminal programs may replace the system clipboard through OSC 52 when **Allow terminal
clipboard writes** is enabled in [Settings → Input & clipboard](../guide/settings.md#input-clipboard).
It is enabled by default for tmux, Zellij and editor compatibility. OSC 52 clipboard reads
are always blocked: a local or remote terminal program receives an empty value instead of
the clipboard contents.

## X11 forwarding

The SSH server only ever receives a random X11 cookie; Muxus replaces it with the local
X server's real credentials for connections that present it, and drops the rest. On
Windows, each SSH connection's windows go to its own X display, which Muxus starts with a
fresh cookie and stops with the connection, so programs from one host cannot capture or
drive another host's windows. No display is bridged to the Windows clipboard unless
**Share the clipboard with X11 apps** is turned on, since any forwarding server could
then read and replace the clipboard. With that isolation, forwarding is on by default
there. On macOS and Linux, forwarding reaches your desktop's display and is trusted (like
`ssh -Y`), so it is off unless a host enables it, which a shared sessions list cannot do;
on macOS the whole feature also stays switched off until enabled in Settings. See
[Graphical apps (X11)](../guide/x11.md).

## Telnet and serial

Telnet provides **no encryption and no server authentication**. All traffic, including what
is typed at a login prompt, crosses the network in the clear. Use it only on a trusted
network. Serial is a local device, and access is governed by operating system permissions,
which on Linux means group membership.

## Remote desktops

- **Where TLS ends.** A browser cannot open raw TCP or run TLS against an RDP server, so
  the local backend performs the RDP negotiation and TLS handshake on the client's behalf
  (IronRDP's *RDCleanPath* scheme) and relays the session over loopback. The client still
  runs Network Level Authentication itself, bound to the server certificate's public key.
- **Windows' own certificate.** The self-signed certificate Windows creates for Remote
  Desktop may encrypt but not sign. The desktop app's TLS library holds it to that and
  refuses TLS 1.3 and ECDHE handshakes with it, so Muxus dials such a server again with
  TLS 1.2 and RSA key exchange, the one handshake the certificate allows. That handshake
  has no forward secrecy; a certificate from your own CA that allows digital signatures
  avoids it.
- **Certificates** are verified against the system's trusted authorities and the host
  name. Anything else is shown with its SHA-256 fingerprint and, once trusted, pinned per
  host, port and SSH gateway; a different certificate later produces a warning, like a
  changed SSH host key.
- **VNC server keys.** A server using RSA-AES (RealVNC, TigerVNC) identifies itself with an
  RSA key. noVNC holds the handshake until the key is trusted, so no password is sent
  before that: a new key is shown with its signature and SHA-256 fingerprint and pinned
  like a certificate, and a changed key produces the same warning.
- **Credentials** come from the prompt or the password vault and are handed to the
  renderer over the authenticated control socket, because NLA runs in the client. They are
  never written to disk unless **Remember this password** is chosen, and then only after
  the login succeeds. A saved password belongs to the protocol, user, host, port, SSH
  gateway and (for RDP) domain, so the same address behind another gateway, or the same
  user in another domain, never receives it.
- **Stream sockets** are authorized with a random, single-use ticket that expires after a
  minute and is bound to the tab that requested it. The backend connects only to the host
  and port stored for that tab, never to a destination the client names.
- **VNC** usually has no encryption. Outside a trusted network, use an
  [SSH gateway](../guide/remote-desktop.md#through-an-ssh-gateway).
- **Clipboard sharing** is on by default, as in other RDP clients, and can be turned off
  per host. While a desktop tab has focus, its server can read text you copied. A saved
  host always connects with its current settings, including this one, even from a tab
  opened before the host was edited.

## NETCONF and gNMI

- **NETCONF** runs inside SSH and inherits its protections: host keys are checked, and
  passwords come from the prompt or the vault.
- **gNMI TLS ends in the backend**, which verifies the certificate against the system's
  authorities (or the CA set for the host) and the host name. Anything else is shown with
  its SHA-256 fingerprint and, once trusted, pinned per host, port and SSH gateway, with a
  warning when it changes. **TLS, don't verify** and **plain text** turn this off and say
  so in the host editor and the session header.
- **gNMI credentials** travel as gRPC metadata with every call, as the protocol requires,
  so they are only as private as the transport: without TLS or an SSH gateway they cross
  the network readable. A saved password belongs to the user, host, port and gateway.
- **Changes are explicit.** gNMI Sets are shown as a diff and sent only after **Apply**;
  NETCONF changes to running, commits and discards ask first.
- **gNOI and gNSI calls are limited** to the RPCs the tools use; the backend refuses any
  other gRPC method. Rebooting asks you to type the host's name; restarting a process,
  clearing a BGP neighbor and deleting a file ask first.
- **gNSI rotations stay provisional** until you finalize them: closing the tab or losing
  the connection rolls the policy, certificate or keys back on the device. A private key
  chosen for a certificate rotation stays in the tab's memory to be sent and is never
  written to disk.
- **Saved requests** are stored in the local database and refused if they contain a field
  named like a password, passphrase, secret or token.

## Security keys

A security key `IdentityFile` is signed through a private `ssh-agent` that Muxus starts
for that one login, with its socket in a fresh `0700` directory. It never touches the
agent in `SSH_AUTH_SOCK`. The agent stops when the login completes or fails, and it exits
on its own if Muxus does. The key file's passphrase and the security key's PIN are relayed
from OpenSSH's askpass request to the Muxus prompt and are never stored.

## The desktop shell

The Electron build embeds the server in-process. The main interface loads from that
local server, uses context isolation with a narrow preload bridge and blocks
unexpected navigation.

Packaged builds ignore `NODE_OPTIONS` and the `--inspect` switches, and load the app's code
only from its archive, whose integrity macOS and Windows builds check at startup.

Muxus becomes the handler for `ssh://` and `telnet://` links only when asked in Settings.
A link is parsed into a host, user and port that are validated like `--connect` targets,
so it cannot add options or reach a shell, and it never carries a password.

For [in-app updates](../install/index.md#updating-muxus) from GitHub Releases, Muxus
checks the download against the release's SHA-512 checksum. macOS also verifies
the app's Developer ID signature. Windows handles Microsoft Store updates.

### Web pages

The desktop app loads [web pages](../guide/web-pages.md) in sandboxed views.
These views have no access to Node.js or the Muxus preload bridge. Navigation
is limited to HTTP and HTTPS. Muxus denies requests for camera, microphone,
location and notification permissions.

Each saved page has its own persistent cookie store. Its tabs and pop-ups share
that store and the same connection route. If you accept an untrusted certificate,
the exception applies to that host and certificate for the current page session.
Closing the last tab ends the session after a short delay and stops its SSH proxy.

Opening a page [in an external browser](../guide/web-pages.md#opening-a-page-in-your-browser)
through a gateway uses a separate browser profile and proxy. The browser keeps
its own cookies for the page.

## What Muxus does not do

- Muxus does not collect telemetry. See the [privacy policy](../privacy.md#network-connections)
  for update checks and optional downloads for Nokia config checking.
- Session traffic goes directly to your hosts or through the gateways you configure.
  Muxus operates no relay service.
- Muxus saves connection passwords in the [vault](#password-vault) only when you
  choose **Remember this password**. A master password protects viewing and editing,
  and the configured prompt policy controls routine SSH use.
- The local application server does not accept connections from other machines.

## Reporting a problem

Report security issues privately through the
[repository's security advisories](https://github.com/FloSch62/muxus/security/advisories).
