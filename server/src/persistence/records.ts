import type {
  FolderAuthSettings,
  OpenSshProfileMetadata,
  LoginSequence,
  PasswordManagerConfig,
  PasswordManagerKind,
  PasswordVaultUnlockPolicy,
  WorkspaceMultiExecGroup,
  WorkspaceSummary,
} from '@muxus/shared';

export type OpenSshMetadata = Omit<OpenSshProfileMetadata, 'sharedSourceId'>;

/** One connected password manager, as stored. */
export interface PasswordManagerSourceRow {
  id: string;
  kind: PasswordManagerKind;
  name: string;
  config: PasswordManagerConfig;
  createdAt: string;
  updatedAt: string;
}

/** One folder's shared SSH defaults, keyed by its case-folded path. */
export interface FolderSettingsRow {
  id: string;
  path: string;
  pathKey: string;
  auth: FolderAuthSettings;
  loginSequence?: LoginSequence;
  createdAt: string;
  updatedAt: string;
}

export interface NativeConnectionInput {
  kind: 'ssh' | 'local' | 'serial' | 'telnet' | 'rdp' | 'vnc';
  name: string;
  config: Record<string, unknown>;
  credentialRefId?: string;
}

export interface CredentialRefInput {
  /** Logical credential provider, for example "muxus-master-vault". */
  provider: string;
  /** Stable application/service namespace in that provider. */
  service: string;
  /** Account/key used to retrieve the secret from the provider. */
  account: string;
  label?: string;
  /** Plain account name shown beside a named secret. */
  username?: string;
}

export interface CredentialRefRecord extends CredentialRefInput {
  id: string;
}

export interface PasswordVaultConfigInput {
  formatVersion: 2 | 3;
  vaultId: string;
  unlockPolicy: PasswordVaultUnlockPolicy;
  kdfAlgorithm: 'scrypt';
  kdfSalt: Buffer;
  kdfCost: number;
  kdfBlockSize: number;
  kdfParallelism: number;
  masterKeyNonce: Buffer;
  masterKeyCiphertext: Buffer;
  masterKeyTag: Buffer;
  /** HMAC proof for rejecting stale or corrupted OS credential-store keys. */
  keyCheck?: Buffer;
}

export interface PasswordVaultConfigRecord extends PasswordVaultConfigInput {
  createdAt: string;
  updatedAt: string;
}

export interface EncryptedCredentialInput extends CredentialRefInput {
  formatVersion: 1;
  nonce: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

export type EncryptedCredentialSecretInput = Omit<
  EncryptedCredentialInput,
  keyof CredentialRefInput
>;

export interface EncryptedCredentialRecord extends EncryptedCredentialInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export type { TerminalSnapshotRecord, WorkspaceSummary } from '@muxus/shared';

/** Stored layouts can predate the current workspace schema. */
export interface WorkspaceRecord extends WorkspaceSummary {
  layout: unknown;
  multiExecGroups: WorkspaceMultiExecGroup[];
}

export interface WorkspaceInput {
  id?: string;
  name: string;
  layout: unknown;
  multiExecGroups?: WorkspaceMultiExecGroup[];
}

export interface PasswordManagerSourceInput {
  /** A restore can supply an ID to keep host and folder references valid. */
  id?: string;
  kind: PasswordManagerKind;
  name: string;
  config: PasswordManagerConfig;
}

export class WorkspaceLockedError extends Error {
  constructor(id: string) {
    super(`workspace "${id}" is locked; use an explicit save to overwrite it`);
    this.name = 'WorkspaceLockedError';
  }
}

export interface SessionLogCreateInput {
  profileKey: string;
  title: string;
  kind: 'ssh' | 'local' | 'serial' | 'telnet';
  host: string;
  startedAt: string;
  captureInput: boolean;
}
