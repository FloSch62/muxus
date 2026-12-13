---
icon: lucide/box
---

# Workloads

Muxus finds the containers, Kubernetes clusters, Containerlab labs and virtual machines
your hosts run, and opens a terminal into any of them: a shell in a container or pod, a
lab node over SSH, a VM's serial console or VNC display. It asks the host's own tools
(`docker`, `podman`, `kubectl`, `pvesh`, `virsh`) over the SSH connection that is already
open. Nothing is installed on the host and no port is exposed.

<figure markdown="span">
  ![The Workloads panel with a Compose project and the listening ports of web-01](../assets/screenshots/environments.png#only-light){ .shadow }
  ![The Workloads panel with a Compose project and the listening ports of web-01](../assets/screenshots/environments-dark.png#only-dark){ .shadow }
  <figcaption>A host's Compose project and its listening ports; port 8080 is forwarded to this computer.</figcaption>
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

**Beside the host.** While a session to a host is connected, its sidebar row ends in
the overlapping logos of the tools it runs, and hovering them gives the counts: running
containers, labs, Kubernetes contexts, running VMs. A host that runs none of them shows
nothing, so the tree stays as it was, and so does a host nobody is connected to. Clicking
the logos opens the panel on that host.

**In the panel.** The :material-cube-outline: icon in the sidebar rail opens the panel with
this computer and every connected host. Each host lists the tools it has, and each tool
lists what runs there. Every line has its own actions at the end; double-click or
++enter++ runs the main one, usually opening a shell. Resting the pointer on a line shows
its full name and details, such as a container's image, ports and ID or a pod's node and
owner. **Stopped** shows what is not running, and the filter matches names, images and
addresses. Each host also lists its [listening ports](#listening-ports).

**In the quick launcher.** Press ++ctrl+k++ and type a container, lab node, VM or
context name. A name that matches one is opened, not treated as an SSH target.

To look at a host that is not connected, right-click it in the sidebar and choose
**Workloads**. Muxus connects without opening a terminal, asking for passwords
the way a session would, and lets go of that connection when the panel closes.

## When Muxus looks

With **Settings → Sidebar & files → Find containers, clusters and VMs** on (the default), Muxus
looks at this computer when the window opens, and at an SSH host when a session to it
connects. While the session stays connected it looks again every 30 seconds, or as often
as **Refresh containers, clusters and VMs** says, so a lab you destroy in a terminal
disappears on its own. It skips these looks while the window is minimised or isn't
focused. When the last session to a host closes, its containers and VMs
are no longer shown. Hosts whose server never runs a command, such as routers and
console servers, are never asked: some of them drop the whole connection when a second
channel asks to run one. The :material-refresh: button reads a host again at any time.

A host's editor decides for that host alone, under **Advanced → Find containers,
clusters and VMs**: **Like Settings**, **On** or **Off**.

A tool that is installed but does not answer is listed under its host with its own
error, for example Docker without access to its socket, or libvirt asking for polkit
authentication.

## Listening ports

Every host in the panel ends in **Listening ports**. Opening that line lists the TCP ports
the host listens on, each with the program behind it and who can reach it: **all
addresses**, **this host only**, or the addresses it is bound to. A port that a container
publishes is listed under the container's name, since on the host it belongs to
`docker-proxy` or to no program at all. The panel's filter matches port numbers, program
names and container names.

On an SSH host, :material-swap-horizontal: **Forward to this computer** starts a local
forward to the port. It listens on the same port number here when that is free, and on any
free one otherwise. The line then shows where the port answers, such as `localhost:8080`:
click that to open it in the browser, and :material-link-off: to stop the forward.
Double-clicking a port forwards it and opens it in one step, and its
:material-dots-horizontal: menu opens it as `http://` or `https://` and copies the forwarded
address. A port that only listens on the host itself, such as a database on `127.0.0.1`, is
forwarded the same way, because the forward connects from the host.

These forwards appear in the [forwarding panel](tunnels.md#forwards-on-a-live-connection)
and stop with the connection, like a container's port. On this computer a port opens in the
browser directly.

The list is read when the line is opened, not with the rest of the host, and
:material-refresh: reads it again. Muxus asks `ss`, and `netstat` or `lsof` on hosts without
it, such as macOS, the BSDs and BusyBox systems. A program is only named when the session's
user may see it: other users' programs need root.

## Sessions

A container shell starts bash when the image has it, then ash, then sh. Its tab is an
ordinary session: it splits, logs, mirrors input and comes back with the workspace. Over
SSH it rides the host's existing connection, like a split pane would.

Logs open as a tab that follows the output, with the terminal's search and keyword
highlighting.

**Containerlab.** Nodes of a network operating system open with SSH to their management
address as `admin`, through the lab host when it is remote; Linux nodes open with a
shell in their container. Containerlab's own helper containers, such as the ones that hold
a node's network namespace, are not listed: the lab's tooltip says how many it has. The
:material-hub-outline: button draws the lab's topology from its `.clab.yml` and saved
annotations with the [containerlab topology viewer](https://github.com/srl-labs/containerlab-app/tree/main/packages/clab-viewer);
selecting a node offers to open it.

**Ports.** A published container port shows as a chip under its container, or under its
lab node when the container belongs to a Containerlab lab. Clicking it
opens the port in the browser: directly on this computer, and through an SSH forward from
a remote host. The forward appears in the [forwarding panel](tunnels.md) and stops with
the connection. A Proxmox host offers its web interface the same way.

**VMs.** SSH to a VM asks for the user and connects through the hypervisor, so a VM on a
private bridge is reachable too. Its address comes from libvirt's DHCP lease, the guest
agent or the ARP table, and for Proxmox from the QEMU guest agent. VNC opens the VM's
display in a [remote desktop](remote-desktop.md) tab, through the hypervisor.

**Removing a container.** **Remove…** in a container's :material-dots-horizontal: menu
deletes it after asking, stopping it first if it runs (`docker rm --force`). Its image and
named volumes stay. Lab nodes are left to `containerlab destroy`.

**Console sessions.** A VM's serial console takes over a console another client still
holds, such as an earlier tab or virt-manager (`virsh console --force`).

## Adding to the sidebar

**Add to hosts** in the :material-dots-horizontal: menu of a container, a lab node or a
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
the `libvirt` group for `qemu:///system`.
