---
description: "RDP and VNC remote desktops in Muxus tabs, in the same host list and split panes as your SSH, Telnet and serial sessions."
icon: lucide/monitor
---

# Remote desktop (RDP & VNC)

Choose **Add host… → RDP** or **VNC**, enter the address and save it.
Click the host to open its desktop in a tab. You can
[split the window](tabs-and-panes.md) to keep a terminal beside it.

<figure markdown="span">
  ![A remote desktop in a tab](../assets/screenshots/remote-desktop.png#only-light){ .shadow }
  ![A remote desktop in a tab](../assets/screenshots/remote-desktop-dark.png#only-dark){ .shadow }
  <figcaption>A VNC desktop in a tab beside an SSH session, with its toolbar showing at the top edge.</figcaption>
</figure>

## Adding a host

Muxus includes [IronRDP](https://github.com/Devolutions/IronRDP) and
[noVNC](https://novnc.com). It saves desktop profiles in its local database.

<figure markdown="span">
  ![The RDP host editor](../assets/screenshots/rdp-editor.png#only-light){ .shadow }
  ![The RDP host editor](../assets/screenshots/rdp-editor-dark.png#only-dark){ .shadow }
  <figcaption>An RDP host reached through an SSH gateway.</figcaption>
</figure>

| Section | Setting |
| --- | --- |
| **General** | Name, host, port (3389 for RDP, 5900 for VNC when left empty), user name, folder and colour |
| **Logon** | User name, and a domain for RDP. `DOMAIN\user` and `user@domain` also work as typed |
| **Connection route** | An optional [SSH gateway](#through-an-ssh-gateway) |
| **Options** | Clipboard sharing; for VNC also remote resizing and view-only mode |

## Logging on

=== "RDP"

    Muxus asks for the password before it connects (and for the user name, when the host
    does not store one), the way the Windows client does. Both kinds of server security
    work:

    - **Network Level Authentication** (NLA, CredSSP), which Windows requires by default;
    - **TLS**, used by xrdp and older Windows setups. Muxus logs on with the credentials
      you entered, so the server's own logon screen is skipped.

    A rejected password is asked for again. The legacy *RDP security layer* without TLS is
    not supported.

=== "VNC"

    Muxus asks only when the server wants credentials. Supported sign-in methods:

    | Method | Typical servers |
    | --- | --- |
    | None | x11vnc, QEMU/libvirt consoles on a trusted network |
    | VNC password | TigerVNC, TightVNC, x11vnc, RealVNC |
    | VeNCrypt *Plain* (user name and password) | TigerVNC, wayvnc |
    | Apple Remote Desktop | macOS Screen Sharing |
    | MS-Logon II | UltraVNC |
    | RSA-AES | RealVNC, TigerVNC |

    VeNCrypt variants that wrap the session in TLS (`X509*`, `TLS*`) are not supported. Allow
    **VncAuth** on the server, or connect through an SSH gateway.

Tick **Remember this password** to keep the password in the encrypted
[password vault](../reference/security.md#password-vault); it is saved only once the
login succeeds. When a saved password stops working, Muxus asks again and offers to
replace it. If you typed the user name in the same prompt, it is added to the host so the
saved password is found next time.

## Certificates and server keys

RDP servers usually present a self-signed certificate, so Muxus treats it like an SSH host
key. The first connection shows the certificate with its SHA-256 fingerprint; trusting it
pins that certificate for the host, port and route. A later connection with a different
certificate gets a warning, because that can also mean the connection is being
intercepted. A certificate issued by an authority your system trusts, and naming the host
you connect to, is accepted without asking.

To compare fingerprints on a Windows server:

```powershell
Get-ChildItem Cert:\LocalMachine\"Remote Desktop" |
  ForEach-Object { [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($_.RawData)) -replace '-',':' }
```

VNC servers that sign in with RSA-AES identify themselves with an RSA key instead. Muxus
shows a new key with its **signature**, the short form TigerVNC's viewer shows as the
fingerprint, and pins it the same way; no password is sent until the key is trusted.

## Through an SSH gateway

**Connection route → SSH gateway** reaches the desktop through any SSH host in the list,
like `ssh -L`. The host and port you entered are resolved and connected **on the gateway's
side**, so they can be names or addresses only the gateway can reach, including
`localhost` for a VNC server that listens only on the loopback interface.

**Add fallback gateway** lists more SSH hosts to try, in order, when the first cannot be
reached or refuses the login. A cancelled password prompt or a rejected host key stops
there instead of moving on. gNMI and NETCONF hosts offer the same. A gateway that logs in
but cannot reach the target also ends the attempt, except on NETCONF, which moves on to
the next gateway.

The gateway connects the way an SSH tab would: its jump chain, keys, host-key checks and
password prompts all apply, and a connection that is already open is reused. VNC traffic,
which most servers leave unencrypted, then crosses the network inside SSH.

## In the tab

- **Size.** An RDP desktop is resized to fit its pane when the server supports it
  (Windows 8.1 / Server 2012 R2 and later, xrdp). Otherwise the picture is scaled. VNC
  scales by default; **Resize the remote desktop to fit** asks the server to change its
  resolution instead.
- **Keyboard.** Keys go to the remote computer as physical key positions, so the remote
  keyboard layout decides which character a key types. Set it to match your keyboard.
  Muxus shortcuts keep working; keys Muxus does not use reach the desktop.
- **Command on a Mac.** In an RDP session ++cmd+c++, ++cmd+x++, ++cmd+v++, ++cmd+a++,
  ++cmd+z++ and ++cmd+f++ reach the remote computer as ++ctrl++ with the same key, so
  copy, cut, paste, select all, undo and find work as they do on the Mac. With every other
  key ++cmd++ is the Windows key, and pressed by itself it opens the Start menu. To have it
  be the Windows key with those six too, turn off **Command shortcuts in RDP sessions**
  under [Settings → Keyboard](settings.md#keyboard).
- **Toolbar.** Touch the top edge of the pane anywhere with the pointer for
  **Ctrl+Alt+Del**, the **Windows key** (RDP), **Reconnect** and **Disconnect**.
  **Send Ctrl+Alt+Del** is in the tab's right-click menu as well.
- **Clipboard.** Text copied on one side can be pasted on the other. Muxus offers your
  clipboard to the server when the desktop gets focus. VNC servers without the extended
  clipboard (x11vnc, for example) only carry Latin-1 characters.
- **Reconnecting.** A dropped session redials like a terminal does when
  **Automatically reconnect remote sessions** is on. Workspaces reopen desktop tabs, and
  moving a tab to another window reconnects it there; Windows resumes the same logon
  session.

## Not supported yet

Audio, drive and printer redirection, file transfer, multiple monitors, RemoteApp,
Remote Desktop Gateway and smart-card logon are not available yet. NLA uses NTLM, so
domains that have disabled NTLM cannot log on.
