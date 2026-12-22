import type {
  AuthPromptInfo,
  AuthPromptResponse,
  ConfigForward,
  SshProfile,
  SshSessionSummary,
  TerminalBackspaceKey,
} from '@muxus/shared';
import type { SshTransport, SftpClient, SshChannel, TransportHealth } from './engine.js';
import type { KnownHostsStore } from './known-hosts.js';
import type { PasswordManagers } from '../password-managers/password-managers.js';
import type { TransportLease } from './connection-leases.js';
import type { PasswordVault } from '../security/password-vault.js';
import type { ConfigDocument, ResolvedTarget } from './ssh-config.js';
import type { FolderAuthLookup } from './folder-auth.js';
import type { LocalX11 } from '../x11/local-x11.js';
import type { ChainHop, PasswordRefLookups } from './dial-plan.js';

export interface HostKeyChallenge {
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
  state: 'new' | 'mismatch';
  previous?: string;
  /** Set when verifying an intermediate ProxyJump hop, not the final target. */
  hop?: string;
  /** Set for a jump host: the host the connection is for. */
  destination?: string;
}

/** Interactive hooks a connection attempt needs from the UI. */
export interface ConnectIo {
  status(message: string, options?: { transient?: boolean }): void;
  /** Ask the user to answer auth prompts (password, 2FA, key passphrase). */
  prompt(info: AuthPromptInfo): Promise<AuthPromptResponse>;
  /** Ask the user to accept a new or changed host key. */
  hostKey(challenge: HostKeyChallenge): Promise<boolean>;
  /**
   * Set by a connection nobody asked for. Called where the login would need
   * the person without a prompt to answer (a security key to touch);
   * returning true leaves that step out.
   */
  unattended?(): boolean;
  /** Aborted once whoever asked for the connection has given it up. */
  signal?: AbortSignal;
}

/**
 * Per-session channel settings from ssh config. Resolved per connect call —
 * two aliases multiplexed onto one transport keep their own environment and
 * RemoteCommand, the way each `ssh` invocation does under ControlMaster.
 */
export interface SessionSettings {
  env?: Record<string, string>;
  remoteCommand?: string;
  requestTty?: ResolvedTarget['requestTty'];
  /** ForwardX11; undefined follows the local X server's default. */
  forwardX11?: boolean;
}

/** A login method as the session summary names it. */
export type AuthMethodName = 'none' | 'agent' | 'publickey' | 'keyboard-interactive' | 'password';

/** What one dialed hop learned while connecting, kept for the session summary. */
export interface HandshakeFacts {
  /** Server software from its identification string. */
  serverSoftware?: string;
  kex?: string;
  cipher?: string;
  /** Client-to-server compression as negotiated. */
  compression?: string;
  /** Methods the server accepted, in order. */
  authMethods: AuthMethodName[];
  /** Signature algorithm of the key that logged in, when known. */
  authKeyAlgorithm?: string;
  /** The config asked for compression (`Compression yes`). */
  compressionRequested: boolean;
  agentForwarding: SshSessionSummary['agentForwarding'];
}

/** How a transport was reached and what it negotiated. */
export interface TransportFacts extends HandshakeFacts {
  /** Jump hosts in dialing order; empty for a direct connection. */
  jumpHosts: string[];
  /** The first hop was reached through a ProxyCommand. */
  proxyCommand: boolean;
}

export interface ManagedConnection {
  id: string;
  /** The SSH connection itself: commands, tunnels and forwards open on it. */
  transport: SshTransport;
  profile: SshProfile;
  host: string;
  port: number;
  user: string;
  /** Dial-plan identity for connection sharing; see {@link muxKey}. */
  muxKey: string;
  /** Concrete OpenSSH alias eligible for Muxus-owned recent-use metadata. */
  metadataAlias?: string;
  /** Whether callers may open SFTP channels on this transport. */
  sftpAvailable: boolean;
  /**
   * Whether the server has run a shell command for Muxus on this transport.
   * Only then may optional extras open exec channels: some network devices
   * drop the whole connection when a second channel asks for one.
   */
  ranCommand(): boolean;
  /** Record that the server ran a command for Muxus outside a shell of its own. */
  noteRanCommand(): void;
  /**
   * Whether the server is known not to run commands for Muxus: a shell here
   * asked and got no answer, or the host is set to console compatibility.
   * Such a host is left alone even when the user asks for it by name.
   */
  commandsDeclined(): boolean;
  /** *Forward lines resolved from ssh config — auto-started once the session is up. */
  configForwards: ConfigForward[];
  /** Force-reconnect group that dialed this transport, so sibling requests
   *  from the same gesture share the one replacement connection. */
  replacementToken?: string;
  /** Replaced by a forced fresh transport: never handed out for sharing again;
   *  existing leases (tunnels, transfers) keep it alive until they release. */
  superseded?: boolean;
  /** Current passive keepalive health of the transport. */
  health(): SshTransportHealth;
  /** Whether the server answered an x11-req on this transport with failure. */
  x11Refused(): boolean;
  /** Whether the server accepted X11 forwarding on this session channel. */
  x11Forwarded(channel: SshChannel): boolean;
  facts: TransportFacts;
  /**
   * Session defaults come from the dialed target when none are passed. `cwd`
   * is a best-effort start directory, honoured only by integrated shells;
   * `backspaceKey` sets the erase character the pty request advertises.
   */
  shell(
    cols: number,
    rows: number,
    term: string,
    session?: SessionSettings,
    cwd?: string,
    backspaceKey?: TerminalBackspaceKey,
  ): Promise<SshChannel>;
  sftp(): Promise<SftpClient>;
  /** Subscribe to passive keepalive health; returns an unsubscribe function. */
  onHealth(listener: (state: SshTransportHealth) => void): () => void;
  /** Subscribe to transport loss; returns an unsubscribe function. */
  onClose(listener: (reason?: string) => void): () => void;
  /** Wait for post-authentication password-vault prompts and saving. */
  waitForPostAuth(): Promise<void>;
  /** Force-close the transport, regardless of active leases. */
  close(): void;
}

export type ConnectionLease = TransportLease<ManagedConnection>;
export type SshTransportHealth = TransportHealth;

export interface MuxedConnectionLease extends TransportLease<ManagedConnection> {
  /** True when this lease multiplexes onto a pre-existing transport instead of a fresh dial. */
  reused: boolean;
  /** This connect call's resolved final hop (not the dialing call's) — the
   *  source for per-alias session settings on a shared transport. */
  target: ChainHop;
}

export interface TerminalShell {
  lease: MuxedConnectionLease;
  stream: SshChannel;
  /**
   * 'new' — fresh transport, this session owns starting its config forwards;
   * 'shared' — multiplexed onto a live transport that already has them;
   * 'overflow' — dedicated transport dialed because the shared one refused
   * another session; its sibling still owns the config forwards.
   */
  transport: 'new' | 'shared' | 'overflow';
  /** Port forwards are started after the shell opens, so they are left to the caller. */
  summary: Omit<SshSessionSummary, 'forwards'>;
}

export type InteractionRunner = <T>(interaction: () => Promise<T>) => Promise<T>;

export interface ConnectionOptions {
  knownHosts?: KnownHostsStore;
  loadConfig?: () => ConfigDocument;
  vault?: PasswordVault;
  /** External password managers that linked entries are read from. */
  passwordManagers?: PasswordManagers;
  /** The password-manager entry linked to an alias or a saved host. */
  passwordRefs?: PasswordRefLookups;
  /** Current database-owned SSH profile, keyed by stable profile ID. */
  savedSshProfile?: (id: string) => SshProfile | undefined;
  /** What the sidebar calls a database-owned host. */
  savedHostName?: (id: string) => string | undefined;
  /** What the sidebar calls an ssh config host, if not by its alias. */
  openSshHostName?: (alias: string) => string | undefined;
  /** The shared sessions link a database-owned host came from, if any. */
  sharedSourceForProfile?: (id: string) => string | undefined;
  /** Folder-inherited connection defaults per alias (Muxus sidebar folders). */
  folderAuth?: FolderAuthLookup;
  /** Folder defaults for Muxus-owned profiles, keyed by stable profile ID. */
  profileFolderAuth?: FolderAuthLookup;
  /** Muxus-owned per-host compatibility setting; never written to ssh_config. */
  disableSftpForHost?: (alias: string) => boolean;
  /** Muxus-owned console compatibility setting; never written to ssh_config. */
  consoleCompatibilityForHost?: (alias: string) => boolean;
  /** Muxus-owned compatibility setting for a database-backed SSH host. */
  disableSftpForProfile?: (id: string) => boolean;
  /** Muxus-owned console setting for a database-backed SSH host. */
  consoleCompatibilityForProfile?: (id: string) => boolean;
  systemOpenSshForHost?: (alias: string) => boolean;
  systemOpenSshForProfile?: (id: string) => boolean;
  /** Muxus-owned fallback jump routes for an ssh_config alias. */
  jumpFallbacksForHost?: (alias: string) => string[][];
  /** Test seam; production uses the exported responsive-agent defaults. */
  agentOperationTimeoutMs?: number;
  /** Test seam; production uses the exported responsive-agent defaults. */
  agentWaitStatusMs?: number;
  /** Local X server for X11 forwarding; absent disables it. */
  x11?: LocalX11;
  /** Test seam; production uses JUMP_HOP_IDLE_MS. */
  jumpHopIdleMs?: number;
}
