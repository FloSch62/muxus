import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt } from 'node:crypto';
import type { PasswordVaultConfigRecord } from '../persistence/database.js';
import { InvalidMasterPasswordError, InvalidMasterPasswordFormatError } from './vault-errors.js';

export const MASTER_PASSWORD_MIN_LENGTH = 8;
export const MASTER_PASSWORD_MAX_BYTES = 1024;
const CREDENTIAL_FORMAT_VERSION = 1 as const;
export const KEY_BYTES = 32;
export const SALT_BYTES = 16;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const LEGACY_MASTER_PASSWORD_MIN_LENGTH = 8;
const LEGACY_MASTER_KEY_AAD = Buffer.from(
  'muxus:password-vault:master-key:v2',
  'utf8',
);
export const MASTER_KEY_AAD = Buffer.from(
  'muxus:password-vault:master-key:v3',
  'utf8',
);
const KEY_CHECK_CONTEXT = Buffer.from(
  'muxus:password-vault:key-check:v1',
  'utf8',
);

export interface PasswordVaultKdf {
  cost: number;
  blockSize: number;
  parallelism: number;
}

export const DEFAULT_KDF: PasswordVaultKdf = {
  cost: 128 * 1024,
  blockSize: 8,
  parallelism: 1,
};

interface SealedValue {
  nonce: Buffer;
  ciphertext: Buffer;
  authTag: Buffer;
}

export function validateMasterPassword(password: string): void {
  validateMasterPasswordLength(password, MASTER_PASSWORD_MIN_LENGTH);
}

function validateMasterPasswordLength(
  password: string,
  minimumLength: number,
): void {
  const bytes = Buffer.byteLength(password, 'utf8');
  if (Array.from(password).length < minimumLength) {
    throw new InvalidMasterPasswordFormatError(
      `Master password must contain at least ${minimumLength} characters.`,
    );
  }
  if (bytes > MASTER_PASSWORD_MAX_BYTES) {
    throw new InvalidMasterPasswordFormatError('Master password is too long.');
  }
}

export function credentialAad(id: string): Buffer {
  return Buffer.from(`muxus:ssh-password:${id}:v1`, 'utf8');
}

export function seal(plaintext: Buffer, key: Buffer, aad: Buffer): SealedValue {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return { nonce, ciphertext, authTag: cipher.getAuthTag() };
}

export function open(value: SealedValue, key: Buffer, aad: Buffer): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key, value.nonce, {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(value.authTag);
  return Buffer.concat([
    decipher.update(value.ciphertext),
    decipher.final(),
  ]);
}

export function deriveKey(
  password: string,
  salt: Buffer,
  kdf: PasswordVaultKdf,
): Promise<Buffer> {
  const message = Buffer.from(password, 'utf8');
  const requiredMemory = 128 * kdf.cost * kdf.blockSize;
  const maxmem = Math.max(
    32 * 1024 * 1024,
    requiredMemory + 8 * 1024 * 1024,
  );
  return new Promise((resolve, reject) => {
    scrypt(
      message,
      salt,
      KEY_BYTES,
      {
        N: kdf.cost,
        r: kdf.blockSize,
        p: kdf.parallelism,
        maxmem,
      },
      (err, key) => {
        message.fill(0);
        if (err) reject(err);
        else resolve(key);
      },
    );
  });
}

export async function unwrapMasterKey(
  masterPassword: string,
  config: PasswordVaultConfigRecord,
): Promise<Buffer> {
  validateMasterPasswordLength(
    masterPassword,
    config.formatVersion === 2
      ? LEGACY_MASTER_PASSWORD_MIN_LENGTH
      : MASTER_PASSWORD_MIN_LENGTH,
  );
  let masterKey: Buffer | undefined;
  try {
    masterKey = await deriveKey(masterPassword, config.kdfSalt, {
      cost: config.kdfCost,
      blockSize: config.kdfBlockSize,
      parallelism: config.kdfParallelism,
    });
  } catch (err) {
    masterKey?.fill(0);
    throw err;
  }
  try {
    const key = open(
      {
        nonce: config.masterKeyNonce,
        ciphertext: config.masterKeyCiphertext,
        authTag: config.masterKeyTag,
      },
      masterKey,
      config.formatVersion === 2 ? LEGACY_MASTER_KEY_AAD : MASTER_KEY_AAD,
    );
    if (key.length !== KEY_BYTES) {
      key.fill(0);
      throw new InvalidMasterPasswordError();
    }
    return key;
  } catch {
    throw new InvalidMasterPasswordError();
  } finally {
    masterKey?.fill(0);
  }
}

export function vaultKeyCheck(key: Buffer): Buffer {
  return createHmac('sha256', key).update(KEY_CHECK_CONTEXT).digest();
}

export function sealCredential(plaintext: Buffer, key: Buffer, id: string) {
  return { formatVersion: CREDENTIAL_FORMAT_VERSION, ...seal(plaintext, key, credentialAad(id)) };
}
