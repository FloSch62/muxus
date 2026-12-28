import { z } from 'zod';
import { TERMINAL_ENTER_KEYS, type ConfigForward } from './hosts.js';
import type { ManagementSessionInfo, ManagementStreamMessage } from './management.js';
import {
  MAX_PACED_PASTE_LENGTH,
  MAX_PASTE_CHAR_DELAY_MS,
  MAX_PASTE_LINE_DELAY_MS,
  MAX_PASTE_PATTERN_LENGTH,
  MAX_PASTE_PROMPT_TIMEOUT_MS,
  MIN_PASTE_PROMPT_TIMEOUT_MS,
} from './paste-pacing.js';
import {
  desktopProfileSchema,
  managementProfileSchema,
  sshProfileSchema,
  terminalProfileSchema,
  type DesktopProfile,
  type ManagementProfile,
} from './session-profiles.js';

export * from './session-profiles.js';
// Constants and guards the window needs without zod; re-exported for the server.
export * from './ws-protocol-constants.js';

/**
 * /ws/terminal framing (same convention as classic web terminals): binary
 * frames carry raw terminal bytes in both directions; text frames carry JSON
 * control messages. The client speaks first with `connect`; the server
 * answers with `ready` once the selected transport is attached, interleaving
 * `auth-prompt` / `host-key` round-trips before that for SSH sessions.
 */

export type AuthPromptPurpose =
  | 'authentication'
  | 'ssh-password'
  | 'vault-unlock'
  | 'vault-repair'
  | 'vault-create';

export interface AuthPromptInfo {
  name?: string;
  instructions?: string;
  /** Which host in the connection chain is asking ("bastion", "user@web1"). */
  host?: string;
  /** Set when a jump host is asking: the host the connection is for. */
  destination?: string;
  prompts: Array<{ prompt: string; echo: boolean }>;
  purpose?: AuthPromptPurpose;
  /** Offer to encrypt a successful SSH password in the local vault. */
  rememberPassword?: {
    label: string;
    /** True when remembering will replace an older saved password. */
    existing: boolean;
  };
  /** Secondary action that continues without answering this prompt. */
  skipLabel?: string;
}

export interface AuthPromptResponse {
  answers: string[];
  rememberPassword?: boolean;
  skipped?: boolean;
}

/** A color as `#rrggbb`. */
const terminalHexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** The colors a window draws a terminal in, as far as a host can be told them. */
export interface TerminalColors {
  foreground?: string;
  background?: string;
  cursor?: string;
  palette?: Array<{ index: number; color: string }>;
}

const authResponseSchema = z.object({
  op: z.literal('auth-response'),
  answers: z.array(z.string().max(8192)).max(16),
  rememberPassword: z.boolean().optional(),
  skipped: z.boolean().optional(),
});
const hostKeyResponseSchema = z.object({ op: z.literal('host-key-response'), accept: z.boolean() });
const certificateResponseSchema = z.object({ op: z.literal('certificate-response'), accept: z.boolean() });

const carriedLoggingSchema = z.object({
  enabled: z.boolean(),
  paused: z.boolean(),
  captureInput: z.boolean(),
  /** The log file to go on writing; absent writes none. */
  logFilePath: z.string().trim().min(1).max(4096).optional(),
});
export type CarriedLogging = z.infer<typeof carriedLoggingSchema>;

/** Text frames the client sends on /ws/terminal. */
export const terminalClientMessageSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('connect'),
    profile: terminalProfileSchema,
    /**
     * Replacement-group token: skip SSH transports established before this
     * request and dial a replacement. Connects carrying the same token share
     * one replacement connection (one login for a force-reconnected window).
     */
    freshTransport: z.string().min(1).max(100).optional(),
    /** User-facing tab title retained in session history. */
    title: z.string().trim().min(1).max(500).optional(),
    /**
     * The folder the shell starts in, as that shell names it: where the tab's
     * previous shell was, or where the terminal is that this one was split
     * from. An SSH shell started through the remote shell integration changes
     * into it during startup, and a shell on this computer or in WSL is
     * started there. Every other session ignores it, and so does a shell whose
     * folder is gone.
     */
    cwd: z.string().min(1).max(4096).optional(),
    /**
     * The tab comes back by itself, restored with its workspace or redialed
     * after a drop, and nobody is asking for it just now. A terminal kept by
     * a Rex or tmux server is then attached to as it is: a session or terminal that
     * has ended meanwhile is said to be gone and not started again.
     */
    unattended: z.boolean().optional(),
    /** The logging a dropped session had, which its redial goes on with; absent starts by the stored policy. */
    logging: carriedLoggingSchema.optional(),
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
  }),
  /**
   * Establish an SSH transport with no shell attached — the `ssh -N` of the
   * protocol, used to start tunnels without opening a terminal. The server
   * runs the same status/auth-prompt/host-key round-trips, then answers
   * `ready`; the transport lives until every lease on it (this socket's dial
   * lease, forwards started on the connId) is gone.
   *
   * `quiet` is a connection nobody asked for, made to keep something on
   * screen current: it joins a live transport or logs in where the login
   * asks nothing, and ends with `exit` and `unanswered` where a person would
   * be asked for a password, a code, a passphrase, a host key or a security
   * key to touch. Nothing is put to the person and no key is made to blink.
   */
  z.object({ op: z.literal('dial'), profile: sshProfileSchema, quiet: z.boolean().optional() }),
  /** Attach to a live terminal after a renderer interruption or window handoff. */
  z.object({
    op: z.literal('attach'),
    terminalId: z.string().min(1).max(200),
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
  }),
  /** Freeze outbound bytes before the source renderer snapshots its buffer. */
  z.object({ op: z.literal('prepare-transfer') }),
  /** Resume the source renderer when a prepared handoff is abandoned. */
  z.object({ op: z.literal('cancel-transfer') }),
  z.object({ op: z.literal('resize'), cols: z.number().int().positive(), rows: z.number().int().positive() }),
  /** Answers to the last `auth-prompt`, in prompt order. */
  authResponseSchema.extend({
    /**
     * The prompt was dismissed: give up the login. Said in so many words
     * because a socket that merely closes is taken for a dropped window,
     * which reattaches and is shown the same prompt again.
     */
    cancelled: z.boolean().optional(),
  }),
  /** Verdict on the last `host-key` challenge. */
  hostKeyResponseSchema,
  /** Change only the current session; persisted policy is managed over REST. */
  z.object({
    op: z.literal('set-logging'),
    enabled: z.boolean().optional(),
    paused: z.boolean().optional(),
    captureInput: z.boolean().optional(),
    /** Start or stop writing this session to a plain-text log file. */
    logToFile: z.boolean().optional(),
    /** Absolute file to append to; absent names a new file from the log file settings. */
    logFilePath: z.string().trim().min(1).max(4096).optional(),
  }).refine(
    (value) =>
      value.enabled !== undefined ||
      value.paused !== undefined ||
      value.captureInput !== undefined ||
      value.logToFile !== undefined,
  ),
  /** The tab was renamed; the active history record takes the new title. */
  z.object({ op: z.literal('set-title'), title: z.string().trim().min(1).max(500) }),
  /**
   * Paste text paced by the backend, whose timers keep running while the
   * window is hidden. Line breaks go out as CR, the way a terminal pastes;
   * pastes queue behind one still running.
   */
  z.object({
    op: z.literal('paste'),
    text: z.string().min(1).max(MAX_PACED_PASTE_LENGTH),
    /** Enclose the whole paste, not each line, in bracketed-paste markers. */
    bracketed: z.boolean(),
    lineDelayMs: z.number().int().min(0).max(MAX_PASTE_LINE_DELAY_MS),
    charDelayMs: z.number().int().min(0).max(MAX_PASTE_CHAR_DELAY_MS),
    /**
     * Wait for the prompt after each line and stop at a rejected one; absent
     * paces by the delays alone. Ignored for a bracketed paste.
     */
    prompt: z
      .object({
        promptPattern: z.string().min(1).max(MAX_PASTE_PATTERN_LENGTH),
        timeoutMs: z.number().int().min(MIN_PASTE_PROMPT_TIMEOUT_MS).max(MAX_PASTE_PROMPT_TIMEOUT_MS),
        errorPattern: z.string().min(1).max(MAX_PASTE_PATTERN_LENGTH),
      })
      .optional(),
    /** The host's Enter key for line breaks outside a bracket; absent is CR. */
    enterKey: z.enum(TERMINAL_ENTER_KEYS).optional(),
  }),
  /** Stop the paced paste that is running and drop the queued ones. */
  z.object({ op: z.literal('paste-cancel') }),
  /**
   * Send a BREAK to this session only: a held break on a serial line, IAC BRK
   * on Telnet, or an RFC 4335 `break` request on an SSH channel.
   */
  z.object({ op: z.literal('send-break') }),
  /** Stop the host's login sequence; the session itself stays open. */
  z.object({ op: z.literal('cancel-login-sequence') }),
  /**
   * The colors this window draws the terminal in. Only a terminal kept by a
   * server that answers programs' questions itself (Rex, tmux) has a use for
   * them: a program asking for the background color is told this window's.
   */
  z.object({
    op: z.literal('colors'),
    foreground: terminalHexColorSchema.optional(),
    background: terminalHexColorSchema.optional(),
    cursor: terminalHexColorSchema.optional(),
    /** Palette entries that differ from a terminal's built-in ones; the ANSI colors are 0 to 15. */
    palette: z
      .array(z.object({ index: z.number().int().min(0).max(255), color: terminalHexColorSchema }))
      .max(256)
      .optional(),
  }),
  /**
   * How a `rex-open` request went: the link was opened or put before the
   * person, or it was not, and `message` tells the program that asked why.
   */
  z.object({
    op: z.literal('rex-open-result'),
    id: z.string().min(1).max(64),
    ok: z.boolean(),
    message: z.string().max(500).optional(),
  }),
]);
export type TerminalClientMessage = z.infer<typeof terminalClientMessageSchema>;

/**
 * What an SSH session ended up with once its shell opened: how it was
 * reached, what the transport negotiated and which optional features are
 * active. Terminals print it on connect when the user has asked for it.
 */
export interface SshSessionSummary {
  user: string;
  host: string;
  port: number;
  /** Jump hosts in dialing order; empty when the target was dialed directly. */
  jumpHosts: string[];
  /** The first hop was reached through a ProxyCommand. */
  proxyCommand: boolean;
  /** The session joined a connection that was already open. */
  shared: boolean;
  /** Server software from its identification string, such as "OpenSSH_9.6p1". */
  serverSoftware?: string;
  /** Methods the server accepted, in order; several for a multi-factor login. */
  authMethods: string[];
  /** Signature algorithm of the key that logged in, such as "sk-ssh-ed25519@openssh.com". */
  authKeyAlgorithm?: string;
  cipher?: string;
  kex?: string;
  /** `unsupported`: compression was asked for and the server offered none. */
  compression: 'on' | 'off' | 'unsupported';
  /** Whether the file browser may open SFTP on this connection. */
  sftp: boolean;
  /**
   * `refused`: the server answered the X11 request with failure.
   * `no-server`: the host asks for X11 but no local X server was found.
   */
  x11: 'on' | 'off' | 'refused' | 'no-server';
  /** `no-agent`: the host asks for agent forwarding but no agent is reachable. */
  agentForwarding: 'on' | 'off' | 'no-agent';
  /** Port forwards from the host's configuration running on the connection. */
  forwards: ConfigForward[];
}

/** Text frames the server sends on /ws/terminal. */
export type TerminalServerMessage =
  /** Stable server-side identity used for renderer reattachment and window handoff. */
  | { op: 'session'; terminalId: string }
  /** Outbound terminal bytes are frozen and can now be snapshotted without a gap. */
  | { op: 'transfer-ready' }
  /** Connection progress worth echoing into the terminal ("Connecting …"). */
  | { op: 'status'; message: string; transient?: boolean }
  /** Passive SSH transport health derived from the existing keepalive lifecycle. */
  | { op: 'connection-health'; state: 'healthy' | 'suspect' }
  /** Interactive auth (password, 2FA, key passphrase). echo=false → mask input. */
  | ({ op: 'auth-prompt' } & AuthPromptInfo)
  /** Host key verification: `new` = first contact (TOFU), `mismatch` = KEY CHANGED. */
  | {
      op: 'host-key';
      host: string;
      port: number;
      keyType: string;
      /** SHA256:… fingerprint, OpenSSH presentation. */
      fingerprint: string;
      state: 'new' | 'mismatch';
      /** Previously recorded fingerprint when state is `mismatch`. */
      previous?: string;
      /** Set when this is an intermediate ProxyJump hop, not the final target. */
      hop?: string;
      /** Set for a jump host: the host the connection is for. */
      destination?: string;
    }
  /** Transport attached; SSH connIds also key follow-up SFTP/forward calls when available. */
  | {
      op: 'ready';
      connId: string;
      host?: string;
      user?: string;
      sftpAvailable?: boolean;
      /** The session is the computer's `ssh` program; `sftpAvailable` also says whether its login is shared. */
      systemOpenSsh?: boolean;
      /** SSH terminal sessions only. */
      summary?: SshSessionSummary;
      /** The terminal on a Rex or tmux server the session attached to, which a reconnect returns to. */
      kept?: { session: string; block: string; name?: string };
      /** The WSL distribution a local shell runs in, and its home and starting folder there. */
      wsl?: { distribution: string; home: string; cwd: string };
    }
  /** Current durable-log state, emitted at start and after every live change. */
  | {
      op: 'logging-state';
      enabled: boolean;
      sessionId?: string;
      paused: boolean;
      captureInput: boolean;
      /** Present when storage/backpressure suspended logging for this session. */
      warning?: string;
      /** Plain-text log file this session is being written to, if any. */
      filePath?: string;
    }
  /** Answer to `send-break`; `message` says why the BREAK did not go out. */
  | { op: 'break-result'; ok: boolean; message?: string }
  /**
   * What a Rex or tmux server says of the session a tab is attached to, as it
   * happens. With `name` the session was renamed, by a person or by a program
   * in it. Without, something else the lists show of it changed, such as a
   * window's name, a terminal's title or what a program reports: worth
   * reading again.
   */
  | { op: 'kept-session'; name?: string }
  /**
   * The size the terminal has on its server, where that is not this window's
   * to decide: a tmux pane follows the client typed into last, and shares its
   * window with the panes beside it. The window draws the terminal at this
   * size, with room to spare or cut short, until it is given its own again.
   */
  | { op: 'terminal-size'; cols: number; rows: number }
  /**
   * The folder the terminal's program is in, told by the server that keeps
   * the terminal. tmux knows it for every pane, also where the shell in it
   * reports none itself, up to a second after it changed. The window takes
   * it as it takes a shell's own report.
   */
  | { op: 'terminal-cwd'; cwd: string }
  /**
   * A program in the Rex terminal asked for a link to be opened on the
   * computer the person sits at: `rex open`, which a Rex terminal also sets
   * as `$BROWSER`. The program waits for `rex-open-result`.
   */
  | { op: 'rex-open'; id: string; url: string }
  | {
      op: 'exit';
      code?: number;
      message?: string;
      /** Whether the shell ended normally, setup failed, or a live transport was lost. */
      reason: 'completed' | 'failed' | 'disconnected';
      /** A quiet dial stopped where the login would have asked the person something. */
      unanswered?: boolean;
    }
  /** Paced paste progress over every queued paste, throttled while it runs. */
  | {
      op: 'paste-progress';
      /** `stopped`: a line the device rejected, or a pattern that failed, ended the paste. */
      state: 'running' | 'done' | 'cancelled' | 'stopped';
      /** The line being sent, from 1, and the lines of every queued paste; the last one sent once stopped. */
      line: number;
      lines: number;
      /** UTF-16 code units sent and queued. */
      sent: number;
      total: number;
      /** Why a stopped paste stopped: its line, the line sent and the output that rejected it. */
      message?: string;
      /** Numbers the session's stopped pastes, so a returning window can tell a stop it has noted. */
      stopId?: number;
    }
  /** The host's login sequence started a step, finished, or stopped. */
  | {
      op: 'login-sequence';
      state: 'running' | 'done' | 'failed' | 'cancelled';
      /** 1-based step that is running, or where the sequence stopped. */
      step: number;
      steps: number;
      /** What the step does, such as Waiting for “Password:”. */
      detail: string;
      /** Why a failed sequence stopped. */
      message?: string;
    };

/** Text frames the client sends on /ws/desktop. */
export const desktopClientMessageSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('connect'), profile: desktopProfileSchema }),
  authResponseSchema,
  hostKeyResponseSchema,
  certificateResponseSchema,
  /**
   * Start another attempt with a fresh ticket. `rejected` means the server
   * refused the last credentials, so they are asked for again.
   */
  z.object({ op: z.literal('retry'), rejected: z.boolean().optional() }),
  /** A VNC server asked for these credentials mid-handshake. */
  z.object({
    op: z.literal('credentials-request'),
    types: z.array(z.enum(['username', 'password'])).min(1).max(2),
  }),
  /** The remote desktop accepted the login; a password marked to remember is saved now. */
  z.object({ op: z.literal('connected') }),
  /**
   * The RSA key a VNC server presented in an RSA-AES handshake, which waits
   * for `server-key-verdict`. Only the client sees the key, so it reports it.
   */
  z.object({
    op: z.literal('server-key'),
    bits: z.number().int().min(1024).max(8192),
    /** SHA-256 of the key as the server sent it (length, modulus, exponent). */
    fingerprint: z.string().regex(/^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/),
    /** The first 8 bytes of its SHA-1, which VNC servers and viewers show. */
    signature: z.string().regex(/^[0-9a-f]{2}(?:-[0-9a-f]{2}){7}$/),
  }),
]);
export type DesktopClientMessage = z.infer<typeof desktopClientMessageSchema>;

export interface DesktopCredentials {
  username?: string;
  password?: string;
  domain?: string;
}

/**
 * A server identity that is not trusted yet: an RDP server's TLS certificate,
 * or the RSA key of a VNC server using RSA-AES.
 */
export type DesktopCertificateChallenge = {
  host: string;
  port: number;
  /** Colon-separated SHA-256 of the certificate or key; the value that is pinned. */
  fingerprint: string;
  /** `new` = first contact (TOFU), `mismatch` = differs from the one trusted before. */
  state: 'new' | 'mismatch';
  previous?: string;
} & (
  | {
      kind: 'certificate';
      subject: string;
      issuer: string;
      validFrom: string;
      validTo: string;
      /** Why the certificate could not be verified against trusted authorities. */
      verificationError?: string;
    }
  | {
      kind: 'rsa-key';
      bits: number;
      /** Short form VNC servers and viewers show, to compare against. */
      signature: string;
    }
);

/** Text frames the server sends on /ws/desktop. */
export type DesktopServerMessage =
  | { op: 'status'; message: string; transient?: boolean }
  | ({ op: 'auth-prompt' } & AuthPromptInfo)
  | Extract<TerminalServerMessage, { op: 'host-key' }>
  | ({ op: 'certificate' } & DesktopCertificateChallenge)
  /**
   * A ticket for the stream socket, plus the logon for RDP (NLA runs in the
   * client). `profile` is what the backend dialed: for a saved host, its
   * current settings rather than the tab's snapshot.
   */
  | { op: 'ready'; ticket: string; profile: DesktopProfile; credentials?: DesktopCredentials }
  /** Answer to `credentials-request`. */
  | { op: 'credentials'; credentials: DesktopCredentials }
  /** Answer to `server-key`: whether the VNC client may continue with this key. */
  | { op: 'server-key-verdict'; accept: boolean }
  | {
      op: 'exit';
      message?: string;
      reason: 'completed' | 'failed' | 'disconnected';
    };

/**
 * /ws/management: one socket per NETCONF or gNMI tab. The client sends
 * `connect`; the server dials (through any SSH gateway, with the same
 * auth-prompt/host-key round-trips as a terminal, and certificate trust for
 * gNMI over TLS), then answers `ready` with what the device advertised.
 * Requests carry a client-chosen id that their result, error or stream
 * messages repeat.
 */
const requestIdSchema = z.string().min(1).max(64);
const gnmiPathTextSchema = z.string().max(4096);
const MAX_MANAGEMENT_PAYLOAD = 16 * 1024 * 1024;

const gnmiSetValueSchema = z.object({
  path: gnmiPathTextSchema,
  /** JSON text for json/json_ietf, raw text for ascii. */
  value: z.string().max(MAX_MANAGEMENT_PAYLOAD),
  encoding: z.enum(['json_ietf', 'json', 'ascii']),
});

export const managementClientMessageSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('connect'), profile: managementProfileSchema }),
  authResponseSchema,
  hostKeyResponseSchema,
  certificateResponseSchema,
  z.object({ op: z.literal('gnmi-capabilities'), id: requestIdSchema }),
  z.object({
    op: z.literal('gnmi-get'),
    id: requestIdSchema,
    prefix: gnmiPathTextSchema.optional(),
    paths: z.array(gnmiPathTextSchema).min(1).max(128),
    type: z.enum(['all', 'config', 'state', 'operational']).default('all'),
    encoding: z.enum(['json_ietf', 'json', 'proto', 'ascii', 'bytes']).optional(),
    /** gNMI depth extension: levels below each path to return. */
    depth: z.number().int().min(1).max(64).optional(),
    /** Abandon the request once the response grows past this many bytes. */
    maxBytes: z.number().int().min(1024).max(1024 * 1024 * 1024).optional(),
  }),
  z.object({
    op: z.literal('gnmi-set'),
    id: requestIdSchema,
    prefix: gnmiPathTextSchema.optional(),
    updates: z.array(gnmiSetValueSchema).max(512).default([]),
    replaces: z.array(gnmiSetValueSchema).max(512).default([]),
    deletes: z.array(gnmiPathTextSchema).max(512).default([]),
    /** gNMI commit-confirmed extension. */
    commit: z
      .discriminatedUnion('action', [
        z.object({
          action: z.literal('commit'),
          id: z.string().min(1).max(200),
          rollbackSeconds: z.number().int().min(1).max(86_400).optional(),
        }),
        z.object({ action: z.literal('confirm'), id: z.string().min(1).max(200) }),
        z.object({ action: z.literal('cancel'), id: z.string().min(1).max(200) }),
      ])
      .optional(),
  }),
  z.object({
    op: z.literal('gnmi-subscribe'),
    id: requestIdSchema,
    prefix: gnmiPathTextSchema.optional(),
    mode: z.enum(['stream', 'once', 'poll']),
    encoding: z.enum(['json_ietf', 'json', 'proto', 'ascii', 'bytes']).optional(),
    updatesOnly: z.boolean().optional(),
    subscriptions: z
      .array(
        z.object({
          path: gnmiPathTextSchema,
          mode: z.enum(['target-defined', 'on-change', 'sample']).default('target-defined'),
          sampleIntervalMs: z.number().int().min(1).max(86_400_000).optional(),
          suppressRedundant: z.boolean().optional(),
          heartbeatIntervalMs: z.number().int().min(1).max(86_400_000).optional(),
        }),
      )
      .min(1)
      .max(128),
  }),
  /** Ask a POLL subscription for a fresh snapshot. */
  z.object({ op: z.literal('gnmi-poll'), id: requestIdSchema }),
  z.object({
    op: z.literal('netconf-rpc'),
    id: requestIdSchema,
    /** The operation element(s) the <rpc> wraps. */
    xml: z.string().min(1).max(MAX_MANAGEMENT_PAYLOAD),
    timeoutMs: z.number().int().min(1000).max(3_600_000).optional(),
  }),
  /** A unary gNOI/gNSI call on the gNMI connection; `method` must be one Muxus knows. */
  z.object({
    op: z.literal('grpc-call'),
    id: requestIdSchema,
    method: z.string().min(1).max(200),
    request: z.record(z.string(), z.unknown()).optional(),
  }),
  /** A streaming gNOI/gNSI call; `request` is the first message, if any. */
  z.object({
    op: z.literal('grpc-stream'),
    id: requestIdSchema,
    method: z.string().min(1).max(200),
    request: z.record(z.string(), z.unknown()).optional(),
  }),
  /** Another message on an open bidirectional call (a Rotate's finalize, say). */
  z.object({ op: z.literal('grpc-send'), id: requestIdSchema, message: z.record(z.string(), z.unknown()) }),
  /** No more messages from this side of an open call. */
  z.object({ op: z.literal('grpc-close-send'), id: requestIdSchema }),
  z.object({ op: z.literal('gnoi-file-get'), id: requestIdSchema, remoteFile: z.string().min(1).max(4096) }),
  /** Start an upload; the content follows in `gnoi-file-chunk` messages. */
  z.object({
    op: z.literal('gnoi-file-put'),
    id: requestIdSchema,
    remoteFile: z.string().min(1).max(4096),
    /** Octal digits written as a decimal number (644 is rw-r--r--), as devices report them. */
    permissions: z.number().int().min(0).max(7777).optional(),
    size: z.number().int().min(0),
  }),
  z.object({
    op: z.literal('gnoi-file-chunk'),
    id: requestIdSchema,
    /** Base64, at most a few MiB per chunk. */
    data: z.string().max(8 * 1024 * 1024),
    last: z.boolean().optional(),
  }),
  /** Open a fresh TLS connection to the device and report its certificate (after a certz rotation). */
  z.object({ op: z.literal('tls-probe'), id: requestIdSchema }),
  /** Stop a running request or subscription. */
  z.object({ op: z.literal('cancel'), id: requestIdSchema }),
]);
export type ManagementClientMessage = z.infer<typeof managementClientMessageSchema>;
export type ManagementRequest = Extract<
  ManagementClientMessage,
  {
    op:
      | 'gnmi-capabilities'
      | 'gnmi-get'
      | 'gnmi-set'
      | 'gnmi-subscribe'
      | 'netconf-rpc'
      | 'grpc-call'
      | 'grpc-stream'
      | 'gnoi-file-get'
      | 'gnoi-file-put'
      | 'tls-probe';
  }
>;

/** Text frames the server sends on /ws/management. */
export type ManagementServerMessage =
  | { op: 'status'; message: string; transient?: boolean }
  | ({ op: 'auth-prompt' } & AuthPromptInfo)
  | Extract<TerminalServerMessage, { op: 'host-key' }>
  | ({ op: 'certificate' } & DesktopCertificateChallenge)
  /** `profile` is what the backend dialed: for a saved host, its current settings. */
  | { op: 'ready'; info: ManagementSessionInfo; profile: ManagementProfile }
  | ManagementStreamMessage
  | {
      op: 'exit';
      message?: string;
      reason: 'completed' | 'failed' | 'disconnected';
    };
