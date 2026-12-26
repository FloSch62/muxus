---
description: "Install Muxus on Windows, macOS or Linux with one command or a desktop installer, check for updates and find your local data."
icon: lucide/download
---

# Install Muxus

Run one command, or [download an installer](#download). The desktop app includes
everything it needs. To look around first, [try the browser demo](../index.md#demo).

## Install from the command line

=== ":material-microsoft-windows: Windows"

    In PowerShell:

    ```powershell
    irm https://muxus.app/install.ps1 | iex
    ```

    In the Command Prompt:

    ```bat
    powershell -c "irm https://muxus.app/install.ps1 | iex"
    ```

    Or install the [Microsoft Store](https://apps.microsoft.com/detail/9PCGP101LFPL)
    version with WinGet:

    ```powershell
    winget install 9PCGP101LFPL --source msstore
    ```

=== ":material-apple: macOS"

    ```bash
    curl -fsSL https://muxus.app/install.sh | sh
    ```

    This puts **Muxus** in your **Applications** folder.

=== ":material-linux: Linux"

    ```bash
    curl -fsSL https://muxus.app/install.sh | sh
    ```

    | Distribution | What you get |
    | --- | --- |
    | Debian, Ubuntu and derivatives | The `.deb`, installed with `apt-get` |
    | Fedora, RHEL and rebuilds, openSUSE | The `.rpm`, installed with `dnf` or `zypper` |
    | Others, and Fedora Atomic desktops | The AppImage as `~/.local/bin/muxus`, with a menu entry. It needs FUSE 2 |

    The packages ask for your `sudo` password. Muxus needs an x86-64 system with glibc 2.39
    or newer, as in Ubuntu 24.04, Debian 13 or RHEL 10.

The same command [updates Muxus](#updating-muxus) later.

??? info "What do the scripts do?"

    They download the latest release from GitHub, compare its checksum and run the
    installer for your system. On macOS they also check Apple's code signature. On Linux
    they check the signature of the checksums if `gpg` is installed.

    You can read them first: [install.sh](https://muxus.app/install.sh) ·
    [install.ps1](https://muxus.app/install.ps1)

## Download

Choose your platform and look for the matching file under **Assets** on the
[latest release](https://github.com/FloSch62/muxus/releases/latest).

=== ":material-microsoft-windows: Windows"

    1. Run `muxus-<version>-win-x64.exe`, or `muxus-<version>-win-arm64.exe` on Windows on ARM.
    2. Follow the installer, then open **Muxus** from the Start menu.

    You can also install Muxus from the **[Microsoft Store](https://apps.microsoft.com/detail/9PCGP101LFPL)**.
    The Store version is signed and updates through Windows. SmartScreen may show
    an unknown publisher warning for unsigned GitHub installers.

=== ":material-apple: macOS"

    1. Open `muxus-<version>-mac-universal.dmg`.
    2. Drag **Muxus** to **Applications**, then open it from there.

    The same signed and notarized release runs on Intel and Apple Silicon.
    If Gatekeeper blocks an older unsigned build, replace it with a signed release.

=== ":material-linux: Linux"

    Open a terminal in your download folder.

    === "AppImage"

        ```bash
        chmod +x muxus-*-linux-x86_64.AppImage
        ./muxus-*-linux-x86_64.AppImage
        ```

    === "Debian / Ubuntu (.deb)"

        ```bash
        sudo apt install ./muxus-*-linux-amd64.deb
        muxus
        ```

    === "Fedora / RHEL (.rpm)"

        ```bash
        sudo dnf install ./muxus-*-linux-x86_64.rpm
        muxus
        ```

        RHEL and its rebuilds need version 10 or newer.

    === "openSUSE (.rpm)"

        ```bash
        sudo zypper install --allow-unsigned-rpm ./muxus-*-linux-x86_64.rpm
        muxus
        ```

        The package itself is not signed. Verify the download as described below.

    ??? info "Verify the Linux download"

        Download `SHA256SUMS-linux.txt`, `SHA256SUMS-linux.txt.asc` and
        `muxus-linux-signing-key.asc` from the same release.

        ```bash
        gpg --show-keys --fingerprint muxus-linux-signing-key.asc
        ```

        Check that the fingerprint matches the [repository key](https://github.com/FloSch62/muxus/blob/main/.github/release-keys/linux-signing-key.asc)
        and reads `9961 EE0F 767C A411 D2F5 9489 E330 0BC6 4E4A DE67`.
        Then verify the signature and check the package.

        ```bash
        gpg --import muxus-linux-signing-key.asc
        gpg --verify SHA256SUMS-linux.txt.asc SHA256SUMS-linux.txt
        sha256sum --ignore-missing --check SHA256SUMS-linux.txt
        ```

        Look for a good signature and `OK` beside your package.

[Connect to your first host :octicons-arrow-right-24:](../quickstart.md)

Other options include [Nix and NixOS](nix.md) and [running from source](from-source.md)
in a local browser.

## Updating Muxus

Open **Settings → About → Check for updates**.

| Installation | How to update |
| --- | --- |
| Windows installer, macOS or Linux AppImage | Choose **Download update**, then **Restart to update** |
| Microsoft Store | Choose **Update now** to ask Windows to install the update |
| Linux `.deb` or `.rpm` | Run the [install command](#install-from-the-command-line) again, or install the new package by hand |

Windows installer, macOS and AppImage builds check at startup and every four
hours. Linux `.deb` and `.rpm` installs check once at startup. To check manually only, turn off
**Notify me when a new version is available** in [Settings → About](../guide/settings.md#about).

??? info "What happens during an update?"

    In-app updates wait for you to start the download and restart the app.
    If a remote file has unsaved changes, Muxus asks about them before it restarts.
    Quitting normally leaves the update pending. Muxus checks the SHA-512 checksum,
    and macOS also checks Apple's code signature. On Linux, the new AppImage replaces
    the old file.

    For versions before 0.8, install a newer version from the
    [releases page](https://github.com/FloSch62/muxus/releases) first.

## Uninstalling Muxus

=== ":material-microsoft-windows: Windows"

    Open **Settings → Apps → Installed apps** and uninstall **Muxus**.

=== ":material-apple: macOS"

    Quit Muxus and move it from **Applications** to the Trash.

=== ":material-linux: Linux"

    ```bash
    sudo apt remove muxus      # Debian and Ubuntu
    sudo dnf remove muxus      # Fedora and RHEL
    sudo zypper remove muxus   # openSUSE
    ```

    For the AppImage from the install command:

    ```bash
    rm ~/.local/bin/muxus ~/.local/share/applications/muxus.desktop
    rm ~/.local/share/icons/hicolor/256x256/apps/muxus.png
    ```

Your `~/.ssh` folder and [your data](#where-your-data-lives) stay in place.

## Platform notes

=== ":material-microsoft-windows: Windows"

    Muxus reads `%USERPROFILE%\.ssh\config` and uses the OpenSSH agent if it is running.
    Serial ports use names such as `COM3`.

=== ":material-apple: macOS"

    Muxus reads `SSH_AUTH_SOCK` from your login shell, even when you start the app
    from Finder. This includes agents such as 1Password and Secretive.
    Serial ports use names such as `/dev/tty.usbserial-A50285BI`.

=== ":material-linux: Linux"

    Serial ports usually appear as `/dev/ttyUSB*` or `/dev/ttyACM*`. If access fails,
    check the device's group, usually `dialout` or `uucp`. For `dialout`, run the
    following command and then log out and back in.

    ```bash
    sudo usermod -aG dialout "$USER"
    ```

## Your SSH setup

Muxus reads [OpenSSH configuration](../reference/ssh-config.md) directly.
You can also [save a host only in Muxus](../guide/adding-hosts.md).

| Source | Used for |
| --- | --- |
| `~/.ssh/config` and its `Include` files | Hosts, users, ports, keys, jump hosts and forwards |
| `~/.ssh/known_hosts` and `/etc/ssh/ssh_known_hosts` | Host keys |
| `~/.ssh/` | Keys in the host editor |
| `SSH_AUTH_SOCK` | The default SSH agent and agent forwarding |

## What the desktop build adds

The desktop app can open [web pages in tabs](../guide/web-pages.md) beside
terminals and [edit remote files in local programs](../guide/files.md#opening-files-with-local-programs).
You can move a tab or the file browser into its own window and keep the same
SSH connection. When [downloading a single file](../guide/files.md#transfer-safety),
the desktop app keeps an existing file intact until the transfer succeeds.

## Where your data lives

The desktop app keeps folders, workspaces, tunnels and Muxus-only hosts in a local database.

| Platform | Database |
| --- | --- |
| Windows | `%APPDATA%\Muxus\muxus.sqlite3` |
| macOS | `~/Library/Application Support/Muxus/muxus.sqlite3` |
| Linux | `~/.config/Muxus/muxus.sqlite3` |

- [Session history](../guide/session-history.md) uses the same folder unless you choose another.
- [Saved passwords](../reference/security.md#password-vault) are encrypted. The default vault
  policy keeps the key in the OS credential store.
- [Uninstalling Muxus](#uninstalling-muxus) leaves this folder and `~/.ssh` untouched.
