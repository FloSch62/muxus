import type { PasswordVaultUnlockPolicy } from '@muxus/shared';

export class VaultNotConfiguredError extends Error {
  constructor() {
    super('Password vault is not configured.');
  }
}

export class VaultAlreadyConfiguredError extends Error {
  constructor() {
    super('Password vault is already configured.');
  }
}

export class VaultPolicyMismatchError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class VaultUnlockRequiredError extends Error {
  constructor(readonly policy: PasswordVaultUnlockPolicy) {
    super('Enter the master password to unlock the saved credential.');
  }
}

/** Kept as an alias for callers that still distinguish automatic access. */
export class VaultAutomaticAccessError extends VaultUnlockRequiredError {
  constructor() {
    super('never');
    this.message =
      'The OS credential-store copy is unavailable. Enter the master password to restore it.';
  }
}

export class InvalidMasterPasswordError extends Error {
  constructor() {
    super('The master password is incorrect.');
  }
}

export class InvalidMasterPasswordFormatError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class InvalidSavedPasswordFormatError extends Error {
  constructor() {
    super('The SSH password is too long to save.');
  }
}

export class InvalidVaultSecretError extends Error {
  constructor(message: string) {
    super(message);
  }
}

export class VaultSecretNameTakenError extends Error {
  constructor(name: string) {
    super(`A secret named “${name}” already exists.`);
  }
}

export class CredentialVaultCorruptError extends Error {
  constructor() {
    super('A saved password could not be decrypted.');
  }
}
