import { z } from 'zod';
import { ALGORITHM_LIST_PATTERN } from './hosts.js';
import { normalizeHostKeyFingerprint } from './connection-links.js';
import {
  CONTAINER_NAME_PATTERN,
  CONTAINER_RUNTIMES,
  CONTAINER_SHELLS,
  KUBE_CONTAINER_PATTERN,
  KUBE_CONTEXT_PATTERN,
  KUBE_NAME_PATTERN,
  LIBVIRT_DOMAIN_PATTERN,
  LIBVIRT_URIS,
  PROXMOX_MAX_VMID,
  PROXMOX_MIN_VMID,
  REX_ID_PATTERN,
  REX_LABEL_PATTERN,
  TMUX_ID_PATTERN,
  isValidEnvironmentTarget,
} from './environments.js';
import { GNMI_DEFAULT_PORT, NETCONF_DEFAULT_PORT } from './management.js';
import {
  MAX_BREAK_DURATION_MS,
  MAX_JUMP_FALLBACKS,
  MAX_JUMP_HOPS,
  MAX_SSH_KEEPALIVE_INTERVAL_SECONDS,
} from './ws-protocol-constants.js';

/** Where a terminal session runs. Secrets (passwords, key passphrases) are
 *  never part of the profile — they travel only in `auth-response` replies. */
const containerNameSchema = z.string().regex(CONTAINER_NAME_PATTERN);
const kubeNameSchema = z.string().regex(KUBE_NAME_PATTERN);
const kubeContainerSchema = z.string().regex(KUBE_CONTAINER_PATTERN);
const kubeContextSchema = z.string().regex(KUBE_CONTEXT_PATTERN);
const vmidSchema = z.number().int().min(PROXMOX_MIN_VMID).max(PROXMOX_MAX_VMID);

/**
 * A container, pod or VM console the session enters on the host it runs on.
 * The server builds the command from these fields; see environments.ts.
 */
export const environmentTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('container'),
    runtime: z.enum(CONTAINER_RUNTIMES),
    container: containerNameSchema,
    shell: z.enum(CONTAINER_SHELLS).optional(),
  }),
  z.object({
    kind: z.literal('container-logs'),
    runtime: z.enum(CONTAINER_RUNTIMES),
    container: containerNameSchema,
  }),
  z.object({
    kind: z.literal('pod'),
    context: kubeContextSchema.optional(),
    namespace: kubeNameSchema,
    pod: kubeNameSchema,
    container: kubeContainerSchema.optional(),
  }),
  z.object({
    kind: z.literal('pod-logs'),
    context: kubeContextSchema.optional(),
    namespace: kubeNameSchema,
    pod: kubeNameSchema,
    container: kubeContainerSchema.optional(),
    previous: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('proxmox-lxc'), vmid: vmidSchema }),
  z.object({ kind: z.literal('proxmox-serial'), vmid: vmidSchema }),
  z.object({
    kind: z.literal('libvirt-console'),
    domain: z.string().regex(LIBVIRT_DOMAIN_PATTERN),
    uri: z.enum(LIBVIRT_URIS).optional(),
  }),
  z
    .object({
      kind: z.literal('rex'),
      session: z.string().regex(REX_ID_PATTERN).optional(),
      block: z.string().regex(REX_ID_PATTERN).optional(),
      name: z.string().regex(REX_LABEL_PATTERN).optional(),
      startNew: z.boolean().optional(),
    })
    .refine((target) => isValidEnvironmentTarget(target), 'a terminal of a Rex session is named together with its session'),
  z
    .object({
      kind: z.literal('tmux'),
      session: z.string().regex(TMUX_ID_PATTERN).optional(),
      block: z.string().regex(TMUX_ID_PATTERN).optional(),
      name: z.string().regex(REX_LABEL_PATTERN).optional(),
      startNew: z.boolean().optional(),
    })
    .refine((target) => isValidEnvironmentTarget(target), 'a pane of a tmux session is named together with its session'),
]);

export const localProfileSchema = z.object({
  kind: z.literal('local'),
  /** Login shell override; empty/absent picks the server's default. */
  shell: z.string().max(4096).optional(),
  /** Arguments passed to the shell executable without command-line re-parsing. */
  args: z.array(z.string().max(4096)).max(64).optional(),
  cwd: z.string().max(4096).optional(),
  /** Text entered after the interactive shell starts, followed by Enter. */
  startupCommand: z.string().max(32_768).optional(),
  /** Enter a container, pod or console on this computer instead of starting a shell. */
  environment: environmentTargetSchema.optional(),
});

const algorithmListSchema = z.string().max(4096).regex(ALGORITHM_LIST_PATTERN, 'invalid algorithm list');

const portSchema = z.number().int().min(1).max(65535);
const hostSchema = z.string().trim().min(1).max(253);
const usernameSchema = z.string().trim().max(256).optional();
/** Stable Muxus database profile when this is a saved host. */
const profileIdSchema = z.string().min(1).max(200).optional();

export const sshProfileSchema = z.object({
  kind: z.literal('ssh'),
  profileId: profileIdSchema,
  /**
   * Host alias from ~/.ssh/config, or an ad-hoc "[user@]host[:port]".
   * Everything else — HostName, User, Port, keys, ProxyJump, forwards —
   * resolves server-side from the config, exactly like `ssh <target>`.
   */
  target: z.string().min(1),
  /** False for a self-contained saved host or tunnel; jump aliases may still resolve from config. */
  useConfig: z.boolean().optional(),
  /**
   * Muxus-wide fallback for ServerAliveInterval, in seconds. An explicit
   * ssh_config value still wins for the host or jump hop.
   */
  keepaliveIntervalSeconds: z
    .number()
    .int()
    .min(1)
    .max(MAX_SSH_KEEPALIVE_INTERVAL_SECONDS)
    .optional(),
  /** Quick-connect overrides on top of config resolution. */
  user: z.string().optional(),
  port: portSchema.optional(),
  /** Tunnel-owned overrides; passwords/passphrases still travel only in prompts. */
  identityFiles: z.array(z.string().min(1).max(4096)).max(32).optional(),
  certificateFiles: z.array(z.string().min(1).max(4096)).max(32).optional(),
  identitiesOnly: z.boolean().optional(),
  /** Agent socket path, environment indirection, SSH_AUTH_SOCK, or none. */
  identityAgent: z.string().min(1).max(4096).optional(),
  forwardAgent: z.boolean().optional(),
  /** Absent = the platform default (on with the bundled Windows X server). */
  forwardX11: z.boolean().optional(),
  proxyJump: z.array(z.string().min(1).max(500)).max(MAX_JUMP_HOPS).optional(),
  /**
   * Alternative jump routes, tried in order when `proxyJump` (or the one
   * ssh_config gives) fails before the target is reached. Each is a whole
   * chain, like `proxyJump`.
   */
  proxyJumpFallbacks: z
    .array(z.array(z.string().min(1).max(500)).min(1).max(MAX_JUMP_HOPS))
    .max(MAX_JUMP_FALLBACKS)
    .optional(),
  proxyCommand: z.string().min(1).max(32_768).optional(),
  forwards: z
    .array(
      z.object({
        type: z.enum(['local', 'remote', 'dynamic']),
        bindPort: portSchema,
        targetHost: z.string().min(1).max(4096).optional(),
        targetPort: portSchema.optional(),
      }),
    )
    .max(64)
    .optional(),
  passwordOnly: z.boolean().optional(),
  remoteCommand: z.string().min(1).max(32_768).optional(),
  requestTty: z.enum(['no', 'yes', 'force', 'auto']).optional(),
  /**
   * Enter a container, pod or console on the host instead of its login shell.
   * Like a link's fingerprint it belongs to this session, never to a saved host.
   */
  environment: environmentTargetSchema.optional(),
  strictHostKeyChecking: z.enum(['yes', 'no', 'accept-new', 'ask']).optional(),
  /** KexAlgorithms, HostKeyAlgorithms, Ciphers and MACs, in ssh_config list syntax. */
  kexAlgorithms: algorithmListSchema.optional(),
  hostKeyAlgorithms: algorithmListSchema.optional(),
  ciphers: algorithmListSchema.optional(),
  macs: algorithmListSchema.optional(),
  /**
   * Host key the target must present, from an ssh:// link's fingerprint, in
   * canonical form. It only tightens verification and is never saved with a host.
   */
  hostKeyFingerprint: z
    .string()
    .max(200)
    .refine((value) => normalizeHostKeyFingerprint(value) === value, 'invalid host key fingerprint')
    .optional(),
});

export const telnetProfileSchema = z.object({
  kind: z.literal('telnet'),
  profileId: profileIdSchema,
  host: hostSchema,
  port: portSchema.default(23),
});

export const serialProfileSchema = z.object({
  kind: z.literal('serial'),
  profileId: profileIdSchema,
  /** OS-native device path: COM3, /dev/ttyUSB0, /dev/tty.usbserial-…, etc. */
  path: z.string().trim().min(1).max(4096),
  baudRate: z.number().int().min(1).max(12_000_000).default(115_200),
  dataBits: z.union([z.literal(5), z.literal(6), z.literal(7), z.literal(8)]).default(8),
  stopBits: z.union([z.literal(1), z.literal(1.5), z.literal(2)]).default(1),
  parity: z.enum(['none', 'even', 'odd', 'mark', 'space']).default('none'),
  flowControl: z.enum(['none', 'hardware', 'software']).default('none'),
  /** How long Send BREAK holds the line; absent means DEFAULT_BREAK_DURATION_MS. */
  breakDurationMs: z.number().int().min(1).max(MAX_BREAK_DURATION_MS).optional(),
});

/**
 * SSH host a remote desktop is reached through, the way `ssh -L` would carry
 * it: the desktop's host and port are resolved on the far side of this hop.
 */
export const sshGatewaySchema = z.object({
  /** ssh_config alias, or the saved SSH host's target when `profileId` is set. */
  target: z.string().trim().min(1).max(500),
  /** Muxus-owned SSH host; absent resolves `target` through ssh_config. */
  profileId: profileIdSchema,
});

/** Further gateways tried in order when the one before fails. */
export const sshGatewayFallbacksSchema = z.array(sshGatewaySchema).max(MAX_JUMP_FALLBACKS);

const gatewayFields = {
  sshGateway: sshGatewaySchema.optional(),
  sshGatewayFallbacks: sshGatewayFallbacksSchema.optional(),
};

export const rdpProfileSchema = z.object({
  kind: z.literal('rdp'),
  profileId: profileIdSchema,
  host: hostSchema,
  port: portSchema.default(3389),
  /** Logon name; `DOMAIN\user` and `user@domain` work as typed. */
  username: usernameSchema,
  domain: z.string().trim().max(256).optional(),
  ...gatewayFields,
  /** Text clipboard redirection; absent means on, as in mstsc. */
  shareClipboard: z.boolean().optional(),
});

export const vncProfileSchema = z.object({
  kind: z.literal('vnc'),
  profileId: profileIdSchema,
  host: hostSchema,
  port: portSchema.default(5900),
  /** Only servers with user logins ask for one (VeNCrypt, Apple Remote Desktop, UltraVNC). */
  username: usernameSchema,
  ...gatewayFields,
  /** Ask the server to resize its desktop to the pane instead of scaling the picture. */
  resizeRemote: z.boolean().optional(),
  /** Watch without sending keyboard or mouse input. */
  viewOnly: z.boolean().optional(),
  /** Text clipboard sharing; absent means on. */
  shareClipboard: z.boolean().optional(),
});

const filePathSchema = z.string().trim().min(1).max(4096);

/**
 * A gNMI target: gRPC over HTTP/2, TLS by default. Passwords travel only in
 * `auth-response` replies or come from the password vault.
 */
export const gnmiProfileSchema = z.object({
  kind: z.literal('gnmi'),
  profileId: profileIdSchema,
  host: hostSchema,
  port: portSchema.default(GNMI_DEFAULT_PORT),
  username: usernameSchema,
  /** Absent means `verify`: check the certificate, pin one that does not verify. */
  tls: z.enum(['verify', 'skip-verify', 'plaintext']).optional(),
  /** Name the certificate must carry, and the SNI sent, when it differs from `host`. */
  tlsServerName: hostSchema.optional(),
  /** PEM bundle of authorities to verify the device certificate against. */
  caFile: filePathSchema.optional(),
  /** Client certificate and key for mutual TLS. */
  certFile: filePathSchema.optional(),
  keyFile: filePathSchema.optional(),
  ...gatewayFields,
  /** Preferred encoding; absent picks the best one the device supports. */
  encoding: z.enum(['json_ietf', 'json', 'proto', 'ascii', 'bytes']).optional(),
});

/**
 * A NETCONF server, reached over SSH (RFC 6242). The host resolves through
 * ssh_config like `ssh -s host netconf`, so keys, users and jump hosts set
 * there apply.
 */
export const netconfProfileSchema = z.object({
  kind: z.literal('netconf'),
  profileId: profileIdSchema,
  host: hostSchema,
  port: portSchema.default(NETCONF_DEFAULT_PORT),
  username: usernameSchema,
  ...gatewayFields,
});

/**
 * A web page, shown in a tab of its own. With an SSH gateway the page's
 * traffic goes through a SOCKS proxy on that gateway, so names and addresses
 * only the gateway can reach work, and HTTPS stays end to end.
 */
export const webProfileSchema = z.object({
  kind: z.literal('web'),
  profileId: profileIdSchema,
  url: z
    .string()
    .trim()
    .min(1)
    .max(4096)
    .refine((value) => /^https?:\/\/[^\s/]+/i.test(value), 'Enter an http:// or https:// address'),
  ...gatewayFields,
  /**
   * Try the address from this computer before any gateway. Off by default:
   * a private address can belong to another device on the local network.
   */
  directFirst: z.boolean().optional(),
  /**
   * Opening the page starts a browser of this computer instead of a tab.
   * A page that is given a place in a window still opens there.
   */
  openInBrowser: z.boolean().optional(),
});

/** Sessions rendered by xterm.js over /ws/terminal. */
export const terminalProfileSchema = z.discriminatedUnion('kind', [
  localProfileSchema,
  sshProfileSchema,
  telnetProfileSchema,
  serialProfileSchema,
]);

/** Sessions drawn as a remote screen over /ws/desktop. */
export const desktopProfileSchema = z.discriminatedUnion('kind', [
  rdpProfileSchema,
  vncProfileSchema,
]);

/** Model-driven management sessions over /ws/management. */
export const managementProfileSchema = z.discriminatedUnion('kind', [
  gnmiProfileSchema,
  netconfProfileSchema,
]);

export const sessionProfileSchema = z.discriminatedUnion('kind', [
  ...terminalProfileSchema.options,
  ...desktopProfileSchema.options,
  ...managementProfileSchema.options,
  webProfileSchema,
]);
export type SessionProfile = z.infer<typeof sessionProfileSchema>;
export type SshProfile = Extract<SessionProfile, { kind: 'ssh' }>;
export type LocalProfile = Extract<SessionProfile, { kind: 'local' }>;
export type TelnetProfile = Extract<SessionProfile, { kind: 'telnet' }>;
export type SerialProfile = Extract<SessionProfile, { kind: 'serial' }>;
export type RdpProfile = Extract<SessionProfile, { kind: 'rdp' }>;
export type VncProfile = Extract<SessionProfile, { kind: 'vnc' }>;
export type GnmiProfile = Extract<SessionProfile, { kind: 'gnmi' }>;
export type NetconfProfile = Extract<SessionProfile, { kind: 'netconf' }>;
export type WebProfile = Extract<SessionProfile, { kind: 'web' }>;
export type SshGateway = z.infer<typeof sshGatewaySchema>;
export type DesktopProfile = z.infer<typeof desktopProfileSchema>;
export type TerminalProfile = z.infer<typeof terminalProfileSchema>;
export type ManagementProfile = z.infer<typeof managementProfileSchema>;
