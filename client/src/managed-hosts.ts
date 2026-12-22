import type {
  ManagedHostRef,
  OpenSshProfileMetadata,
  SavedHostProfile,
  SessionProfile,
  SshHostEntry,
  SshProfile,
} from '@muxus/shared';
import { savedHostAlgorithmOptions } from '@muxus/shared';
import {
  groupHosts,
  hostAddress,
  hostDisplayName,
  hostSearchText,
  type HostGroup,
} from './host-organization.js';
import { matchScore, searchTokens } from './host-search.js';
import type { EnvironmentHost } from './state/environments.js';
import type { LocalShellProfileConfig, WslHostPlacement } from './state/prefs.js';
import { wslHostKey } from './wsl-hosts.js';
import { gnmicCommand } from './management/copy-as.js';
import {
  filterSavedHosts,
  openSshJumpHops,
  savedHostAddress,
  savedHostDisplayName,
  savedHostSearchText,
} from './saved-hosts.js';




/**
 * A WSL distribution of this computer, listed as a host: there is no login,
 * and what stands for it is the shell that enters it.
 */
export interface WslHostEntry {
  /** The distribution's name, as WSL registered it. */
  name: string;
  /** The shell that enters it: its automatic entry, or the saved profile that stands for it. */
  launcher: LocalShellProfileConfig;
  /** No saved profile stands for it: the launcher is the automatic one. */
  automatic: boolean;
  metadata: Partial<OpenSshProfileMetadata>;
}

export type ManagedHost =
  | { kind: 'ssh'; entry: SshHostEntry }
  | { kind: 'profile'; entry: SavedHostProfile }
  | { kind: 'wsl'; entry: WslHostEntry };

/** A host Muxus keeps a record of: one of the two kinds that can be edited, deleted and connected to. */
export type SavedManagedHost = Exclude<ManagedHost, { kind: 'wsl' }>;

export function isSavedManagedHost(host: ManagedHost): host is SavedManagedHost {
  return host.kind !== 'wsl';
}

/** The distributions as hosts, each filed where it was last put. */
export function wslManagedHosts(
  launchers: readonly LocalShellProfileConfig[],
  hosts: ReadonlyMap<string, EnvironmentHost>,
  placement: Readonly<Record<string, WslHostPlacement>>,
  automatic: readonly LocalShellProfileConfig[] = [],
): ManagedHost[] {
  return launchers.flatMap((launcher): ManagedHost[] => {
    const host = hosts.get(launcher.id);
    if (!host?.wsl) return [];
    const placed = placement[host.key];
    return [
      {
        kind: 'wsl',
        entry: {
          name: host.wsl,
          launcher,
          automatic: automatic.includes(launcher),
          metadata: {
            ...(placed?.group ? { group: placed.group } : {}),
            ...(placed?.sortOrder !== undefined ? { sortOrder: placed.sortOrder } : {}),
          },
        },
      },
    ];
  });
}

function wslHostSearchText({ name, launcher }: WslHostEntry): string {
  return [name, launcher.name, 'wsl', launcher.shell, ...launcher.args].join(' ').toLowerCase();
}

/** Resolve the persisted host which produced a live tab, when one still exists. */
export function editableManagedHostForProfile(
  profile: SessionProfile,
  sshHosts: readonly SshHostEntry[],
  savedProfiles: readonly SavedHostProfile[],
): SavedManagedHost | undefined {
  if (profile.kind === 'local') return undefined;
  if (profile.profileId) {
    const entry = savedProfiles.find((candidate) => candidate.id === profile.profileId);
    return entry ? { kind: 'profile', entry } : undefined;
  }
  if (profile.kind !== 'ssh' || profile.useConfig === false) return undefined;
  const entry = sshHosts.find((candidate) => candidate.aliases.includes(profile.target));
  return entry ? { kind: 'ssh', entry } : undefined;
}

export interface ManagedHostGroup
  extends Omit<HostGroup, 'hosts'> {
  hosts: ManagedHost[];
}

/**
 * Build one host hierarchy independent of the underlying connection protocol.
 * `wslHosts` are the WSL distributions to file among them, where they are listed as hosts.
 */
export function groupManagedHosts(
  sshHosts: readonly SshHostEntry[],
  savedProfiles: readonly SavedHostProfile[],
  files: readonly string[],
  rootFile: string | undefined,
  filter = '',
  wslHosts: readonly ManagedHost[] = [],
): ManagedHostGroup[] {
  const profiles = filterSavedHosts(savedProfiles, filter);
  const hasSavedCustomGroups = profiles.some(
    (profile) => !!profile.metadata.group?.trim(),
  );
  const sshGroups = groupHosts(
    sshHosts,
    files,
    rootFile,
    filter,
    hasSavedCustomGroups,
  );
  const groups: ManagedHostGroup[] = sshGroups.map((group) => ({
    ...group,
    hosts: group.hosts.map((entry) => ({ kind: 'ssh' as const, entry })),
  }));
  const customByKey = new Map(
    groups
      .filter((group) => group.kind === 'custom')
      .map((group) => [group.key, group]),
  );
  const ungrouped: ManagedHost[] = [];
  const tokens = searchTokens(filter.trim().toLowerCase());
  const distributions = wslHosts.filter(
    (host) =>
      host.kind === 'wsl' &&
      tokens.every((token) => wslHostSearchText(host.entry).includes(token)),
  );

  for (const host of [
    ...profiles.map((entry): ManagedHost => ({ kind: 'profile', entry })),
    ...distributions,
  ]) {
    const label = host.entry.metadata?.group?.trim();
    if (!label) {
      ungrouped.push(host);
      continue;
    }
    const key = `custom:${label.toLocaleLowerCase()}`;
    let group = customByKey.get(key);
    if (!group) {
      group = {
        key,
        label,
        kind: 'custom',
        hosts: [],
      };
      groups.push(group);
      customByKey.set(key, group);
    }
    group.hosts.push(host);
  }

  if (ungrouped.length > 0) {
    let group = rootFile
      ? groups.find((candidate) => candidate.key === `file:${rootFile}`)
      : undefined;
    if (!group) {
      group = {
        key: 'managed:ungrouped',
        label: customByKey.size > 0 ? 'Ungrouped' : 'Hosts',
        kind: 'file',
        hosts: [],
      };
      const firstFile = groups.findIndex((candidate) => candidate.kind === 'file');
      groups.splice(firstFile < 0 ? groups.length : firstFile, 0, group);
    }
    // A mixed group is no longer sourced solely from one ssh_config file.
    group.tooltip = undefined;
    group.hosts.push(...ungrouped);
  }

  for (const group of groups) group.hosts.sort(compareManagedHosts);
  const customGroups = groups
    .filter((group) => group.kind === 'custom')
    .sort((a, b) => a.label.localeCompare(b.label));
  const fileGroups = groups.filter((group) => group.kind === 'file');
  return [...customGroups, ...fileGroups];
}

/**
 * The host a query is most likely spelling out: what Enter connects to, and
 * what the sidebar highlights so you can see it before pressing it. Ties keep
 * the caller's order, leaving the tree's own arrangement to break them.
 *
 * Scoring the flat list beats grouping it: quick-connect has to answer for the
 * text as typed, on every keystroke.
 */
export function bestManagedHostMatch(
  hosts: readonly ManagedHost[],
  normalizedQuery: string,
): ManagedHost | undefined {
  const tokens = searchTokens(normalizedQuery);
  if (tokens.length === 0) return undefined;
  let best: ManagedHost | undefined;
  let bestScore = 0;
  for (const host of hosts) {
    const searchable =
      host.kind === 'ssh'
        ? hostSearchText(host.entry)
        : host.kind === 'wsl'
          ? wslHostSearchText(host.entry)
          : savedHostSearchText(host.entry);
    const score = matchScore(
      managedHostDisplayName(host).toLowerCase(),
      searchable,
      normalizedQuery,
      tokens,
    );
    if (score === undefined) continue;
    if (score > bestScore) {
      best = host;
      bestScore = score;
    }
  }
  return best;
}

/** Every Muxus group label in use, across both host sources, for pickers. */
export function knownHostGroups(
  sshHosts: readonly SshHostEntry[],
  savedProfiles: readonly SavedHostProfile[],
): string[] {
  return [
    ...new Set(
      [
        ...sshHosts.map((host) => host.metadata?.group),
        ...savedProfiles.map((profile) => profile.metadata.group),
      ].filter((value): value is string => !!value),
    ),
  ].sort((a, b) => a.localeCompare(b));
}

export function managedHostDisplayName(host: ManagedHost): string {
  if (host.kind === 'wsl') return host.entry.launcher.name.trim() || host.entry.name;
  return host.kind === 'ssh'
    ? hostDisplayName(host.entry)
    : savedHostDisplayName(host.entry);
}

/** Alphabetize a mixed host list by the name shown in the sidebar. */
export function alphabetizeManagedHosts(hosts: readonly ManagedHost[]): ManagedHost[] {
  return hosts.toSorted((left, right) =>
    managedHostDisplayName(left).localeCompare(managedHostDisplayName(right)),
  );
}

/** Hosts in the order a list shows them, followed by those it does not show. */
export function inListOrder(
  hosts: readonly ManagedHost[],
  listed: readonly ManagedHost[],
): ManagedHost[] {
  const place = new Map(listed.map((host, index) => [managedHostKey(host), index]));
  const placeOf = (host: ManagedHost) => place.get(managedHostKey(host)) ?? listed.length;
  return hosts.toSorted((left, right) => placeOf(left) - placeOf(right));
}

export function managedHostAddress(host: ManagedHost): string {
  if (host.kind === 'wsl') return `WSL · ${host.entry.name}`;
  return host.kind === 'ssh' ? hostAddress(host.entry) : savedHostAddress(host.entry);
}

export function managedHostRef(host: SavedManagedHost): ManagedHostRef {
  return host.kind === 'ssh'
    ? { kind: 'ssh', alias: host.entry.alias }
    : { kind: 'profile', id: host.entry.id };
}

export function managedHostRefKey(ref: ManagedHostRef): string {
  return ref.kind === 'ssh' ? `ssh:${ref.alias}` : `profile:${ref.id}`;
}

/**
 * Stable identity used for list keys, drag state, and reorder payloads. A
 * distribution's is the key its sessions and workloads are kept under.
 */
export function managedHostKey(host: ManagedHost): string {
  return host.kind === 'wsl' ? wslHostKey(host.entry.name) : managedHostRefKey(managedHostRef(host));
}

/**
 * The per-kind clipboard action offered in the host context menu. Saved hosts
 * it jumps through are spelled out from `savedProfiles`.
 */
export function managedHostCopyCommand(
  host: ManagedHost,
  savedProfiles: readonly SavedHostProfile[] = [],
): { label: string; text: string } {
  if (host.kind === 'ssh') {
    return { label: 'Copy ssh command', text: `ssh ${host.entry.alias}` };
  }
  if (host.kind === 'wsl') {
    return { label: 'Copy wsl command', text: `wsl.exe -d ${shellArgument(host.entry.name)}` };
  }
  const profile = host.entry.profile;
  if (profile.kind === 'ssh') {
    return {
      label: 'Copy ssh command',
      text: savedSshCopyCommand(profile, savedProfiles),
    };
  }
  if (profile.kind === 'rdp' || profile.kind === 'vnc') {
    return { label: 'Copy address', text: `${profile.host}:${profile.port}` };
  }
  if (profile.kind === 'gnmi') return { label: 'Copy gnmic command', text: gnmicCommand(profile) };
  if (profile.kind === 'netconf') {
    const user = profile.username ? `${profile.username}@` : '';
    return { label: 'Copy ssh command', text: `ssh -p ${profile.port} ${user}${profile.host} -s netconf` };
  }
  if (profile.kind === 'web') return { label: 'Copy address', text: profile.url };
  return profile.kind === 'telnet'
    ? { label: 'Copy telnet command', text: `telnet ${profile.host} ${profile.port}` }
    : { label: 'Copy device path', text: profile.path };
}

/** Render a self-contained profile as a pasteable OpenSSH command. */
function savedSshCopyCommand(
  profile: SshProfile,
  savedProfiles: readonly SavedHostProfile[],
): string {
  const args = ['ssh'];
  if (profile.port) args.push('-p', String(profile.port));
  for (const file of profile.identityFiles ?? []) args.push('-i', file);
  for (const file of profile.certificateFiles ?? []) {
    args.push('-o', `CertificateFile=${file}`);
  }
  if (profile.identitiesOnly !== undefined) {
    args.push('-o', `IdentitiesOnly=${profile.identitiesOnly ? 'yes' : 'no'}`);
  }
  if (profile.identityAgent) {
    args.push('-o', `IdentityAgent=${profile.identityAgent}`);
  }
  if (profile.forwardAgent) args.push('-A');
  if (profile.forwardX11 !== undefined) args.push(profile.forwardX11 ? '-X' : '-x');
  const jumps = openSshJumpHops(profile.proxyJump ?? [], savedProfiles);
  if (jumps.length) args.push('-J', jumps.join(','));
  if (profile.proxyCommand) {
    args.push('-o', `ProxyCommand=${profile.proxyCommand}`);
  }
  if (profile.passwordOnly) {
    args.push(
      '-o',
      'PubkeyAuthentication=no',
      '-o',
      'PreferredAuthentications=keyboard-interactive,password',
    );
  }
  for (const forward of profile.forwards ?? []) {
    if (forward.type === 'dynamic') {
      args.push('-D', String(forward.bindPort));
      continue;
    }
    const option = forward.type === 'local' ? '-L' : '-R';
    args.push(
      option,
      `${forward.bindPort}:${forward.targetHost}:${forward.targetPort}`,
    );
  }
  if (profile.requestTty === 'no') args.push('-T');
  if (profile.requestTty === 'yes') args.push('-t');
  if (profile.requestTty === 'force') args.push('-tt');
  if (profile.requestTty === 'auto') args.push('-o', 'RequestTTY=auto');
  if (profile.strictHostKeyChecking) {
    args.push(
      '-o',
      `StrictHostKeyChecking=${profile.strictHostKeyChecking}`,
    );
  }
  for (const { keyword, value } of savedHostAlgorithmOptions(profile)) {
    args.push('-o', `${keyword}=${value}`);
  }
  args.push(profile.user ? `${profile.user}@${profile.target}` : profile.target);
  if (profile.remoteCommand) args.push(profile.remoteCommand);
  return args.map(shellArgument).join(' ');
}

function shellArgument(value: string): string {
  return /^[A-Za-z0-9_@%+=:,./~-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", `'"'"'`)}'`;
}

/** Hosts in their own order: where each was last put, then by name. */
export function sortManagedHosts(hosts: readonly ManagedHost[]): ManagedHost[] {
  return hosts.toSorted(compareManagedHosts);
}

function compareManagedHosts(a: ManagedHost, b: ManagedHost): number {
  const aMetadata = a.entry.metadata;
  const bMetadata = b.entry.metadata;
  return (
    (aMetadata?.sortOrder ?? Number.MAX_SAFE_INTEGER) -
      (bMetadata?.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
    managedHostDisplayName(a).localeCompare(managedHostDisplayName(b))
  );
}
