import {
  sessionLogName,
  SNIPPET_MATCH_END,
  SNIPPET_MATCH_START,
  type ForwardInfo,
  type PasswordVaultStatus,
  type SavedHostProfile,
  type SessionLogSummary,
  type SessionProfile,
  type SshHostEntry,
  type TunnelRecord,
  type WorkspaceSummary,
} from '@muxus/shared';
import { SYSTEM_OPENSSH_UNAVAILABLE, tunnelUsesSystemOpenSsh } from '../system-openssh.js';
import { commandButtonGroupOf, commandButtonLabel } from '../command-buttons.js';
import { folderSegments } from '../host-tree.js';
import { tabHostKey } from '../host-sessions.js';
import { formatLastUsed, lastConnectedTime } from '../hosts-table.js';
import { managedHostAddress, managedHostDisplayName, managedHostKey, type ManagedHost } from '../managed-hosts.js';
import type { KeybindingOverrides } from '../keymap/bindings.js';
import { COMMAND_CATEGORY_LABELS, KEY_COMMANDS, type KeyCommand } from '../keymap/commands.js';
import { chordLabels } from '../keymap/hints.js';
import type { QuickLauncherItem } from '../quick-launcher.js';
import { isQuickConnectTarget } from '../session-actions.js';
import { ENVIRONMENTS_PANEL_LABEL, SOURCE_CONTROL_PANEL_LABEL } from '../panel-names.js';
import type { CommandButton, CommandButtonGroup, LocalShellProfileConfig } from '../state/prefs.js';
import { VIEW_TAB_DETAILS, type TabStatus, type TerminalTab, type ViewKind } from '../state/tabs.js';
import { diffTabFile, parseDiffTabPath } from '../source-control.js';
import { runningTabFolder, tabTitle } from '../tab-titles.js';
import type { EnvironmentLaunchItem } from '../environment-launcher.js';
import { specialKeyDescription } from '../terminal/special-keys.js';
import { formatTimestamp } from '../time-format.js';
import { findVaultSecret } from '../vault-secrets.js';
import { selectWorkspaces } from '../workspace-list.js';

type ResultBase = Omit<QuickLauncherItem, 'kind'>;

export type LauncherResult = ResultBase &
  (
    | { kind: 'tab'; tabId: string; status: TerminalTab['status']; view?: ViewKind }
    | { kind: 'editor'; tabId: string; path: string }
    | { kind: 'host'; host: ManagedHost; protocol: SavedHostProfile['kind'] }
    | { kind: 'quick-connect'; target: string }
    | { kind: 'workspace'; workspace: WorkspaceSummary }
    | { kind: 'command'; command: CommandButton }
    | { kind: 'tunnel'; tunnel: TunnelRecord; running?: ForwardInfo }
    | { kind: 'history'; session: SessionLogSummary; historyQuery: string }
    | { kind: 'local-shell'; profile: LocalShellProfileConfig }
    | { kind: 'environment'; environment: EnvironmentLaunchItem }
    | { kind: 'action'; action: LauncherAction }
    | { kind: 'keymap'; command: KeyCommand; chord?: string }
  );

export type LauncherAction =
  | 'new-local'
  | 'new-host'
  | 'shared-sessions'
  | 'settings'
  | 'workspaces'
  | 'history'
  | 'commands'
  | 'tunnels'
  | 'environments'
  | 'source-control'
  | 'sftp';

/** Before anything is typed, tabs come first, then hosts, then workspaces, and the rest by its `priority`. */
const FIRST_TAB = 3_000;
const FIRST_HOST = 2_000;
const FIRST_WORKSPACE = 1_000;
const RECENT_HOSTS = 8;
const RECENT_WORKSPACES = 5;

/** Where a result stands before anything is typed; without a place it is left out there. */
function startAt(first: number, place: number | undefined): Pick<QuickLauncherItem, 'priority' | 'showWhenEmpty'> {
  return { priority: first - (place ?? 0), showWhenEmpty: place !== undefined };
}

/** Everything the launcher can offer that does not depend on the query. */
export function buildCatalogResults({
  tabs,
  activeId,
  recentTabIds,
  sshHosts,
  savedHosts,
  workspaces,
  activeWorkspaceId,
  openWorkspaceWindowCounts,
  commands,
  commandGroups,
  shownCommandGroup,
  vault,
  localShellProfiles,
  wslShellProfiles,
  tunnels,
  forwards,
  activeConnected,
}: {
  tabs: readonly TerminalTab[];
  activeId: string | null;
  /** The tabs that were in front, the last one first. */
  recentTabIds: readonly string[];
  sshHosts: readonly SshHostEntry[];
  savedHosts: readonly SavedHostProfile[];
  workspaces: readonly WorkspaceSummary[];
  activeWorkspaceId?: string;
  openWorkspaceWindowCounts: Readonly<Record<string, number>>;
  commands: readonly CommandButton[];
  commandGroups: readonly CommandButtonGroup[];
  /** The group the command bar shows; its commands lead the empty launcher. */
  shownCommandGroup: string;
  /** Names of the secrets saved commands type; never their values. */
  vault: PasswordVaultStatus | undefined;
  localShellProfiles: readonly LocalShellProfileConfig[];
  wslShellProfiles: readonly LocalShellProfileConfig[];
  tunnels: readonly TunnelRecord[];
  forwards: readonly ForwardInfo[];
  activeConnected: boolean;
}): LauncherResult[] {
  const results: LauncherResult[] = [];

  const tabPlaces = new Map(
    [...new Set([...recentTabIds, ...tabs.map((tab) => tab.id)])].map((id, place) => [id, place]),
  );
  for (const tab of tabs) {
    const start = startAt(FIRST_TAB, tab.id === activeId ? undefined : tabPlaces.get(tab.id));
    if (tab.view) {
      results.push({
        id: `tab:${tab.id}`,
        kind: 'tab',
        tabId: tab.id,
        status: tab.status,
        view: tab.view,
        label: tabTitle(tab),
        detail: VIEW_TAB_DETAILS[tab.view],
        ...start,
        // Once something is typed, the commands that open these views lead here.
        lastResort: true,
      });
    }
    if (!tab.profile) continue;
    const folder = runningTabFolder(tab);
    const title = tabTitle(tab);
    results.push({
      id: `tab:${tab.id}`,
      kind: 'tab',
      tabId: tab.id,
      status: tab.status,
      label: title,
      detail: `${tabStatusLabel(tab.status)} · ${profileSummary(tab.profile)}`,
      shownDetail: folder && `${folder} · ${profileKind(tab.profile)}`,
      keywords: [tab.profile.kind, ...tab.editorPaths],
      ...start,
      typedPriority:
        (tab.id === activeId ? 500 : 0) +
        (tab.status === 'connected' ? 350 : tab.status === 'connecting' ? 250 : 120),
    });
    for (const path of tab.editorPaths) {
      const diff = parseDiffTabPath(path);
      const shown = diff ? `${diff.root}/${diffTabFile(diff)}` : path;
      results.push({
        id: `editor:${tab.id}:${path}`,
        kind: 'editor',
        tabId: tab.id,
        path,
        label: diff ? diff.request.title : basename(path),
        detail: `${title} · ${shown}`,
        keywords: [
          'editor',
          diff ? 'changes' : tab.profile.kind === 'local' ? 'local file' : 'remote file',
          shown,
        ],
        priority: tab.id === activeId ? 420 : 300,
        showWhenEmpty: path === tab.activeEditorPath && (tab.id !== activeId || !!tab.terminalShown),
      });
    }
  }

  // One with only a file browser or another tool open has no session to go to yet.
  const openHosts = new Set(tabs.filter((tab) => !tab.tool).map(tabHostKey));
  const recentHosts = [
    ...sshHosts.map((entry): ManagedHost => ({ kind: 'ssh', entry })),
    ...savedHosts.map((entry): ManagedHost => ({ kind: 'profile', entry })),
  ]
    .map((host) => ({ key: managedHostKey(host), used: lastConnectedTime(host) ?? 0 }))
    .filter(({ key, used }) => used > 0 && !openHosts.has(key))
    .sort((a, b) => b.used - a.used)
    .slice(0, RECENT_HOSTS);
  const hostPlaces = new Map(recentHosts.map(({ key }, place) => [key, place]));

  for (const entry of sshHosts) {
    const host: ManagedHost = { kind: 'ssh', entry };
    const metadata = entry.metadata;
    results.push({
      id: `host:ssh:${entry.alias}`,
      kind: 'host',
      host,
      protocol: 'ssh',
      label: managedHostDisplayName(host),
      detail: `${folderDetail(metadata?.group)}${managedHostAddress(host)}`,
      detailWhenEmpty: lastUsedDetail(host),
      keywords: [
        'ssh',
        ...entry.aliases,
        // Each folder level is its own keyword, so typing "EU" finds the hosts
        // in Production/EU without having to type the whole path.
        ...folderSegments(metadata?.group),
        entry.description ?? '',
        entry.resolved.hostname,
        entry.resolved.user ?? '',
      ],
      ...startAt(FIRST_HOST, hostPlaces.get(managedHostKey(host))),
      typedPriority:
        Math.min(metadata?.connectCount ?? 0, 80) +
        (metadata?.lastConnectedAt ? 60 : 0),
    });
  }

  for (const entry of savedHosts) {
    const host: ManagedHost = { kind: 'profile', entry };
    const address = managedHostAddress(host);
    results.push({
      id: `host:profile:${entry.id}`,
      kind: 'host',
      host,
      protocol: entry.kind,
      label: managedHostDisplayName(host),
      detail: `${folderDetail(entry.metadata.group)}${address}`,
      detailWhenEmpty: lastUsedDetail(host),
      keywords: [
        entry.kind,
        entry.name,
        ...folderSegments(entry.metadata.group),
        address,
      ],
      ...startAt(FIRST_HOST, hostPlaces.get(managedHostKey(host))),
      typedPriority:
        Math.min(entry.metadata.connectCount, 80) +
        (entry.metadata.lastConnectedAt ? 60 : 0),
    });
  }

  const workspacePlaces = new Map(
    selectWorkspaces(workspaces.filter(({ id }) => id !== activeWorkspaceId), '', 'recent')
      .slice(0, RECENT_WORKSPACES)
      .map(({ id }, place) => [id, place]),
  );
  for (const workspace of workspaces) {
    const otherWindowCount = openWorkspaceWindowCounts[workspace.id] ?? 0;
    results.push({
      id: `workspace:${workspace.id}`,
      kind: 'workspace',
      workspace,
      label: workspace.name,
      detail:
        workspace.id === activeWorkspaceId
          ? 'Current workspace'
          : otherWindowCount > 0
            ? otherWindowCount === 1
              ? 'Open in another window'
              : `Open in ${otherWindowCount} other windows`
          : `Workspace · ${formatTimestamp(workspace.lastOpenedAt ?? workspace.updatedAt)}`,
      keywords: ['workspace', workspace.isStartup ? 'startup' : ''],
      ...startAt(FIRST_WORKSPACE, workspacePlaces.get(workspace.id)),
      typedPriority: workspace.id === activeWorkspaceId ? 360 : 150,
    });
  }

  const groupNames = commandGroups.length > 1
    ? new Map(commandGroups.map((group) => [group.id, group.name]))
    : undefined;
  let shownCommands = 0;
  for (const command of commands) {
    const groupId = commandButtonGroupOf(command, commandGroups);
    const shown = groupId === shownCommandGroup;
    const group = groupNames?.get(groupId);
    const typesSecret = command.secretId !== undefined;
    const secret = command.secretId ? findVaultSecret(vault, command.secretId) : undefined;
    // Until the vault loads a non-empty reference cannot be declared missing.
    const missing = typesSecret && (!command.secretId || (!!vault && !secret));
    const detail = typesSecret
      ? missing ? 'Secret missing' : secret ? `Types secret “${secret.name}”` : 'Types secret'
      : `${command.sendEnter ? 'Run' : 'Insert'} · ${oneLine(command.command)}`;
    const keywords = ['command', 'saved command'];
    if (typesSecret) {
      keywords.push('secret', 'password');
      if (secret) keywords.push(secret.name);
    } else keywords.push(command.command);
    if (group) keywords.push(group);
    results.push({
      id: `command:${command.id}`,
      kind: 'command',
      command,
      label: commandButtonLabel(command),
      detail: group ? `${group} · ${detail}` : detail,
      keywords,
      priority: shown ? 130 : 120,
      typedPriority: shown ? -400 : -401,
      showWhenEmpty: activeConnected && shown && !missing && shownCommands++ < 5,
      disabledReason: !activeConnected
        ? 'Connect a terminal to use this command'
        : missing
          ? 'Its secret is no longer in the password vault'
          : undefined,
    });
  }

  const shellProfiles = [
    ...localShellProfiles.map((profile) => ({ profile, wsl: false })),
    ...wslShellProfiles.map((profile) => ({ profile, wsl: true })),
  ];
  for (const [index, { profile, wsl }] of shellProfiles.entries()) {
    const commandLine = [profile.shell || 'automatic shell', ...profile.args]
      .filter(Boolean)
      .join(' ');
    results.push({
      id: `local-shell:${profile.id}`,
      kind: 'local-shell',
      profile,
      label: profile.name.trim() || 'Unnamed shell',
      detail: `${wsl ? 'WSL distribution' : 'Local shell'} · ${commandLine}`,
      keywords: [
        'local',
        'terminal',
        'shell',
        ...(wsl ? ['wsl', 'linux'] : []),
        profile.shell,
        ...profile.args,
        profile.cwd,
        profile.startupCommand,
      ],
      priority: 190,
      showWhenEmpty: index < 5,
    });
  }

  const runningByTunnel = new Map(
    forwards
      .filter((forward) => forward.tunnelId)
      .map((forward) => [forward.tunnelId!, forward]),
  );
  for (const tunnel of tunnels) {
    const running = runningByTunnel.get(tunnel.id);
    results.push({
      id: `tunnel:${tunnel.id}`,
      kind: 'tunnel',
      tunnel,
      running,
      label: tunnel.name ?? tunnel.target,
      detail: `${tunnelState(running)} · ${describeTunnel(tunnel)}`,
      keywords: ['tunnel', 'forward', tunnel.target, tunnel.type],
      priority: running ? 280 : 100,
      typedPriority: -405,
      showWhenEmpty: !!running,
      // A running tunnel can always be stopped.
      disabledReason:
        !running && tunnelUsesSystemOpenSsh(tunnel, sshHosts) ? SYSTEM_OPENSSH_UNAVAILABLE : undefined,
    });
  }

  return results;
}

/** Session history and ad-hoc connect: the entries the query itself produces. */
export function buildQueryResults({
  sshHosts,
  savedHosts,
  environmentNames,
  history,
  historyQuery,
  directTarget,
}: {
  sshHosts: readonly SshHostEntry[];
  savedHosts: readonly SavedHostProfile[];
  /** Containers, nodes and VMs by lower-cased name: a query naming one is not an SSH target. */
  environmentNames: ReadonlySet<string>;
  history: readonly SessionLogSummary[];
  historyQuery: string;
  directTarget: string;
}): LauncherResult[] {
  const results: LauncherResult[] = [];

  for (const session of history.slice(0, 12)) {
    results.push({
      id: `history:${session.id}`,
      kind: 'history',
      session,
      historyQuery,
      label: sessionLogName(session),
      detail: `${session.label && session.title !== session.host ? `${session.title} · ` : ''}${session.host} · ${formatTimestamp(session.startedAt)}${session.snippet ? ` · ${stripMarkup(session.snippet)}` : ''}`,
      keywords: ['history', 'session log', session.kind, session.host, session.snippet ?? ''],
      priority: session.status === 'active' ? 180 : 40,
      showWhenEmpty: false,
    });
  }

  // The shape check is cheap and rejects most of what gets typed, so the host
  // scans only run for text that could actually be connected to.
  const target = directTarget.trim();
  if (isQuickConnectTarget(target)) {
    const normalized = target.toLocaleLowerCase();
    const known =
      sshHosts.some((entry) =>
        entry.aliases.some((alias) => alias.toLocaleLowerCase() === normalized),
      ) ||
      savedHosts.some(
        (entry) =>
          entry.name.toLocaleLowerCase() === normalized ||
          entry.metadata.displayName?.toLocaleLowerCase() === normalized,
      ) ||
      environmentNames.has(normalized);
    if (!known) {
      results.push({
        id: `quick-connect:${target}`,
        kind: 'quick-connect',
        target,
        label: `Connect to ${target}`,
        detail: 'Ad-hoc SSH connection',
        keywords: ['ssh', 'connect', target],
        priority: 720,
        // A bare word is more often part of a name or a command than an address.
        lastResort: !/[@:.]/.test(target),
        showWhenEmpty: false,
      });
    }
  }

  return results;
}

/** App actions and the searchable keymap, both independent of the query. */
export function buildActionResults({
  editingHost,
  activeFiles,
  activeLine,
  activeBreak,
  activeSpecialKeys,
  activeSystemOpenSsh,
  activeEditor,
  sourceControl,
  keybindings,
}: {
  /** A host is open for editing, and adding one would take its place. */
  editingHost: boolean;
  /** The active tab has files to browse: a connected SSH session's, or a local session's. */
  activeFiles: boolean;
  /** Send text file only exists for serial, Telnet and SSH tabs. */
  activeLine: 'none' | 'waiting' | 'ready';
  /** Send BREAK only exists for serial and Telnet tabs. */
  activeBreak: boolean;
  activeSpecialKeys: 'terminal' | 'libvirt' | undefined;
  activeSystemOpenSsh: boolean;
  /** The active tab has a file open to switch to. */
  activeEditor: boolean;
  /** Source control is turned on, so the sidebar has the view. */
  sourceControl: boolean;
  keybindings: KeybindingOverrides;
}): LauncherResult[] {
  const results: LauncherResult[] = [];

  results.push(
    actionResult('new-local', 'New local terminal', 'Open a fresh local shell', [
      'terminal',
      'shell',
      'local',
    ]),
    {
      ...actionResult('new-host', 'Add host…', 'Create an SSH, Telnet, serial, RDP, VNC, gNMI, or NETCONF host', [
        'new host',
        'connection',
        'profile',
      ]),
      disabledReason: editingHost ? 'Close the open host editor first' : undefined,
    },
    {
      ...actionResult(
        'shared-sessions',
        'Follow shared hosts…',
        'Keep a folder of hosts up to date from a link or a shared file',
        ['shared sessions', 'link', 'url', 'subscribe', 'team', 'lab', 'mobaxterm', 'mxtsessions', 'sync'],
      ),
      // "hosts" means the hosts tab, not this dialog.
      typedPriority: -40,
    },
    actionResult('settings', 'Open settings', 'Appearance, terminal, behavior, and shortcuts', [
      'preferences',
      'configure',
      'theme',
      'dark mode',
      'light mode',
      'paste',
      'right-click',
      'import hosts',
      'import sessions',
    ]),
    actionResult('workspaces', 'Manage workspaces…', 'Save or open terminal layouts', [
      'layout',
      'sessions',
    ]),
    actionResult('history', 'Open session history', 'Search retained terminal output', [
      'logs',
      'transcript',
      'replay',
    ]),
    actionResult('commands', 'Manage saved commands…', 'Create and edit command buttons', [
      'buttons',
      'snippets',
    ]),
    actionResult('tunnels', 'Open port forwarding', 'Manage saved tunnels and live forwards', [
      'ssh',
      'forward',
      'proxy',
    ]),
    actionResult('environments', `Open ${ENVIRONMENTS_PANEL_LABEL.toLowerCase()}`, 'Docker, Podman, Containerlab, Kubernetes, Proxmox and libvirt on your hosts', [
      'containers',
      'VMs',
      'docker',
      'podman',
      'kubernetes',
      'containerlab',
      'proxmox',
      'libvirt',
      'virtual machines',
    ]),
    {
      ...actionResult('sftp', 'Toggle file browser', 'Browse the files of the active SSH or local session', [
        'files',
        'sftp',
        'local',
        'upload',
        'download',
      ]),
      disabledReason: activeFiles
        ? undefined
        : activeSystemOpenSsh
          ? 'Not available for this system OpenSSH session'
          : 'Select a connected SSH session or a local one first',
    },
  );

  if (sourceControl) {
    results.push(
      actionResult('source-control', `Open ${SOURCE_CONTROL_PANEL_LABEL.toLowerCase()}`, 'Git changes and commits in the active session\'s folder', [
        'repository',
        'diff',
        'branch',
      ]),
    );
  }

  // Every keyboard command is searchable here, with the chord that runs it —
  // the palette doubles as the discovery path for the keymap.
  for (const command of KEY_COMMANDS) {
    if (command.palette === false) continue;
    const forLine =
      command.id === 'terminal.send-break' || command.id === 'terminal.send-text-file';
    if (forLine && activeLine === 'none') continue;
    if (command.id === 'terminal.send-break' && !activeBreak) continue;
    if (command.specialKey && !activeSpecialKeys) continue;
    if (command.id === 'terminal.toggle-editor' && !activeEditor) continue;
    const chords = chordLabels(command.id, keybindings);
    const category = COMMAND_CATEGORY_LABELS[command.category];
    results.push({
      id: `keymap:${command.id}`,
      kind: 'keymap',
      command,
      chord: chords[0],
      label: command.title,
      detail: command.specialKey
        ? `${category} · ${specialKeyDescription(command.specialKey, activeSpecialKeys === 'libvirt')}`
        : command.id === 'app.always-on-top' && window.muxusDesktop?.isAlwaysOnTop?.()
          ? `${category} · On for this window`
          : category,
      keywords: [...(command.keywords ?? []), ...chords, command.category, 'shortcut'],
      priority: -30,
      // It ends what runs in every session: "sessions" alone must not lead there first.
      ...(command.id === 'terminal.force-reconnect-all' && { typedPriority: -600 }),
      typesIntoSession: command.typesIntoSession || command.id === 'terminal.send-break',
      showWhenEmpty: false,
      disabledReason:
        forLine && activeLine === 'waiting' ? 'Wait for the session to connect first' : undefined,
    });
  }

  return results;
}

function actionResult(
  action: LauncherAction,
  label: string,
  detail: string,
  keywords: readonly string[],
): LauncherResult {
  return {
    id: `action:${action}`,
    kind: 'action',
    action,
    label,
    detail,
    keywords,
    priority: -20,
    showWhenEmpty: false,
  };
}

/** The first word of {@link profileSummary}. */
function profileKind(profile: SessionProfile): string {
  return profileSummary(profile).split(' · ', 1)[0]!;
}

function profileSummary(profile: SessionProfile): string {
  if (profile.kind === 'ssh') return `SSH · ${profile.target}`;
  if (profile.kind === 'telnet') return `Telnet · ${profile.host}:${profile.port}`;
  if (profile.kind === 'serial') return `Serial · ${profile.path}`;
  if (profile.kind === 'rdp') return `RDP · ${profile.host}:${profile.port}`;
  if (profile.kind === 'vnc') return `VNC · ${profile.host}:${profile.port}`;
  if (profile.kind === 'gnmi') return `gNMI · ${profile.host}:${profile.port}`;
  if (profile.kind === 'netconf') return `NETCONF · ${profile.host}:${profile.port}`;
  if (profile.kind === 'web') return `Web · ${profile.url}`;
  return `Local${profile.cwd ? ` · ${profile.cwd}` : ''}`;
}

function tabStatusLabel(status: TabStatus): string {
  if (status === 'connected') return 'Connected';
  if (status === 'connecting') return 'Connecting';
  if (status === 'interrupted') return 'Connection interrupted';
  return 'Disconnected — reconnect';
}

function tunnelState(running: ForwardInfo | undefined): string {
  if (!running) return 'Stopped';
  if (running.status === 'starting') return 'Starting';
  if (running.status === 'reconnecting') return 'Reconnecting';
  if (running.status === 'error') return 'Needs sign-in';
  return 'Running';
}

function describeTunnel(tunnel: TunnelRecord): string {
  if (tunnel.type === 'dynamic') {
    return `SOCKS localhost:${tunnel.bindPort} via ${tunnel.target}`;
  }
  return `${tunnel.type === 'local' ? 'Local' : 'Remote'} ${tunnel.bindPort} → ${tunnel.targetHost}:${tunnel.targetPort} via ${tunnel.target}`;
}

function oneLine(value: string): string {
  return value.replace(/\s*\r?\n\s*/g, ' ↵ ').trim();
}

function basename(path: string): string {
  return path.split('/').filter(Boolean).at(-1) ?? path;
}

function stripMarkup(value: string): string {
  return value
    .replaceAll(SNIPPET_MATCH_START, '')
    .replaceAll(SNIPPET_MATCH_END, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** `Production / EU · last used today`, in the words of the hosts tab. */
function lastUsedDetail(host: ManagedHost): string {
  const used = `last used ${formatLastUsed(lastConnectedTime(host), Date.now()).toLowerCase()}`;
  return `${folderDetail(host.entry.metadata?.group)}${used}`;
}

/** `Production / EU · ` — spaced so a folder path does not read like a URL. */
function folderDetail(group: string | undefined): string {
  const segments = folderSegments(group);
  return segments.length > 0 ? `${segments.join(' / ')} · ` : '';
}
