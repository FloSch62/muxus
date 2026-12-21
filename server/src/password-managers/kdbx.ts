import { argon2d, argon2id } from 'hash-wasm';
import * as kdbxwebModule from 'kdbxweb';

// kdbxweb ships one CommonJS bundle; under ESM its exports sit on `default`.
export const kdbxweb: typeof kdbxwebModule =
  (kdbxwebModule as unknown as { default?: typeof kdbxwebModule }).default ?? kdbxwebModule;

// KDBX 4 derives its key with Argon2, which kdbxweb leaves to its host. The
// WebAssembly build runs the same in Node and in Electron, whose BoringSSL has
// no Argon2 of its own.
kdbxweb.CryptoEngine.setArgon2Impl(
  async (password, salt, memory, iterations, length, parallelism, type) => {
    const hash = await (type === kdbxweb.CryptoEngine.Argon2TypeArgon2id ? argon2id : argon2d)({
      password: new Uint8Array(password),
      salt: new Uint8Array(salt),
      memorySize: memory,
      iterations,
      hashLength: length,
      parallelism,
      outputType: 'binary',
    });
    return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength) as ArrayBuffer;
  },
);
