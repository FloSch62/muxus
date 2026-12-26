---
icon: lucide/box
---

# Workloads

Click :material-cube-outline: **Workloads** to open a container shell, view
pod logs or connect to a VM. Muxus runs the host's own tools over your existing
SSH connection. It also checks this computer.

Use the menu in the Workloads header to choose how to group the list.
The sidebar remembers your choice.

- **By host** shows one host's tools. Choose **All hosts** to see them
  together. Expand **Idle tools** to see tools with no workloads.
- **By tool** gives each tool a tab. Choose **Docker** to compare containers
  across hosts. Choose **All** to expand several tools in the same list.

Expand **Stopped containers** in a project or under its runtime to see
ordinary stops. Kubernetes groups successful runs under **Completed pods**.
Proxmox separates **Templates** from **Stopped guests**, and libvirt groups
powered-off machines under **Shut off VMs**. Failed exits, failed pods and
paused machines stay in the main list.

Use **Fill the window** to spread Workloads over the panes. Press ++esc++
to return to the same sidebar width. If you're typing in the search box,
the first ++esc++ clears the search.

<figure markdown="span">
  ![The Workloads panel with a Compose project and the listening ports of web-01](../assets/screenshots/environments.png#only-light){ .shadow }
  ![The Workloads panel with a Compose project and the listening ports of web-01](../assets/screenshots/environments-dark.png#only-dark){ .shadow }
  <figcaption>A host's Compose project and its listening ports. Port 8080 is forwarded to this computer.</figcaption>
</figure>

| Tool on the host | What Muxus shows | What opens |
| --- | --- | --- |
| Docker, Podman | Containers, grouped by Compose project, with their published ports | Shell (`exec -it`), logs, start, stop, restart, pause, remove |
| Containerlab | Running labs with their nodes, kinds and management addresses | SSH to a network OS node, a shell in a Linux node, the lab's topology |
| `kubectl` | Contexts, then the pods of a namespace grouped by workload | Shell (`kubectl exec`), logs, the previous run's logs, Kubus |
| Proxmox VE (`pvesh`) | VMs and containers with their state, CPU and memory | `pct enter`, serial console (`qm terminal`), SSH, start, shut down, reboot, stop |
| libvirt (`virsh`) | Domains of `qemu:///system`, followed by those of the user's `qemu:///session` | Serial console (`virsh console`), VNC display, SSH, start, shut down, reboot, force off |
| Rex (`rex`) | Sessions with their terminals, and what the programs in them report | The terminal itself, still running: see [Rex sessions](rex.md) |
| tmux (`tmux`) | Sessions with their windows and panes, where tmux keeps any | The pane itself, still running: see [tmux sessions](tmux.md) |

## Where they show up

- **Sidebar**. Hover over the tool icons beside a connected host to see counts.
  Click them to open that host's workloads.
- **Workloads**. Search by name, image or address. Search reveals matches in
  collapsed groups. Clear it to restore the previous view. Open a Kubernetes
  context or port list to load its contents before searching them.
  Double-click a row or press ++enter++ for its main action.
- **Tab or pane**. Drag the Workloads icon onto a session tab to open that
  host's workloads in their own tab, or onto the side of a pane to split it.
- **Quick launcher**. Press ++ctrl+k++ and type a container, lab node, VM or context name.

For a disconnected host, right-click → **Tools → Workloads**. Muxus signs in without
opening a shell and releases the connection when you close the panel.

## When Muxus looks

Muxus checks this computer at startup, SSH hosts when you connect and, on Windows,
each [WSL distribution](terminal.md#sessions-and-workloads-in-a-distribution) while it runs.
It refreshes every 30 seconds while the window has focus. Use :material-refresh:
to refresh manually. Closing the last session removes that host's workloads.

Change the interval in [Settings → Sidebar & files](settings.md#sidebar-files).
Override discovery for one host in **Advanced → Find containers, clusters and VMs**.

Hosts that can't run commands are skipped. If a tool fails, look under the host
for the error and check [permissions](#permissions).

## Listening ports

1. Expand **Listening ports** and filter by port, program or container.
   Each row shows the addresses the service listens on.
2. On an SSH host, choose **Forward to this computer**. Muxus uses the same
   local port if available or picks a free one.
3. Click the forwarded address to open it. Click :material-link-off: to stop forwarding.

Double-click a port to forward and open it in one step. The row menu offers
HTTP, HTTPS and **Copy**. Ports on this computer open directly.

??? info "How ports are found and forwarded"

    Expanding the list or pressing refresh runs `ss`, `netstat` or `lsof`.
    Program names depend on your permissions. Published container ports show
    the container's name.

    The SSH host connects to the target, so even a service bound to its loopback
    address is reachable. These [forwards](tunnels.md#forwards-on-a-live-connection)
    stop when the connection closes.

## Sessions

### Containers and labs

- A container shell tries bash, ash, then sh. Its tab supports splits,
  logging, mirrored input and workspace restore.
- Open logs in a tab to follow, search and highlight output.
- Click a published port under a container or lab node to open it locally or
  through SSH. A Proxmox web interface opens the same way.
- Containerlab network nodes open over SSH as `admin`, through the remote lab
  host if needed. Linux nodes open a container shell. Helper containers are
  counted in the tooltip.
- Click :material-hub-outline: to open the [topology viewer](https://github.com/srl-labs/containerlab-app/tree/main/packages/clab-viewer).
  It reads the lab's `.clab.yml` and annotations. Select a node to open it.

**Remove…** asks before deleting a container and stops it if running.
Images and named volumes remain. Manage lab nodes with `containerlab destroy`.

### Virtual machines

SSH asks for the guest username and connects through the hypervisor.
Muxus checks DHCP leases, the guest agent or ARP for a libvirt address.
Proxmox uses the QEMU guest agent.

VNC opens a [remote desktop](remote-desktop.md) through the hypervisor.
Opening a serial console can take it over from another client, including
an earlier tab or virt-manager.

To leave a libvirt serial console and keep the VM running, click **Detach console**
in the [status bar](the-window.md#status-bar). The default `virsh` escape is
++ctrl+bracket-right++. On a German QWERTZ keyboard, ++ctrl+5++ sends the same
character. If your browser intercepts the shortcut, you can also use
[Send special key](terminal.md#sending-a-special-key) → **Ctrl+]**.

## Adding to the sidebar

**Add to hosts…** in the :material-dots-horizontal: menu of a container, a lab node or a
VM keeps it as a sidebar entry, so it opens again like any host:

- A container, or a Linux lab node, on an SSH host opens the host editor with a copy of
  that host whose remote command enters the container. File browsing and container
  discovery are off for it, since they would see the host. On this computer it becomes a
  local terminal profile instead.
- A network OS lab node becomes an SSH host for its management address as `admin`,
  filed under a folder named after the lab.
- A VM becomes an SSH host for the address it reports, or its console when it reports
  none.

Hosts reached through the host they run on jump through it. A jump through a Muxus
saved host only exists in Muxus storage, so those are saved there. Pods are not offered:
their names change whenever they are replaced.

**Kubus.** With the [Kubus](https://kubus-app.dev/) desktop app installed, pods and
contexts of this computer's kubeconfig offer **Open in Kubus**, which shows the pod there.

## Permissions

Muxus runs the tools as the user the session logs in as and never uses sudo. That user
needs the access it would need in a terminal: the `docker` group, `clab_admins` for
Containerlab, a kubeconfig, root or the right Proxmox role for `pvesh` and `qm`, and
the `libvirt` group to manage VMs on `qemu:///system`. Listing those VMs is read-only and
needs no group. Without it, the system may ask for a password when you start or stop a VM,
open its console or look up its address through the guest agent.
