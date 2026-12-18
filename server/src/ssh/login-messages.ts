import { shellQuote } from '@muxus/shared';
import type { SftpClient } from './engine.js';

/**
 * What a login says before the shell starts: the message of the day and the
 * "Last login" line. sshd prints neither when a session carries a command,
 * and an integrated shell is such a session, so its command prints them
 * itself.
 */

/** The login before this one, as the host recorded it. */
export interface LastLogin {
  /** Seconds since 1970. */
  time: number;
  /** The address or name it came from. */
  host?: string;
}

/**
 * Where sshd, login and PAM keep each user's last login: one record per user
 * id, at the user id times the record's size. Debian 13 ships no program
 * that reads it, so it is read here.
 */
const LASTLOG = '/var/log/lastlog';

/**
 * The messages as a script for `sh`, with the last login in `$1` (time) and
 * `$2` (origin). `root` stands in for `/` in the tests.
 *
 * The message of the day follows pam_motd, which prints it on most Linux
 * systems: the part Debian generates, the first of three files that is
 * there, then the files of three folders in the order of their names, where
 * a name in an earlier folder replaces the same name in a later one and a
 * link to /dev/null silences it. `~/.hushlogin` turns everything off, as at
 * any login.
 *
 * The "Last login" line is printed only if the record was written a moment
 * ago, which sshd does on the way into this session. A file that an older
 * system left behind and nothing writes any more would give a date that
 * means nothing.
 */
export function loginMessagesScript(root = ''): string {
  const at = (file: string) => shellQuote(`${root}${file}`);
  const folders = ['/etc/motd.d', '/run/motd.d', '/usr/lib/motd.d'].map(at).join(' ');
  return `[ -e "$HOME/.hushlogin" ] && exit 0
show() {
  [ -f "$1" ] && [ -r "$1" ] || return 1
  cat "$1" 2>/dev/null
  [ -z "$(tail -c 1 "$1" 2>/dev/null)" ] || echo
}
show ${at('/run/motd.dynamic')}
for file in ${['/etc/motd', '/run/motd', '/usr/lib/motd'].map(at).join(' ')}; do
  show "$file" && break
done
for folder in ${folders}; do
  [ -d "$folder" ] && ls "$folder" 2>/dev/null
done | LC_ALL=C sort -u | while IFS= read -r name; do
  for folder in ${folders}; do
    if [ -e "$folder/$name" ] || [ -L "$folder/$name" ]; then
      show "$folder/$name"
      break
    fi
  done
done
if [ -n "\${1-}" ] && [ -n "$(find ${at(LASTLOG)} -mmin -5 2>/dev/null)" ]; then
  when=$(LC_ALL=C date -d "@$1" '+%a %b %e %H:%M:%S %Y' 2>/dev/null) &&
    printf 'Last login: %s%s\\n' "$when" "\${2:+ from $2}"
fi
`;
}

/**
 * The start of an integrated shell's command: prints the login messages and
 * goes on to whatever follows. It runs in `sh`, so it reads the same in bash
 * and in zsh.
 */
export function loginMessagesCommand(lastLogin?: LastLogin): string {
  const last = lastLogin ? ` ${lastLogin.time} ${shellQuote(lastLogin.host ?? '')}` : '';
  return `command sh -c ${shellQuote(loginMessagesScript())} muxus-login${last} 2>/dev/null; `;
}

const LINE_BYTES = 32;
const HOST_BYTES = 256;
/**
 * A record is the time, the terminal's name and the origin. The C library
 * keeps the time in 32 bits on most processors and in 64 on some, 64-bit ARM
 * among them, and nothing in the file says which.
 */
const TIME_BYTES = [4, 8] as const;

/**
 * Processors that store a number low byte first, which is how a record is
 * read here. On any other the line is left out: read the wrong way round, a
 * time is as often as not one that looks right.
 */
const LOW_BYTE_FIRST =
  /^(x86_64|amd64|i[3-6]86|aarch64|arm64|arm(v[5-8]h?l)?|riscv(32|64)|loongarch64|powerpc64le|ppc64le|mips(64)?el)$/;

/** An origin that can be printed as it is: an address, with or without a zone, or a host name. */
const PLAIN_HOST = /^[A-Za-z0-9._:%-]+$/;

/**
 * The last login of the user with this id, read before the terminal session
 * opens: sshd writes the new login over it when it allocates the terminal.
 * `machine` is the shell's `MACHTYPE`. Hosts that keep no such file, or keep
 * the record elsewhere, have none.
 */
export async function readLastLogin(
  sftp: SftpClient,
  account: { uid?: number; machine?: string },
): Promise<LastLogin | undefined> {
  const { uid } = account;
  if (uid === undefined || !LOW_BYTE_FIRST.test(account.machine?.split('-')[0] ?? '')) return undefined;
  try {
    const handle = await sftp.open(LASTLOG, 'r');
    try {
      // Both sizes are asked for at once, so the answer takes one round trip.
      const [attrs, ...records] = await Promise.all([
        sftp.fstat(handle),
        ...TIME_BYTES.map((timeBytes) => {
          const size = recordBytes(timeBytes);
          return sftp.read(handle, uid * size, size);
        }),
      ]);
      const found = TIME_BYTES.flatMap((timeBytes, index) => {
        // The file ends with a whole record, which rules one size out for most files.
        if (attrs.size === undefined || attrs.size % recordBytes(timeBytes) !== 0) return [];
        const login = parseLastLogin(records[index], timeBytes);
        return login ? [login] : [];
      });
      return found.length === 1 ? found[0] : undefined;
    } finally {
      void sftp.closeHandle(handle).catch(() => undefined);
    }
  } catch {
    return undefined;
  }
}

function recordBytes(timeBytes: number): number {
  return timeBytes + LINE_BYTES + HOST_BYTES;
}

/**
 * One record, if it is one. A record read at the wrong size starts in the
 * middle of another, and gives itself away: a login always names its
 * terminal, the names are padded with zero bytes, and a 64-bit time has an
 * empty upper half until 2106.
 */
export function parseLastLogin(record: Buffer | undefined, timeBytes: 4 | 8): LastLogin | undefined {
  if (record?.length !== recordBytes(timeBytes)) return undefined;
  if (timeBytes === 8 && record.readUInt32LE(4) !== 0) return undefined;
  const time = timeBytes === 8 ? record.readUInt32LE(0) : record.readInt32LE(0);
  if (time <= 0) return undefined;
  const line = paddedText(record.subarray(timeBytes, timeBytes + LINE_BYTES));
  const host = paddedText(record.subarray(timeBytes + LINE_BYTES));
  if (!line || host === undefined) return undefined;
  return { time, ...(PLAIN_HOST.test(host) ? { host } : {}) };
}

/** A field's text: visible ASCII, then zero bytes to the end of the field. */
function paddedText(field: Buffer): string | undefined {
  const end = field.indexOf(0);
  const text = end === -1 ? field : field.subarray(0, end);
  if (text.some((byte) => byte < 0x21 || byte > 0x7e)) return undefined;
  if (end !== -1 && field.subarray(end).some((byte) => byte !== 0)) return undefined;
  return text.toString('latin1');
}
