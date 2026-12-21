/** Private key discovered in ~/.ssh. */
export interface SshKeyInfo {
  path: string;
  /** File name ("id_ed25519"). */
  name: string;
  /** Public key algorithm when known ("ssh-ed25519"). */
  type?: string;
  /** Comment from the sibling .pub file. */
  comment?: string;
  encrypted: boolean;
  /** Currently loaded in the SSH agent. */
  inAgent: boolean;
}

export interface SshAgentKey {
  type: string;
  comment?: string;
  /** SHA256:… fingerprint, OpenSSH presentation. */
  fingerprint: string;
}

export interface SshKeysResponse {
  agentAvailable: boolean;
  agentKeys: SshAgentKey[];
  keys: SshKeyInfo[];
}

export type ForwardType = 'local' | 'remote' | 'dynamic';

export interface ForwardRequest {
  connId: string;
  type: ForwardType;
  /** Listen port — local port for local/dynamic, remote bind port for remote. */
  bindPort: number;
  /** Target of the tunnel; unused for dynamic (SOCKS picks per request). */
  targetHost?: string;
  targetPort?: number;
  /** Saved tunnel this forward realizes (running-state matching in the UI). */
  tunnelId?: string;
  /**
   * Keep running when the terminal sessions on its connection close, until
   * stopped (a web page's proxy, which its window stops).
   */
  independent?: boolean;
}

export interface ForwardInfo {
  id: string;
  /** The connection carrying the forward; empty until a started tunnel first connects. */
  connId: string;
  type: ForwardType;
  bindPort: number;
  targetHost?: string;
  targetPort?: number;
  /** config = auto-started from a *Forward line in ssh config; manual = added at runtime. */
  origin: 'config' | 'manual';
  /**
   * Session forwards belong to the terminal that created the connection and
   * stop with it. Independent forwards are explicitly saved/manual tunnels.
   */
  lifecycle: 'session' | 'independent';
  /**
   * starting = a tunnel that starts with Muxus is making its first dial;
   * reconnecting = an auto-reconnect tunnel is waiting to dial again;
   * error = the server stopped trying, because the dial needs the user or
   * the tunnel does not reconnect.
   */
  status: 'active' | 'starting' | 'reconnecting' | 'error';
  /** Why the forward is not active (the last failed attempt). */
  error?: string;
  /** Saved tunnel this forward realizes, when it was started from one. */
  tunnelId?: string;
}

/**
 * A saved tunnel definition — a forwarding rule bound to an SSH target,
 * started and stopped independently of any terminal (the MobaXterm tunnel
 * workflow). Starting one reuses a live connection to the target when there
 * is one, otherwise dials a shell-less transport.
 */
export interface TunnelRecord {
  id: string;
  /** Display name; falls back to the rule description in the UI. */
  name?: string;
  /** SSH target — a config alias when sshOptions is absent, otherwise a hostname. */
  target: string;
  /**
   * Present for a tunnel-owned connection profile. Absent means "resolve this
   * target from OpenSSH config". Passwords and passphrases are never stored.
   * An empty object is meaningful: it selects an ad-hoc connection using the
   * default SSH agent/key discovery without inheriting an alias's settings.
   */
  sshOptions?: TunnelSshOptions;
  type: ForwardType;
  bindPort: number;
  targetHost?: string;
  targetPort?: number;
  /** Start without prompting when Muxus starts. */
  autoStart: boolean;
  /** Redial and restart the forward when its SSH connection drops. */
  autoReconnect: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Create/update a saved tunnel (id present = update). */
export interface TunnelInput {
  id?: string;
  name?: string;
  target: string;
  sshOptions?: TunnelSshOptions;
  type: ForwardType;
  bindPort: number;
  targetHost?: string;
  targetPort?: number;
  /** Absent = off. */
  autoStart?: boolean;
  /** Absent = off. */
  autoReconnect?: boolean;
}

/** Safe-to-persist SSH settings owned by a saved tunnel. */
export interface TunnelSshOptions {
  user?: string;
  port?: number;
  identityFiles?: string[];
  identitiesOnly?: boolean;
  forwardAgent?: boolean;
  /** Ordered ProxyJump specs: config aliases or "[user@]host[:port]". */
  proxyJump?: string[];
  /** Skip public keys and prompt for password/keyboard-interactive auth. */
  passwordOnly?: boolean;
}

export interface TunnelsResponse {
  tunnels: TunnelRecord[];
}

/** Live SSH transport summary (forwarding panel, connection reuse). */
export interface ConnectionInfo {
  id: string;
  /** What was dialed — config alias or ad-hoc "[user@]host[:port]". */
  target: string;
  host: string;
  port: number;
  user: string;
  /** Config alias when the target matches a Host block in ~/.ssh/config. */
  metadataAlias?: string;
  /** The saved host this transport was dialed for. */
  profileId?: string;
  /** False when the dial ignored ~/.ssh/config. */
  useConfig?: boolean;
  /** False when this transport belongs to a host with SFTP disabled. */
  sftpAvailable: boolean;
}

export interface ConnectionsResponse {
  connections: ConnectionInfo[];
}

/**
 * One reading of a host's counters for the status bar. Every field is
 * optional: a host reports what its platform exposes. Rates (CPU busy share,
 * network throughput) come from the difference between two readings.
 */
export interface HostStatsSample {
  hostname?: string;
  /** Distribution or product name with its version, such as "Ubuntu 24.04.1 LTS". */
  os?: string;
  /** Kernel name and release, such as "Linux 6.8.0-45-generic". */
  kernel?: string;
  uptimeSeconds?: number;
  /** Cumulative CPU time over all cores in any one unit; busy = 1 - Δidle / Δtotal. */
  cpuTime?: { total: number; idle: number };
  cores?: number;
  loadAverage?: [number, number, number];
  memory?: {
    totalBytes: number;
    availableBytes: number;
    swapTotalBytes?: number;
    swapFreeBytes?: number;
  };
  /** Byte counters of the interface that carries the default route. */
  network?: { interface: string; receivedBytes: number; sentBytes: number };
  /** One user name per login session, as `who` lists them. */
  users?: string[];
  /** The filesystem holding `/` (the system drive on Windows). */
  disk?: { mount: string; totalBytes: number; usedBytes: number; availableBytes: number };
  /** Bytes read and written since boot, summed over the whole disks (Linux). */
  diskIo?: { readBytes: number; writtenBytes: number };
  /** NVIDIA cards, as nvidia-smi reports them. */
  gpus?: HostGpuSample[];
}

export interface HostGpuSample {
  index: number;
  name?: string;
  /** Share of the last sample period the card was busy, 0–1. */
  utilization?: number;
  memoryUsedBytes?: number;
  memoryTotalBytes?: number;
  temperatureCelsius?: number;
}

export type HostStatsResponse =
  | {
      status: 'ok';
      /** Server clock at the reading, for rates when the host reports no uptime. */
      sampledAt: number;
      sample: HostStatsSample;
    }
  /** The host ran no POSIX shell for the probe: a network appliance, Windows, a forced command. */
  | { status: 'unsupported'; message: string };

/** `info` states a fact without judging it; `skipped` means the check could not run. */
export type ConnectionCheckStatus = 'ok' | 'warn' | 'fail' | 'info' | 'skipped';

/** One step of a connection diagnosis, printed as one row. */
export interface ConnectionCheck {
  /** Short row label: DNS, Ping, TCP, SSH, Agent, Key files, Route. */
  label: string;
  status: ConnectionCheckStatus;
  detail: string;
}

/** Whether an address accepted a TCP connection from this computer. */
export interface ReachableResponse {
  reachable: boolean;
}

/**
 * Network checks run from this computer against the first host a session
 * dials: name resolution, ICMP echo, a TCP connect per address and, for SSH,
 * the server's greeting. Hosts behind a jump host or ProxyCommand are only
 * reachable through it, so the checks stop there.
 */
export interface ConnectionDiagnosticsResponse {
  /** The endpoint the checks ran against, as host:port. */
  checked: string;
  checks: ConnectionCheck[];
  /** Best guess at the cause, read from the lowest layer that failed. */
  conclusion: string;
}
