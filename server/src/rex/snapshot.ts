/**
 * A terminal's output stream opens with a snapshot of its screen in Ghostty's
 * snapshot format, made for terminal emulators built on Ghostty. Muxus draws
 * the screen from the server's own escape-sequence rendering instead, so the
 * snapshot is only measured and stepped over: an eight-byte magic and a
 * version, then records of `tag u16, length u32, crc32c u32` (little endian,
 * the checksum over tag, length and payload) until the one that finishes it.
 */

const MAGIC = Buffer.from('GHOSTSNP', 'latin1');
const ENVELOPE_BYTES = MAGIC.length + 2;
const RECORD_HEADER_BYTES = 10;
const SNAPSHOT_VERSION = 1;
const TAG_FINISH = 6;
/** No record of a terminal's screen comes near this; a length beyond it is a misread stream. */
const MAX_RECORD_BYTES = 256 * 1024 * 1024;

const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0x82f63b78 : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

/** CRC-32C (Castagnoli) of `data`, continuing from `seed`, the checksum of what came before. */
export function crc32c(data: Uint8Array, seed = 0): number {
  let crc = ~seed >>> 0;
  for (let index = 0; index < data.length; index++) {
    crc = CRC32C_TABLE[(crc ^ data[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return ~crc >>> 0;
}

export class SnapshotError extends Error {}

/**
 * Steps over the snapshot at the head of a stream, however the bytes are cut
 * into chunks. Payloads are checked and dropped as they pass; only headers
 * are held.
 */
export class SnapshotSkipper {
  private phase: 'envelope' | 'header' | 'payload' | 'done' = 'envelope';
  private readonly held = Buffer.alloc(RECORD_HEADER_BYTES);
  private heldBytes = 0;
  private tag = 0;
  private remaining = 0;
  private expectedCrc = 0;
  private crc = 0;
  /** Bytes of the snapshot seen so far, its envelope included. */
  skipped = 0;

  get done(): boolean {
    return this.phase === 'done';
  }

  /**
   * Take the next bytes of the stream. Returns what follows the snapshot:
   * nothing while it lasts, then the rest of the chunk that ended it, then
   * every chunk whole.
   */
  push(chunk: Buffer): Buffer | undefined {
    let offset = 0;
    while (this.phase !== 'done' && offset < chunk.length) {
      if (this.phase === 'payload') {
        const take = Math.min(this.remaining, chunk.length - offset);
        this.crc = crc32c(chunk.subarray(offset, offset + take), this.crc);
        offset += take;
        this.remaining -= take;
        if (this.remaining === 0) this.endRecord();
        continue;
      }
      const wanted = this.phase === 'envelope' ? ENVELOPE_BYTES : RECORD_HEADER_BYTES;
      const take = Math.min(wanted - this.heldBytes, chunk.length - offset);
      chunk.copy(this.held, this.heldBytes, offset, offset + take);
      this.heldBytes += take;
      offset += take;
      if (this.heldBytes < wanted) break;
      this.heldBytes = 0;
      if (this.phase === 'envelope') this.readEnvelope();
      else this.readHeader();
    }
    this.skipped += offset;
    if (this.phase !== 'done') return undefined;
    return offset < chunk.length ? chunk.subarray(offset) : undefined;
  }

  private readEnvelope(): void {
    if (!this.held.subarray(0, MAGIC.length).equals(MAGIC)) {
      throw new SnapshotError('The Rex server sent a terminal stream Muxus cannot read.');
    }
    const version = this.held.readUInt16LE(MAGIC.length);
    if (version !== SNAPSHOT_VERSION) {
      throw new SnapshotError(
        `The Rex server sends terminal snapshots in a newer format (version ${version}) than Muxus reads.`,
      );
    }
    this.phase = 'header';
  }

  private readHeader(): void {
    this.tag = this.held.readUInt16LE(0);
    this.remaining = this.held.readUInt32LE(2);
    this.expectedCrc = this.held.readUInt32LE(6);
    if (this.remaining > MAX_RECORD_BYTES) {
      throw new SnapshotError('The terminal snapshot from the Rex server is damaged.');
    }
    this.crc = crc32c(this.held.subarray(0, 6));
    this.phase = 'payload';
    if (this.remaining === 0) this.endRecord();
  }

  private endRecord(): void {
    if (this.crc !== this.expectedCrc) {
      throw new SnapshotError('The terminal snapshot from the Rex server is damaged.');
    }
    // Records of kinds added later are stepped over like the rest.
    this.phase = this.tag === TAG_FINISH ? 'done' : 'header';
  }
}
