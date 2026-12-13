import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const BLOCK = 512;

export interface ExtractOptions {
  /** Leading path components to drop, as tar's --strip-components. */
  strip?: number;
  /** Stop with an error past this many bytes unpacked. */
  maxBytes?: number;
}

export interface ExtractResult {
  files: number;
  bytes: number;
}

function readString(block: Buffer, start: number, length: number): string {
  const field = block.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? field.length : end).toString('utf8');
}

function readSize(block: Buffer): number {
  const field = block.subarray(124, 136);
  // GNU base-256 for sizes past 8 GiB: never a model file, so refused.
  if (field[0]! & 0x80) throw new Error('archive entry too large');
  const text = readString(block, 124, 12).trim();
  const size = text ? Number.parseInt(text, 8) : 0;
  if (!Number.isFinite(size) || size < 0) throw new Error('archive entry has a broken size');
  return size;
}

function checksumMatches(block: Buffer): boolean {
  const stored = Number.parseInt(readString(block, 148, 8).trim(), 8);
  let sum = 0;
  for (let index = 0; index < BLOCK; index++) {
    sum += index >= 148 && index < 156 ? 0x20 : block[index]!;
  }
  return sum === stored;
}

/** `path=` of a pax header, the one record Muxus needs from it. */
function paxPath(body: Buffer): string | undefined {
  let offset = 0;
  let found: string | undefined;
  while (offset < body.length) {
    const space = body.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number.parseInt(body.subarray(offset, space).toString('ascii'), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = body.subarray(space + 1, offset + length - 1).toString('utf8');
    const equals = record.indexOf('=');
    if (equals > 0 && record.slice(0, equals) === 'path') found = record.slice(equals + 1);
    offset += length;
  }
  return found;
}

/**
 * The part of an entry's name below `strip` components, or undefined when
 * nothing is left or it would leave the destination.
 */
export function safeEntryPath(name: string, strip: number): string | undefined {
  if (name.includes('\\') || name.startsWith('/')) return undefined;
  const parts = name.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.some((part) => part === '..' || (process.platform === 'win32' && /[:<>"|?*]/.test(part)))) {
    return undefined;
  }
  const kept = parts.slice(strip);
  return kept.length > 0 ? kept.join('/') : undefined;
}

/**
 * Unpack a gzipped tar stream: folders and regular files only, everything
 * else (links, devices) skipped, nothing written outside `destination`. Made
 * for the model archives GitHub serves, which a few lines of code read
 * without another dependency.
 */
export async function extractTarGz(
  source: Readable,
  destination: string,
  options: ExtractOptions = {},
): Promise<ExtractResult> {
  const strip = options.strip ?? 0;
  const maxBytes = options.maxBytes ?? Number.POSITIVE_INFINITY;
  const root = path.resolve(destination);
  await mkdir(root, { recursive: true });

  // Chunks as they came, joined only once a whole entry is in, so a large
  // file costs one copy and not one per chunk.
  let chunks: Buffer[] = [];
  let buffered = 0;
  const front = (length: number): Buffer => {
    if (chunks[0]!.length < length) chunks = [Buffer.concat(chunks, buffered)];
    return chunks[0]!;
  };
  const consume = (length: number): void => {
    const head = front(length);
    chunks[0] = head.subarray(length);
    if (chunks[0].length === 0) chunks.shift();
    buffered -= length;
  };
  let ended = false;
  let longName: string | undefined;
  let files = 0;
  let bytes = 0;

  const target = (name: string): string | undefined => {
    const relative = safeEntryPath(name, strip);
    if (!relative) return undefined;
    const resolved = path.resolve(root, relative);
    return resolved.startsWith(root + path.sep) ? resolved : undefined;
  };

  /** Handle whole entries at the front of the buffer; false when one needs more bytes. */
  const step = async (): Promise<boolean> => {
    if (ended || buffered < BLOCK) return false;
    const header = Buffer.from(front(BLOCK).subarray(0, BLOCK));
    if (header.every((byte) => byte === 0)) {
      ended = true;
      return false;
    }
    if (!checksumMatches(header)) throw new Error('not a tar archive');
    const size = readSize(header);
    const padded = Math.ceil(size / BLOCK) * BLOCK;
    if (buffered < BLOCK + padded) return false;
    const body = Buffer.from(front(BLOCK + padded).subarray(BLOCK, BLOCK + size));
    consume(BLOCK + padded);

    const type = String.fromCharCode(header[156]!);
    const ustarPrefix = readString(header, 257, 6) === 'ustar' ? readString(header, 345, 155) : '';
    const headerName = readString(header, 0, 100);
    const name = longName ?? (ustarPrefix ? `${ustarPrefix}/${headerName}` : headerName);

    switch (type) {
      case 'x': // pax header: its path names the next entry
        longName = paxPath(body) ?? longName;
        return true;
      case 'L': // GNU long name for the next entry
        longName = readString(body, 0, body.length);
        return true;
      case 'g': // pax global header (GitHub puts the commit there)
        return true;
      default:
        break;
    }
    longName = undefined;

    if (type === '5') {
      const dir = target(name);
      if (dir) await mkdir(dir, { recursive: true });
    } else if (type === '0' || type === '\0' || type === '7') {
      const file = target(name);
      if (file) {
        bytes += size;
        if (bytes > maxBytes) throw new Error('archive unpacks larger than allowed');
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, body);
        files++;
      }
    }
    return true;
  };

  await pipeline(
    source,
    createGunzip(),
    new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk);
        buffered += chunk.length;
        void (async () => {
          while (await step()) {
            // keep going while whole entries are buffered
          }
        })().then(() => callback(), callback);
      },
      final(callback) {
        void (async () => {
          while (await step()) {
            // drain what is left
          }
          if (!ended && buffered > 0) throw new Error('archive ends in the middle of an entry');
        })().then(() => callback(), callback);
      },
    }),
  );
  return { files, bytes };
}
