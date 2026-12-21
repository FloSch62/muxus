/** Public metadata for one SSH password encrypted in the local password vault. */
export interface PasswordVaultCredential {
  id: string;
  label: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * Controls when a master password is required to use a saved credential.
 *
 * - never: keep the vault key in the operating-system credential store;
 * - startup: unlock once for the lifetime of the server process;
 * - credential: unlock separately for every saved-credential operation.
 */
export type PasswordVaultUnlockPolicy =
  | 'never'
  | 'startup'
  | 'credential';

/** New vaults use the operating-system credential store unless explicitly overridden. */
export const DEFAULT_PASSWORD_VAULT_UNLOCK_POLICY =
  'never' as const satisfies PasswordVaultUnlockPolicy;

/** Runtime state of the local password vault. */
export interface PasswordVaultStatus {
  configured: boolean;
  unlockPolicy?: PasswordVaultUnlockPolicy;
  /** True when using a saved credential currently requires the master password. */
  locked: boolean;
  /** Whether the native OS credential-store integration loaded successfully. */
  osKeyStoreAvailable: boolean;
  credentialCount: number;
  credentials: PasswordVaultCredential[];
  /** Named secrets not tied to a login, sorted by name. */
  secrets: PasswordVaultSecret[];
}

/**
 * Public metadata for a named secret in the password vault, such as an
 * `enable` password. Saved commands refer to it by `id`; the value never
 * leaves the backend except through the master-password reveal.
 */
export interface PasswordVaultSecret {
  id: string;
  name: string;
  /** Optional account the secret belongs to; plain metadata, never sent. */
  username?: string;
  createdAt: string;
  updatedAt: string;
}

/** Body of POST /api/password-vault/secrets and PUT /api/password-vault/secrets/:id. */
export interface VaultSecretInput {
  name: string;
  username?: string;
  /** Required when creating; left out on an edit that keeps the saved value. */
  value?: string;
  masterPassword: string;
}

export interface VaultSecretSaveResult {
  secret: PasswordVaultSecret;
  status: PasswordVaultStatus;
}

/**
 * Body of POST /api/password-vault/secrets/:id/send. The backend types the
 * secret into each live terminal session itself, so the value never reaches
 * the renderer, session history or log files.
 */
export interface SendVaultSecretRequest {
  /** Server terminal ids: the focused session first, then its mirrored panes. */
  terminalIds: string[];
  /** Press Enter after the secret. */
  enter: boolean;
  /** Needed only while the vault's prompt policy keeps it locked. */
  masterPassword?: string;
}

export interface SendVaultSecretResult {
  /** Sessions the secret was typed into. */
  sent: number;
}

/** Password managers Muxus can read passwords from. */
export const PASSWORD_MANAGER_KINDS = [
  'keepass',
  'onepassword',
  'bitwarden',
  'protonpass',
  'lastpass',
  'dashlane',
  'pass',
] as const;
export type PasswordManagerKind = (typeof PASSWORD_MANAGER_KINDS)[number];

/** What a password manager is called, and the program Muxus runs to read from it. */
export const PASSWORD_MANAGER_LABELS: Record<PasswordManagerKind, string> = {
  keepass: 'KeePass / KeePassXC',
  onepassword: '1Password',
  bitwarden: 'Bitwarden',
  protonpass: 'Proton Pass',
  lastpass: 'LastPass',
  dashlane: 'Dashlane',
  pass: 'pass / gopass',
};

/**
 * How one password manager is reached. KeePass and pass read files; the others
 * run the manager's own command-line program, which holds the sign-in.
 */
export interface PasswordManagerConfig {
  /** KeePass: the .kdbx database. pass: the store directory; empty uses the default. */
  path?: string;
  /** KeePass: an optional key file used together with the database password. */
  keyFile?: string;
  /** Command-line program to run when it is not on PATH. pass: the gpg program. */
  program?: string;
  /** 1Password: sign-in address or account ID when several accounts are added. */
  account?: string;
}

/** Where a password manager stands right now. */
export type PasswordManagerState =
  /** Entries can be read. */
  | 'ready'
  /** Muxus can unlock it with the password the manager itself asks for. */
  | 'locked'
  /** Its command-line program is not signed in; that happens outside Muxus. */
  | 'signed-out'
  /** The database, store or program is missing. */
  | 'unavailable';

/** One connected password manager and its current state. */
export interface PasswordManagerSource {
  id: string;
  kind: PasswordManagerKind;
  name: string;
  config: PasswordManagerConfig;
  state: PasswordManagerState;
  /** Why it is not ready, in words for the person. */
  message?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PasswordManagersResponse {
  sources: PasswordManagerSource[];
  /** Kinds whose command-line program was found on this computer. */
  installed: PasswordManagerKind[];
}

/** Body of POST /api/password-managers and PUT /api/password-managers/:id. */
export interface PasswordManagerInput {
  /**
   * POST only, and only when restoring a backup: the ID the manager had, so
   * the hosts and folders that point at it still do. Omit for a new one.
   */
  id?: string;
  kind: PasswordManagerKind;
  name?: string;
  config: PasswordManagerConfig;
}

/** One entry offered in the picker. The password itself never leaves the backend. */
export interface PasswordManagerEntry {
  /** Stable within its password manager: a KeePass UUID, an item ID, a pass path. */
  id: string;
  title: string;
  username?: string;
  url?: string;
  /** Group, vault or folder the entry sits in. */
  group?: string;
}

export interface PasswordManagerEntriesResponse {
  entries: PasswordManagerEntry[];
  /** Parts of the manager that could not be read, such as one vault of several. */
  warnings?: string[];
}

/**
 * Points a host or folder at one password-manager entry. Only the reference
 * is stored; the password is read from the manager each time it is needed.
 */
export interface ExternalPasswordRef {
  sourceId: string;
  entryId: string;
  /** The entry's title and user name when it was picked, for display. */
  title: string;
  username?: string;
}
