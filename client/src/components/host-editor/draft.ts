import {
  ALGORITHM_LIST_PATTERN,
  type ExternalPasswordRef,
  SAVED_HOST_ALGORITHMS,
  savedHostAlgorithmOptions,
  savedHostHopId,
  type ConfigForward,
  type HostKeywordHighlightConfig,
  type HostUpsertRequest,
  type SavedHostProfile,
  type SavedHostProfileInput,
  type SshHostEntry,
} from '@muxus/shared';
import {
  blankHostSessionLoggingDraft,
  type HostSessionLoggingDraft,
} from '../../session-logging-policy.js';
import { antiIdleDraft, antiIdleProblem, type AntiIdleDraft } from '../../anti-idle.js';
import { forwardDraft, forwardTyped, type ForwardDraft } from '../../forward-rule.js';
import {
  loginSequenceDraft,
  loginSequenceProblem,
  type LoginSequenceDraft,
} from '../../login-sequence.js';
import {
  hostTerminalInputModes,
  type TerminalInputModes,
} from '../../terminal/input-modes.js';
import { keywordHighlightRulesProblem } from '../../terminal/keyword-matching.js';
import {
  pastePromptWaitDraft,
  pastePromptWaitProblem,
  type PastePromptWaitDraft,
} from '../../terminal/paste-prompt.js';
import { optionValue } from './advanced-options.js';
import { parseHostTarget } from './native-draft.js';

export type IdentityAgentMode = 'default' | 'environment' | 'custom' | 'none';
export type RemoteCommandMode = 'inherit' | 'shell' | 'command';
export type RequestTtyMode = 'inherit' | 'no' | 'yes' | 'force' | 'auto';
export type StrictHostKeyCheckingMode = 'inherit' | 'yes' | 'no' | 'accept-new' | 'ask';
/** ForwardX11: 'inherit' follows ssh_config, else the Muxus platform default. */
export type ForwardX11Mode = 'inherit' | 'yes' | 'no';

/** Everything the editor form holds, in form-friendly shapes (ports as text). */
export interface HostDraft {
  /** Whether Muxus owns the connection or writes an OpenSSH Host block. */
  storage: 'openssh' | 'muxus';
  /** Space-separated aliases for the Host line (usually one). */
  aliasText: string;
  description: string;
  /** Muxus-only presentation metadata, saved alongside the block. */
  displayName: string;
  group: string;
  color?: string;
  /** Icon shown instead of the connection kind's; an id of the host icon catalog. */
  icon?: string;
  /** Empty follows the application theme's terminal scheme preference. */
  terminalScheme?: string;
  terminalFontColor?: string;
  terminalBackgroundColor?: string;
  /** Command button group the bar switches to in this host's sessions. */
  commandButtonGroup?: string;
  /** Paste pacing; unset follows the Terminal settings. */
  pasteLineDelayMs?: number;
  pasteCharDelayMs?: number;
  /** Pastes wait for the prompt after each line. */
  pastePromptWait: PastePromptWaitDraft;
  /** Text typed into idle sessions. */
  antiIdle: AntiIdleDraft;
  /** Backspace and Enter keys, implicit CR and local echo. */
  inputModes: TerminalInputModes;
  /** Muxus-only plain-shell mode: no SFTP or shell integration. */
  disableSftp: boolean;
  /** Muxus-only console mode: also no env requests, with PTY rejection fallback. */
  consoleCompatibility: boolean;
  systemOpenSsh: boolean;
  /** Password-manager entry the host logs in with; a reference, never the password. */
  passwordRef: ExternalPasswordRef | undefined;
  /** Look for containers, clusters and VMs on connect; 'default' follows Settings. */
  discoverEnvironments: EnvironmentDiscoveryDraft;
  /** Source control for this host: like Settings, or always on or off. */
  sourceControl: EnvironmentDiscoveryDraft;
  /** Target config file; '' keeps the block's file (or the root for new hosts). */
  file: string;
  hostname: string;
  user: string;
  port: string;
  authMode: 'default' | 'key' | 'password';
  identityFiles: string[];
  certificateFiles: string[];
  /** As the host has it (unset when absent); `authChoice` sets it. */
  identitiesOnly?: boolean;
  identityAgentMode: IdentityAgentMode;
  /** Custom agent socket path or environment indirection. */
  identityAgent: string;
  forwardAgent: boolean;
  forwardX11: ForwardX11Mode;
  routeMode: 'direct' | 'jump' | 'command';
  proxyJump: string[];
  /** The block says `ProxyJump none`: a direct connection even where `Host *` names a jump host. */
  proxyJumpNone?: boolean;
  /** Jump routes tried in order when `proxyJump` fails, each a whole chain. */
  proxyJumpFallbacks: string[][];
  proxyCommand: string;
  forwards: ConfigForward[];
  /** Typed but not added yet; kept here so saving can point at them. */
  pendingKey: string;
  pendingCertificate: string;
  /** Signing in with a password manager entry was chosen, but not yet which one. */
  pendingEntry: boolean;
  pendingJump: string;
  pendingFallback: string;
  pendingForward: ForwardDraft;
  remoteCommandMode: RemoteCommandMode;
  remoteCommand: string;
  requestTty: RequestTtyMode;
  strictHostKeyChecking: StrictHostKeyCheckingMode;
  extras: Array<{ keyword: string; value: string }>;
  keywordHighlights: HostKeywordHighlightConfig;
  sessionLogging: HostSessionLoggingDraft;
  /** Muxus-only login steps, saved with the metadata. */
  loginSequence: LoginSequenceDraft;
}

export function blankDraft(
  prefillTarget = '',
  group = '',
  storage: HostDraft['storage'] = 'openssh',
): HostDraft {
  // A quick-connect target already carries the fields the form asks for; a bare
  // name the sidebar could not find is just the alias. A Muxus profile needs
  // its hostname spelled out, so the bare name fills that too.
  const target = prefillTarget.trim();
  const parsed = /[@:]/.test(target) ? parseHostTarget(target) : undefined;
  return {
    storage,
    aliasText: parsed?.host ?? target,
    description: '',
    displayName: '',
    group,
    color: undefined,
    icon: undefined,
    terminalScheme: undefined,
    terminalFontColor: undefined,
    terminalBackgroundColor: undefined,
    commandButtonGroup: undefined,
    pasteLineDelayMs: undefined,
    pasteCharDelayMs: undefined,
    pastePromptWait: pastePromptWaitDraft(undefined),
    antiIdle: antiIdleDraft(undefined),
    inputModes: hostTerminalInputModes(undefined),
    disableSftp: false,
    consoleCompatibility: false,
    systemOpenSsh: false,
    passwordRef: undefined,
    discoverEnvironments: 'default',
    sourceControl: 'default',
    file: '',
    hostname: parsed?.host ?? (storage === 'muxus' ? target : ''),
    user: parsed?.user ?? '',
    port: parsed?.port ?? '',
    authMode: 'default',
    identityFiles: [],
    certificateFiles: [],
    // "Specific key file" is an exact-key mode. This stays dormant while the
    // default auth mode is selected, then serializes as IdentitiesOnly yes.
    identitiesOnly: true,
    identityAgentMode: 'default',
    identityAgent: '',
    forwardAgent: false,
    forwardX11: 'inherit',
    routeMode: 'direct',
    proxyJump: [],
    proxyJumpFallbacks: [],
    proxyCommand: '',
    forwards: [],
    ...nothingPending(),
    remoteCommandMode: 'inherit',
    remoteCommand: '',
    requestTty: 'inherit',
    strictHostKeyChecking: 'inherit',
    extras: [],
    keywordHighlights: { inheritGlobal: true, rules: [] },
    sessionLogging: blankHostSessionLoggingDraft(),
    loginSequence: loginSequenceDraft(undefined),
  };
}

function nothingPending() {
  return {
    pendingKey: '',
    pendingCertificate: '',
    pendingEntry: false,
    pendingJump: '',
    pendingFallback: '',
    pendingForward: forwardDraft(),
  } satisfies Partial<HostDraft>;
}

/** Hosts as ProxyJump takes them: one, or several with commas between them. */
export function typedHops(text: string): string[] {
  return text
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean);
}

/** Build the form state from a listed entry's own block options. */
export function draftFromEntry(entry: SshHostEntry, duplicate: boolean): HostDraft {
  const o = entry.options;
  const identityAgent = identityAgentDraft(o.identityAgent);
  const remoteCommand = remoteCommandDraft(o.remoteCommand);
  return {
    storage: 'openssh',
    aliasText: duplicate ? `${entry.alias}-copy` : entry.aliases.join(' '),
    description: entry.description ?? '',
    displayName: duplicate ? '' : (entry.metadata?.displayName ?? ''),
    group: entry.metadata?.group ?? '',
    color: entry.metadata?.color,
    icon: entry.metadata?.icon,
    terminalScheme: entry.metadata?.terminalScheme,
    terminalFontColor: entry.metadata?.terminalFontColor,
    terminalBackgroundColor: entry.metadata?.terminalBackgroundColor,
    commandButtonGroup: entry.metadata?.commandButtonGroup,
    pasteLineDelayMs: entry.metadata?.pasteLineDelayMs,
    pasteCharDelayMs: entry.metadata?.pasteCharDelayMs,
    pastePromptWait: pastePromptWaitDraft(entry.metadata?.pastePromptWait),
    antiIdle: antiIdleDraft(entry.metadata?.antiIdle),
    inputModes: hostTerminalInputModes(entry.metadata),
    disableSftp: entry.metadata?.disableSftp ?? false,
    consoleCompatibility: entry.metadata?.consoleCompatibility ?? false,
    systemOpenSsh: entry.metadata?.systemOpenSsh ?? false,
    passwordRef: entry.metadata?.passwordRef,
    discoverEnvironments: environmentDiscoveryDraft(entry.metadata?.discoverEnvironments),
    sourceControl: environmentDiscoveryDraft(entry.metadata?.sourceControl),
    file: entry.file,
    hostname: o.hostname ?? '',
    user: o.user ?? '',
    port: o.port?.toString() ?? '',
    authMode:
      o.passwordOnly
        ? 'password'
        : (o.identityFiles?.length || o.certificateFiles?.length)
          ? 'key'
          : 'default',
    identityFiles: o.identityFiles ?? [],
    certificateFiles: o.certificateFiles ?? [],
    identitiesOnly: o.identitiesOnly,
    identityAgentMode: identityAgent.mode,
    identityAgent: identityAgent.value,
    forwardAgent: o.forwardAgent ?? false,
    forwardX11: forwardX11Draft(o.forwardX11),
    routeMode: o.proxyCommand
      ? 'command'
      : o.proxyJump?.length
        ? 'jump'
        : 'direct',
    proxyJump: o.proxyJump ?? [],
    proxyJumpNone: o.proxyJump?.length === 0,
    proxyJumpFallbacks: entry.metadata?.proxyJumpFallbacks ?? [],
    proxyCommand: o.proxyCommand ?? '',
    forwards: o.forwards ?? [],
    ...nothingPending(),
    remoteCommandMode: remoteCommand.mode,
    remoteCommand: remoteCommand.value,
    requestTty: o.requestTty ?? 'inherit',
    strictHostKeyChecking: o.strictHostKeyChecking ?? 'inherit',
    extras: o.extras ?? [],
    keywordHighlights: entry.metadata?.keywordHighlights ?? {
      inheritGlobal: true,
      rules: [],
    },
    sessionLogging: blankHostSessionLoggingDraft(),
    loginSequence: loginSequenceDraft(entry.metadata?.loginSequence),
  };
}

/** Build the SSH form from a Muxus-owned database profile. */
export function draftFromSavedSshProfile(
  saved: SavedHostProfile,
  duplicate: boolean,
): HostDraft {
  if (saved.profile.kind !== 'ssh') {
    throw new Error('saved host is not an SSH profile');
  }
  const profile = saved.profile;
  const identityAgent = identityAgentDraft(profile.identityAgent);
  const remoteCommand = remoteCommandDraft(profile.remoteCommand);
  return {
    storage: 'muxus',
    aliasText: duplicate ? `${saved.name} copy` : saved.name,
    description: '',
    displayName: duplicate ? '' : (saved.metadata.displayName ?? ''),
    group: saved.metadata.group ?? '',
    color: saved.metadata.color,
    icon: saved.metadata.icon,
    terminalScheme: saved.metadata.terminalScheme,
    terminalFontColor: saved.metadata.terminalFontColor,
    terminalBackgroundColor: saved.metadata.terminalBackgroundColor,
    commandButtonGroup: saved.metadata.commandButtonGroup,
    pasteLineDelayMs: saved.metadata.pasteLineDelayMs,
    pasteCharDelayMs: saved.metadata.pasteCharDelayMs,
    pastePromptWait: pastePromptWaitDraft(saved.metadata.pastePromptWait),
    antiIdle: antiIdleDraft(saved.metadata.antiIdle),
    inputModes: hostTerminalInputModes(saved.metadata),
    disableSftp: saved.metadata.disableSftp ?? false,
    consoleCompatibility: saved.metadata.consoleCompatibility ?? false,
    systemOpenSsh: saved.metadata.systemOpenSsh ?? false,
    passwordRef: saved.metadata.passwordRef,
    discoverEnvironments: environmentDiscoveryDraft(saved.metadata.discoverEnvironments),
    sourceControl: environmentDiscoveryDraft(saved.metadata.sourceControl),
    file: '',
    hostname: profile.target,
    user: profile.user ?? '',
    port: profile.port?.toString() ?? '',
    authMode:
      profile.passwordOnly
        ? 'password'
        : (profile.identityFiles?.length || profile.certificateFiles?.length)
          ? 'key'
          : 'default',
    identityFiles: profile.identityFiles ?? [],
    certificateFiles: profile.certificateFiles ?? [],
    identitiesOnly: profile.identitiesOnly,
    identityAgentMode: identityAgent.mode,
    identityAgent: identityAgent.value,
    forwardAgent: profile.forwardAgent ?? false,
    forwardX11: forwardX11Draft(profile.forwardX11),
    routeMode: profile.proxyCommand
      ? 'command'
      : profile.proxyJump?.length
        ? 'jump'
        : 'direct',
    proxyJump: profile.proxyJump ?? [],
    proxyJumpFallbacks: profile.proxyJumpFallbacks ?? [],
    proxyCommand: profile.proxyCommand ?? '',
    forwards: profile.forwards ?? [],
    ...nothingPending(),
    remoteCommandMode: remoteCommand.mode,
    remoteCommand: remoteCommand.value,
    requestTty: profile.requestTty ?? 'inherit',
    strictHostKeyChecking: profile.strictHostKeyChecking ?? 'inherit',
    extras: savedHostAlgorithmOptions(profile),
    keywordHighlights: saved.metadata.keywordHighlights ?? {
      inheritGlobal: true,
      rules: [],
    },
    sessionLogging: blankHostSessionLoggingDraft(),
    loginSequence: loginSequenceDraft(saved.metadata.loginSequence),
  };
}

/** The fallback routes to save: only a jump route has any. */
export function draftJumpFallbacks(draft: HostDraft): string[][] | undefined {
  return draft.routeMode === 'jump' && draft.proxyJumpFallbacks.length > 0
    ? draft.proxyJumpFallbacks
    : undefined;
}

export function draftAliases(draft: HostDraft): string[] {
  return draft.aliasText.trim().split(/\s+/).filter(Boolean);
}

const ALIAS_RE = /^[^\s#*?!]+$/;
/** The only Advanced options a host in Muxus app data keeps, lowercased. */
const SAVED_HOST_KEYWORDS = new Set(SAVED_HOST_ALGORITHMS.map(({ keyword }) => keyword.toLowerCase()));

export function draftProblem(draft: HostDraft): string | null {
  if (draft.storage === 'muxus') {
    if (!draft.aliasText.trim()) return 'A name is required — it labels this host in Muxus.';
    if (draft.aliasText.trim().length > 200) return 'The host name must be 200 characters or fewer.';
    if (!draft.hostname.trim()) return 'Enter a hostname or IP address.';
    if (draft.extras.some((extra) => !SAVED_HOST_KEYWORDS.has(extra.keyword.trim().toLowerCase()))) {
      return 'Additional ssh_config options require OpenSSH config storage.';
    }
    for (const { keyword } of SAVED_HOST_ALGORITHMS) {
      const value = optionValue(draft.extras, keyword).trim();
      if (value && !ALGORITHM_LIST_PATTERN.test(value)) {
        return `${keyword}: use comma-separated algorithm names, optionally starting with +, ^ or -, without spaces.`;
      }
    }
  }
  const aliases = draftAliases(draft);
  if (draft.storage === 'openssh') {
    if (!aliases.length) return 'An alias is required — it is what you connect as.';
    for (const a of aliases) {
      if (!ALIAS_RE.test(a)) return `"${a}" is not a valid alias (no spaces, wildcards or "!").`;
    }
  }
  if (draft.port && !portOk(draft.port)) return 'Port must be 1–65535.';
  if (draft.authMode === 'key') {
    if (draft.pendingKey.trim()) return 'Add or clear the key file you typed.';
    if (draft.pendingCertificate.trim()) return 'Add or clear the certificate you typed.';
    if (!draft.identityFiles.some((f) => f.trim())) return 'Pick at least one key file, or another way to sign in.';
  }
  if (signInWay(draft) === 'entry' && !draft.passwordRef) {
    return 'Choose the password manager entry, or another way to sign in.';
  }
  if (draft.identityAgentMode === 'custom' && !draft.identityAgent.trim()) {
    return 'Enter an agent socket path or choose another agent source.';
  }
  if (draft.routeMode === 'command' && !draft.proxyCommand.trim()) {
    return 'Proxy command is required when ProxyCommand routing is selected.';
  }
  if (
    draft.storage === 'openssh' &&
    draft.routeMode === 'jump' &&
    draft.proxyJump.some((hop) => savedHostHopId(hop) !== undefined)
  ) {
    return 'Jump hosts saved in Muxus need Muxus app data storage; ssh_config cannot reach them.';
  }
  if (draft.routeMode === 'jump' && draft.proxyJumpFallbacks.length > 0) {
    if (draft.proxyJump.length === 0) return 'Add a jump host before adding fallback routes.';
    if (
      draft.storage === 'openssh' &&
      draft.proxyJumpFallbacks.some((route) => route.some((hop) => savedHostHopId(hop) !== undefined))
    ) {
      return 'Fallback routes through hosts saved in Muxus need Muxus app data storage.';
    }
  }
  if (draft.routeMode === 'jump') {
    if (draft.pendingJump.trim()) return 'Add or clear the jump host you typed.';
    if (draft.proxyJump.length === 0) return 'Add a jump host, or choose Direct connection.';
    // System OpenSSH hides the field, so its text cannot be cleared there.
    if (draft.pendingFallback.trim() && !draft.systemOpenSsh) return 'Add or clear the fallback route you typed.';
  }
  if (draft.remoteCommandMode === 'command' && !draft.remoteCommand.trim()) {
    return 'Enter a startup command or choose a login shell.';
  }
  for (const f of draft.forwards) {
    if (!portOk(String(f.bindPort))) return 'Every forward needs a listen port (1–65535).';
    if (f.type !== 'dynamic' && (!f.targetHost?.trim() || !portOk(String(f.targetPort ?? '')))) return 'Local/remote forwards need a target host and port.';
  }
  if (forwardTyped(draft.pendingForward)) return 'Add or clear the port forward you typed.';
  for (const e of draft.extras) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(e.keyword)) return `"${e.keyword}" is not a valid option keyword.`;
  }
  return (
    pastePromptWaitProblem(draft.pastePromptWait) ??
    antiIdleProblem(draft.antiIdle) ??
    loginSequenceProblem(draft.loginSequence) ??
    keywordHighlightRulesProblem(draft.keywordHighlights.rules)
  );
}

/** Serialize a database-backed SSH host without involving ssh_config. */
export function draftToSavedSshInput(
  draft: HostDraft,
  existingId?: string,
): SavedHostProfileInput {
  const text = (value: string) => value.trim() || undefined;
  return {
    id: existingId,
    name: draft.aliasText.trim(),
    profile: {
      kind: 'ssh',
      target: draft.hostname.trim(),
      useConfig: false,
      user: text(draft.user),
      port: draft.port ? Number(draft.port) : undefined,
      identityFiles:
        draft.authMode === 'key'
          ? draft.identityFiles.map((file) => file.trim()).filter(Boolean)
          : undefined,
      certificateFiles:
        draft.authMode === 'key'
          ? draft.certificateFiles.map((file) => file.trim()).filter(Boolean)
          : undefined,
      identitiesOnly: draft.authMode === 'key' ? draft.identitiesOnly : undefined,
      identityAgent:
        draft.identityAgentMode === 'environment'
          ? 'SSH_AUTH_SOCK'
          : draft.identityAgentMode === 'none'
            ? 'none'
            : draft.identityAgentMode === 'custom'
              ? text(draft.identityAgent)
              : undefined,
      forwardAgent: draft.forwardAgent || undefined,
      forwardX11: forwardX11Option(draft.forwardX11),
      proxyJump:
        draft.routeMode === 'jump' && draft.proxyJump.length > 0
          ? draft.proxyJump
          : undefined,
      proxyJumpFallbacks: draftJumpFallbacks(draft),
      proxyCommand:
        draft.routeMode === 'command' ? text(draft.proxyCommand) : undefined,
      forwards: draft.forwards.length > 0 ? draft.forwards : undefined,
      passwordOnly: draft.authMode === 'password' || undefined,
      remoteCommand:
        draft.remoteCommandMode === 'command'
          ? text(draft.remoteCommand)
          : undefined,
      requestTty: draft.requestTty === 'inherit' ? undefined : draft.requestTty,
      strictHostKeyChecking:
        draft.strictHostKeyChecking === 'inherit'
          ? undefined
          : draft.strictHostKeyChecking,
      kexAlgorithms: text(optionValue(draft.extras, 'KexAlgorithms')),
      hostKeyAlgorithms: text(optionValue(draft.extras, 'HostKeyAlgorithms')),
      ciphers: text(optionValue(draft.extras, 'Ciphers')),
      macs: text(optionValue(draft.extras, 'MACs')),
    },
  };
}

function portOk(v: string): boolean {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 65536;
}

export function draftToRequest(draft: HostDraft, previousAlias?: string): HostUpsertRequest {
  const text = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    aliases: draftAliases(draft),
    description: text(draft.description),
    file: draft.file || undefined,
    previousAlias,
    options: {
      hostname: text(draft.hostname),
      user: text(draft.user),
      port: draft.port ? Number(draft.port) : undefined,
      identityFiles: draft.authMode === 'key' ? draft.identityFiles.map((f) => f.trim()).filter(Boolean) : undefined,
      certificateFiles:
        draft.authMode === 'key'
          ? draft.certificateFiles.map((f) => f.trim()).filter(Boolean)
          : undefined,
      // Set by authChoice when the user picks keys; otherwise as the block has it.
      identitiesOnly: draft.authMode === 'key' ? draft.identitiesOnly : undefined,
      identityAgent:
        draft.identityAgentMode === 'environment'
          ? 'SSH_AUTH_SOCK'
          : draft.identityAgentMode === 'none'
            ? 'none'
            : draft.identityAgentMode === 'custom'
              ? text(draft.identityAgent)
              : undefined,
      forwardAgent: draft.forwardAgent ? true : undefined,
      forwardX11: forwardX11Option(draft.forwardX11),
      proxyJump:
        draft.routeMode === 'jump' && draft.proxyJump.length
          ? draft.proxyJump
          : draft.routeMode === 'direct' && draft.proxyJumpNone
            ? []
            : undefined,
      proxyCommand:
        draft.routeMode === 'command' ? text(draft.proxyCommand) : undefined,
      forwards: draft.forwards.length ? draft.forwards : undefined,
      passwordOnly: draft.authMode === 'password' ? true : undefined,
      remoteCommand:
        draft.remoteCommandMode === 'shell'
          ? 'none'
          : draft.remoteCommandMode === 'command'
            ? text(draft.remoteCommand)
            : undefined,
      requestTty: draft.requestTty === 'inherit' ? undefined : draft.requestTty,
      strictHostKeyChecking:
        draft.strictHostKeyChecking === 'inherit'
          ? undefined
          : draft.strictHostKeyChecking,
      extras: draft.extras.length ? draft.extras : undefined,
    },
  };
}

/**
 * A change from the authentication controls. Picking the specific-key mode or
 * its files promises that only those files are offered, and OpenSSH still
 * tries the agent first for IdentityFile alone, so the choice also sets
 * IdentitiesOnly yes. A host saved without such a change keeps its own value.
 */
export function authChoice(
  patch: Partial<Pick<HostDraft, 'authMode' | 'identityFiles' | 'certificateFiles'>>,
): Partial<HostDraft> {
  return { ...patch, identitiesOnly: true, ...(patch.authMode ? { pendingEntry: false } : {}) };
}

/** The General page's "Sign in with", a second view of the authentication fields. */
export type SignInWay = HostDraft['authMode'] | 'entry';

export function signInWay(draft: Pick<HostDraft, 'authMode' | 'passwordRef' | 'pendingEntry'>): SignInWay {
  return draft.authMode === 'password' && (draft.passwordRef || draft.pendingEntry) ? 'entry' : draft.authMode;
}

/** "Password" is the one asked for when connecting, so choosing it lets go of an entry. */
export function signInChoice(way: SignInWay): Partial<HostDraft> {
  if (way === 'entry') return { ...authChoice({ authMode: 'password' }), pendingEntry: true };
  return { ...authChoice({ authMode: way }), ...(way === 'password' ? { passwordRef: undefined } : {}) };
}

export function signInHelp(
  way: SignInWay,
  draft: Pick<
    HostDraft,
    'identityFiles' | 'certificateFiles' | 'identitiesOnly' | 'passwordRef' | 'systemOpenSsh'
  >,
): string {
  // The system's ssh program asks for the password itself.
  const entry = draft.systemOpenSsh ? undefined : draft.passwordRef;
  switch (way) {
    case 'key': {
      const password = entry ? `, then the password of “${entry.title}”` : '';
      const { identityFiles: keys, certificateFiles: certificates } = draft;
      if (certificates.length > 0) {
        const names = (files: string[]) => files.map((file) => file.split(/[\\/]/).pop()).join(', ');
        const offered = [
          keys.length > 0 ? names(keys) : '',
          `${certificates.length > 1 ? 'certificates' : 'certificate'} ${names(certificates)}`,
        ].filter(Boolean);
        return `Offers ${offered.join(' and ')}${password} — details under Authentication`;
      }
      if (keys.length === 0) return 'Choose the key below';
      const these = keys.length > 1 ? 'these keys' : 'this key';
      return draft.identitiesOnly
        ? `Offers exactly ${these}${password}`
        : `Offers ${these} and those of the SSH agent, unless another setting turns that off${password}`;
    }
    case 'password':
      return 'Asked when you connect; keys are not tried';
    case 'entry':
      return 'Read from the entry you choose, never stored';
    default:
      return entry
        ? `Takes the password from “${entry.title}” when no key is accepted`
        : 'Asks for a password only when no key is accepted';
  }
}

/**
 * Sub-label of the specific-key choice. Choosing it sets IdentitiesOnly yes,
 * but a host loaded in key mode without it only lists its files.
 */
export function keyModeHelp(draft: Pick<HostDraft, 'storage' | 'authMode' | 'identitiesOnly'>): string {
  const exact = draft.authMode !== 'key' || draft.identitiesOnly === true;
  if (draft.storage === 'openssh') {
    return exact ? 'Writes IdentityFile — exactly these keys are offered' : 'Writes IdentityFile';
  }
  return exact
    ? 'Exactly these keys are offered for this Muxus connection'
    : 'These keys are offered for this Muxus connection';
}

/**
 * Caption under the key files. Without the host's own IdentitiesOnly yes,
 * Host *, folder credentials or the agent source may still decide.
 */
export function keyFilesCaption(draft: Pick<HostDraft, 'identitiesOnly'>): string {
  return draft.identitiesOnly
    ? 'Only these key files are offered for login (IdentitiesOnly yes). The agent can still be forwarded after connecting.'
    : 'IdentitiesOnly yes is not set here, so keys in the SSH agent are offered too unless another setting turns that off. Changing the key or certificate files sets it.';
}

/** Agent source represented by the current editor state, for live key detection. */
export function identityAgentForDetection(
  draft: Pick<HostDraft, 'identityAgentMode' | 'identityAgent'>,
  inheritedIdentityAgent?: string,
): string | undefined {
  switch (draft.identityAgentMode) {
    case 'environment':
      return 'SSH_AUTH_SOCK';
    case 'custom':
      // Do not accidentally scan the default agent while the custom field is empty.
      return draft.identityAgent.trim() || 'none';
    case 'none':
      return 'none';
    default:
      return inheritedIdentityAgent;
  }
}

function identityAgentDraft(value: string | undefined): {
  mode: IdentityAgentMode;
  value: string;
} {
  if (value === undefined) return { mode: 'default', value: '' };
  if (value === 'SSH_AUTH_SOCK') return { mode: 'environment', value: '' };
  if (value.toLowerCase() === 'none') return { mode: 'none', value: '' };
  return { mode: 'custom', value };
}

function forwardX11Draft(value: boolean | undefined): ForwardX11Mode {
  return value === undefined ? 'inherit' : value ? 'yes' : 'no';
}

function forwardX11Option(mode: ForwardX11Mode): boolean | undefined {
  return mode === 'inherit' ? undefined : mode === 'yes';
}

function remoteCommandDraft(value: string | undefined): {
  mode: RemoteCommandMode;
  value: string;
} {
  if (value === undefined) return { mode: 'inherit', value: '' };
  if (value.toLowerCase() === 'none') return { mode: 'shell', value: '' };
  return { mode: 'command', value };
}

export type EnvironmentDiscoveryDraft = 'default' | 'on' | 'off';

export function environmentDiscoveryDraft(value: boolean | undefined): EnvironmentDiscoveryDraft {
  return value === undefined ? 'default' : value ? 'on' : 'off';
}

/** The stored override: null follows the global setting. */
export function environmentDiscoveryFromDraft(value: EnvironmentDiscoveryDraft): boolean | null {
  return value === 'default' ? null : value === 'on';
}
