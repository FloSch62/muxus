import os from 'node:os';
import {
  type ExternalPasswordRef,
  type SshProfile,
  listedHostFor,
  savedHostHopId,
} from '@muxus/shared';
import {
  expandIdentityPath,
  isConcreteAlias,
  listedHosts,
  parseHostSpec,
  resolveHost,
  sortHostList,
  type ConfigDocument,
  type ResolvedTarget,
} from './ssh-config.js';
import type { FolderAuthLookup, FolderPasswordRef } from './folder-auth.js';

const MAX_JUMP_DEPTH = 8;

/** One node of the dial plan: the final target or a ProxyJump hop before it. */
export interface ChainHop {
  /** What the user wrote for this node — an alias or [user@]host[:port]. */
  spec: { host: string; user?: string; port?: number };
  resolved: ResolvedTarget;
  user: string;
  port: number;
  /** Display label for prompts when this is an intermediate hop. */
  hopLabel?: string;
  /** A host saved in Muxus app data: its settings live in the host editor, not in ssh_config. */
  savedHost?: boolean;
  /** The password-manager entry this host itself logs in with. */
  passwordRef?: ExternalPasswordRef;
  /** Folder passwords this hop may fall back to, nearest first. */
  folderPasswords?: readonly FolderPasswordRef[];
  /** Target only: the host key an ssh:// link pinned, in canonical form. */
  hostKeyFingerprint?: string;
  /**
   * Which of its names came from outside ssh_config and the user's own saved
   * hosts, such as a shared list's or one given to connect: like the names on
   * OpenSSH's command line, they reach a ProxyCommand only if no shell would act on them.
   */
  outsideNames?: { host: boolean; user: boolean };
}

/** The dial plan for one route: its hops, target and multiplexing key. */
export interface RoutePlan {
  chain: ChainHop[];
  target: ChainHop;
  /** The target as the person knows it, named by the questions of its jump hosts. */
  destination: string;
  metadataAlias: string | undefined;
  consoleCompatibility: boolean;
  disableSftp: boolean;
  key: string;
}

/** Which host a remembered route belongs to. */
export function lastRouteKey(profile: SshProfile): string {
  return profile.profileId ? `profile:${profile.profileId}` : `target:${profile.user ?? ''}@${profile.target}:${profile.port ?? ''}`;
}

/**
 * Identity of a dial plan for connection sharing: the resolved hop sequence
 * (user@hostname:port and agent-forwarding policy for each hop) plus the
 * expanded ProxyCommand transport when one applies. Settings that matter only
 * while establishing a transport — auth and keepalive policy alike — are
 * deliberately absent: a keepalive preference change must not fork sharing
 * (and demand a second login) while the established transport still works.
 */
export function muxKey(
  chain: ChainHop[],
  disableSftp = false,
  consoleCompatibility = false,
): string {
  // A pinned target never shares a transport whose key it has not checked.
  const hops = chain.map(
    (hop) =>
      `${hop.user}@${hop.resolved.hostname}:${hop.port};agentForward=${hop.resolved.forwardAgent ? 'yes' : 'no'}${
        hop.hostKeyFingerprint ? `;hostKey=${hop.hostKeyFingerprint}` : ''
      }`,
  );
  const first = chain[0];
  const proxy = first?.resolved.proxyCommand ? expandedProxyCommand(first) : undefined;
  let key = (proxy ? [`proxy(${proxy})`, ...hops] : hops).join(' -> ');
  if (disableSftp) key += ';muxusSftp=disabled';
  if (consoleCompatibility) key += ';muxusConsole=compatible';
  return key;
}

/** The password-manager entry linked to an OpenSSH alias or to a saved Muxus host. */
export interface PasswordRefLookups {
  forHost?: (alias: string) => ExternalPasswordRef | undefined;
  forProfile?: (id: string) => ExternalPasswordRef | undefined;
}

/**
 * Expand a profile into the ordered list of hosts to dial: every ProxyJump
 * hop (each recursively resolved through the config, like the `ssh -W`
 * processes OpenSSH would spawn) and the final target last. Each hop that is
 * a saved alias picks up its own folder's defaults as the lowest-priority
 * config layer. A hop naming a saved Muxus SSH host dials with that host's
 * own settings, exactly as connecting to it directly would.
 */
export function buildChain(
  doc: ConfigDocument,
  profile: Omit<SshProfile, 'kind'>,
  folderAuthFor?: FolderAuthLookup,
  profileFolderAuthFor?: FolderAuthLookup,
  savedProfileFor?: (id: string) => SshProfile | undefined,
  passwordRefs?: PasswordRefLookups,
  sharedSourceFor?: (id: string) => string | undefined,
): ChainHop[] {
  const chain: ChainHop[] = [];
  const visited = new Set<string>();

  /**
   * `owner` is the Muxus-side profile whose fields win over the resolved
   * base: the requested profile for the final target, or the saved host a
   * jump hop names. Plain jump hops have none and resolve through the config.
   */
  const walk = (
    spec: { host: string; user?: string; port?: number },
    owner: Omit<SshProfile, 'kind'> | undefined,
    final: boolean,
    depth: number,
  ): void => {
    if (depth > MAX_JUMP_DEPTH) throw new Error('ProxyJump chain too deep');
    const visitKeys = [
      ...(!final && owner?.profileId ? [] : [spec.host]),
      ...(owner?.profileId ? [`profile:${owner.profileId}`] : []),
    ];
    if (visitKeys.some((key) => visited.has(key))) {
      throw new Error(`ProxyJump cycle detected at "${spec.host}"`);
    }
    for (const key of visitKeys) visited.add(key);
    const fromConfig = owner?.useConfig !== false;
    const folder = fromConfig
      ? folderAuthFor?.(spec.host)
      : owner?.profileId
        ? profileFolderAuthFor?.(owner.profileId)
        : undefined;
    const hostPasswordRef = fromConfig
      ? passwordRefs?.forHost?.(spec.host)
      : owner?.profileId
        ? passwordRefs?.forProfile?.(owner.profileId)
        : undefined;
    const configuredBase = fromConfig
      ? resolveHost(doc, spec.host, folder?.optionLines)
      : folder
        ? resolveHost(EMPTY_CONFIG_DOCUMENT, spec.host, folder.optionLines)
        : directSettings(spec.host);
    // The application preference is a fallback, not an override: aliases with
    // an explicit ServerAliveInterval (including 0) keep their own policy.
    // Apply it to jump hops as well so every TCP leg stays alive while idle.
    const base = {
      ...configuredBase,
      serverAliveInterval:
        configuredBase.serverAliveInterval ?? profile.keepaliveIntervalSeconds,
    };
    const user = owner?.user ?? spec.user ?? base.user ?? os.userInfo().username;
    // OpenSSH checks only the names on its command line (CVE-2023-51385), not
    // those of the user's own configuration.
    const ownSavedHost = !!owner?.profileId && !sharedSourceFor?.(owner.profileId);
    const outsideNames = {
      host: !ownSavedHost && !(fromConfig && findMetadataAlias(doc, spec.host) !== undefined),
      user: !ownSavedHost && (owner?.user ?? spec.user) !== undefined,
    };
    const resolved = owner ? overlayProfile(base, owner, user) : base;
    for (const hopSpec of resolved.proxyJump) {
      const savedId = savedHostHopId(hopSpec);
      if (savedId === undefined) {
        walk(parseHostSpec(hopSpec), undefined, false, depth + 1);
        continue;
      }
      const saved = savedProfileFor?.(savedId);
      if (!saved || saved.useConfig !== false) {
        throw new Error(`saved SSH host "${savedId}" used as a jump host was not found`);
      }
      walk(parseHostSpec(saved.target), { ...saved, profileId: savedId }, false, depth + 1);
    }
    chain.push({
      spec,
      resolved,
      user,
      port: owner?.port ?? spec.port ?? resolved.port,
      hopLabel: final ? undefined : spec.host,
      ...(!fromConfig && owner?.profileId ? { savedHost: true } : {}),
      folderPasswords: folder?.passwords,
      ...(hostPasswordRef ? { passwordRef: hostPasswordRef } : {}),
      ...(final && profile.hostKeyFingerprint
        ? { hostKeyFingerprint: profile.hostKeyFingerprint }
        : {}),
      ...(outsideNames.host || outsideNames.user ? { outsideNames } : {}),
    });
  };

  walk(parseHostSpec(profile.target), profile, true, 0);
  return chain;
}

/** Layer a profile's own connection fields over the settings it resolved to. */
function overlayProfile(
  base: ResolvedTarget,
  profile: Omit<SshProfile, 'kind'>,
  user: string,
): ResolvedTarget {
  return {
    ...base,
    identityFiles:
      profile.identityFiles === undefined
        ? base.identityFiles
        : profile.identityFiles.map((file) =>
            expandIdentityPath(file, { h: base.hostname, r: user }),
          ),
    certificateFiles:
      profile.certificateFiles === undefined
        ? base.certificateFiles
        : profile.certificateFiles.map((file) =>
            expandIdentityPath(file, { h: base.hostname, r: user }),
          ),
    identitiesOnly: profile.identitiesOnly ?? base.identitiesOnly,
    identityAgent: profile.identityAgent ?? base.identityAgent,
    forwardAgent: profile.forwardAgent ?? base.forwardAgent,
    forwardX11: profile.forwardX11 ?? base.forwardX11,
    proxyJump: profile.proxyJump ?? base.proxyJump,
    proxyCommand:
      profile.proxyCommand ??
      (profile.proxyJump === undefined ? base.proxyCommand : undefined),
    forwards: profile.forwards ?? base.forwards,
    passwordOnly: profile.passwordOnly ?? base.passwordOnly,
    remoteCommand: profile.remoteCommand ?? base.remoteCommand,
    requestTty: profile.requestTty ?? base.requestTty,
    strictHostKeyChecking:
      profile.strictHostKeyChecking ?? base.strictHostKeyChecking,
    kexAlgorithms: profile.kexAlgorithms ?? base.kexAlgorithms,
    hostKeyAlgorithms: profile.hostKeyAlgorithms ?? base.hostKeyAlgorithms,
    ciphers: profile.ciphers ?? base.ciphers,
    macs: profile.macs ?? base.macs,
  };
}

/** Empty base used to apply only Muxus folder defaults to a DB-backed host. */
const EMPTY_CONFIG_DOCUMENT: ConfigDocument = {
  rootPath: '',
  files: new Map(),
  fileOrder: [],
  blocks: [],
  sequence: [],
};

function directSettings(hostname: string): ResolvedTarget {
  return {
    hostname,
    port: 22,
    identityFiles: [],
    certificateFiles: [],
    identitiesOnly: false,
    forwardAgent: false,
    proxyJump: [],
    forwards: [],
    passwordOnly: false,
    setEnv: {},
    sendEnv: [],
  };
}

/** What OpenSSH refuses in a host name from its command line (ssh.c valid_hostname). */
const UNSAFE_HOST_NAME = /^-|[\s\p{Cc}'`"$\\;&<>|(){}]/u;
/** And in a user name (valid_ruser), which keeps `$` and an inner `\`, as in DOMAIN\user. */
const UNSAFE_USER_NAME = /^-|[\p{Cc}'`";&<>|(){}]|\s-|\\$/u;

/**
 * Expand the tokens accepted by OpenSSH's ProxyCommand directive. Names from
 * outside the user's own configuration pass OpenSSH's command-line checks first.
 */
export function expandProxyCommand(
  command: string,
  tokens: { hostname: string; originalHost: string; port: number; user: string },
  outside: { host: boolean; user: boolean } = { host: false, user: false },
): string {
  const checked = (value: string, unsafe: RegExp | false) => {
    if (unsafe && unsafe.test(value)) throw new Error(`"${value}" cannot be passed to a ProxyCommand`);
    return value;
  };
  return command.replace(/%%|%[hnpr]/g, (token) => {
    switch (token) {
      case '%%':
        return '%';
      case '%h':
        return checked(tokens.hostname, outside.host && UNSAFE_HOST_NAME);
      case '%n':
        return checked(tokens.originalHost, outside.host && UNSAFE_HOST_NAME);
      case '%p':
        return String(tokens.port);
      default:
        return checked(tokens.user, outside.user && UNSAFE_USER_NAME);
    }
  });
}

/** A hop's ProxyCommand with its tokens filled in, if it has one. */
export function expandedProxyCommand(hop: ChainHop): string | undefined {
  if (!hop.resolved.proxyCommand) return undefined;
  return expandProxyCommand(
    hop.resolved.proxyCommand,
    {
      hostname: hop.resolved.hostname,
      originalHost: hop.spec.host,
      port: hop.port,
      user: hop.user,
    },
    hop.outsideNames,
  );
}

/**
 * Ad-hoc targets never masquerade as OpenSSH-backed database profiles. Same
 * answer as looking the target up in listHosts(), without resolving every
 * host in the config on each connect.
 */
export function findMetadataAlias(doc: ConfigDocument, requestedHost: string): string | undefined {
  return doc.blocks.some((block) =>
    block.patterns.some((pattern) => pattern === requestedHost && isConcreteAlias(pattern)),
  )
    ? requestedHost
    : undefined;
}

/**
 * The alias of the host the window reads a tab's host metadata from: the
 * host list's first entry naming `target`, in the order the list is served.
 * Only a plain alias names one, not `user@alias` or `alias:port`.
 */
export function listedMetadataAlias(doc: ConfigDocument, target: string): string | undefined {
  return listedHostFor(sortHostList(listedHosts(doc)), target)?.alias;
}
