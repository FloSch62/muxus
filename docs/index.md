---
title: Muxus
description: "Muxus is a free, open-source SSH client for Windows, macOS and Linux. Open terminals, files and remote desktops side by side. Try it in your browser."
seo_title: "Muxus | Open-source SSH client and remote desktop manager"
icon: lucide/house
demo: true
hide:
  - navigation
  - toc
---

<div class="muxus-intro" markdown>

# ![](assets/muxus.svg) Muxus

**The modern, open-source remote access platform**

Open-source remote access, persistent terminals and network automation in one workspace.

<div class="muxus-tech">
  <div>
    <ul class="muxus-access" aria-label="Remote access">
      <li>SSH</li><li>SFTP</li><li>RDP</li><li>VNC</li><li>Telnet</li><li>Serial</li><li>X11</li>
    </ul>
    <ul aria-label="Network management">
      <li>NETCONF</li><li>gNMI</li><li>gNOI</li><li>gNSI</li>
    </ul>
  </div>
  <div>
    <ul class="muxus-sessions" aria-label="Persistent sessions">
      <li>Rex</li><li>tmux</li>
    </ul>
    <ul aria-label="Tools">
      <li>Docker</li><li>Kubernetes</li><li>Proxmox</li><li>Git</li>
    </ul>
    <ul aria-label="Environments">
      <li>WSL</li><li>Podman</li><li>libvirt</li><li>Containerlab</li>
    </ul>
  </div>
</div>

[:lucide-download: Install Muxus](install/index.md){ .md-button .md-button--primary }
[Quickstart :lucide-arrow-right:](quickstart.md){ .md-button }

<div class="muxus-platforms" markdown="span">
  <span>:material-microsoft-windows: Windows</span>
  <span>:material-apple: macOS</span>
  <span>:material-linux: Linux</span>
  <span>No account required</span>
</div>

</div>

<section class="muxus-preview" id="demo" aria-label="Interactive Muxus demo">
  <video controls playsinline preload="none" aria-label="Muxus desktop tour with on-screen instructions"
         src="assets/screenshots/tour-dark.mp4" poster="assets/screenshots/tour-dark-poster.png"></video>
</section>

<nav class="muxus-topics" aria-label="Featured guides" markdown>
<section markdown>

## :lucide-server: Servers & desktops { #work-with-a-host }

Watch a log in the terminal while you edit a remote file over SFTP.
Both panes share one SSH login.

- [:lucide-terminal: Open an SSH session](quickstart.md)
- [:lucide-file-pen: Edit a remote file](guide/editor.md)
- [:lucide-folder-tree: Copy files between hosts](guide/files.md#two-sides)
- [:lucide-monitor: Connect over RDP or VNC](guide/remote-desktop.md)
- [:lucide-box: Open a container, pod or VM](guide/environments.md)

</section>
<section markdown>

## :lucide-network: Routers & switches { #network-devices }

Open a router from a Containerlab topology. Watch live interface counters
over gNMI beside the router's CLI.

- [:lucide-workflow: Open a Containerlab node](guide/environments.md#containers-and-labs)
- [:lucide-cable: Set up Telnet or serial](guide/telnet-serial.md)
- [:lucide-chart-line: Use NETCONF and gNMI](guide/netconf-gnmi.md)
- [:lucide-zap: Run a command on many hosts](guide/commands.md#multi-execution)
- [:lucide-arrow-left-right: Forward a port](guide/tunnels.md)

</section>
<section markdown>

## :lucide-panels-top-left: Saved workspaces { #manage-sessions }

Reopen your tabs and splits tomorrow. Keep a build running overnight
in a Rex or tmux session.

- [:lucide-columns-3: Split and arrange panes](guide/tabs-and-panes.md)
- [:lucide-layout-dashboard: Save a workspace](guide/workspaces.md)
- [:lucide-globe: Open a dashboard through SSH](guide/web-pages.md)
- [:lucide-square-terminal: Keep a shell running with Rex](guide/rex.md)
- [:lucide-square-split-horizontal: Attach to a tmux session](guide/tmux.md)

</section>
</nav>

<nav class="muxus-import" aria-label="Import guides" markdown>
<div markdown>

## Bring your sessions { #connect }

Start with one host or a whole folder. Preview your sessions and choose
which ones to import.

</div>

- [**MobaXterm** <span>SSH, RDP and VNC bookmarks</span> :lucide-arrow-right:](migrate/mobaxterm.md)
- [**SecureCRT** <span>Session folders and button bars</span> :lucide-arrow-right:](migrate/securecrt.md)
- [**OpenSSH** <span>Open hosts from `~/.ssh/config` directly</span> :lucide-arrow-right:](reference/ssh-config.md)

</nav>

<nav class="muxus-links" aria-label="Guides, about and support" markdown="span">
  [All guides :lucide-arrow-right:](guide/index.md){ .muxus-all-guides }
  [:lucide-keyboard: Shortcuts](reference/keyboard-shortcuts.md)
  [:lucide-image: Terminal graphics](guide/graphics.md)
  [:material-web: Built by FloSch](about.md)
  [:fontawesome-brands-github: View on GitHub](https://github.com/FloSch62/muxus)
  [:simple-buymeacoffee: Buy me a coffee](https://www.buymeacoffee.com/FloSch62)
</nav>
