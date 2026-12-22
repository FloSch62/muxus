---
icon: lucide/route
---

# Connecting

Click a [saved host](hosts.md) or type `user@host:port` in the sidebar and
press ++enter++. If the connection fails, press ++d++ in the terminal for
[diagnostics](#diagnosing-a-failed-connection).

## Resolution

For an OpenSSH host, Muxus reads matching `Host` patterns and included files
in order. The first value for each option wins, except that identity files,
certificate files and forwards accumulate.

- Each jump host has its own user, keys and options.
- Muxus skips `Match` blocks. See [supported options](../reference/ssh-config.md).
- [Muxus-only profiles](adding-hosts.md) use their saved fields and folder defaults.
  Named jump hosts can still use OpenSSH.

## Host keys

Before authentication, the server's key is checked against `~/.ssh/known_hosts` and the
read-only `/etc/ssh/ssh_known_hosts`, hashed entries included.

<figure markdown="span">
  ![The host-key verification dialog](../assets/screenshots/host-key.png#only-light){ .shadow }
  ![The host-key verification dialog](../assets/screenshots/host-key-dark.png#only-dark){ .shadow }
  <figcaption>Trust on first use, with the fingerprint shown for comparison.</figcaption>
</figure>

- **Unknown host**: the fingerprint is shown for confirmation. Accepting appends the key to
  `~/.ssh/known_hosts`, so `ssh` on the command line trusts it as well.
- **Changed key**: a warning is shown. Accepting performs the `ssh-keygen -R`-style
  replacement of the old entry.

!!! danger "A changed key is not routine"

    If the host was not just rebuilt, determine why the key changed before accepting.

### Fingerprints in ssh:// links

An [`ssh://` link](hosts.md#opening-ssh-and-telnet-links) can name the host key it expects:
`ssh://admin;fingerprint=SHA256:nThbg6kXUpJWGl7E1IGOCspRomTxdCARLviKw6E5SY8@10.0.0.1`. The
value is what `ssh-keygen -l` prints. MD5 fingerprints (`MD5:c1:b1:…`) and the URI draft's
`ssh-rsa-c1-b1-…` form also work; the latter names a key type, and Muxus asks the server for
a key of that type.

The fingerprint only ever makes the check stricter:

- If the server's key does not match, the connection is refused before `known_hosts` is
  consulted, even for a host already trusted there or set to `StrictHostKeyChecking no`.
- If it matches, `known_hosts` applies as usual. A known key connects; for a new host the
  terminal notes that the key matches the link, and the trust prompt still appears, since
  a link can come from anywhere. A link never adds or replaces a `known_hosts` entry by
  itself.
- A tab opened from such a link never shares a connection whose key it has not checked.

## Authentication order

Within one connection Muxus follows the OpenSSH order and stops at the first method that
succeeds:

1. **Agent**: every identity in the host's `IdentityAgent`, falling back to
   `SSH_AUTH_SOCK` when no override is configured.
2. **Certificates**: a `CertificateFile` together with its matching `IdentityFile`.
3. **Keys**: the `IdentityFile`s in the block, or the default `~/.ssh/id_*` set.
   Passphrase-protected keys issue a prompt. `IdentitiesOnly yes` is honoured.
4. **Keyboard-interactive**: 2FA codes, challenge/response.
5. **Password**, with retries.

A server that needs more than one method gets each in turn, in whatever order it asks. A
host that takes the password first and only then offers a keyboard-interactive passcode
(a common Duo setup) logs in the same way as one that asks for the code first.

Agent approval time does not consume `ConnectTimeout`. If an agent accepts a request but
never answers, Muxus shows what it is waiting for and moves to the next authentication
method after a bounded wait. Choosing the host editor's **Specific key file** mode, or
changing its key files, writes `IdentitiesOnly yes`, which skips the login agent entirely.

<figure markdown="span">
  ![A keyboard-interactive prompt](../assets/screenshots/auth-prompt.png#only-light){ .shadow }
  ![A keyboard-interactive prompt](../assets/screenshots/auth-prompt-dark.png#only-dark){ .shadow }
  <figcaption>Each prompt names the host that asks. A jump host's prompt also names where you are going: “bastion, jump host for db-01”.</figcaption>
</figure>

### Remember a password

Select **Remember this password** at login. Muxus saves it after a successful
login. A keyboard-interactive prompt offers the same option if it has a single
hidden password field explicitly labelled as a password.

- The first save creates a vault. Choose a master password of at least eight characters.
- [Settings → Passwords](settings.md#passwords) controls when the vault unlocks and
  whether **Remember this password** starts checked.
- Private-key passphrases, 2FA codes and other challenge responses stay temporary.

If the OS credential store loses its entry, Muxus asks for the master password
and tries to restore access. See the [password vault](../reference/security.md#password-vault).

## Passwords from a password manager

A host can take its password from an entry in a password manager instead of the Muxus
vault. Muxus stores only which entry to use. The password is read from the manager each
time a login needs it, so changing it there is enough.

1. In **Settings → Passwords**, under **Password managers**, choose **Connect** and pick
   the manager. The same dialog opens from the entry picker when none is connected yet.
2. Edit the host, choose **An entry of a password manager…** under **Sign in with** and then
   **Choose from a password manager…**. Search by title, user name, address or group and
   pick the entry. To try keys first, choose the entry under **Authentication** instead.
   RDP and VNC hosts have the same field under **Logon**, and a folder has it under
   [**Shared SSH credentials**](hosts.md#shared-credentials).
3. Connect. When the server asks for a password, Muxus answers with the entry's.

| Manager | How Muxus reads it | Before first use |
| --- | --- | --- |
| **KeePass, KeePassXC** and other `.kdbx` apps | Opens the database file itself; no app has to be running | Choose the `.kdbx` file, and its key file if it has one |
| **1Password** | `op`, the 1Password CLI | Turn on **Integrate with 1Password CLI** in the 1Password app |
| **Bitwarden**, Vaultwarden | `bw`, the Bitwarden CLI | Run `bw login` once in a terminal |
| **Proton Pass** | `pass-cli` | Run `pass-cli login` once |
| **LastPass** | `lpass` | Run `lpass login <email>` once |
| **Dashlane** | `dcli` | Run `dcli sync` once |
| **pass, gopass** | Lists the password store and decrypts with `gpg` | A working GnuPG key and pinentry |

Unlock KeePass or Bitwarden in Muxus. They stay unlocked until you choose
**Lock** or quit. Other managers handle their own unlock prompts.

- The host supplies the username. A linked password takes priority over vault
  and folder passwords. If the entry is unavailable, Muxus explains why and
  prompts you.
- [System OpenSSH](adding-hosts.md#advanced) handles its own prompts.
  KeePass hardware challenge-response databases are unsupported.
- A [backup](settings.md#backup-import) keeps manager and entry references.
  See [external password managers](../reference/security.md#external-password-managers).

## Security keys

FIDO2 keys on a YubiKey, SoloKey or similar authenticator (`ssh-keygen -t ed25519-sk` or
`-t ecdsa-sk`) log in to the target and to every jump host:

- **From the agent**: `sk-ssh-ed25519@openssh.com` and `sk-ecdsa-sha2-nistp256@openssh.com`
  identities, and certificates for them, are offered like any other agent key. The agent
  talks to the authenticator, and for a key created with `-O verify-required` it asks for
  the PIN through its own askpass dialog.
- **As an `IdentityFile`**: once the server accepts the key, Muxus loads it into a private
  `ssh-agent` with `ssh-add`, signs through it, and stops it when the login is done. The key
  file's passphrase and, for `-O verify-required` keys, the PIN are asked for in the usual
  prompt. This needs the OpenSSH client with FIDO support. The `ssh` that ships with macOS
  has none built in: install OpenSSH from Homebrew, or set `SecurityKeyProvider` (or
  `$SSH_SK_PROVIDER`) to a FIDO middleware library, as for `ssh`. Without it, and on
  Windows, the terminal explains how to load the key into the agent with `ssh-add` instead.

While a signature waits, the terminal shows **Touch your security key to log in to
*host*** with the key's fingerprint. As with agent approvals, the wait does not count
against `ConnectTimeout`. When the key is not touched in time, the PIN is wrong or the key
is not plugged in, the terminal names the key and the hop before trying the next
authentication method.

## Jump chains and ProxyCommand

`ProxyJump` chains, including nested and comma-separated ones, are dialled **hop by hop**,
each with its own resolution, host-key check and authentication. Cycles are detected and
rejected.

`ProxyCommand` is supported as a transport. Muxus runs the command and speaks SSH over its
stdin/stdout, which supports tools such as `cloudflared access ssh` and corporate
`ProxyCommand` wrappers. Names from your own `ssh_config` and your own saved hosts reach
the command through `%h`, `%n` and `%r` as written. Other names, such as those of a shared
sessions list or one typed to connect, are checked the way OpenSSH checks names on its
command line: they must not start with `-` or contain characters a shell acts on, such as
quotes, `;`, `|` or parentheses. A host name must not contain spaces, `$` or `\` either; a
user name may, as in `DOMAIN\user`. A name that does not pass is refused, and so is the
connection.

Forwards declared on the block (`LocalForward`, `RemoteForward`, `DynamicForward`) start
with the session, and `ForwardAgent` applies when an agent is present.

## One connection per host

A second shell, SFTP browser, editor or tunnel can share a live SSH connection.
This usually means one login, even when a workspace opens several tabs together.

- Closing one tab leaves the others connected. A [saved tunnel](tunnels.md)
  can stay open after the last terminal closes.
- A connection with unanswered keepalives is skipped. If the server refuses
  another channel, Muxus opens a separate connection for that pane.

??? info "When connections can be shared"

    Muxus compares the user, host, port and agent forwarding policy at every
    hop, plus the expanded `ProxyCommand`. Matching sessions use separate
    channels on one connection.

    Several destinations can share a jump host. Its connection closes a few
    seconds after the last session through it ends.

## Connection summary

Turn on **Show a summary when an SSH session connects** in
[Settings → SSH](settings.md#ssh). Each new session starts with the negotiated
connection details.

```text
➤ SSH session to admin@100.124.182.28
  • Route            : via bastion
  • Server           : OpenSSH_9.6p1
  • Authentication   : public key (SSH agent)
  • Encryption       : chacha20-poly1305@openssh.com  (curve25519-sha256)
  • Compression      : ✘  (disabled)
  • SFTP browser     : ✔
  • X11 forwarding   : ✘  (refused by the server)
  • Agent forwarding : ✔
```

Check **Route** for a reused connection, **Authentication** for the key method,
and the forwarding lines for refused requests. Running port forwards from
the host's configuration appear last.

## Connection loss

Muxus sends an SSH keepalive after 30 idle seconds by default. Settings → SSH changes
that fallback interval, while an explicit `ServerAliveInterval` in the matching OpenSSH
configuration takes precedence:

| Tab icon | Meaning |
| --- | --- |
| :material-circle:{ style="color:#e7b341" } amber | Existing keepalives are unanswered |
| :material-circle:{ style="color:#f87171" } red | SSH declared the transport lost; the reason is printed in the terminal |

By default Muxus retries a few times, then waits for a key press.
Turn off **Automatically reconnect remote sessions** under **Settings → SSH**
to skip retries.

While a terminal connects or waits for its next retry, ++ctrl+c++ in it gives up, on
macOS too. In the last line of an ended session you can also click the words **reconnect**
and **diagnose the connection** instead of pressing a key.

| Tab menu | What happens |
| --- | --- |
| **Reconnect** | Retry the session |
| **Session actions → Reconnect + tmux** or **Reconnect + screen** | Start a new SSH connection and reattach |
| **Session actions → Force reconnect (new connection)** | Replace this connection, including jump hosts. New sessions use the replacement. |

**Force reconnect** ends a live shell. Use the [workspace dialog](workspaces.md#what-restore-does)
to reconnect several tabs together. Running saved tunnels keep their existing connections.

### Diagnosing a failed connection

When an SSH or Telnet session fails or drops, press ++d++ in its terminal instead of
reconnecting, or click **diagnose the connection**. Muxus checks the connection from this
computer and prints the result below the failure:

| Check | What it tells you |
| --- | --- |
| DNS | Whether the host name resolves, and to which addresses |
| Ping | Whether the host answers ICMP echo. Many hosts and firewalls drop ping, so no reply is only a hint |
| TCP | Whether each address accepts a connection on the port, refuses it, or does not answer |
| SSH | Whether the port greets with an SSH identification, and which server software sent it |
| Agent, Key files | Whether the SSH agent answers and holds keys, and whether configured `IdentityFile`s exist |

The last line suggests a likely cause. Checks stop at the first jump host.
Muxus avoids a direct connection when the route uses `ProxyCommand`.

Pressing ++d++ stops a pending automatic retry. Any other key reconnects.
