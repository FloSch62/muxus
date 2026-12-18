import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  loginMessagesCommand,
  loginMessagesScript,
  parseLastLogin,
  readLastLogin,
} from '../../../server/src/ssh/login-messages.js';

/** 17 December 2026, 22:24:10 UTC. */
const WHEN = Date.UTC(2026, 11, 17, 22, 24, 10) / 1000;

interface Login {
  time: number;
  line?: string;
  host?: string;
}

/** One record as the C library lays it out, with the time in 32 or 64 bits. */
function record(timeBytes: 4 | 8, login?: Login): Buffer {
  const bytes = Buffer.alloc(timeBytes + 32 + 256);
  if (!login) return bytes;
  bytes.writeUInt32LE(login.time, 0);
  bytes.write(login.line ?? 'pts/0', timeBytes, 'latin1');
  bytes.write(login.host ?? '', timeBytes + 32, 'latin1');
  return bytes;
}

/** A lastlog file: a record per user id up to the highest one that logged in. */
function lastlog(timeBytes: 4 | 8, logins: Record<number, Login>, records?: number): Buffer {
  const count = records ?? Math.max(...Object.keys(logins).map(Number)) + 1;
  return Buffer.concat(Array.from({ length: count }, (_, uid) => record(timeBytes, logins[uid])));
}

/** The part of an SFTP session the read uses, over a file kept in memory. */
function sftpWith(file: Buffer | undefined) {
  const handle = Buffer.from('handle');
  return {
    open: vi.fn(async (remotePath: string, _flags: string) => {
      if (!file || remotePath !== '/var/log/lastlog') throw new Error('No such file');
      return handle;
    }),
    fstat: vi.fn(async () => ({ size: file!.length })),
    read: vi.fn(async (_handle: Buffer, offset: number, length: number) =>
      offset >= file!.length ? undefined : file!.subarray(offset, offset + length),
    ),
    closeHandle: vi.fn(async () => undefined),
  };
}

const read = (
  sftp: ReturnType<typeof sftpWith>,
  uid: number | undefined,
  machine = 'x86_64-pc-linux-gnu',
) => readLastLogin(sftp as never, { uid, machine });

describe('a record of the last login', () => {
  it('is read with a 32-bit and with a 64-bit time', () => {
    const login = { time: WHEN, host: '192.168.2.144' };
    expect(parseLastLogin(record(4, login), 4)).toEqual(login);
    expect(parseLastLogin(record(8, login), 8)).toEqual(login);
  });

  it('has no origin after a login at the console', () => {
    expect(parseLastLogin(record(4, { time: WHEN, line: 'tty1' }), 4)).toEqual({ time: WHEN });
  });

  it('keeps an origin only if it reads as an address or a host name', () => {
    for (const host of ['2001:db8::1', 'fe80::1%eth0', 'jump-01.lab.example.net']) {
      expect(parseLastLogin(record(4, { time: WHEN, host }), 4)).toEqual({ time: WHEN, host });
    }
    expect(parseLastLogin(record(4, { time: WHEN, host: '$(reboot)' }), 4)).toEqual({ time: WHEN });
  });

  it('is none for a user who never logged in', () => {
    expect(parseLastLogin(record(4), 4)).toBeUndefined();
    expect(parseLastLogin(record(8), 8)).toBeUndefined();
    expect(parseLastLogin(undefined, 4)).toBeUndefined();
    // The file ended inside the record.
    expect(parseLastLogin(record(4, { time: WHEN }).subarray(0, 100), 4)).toBeUndefined();
  });

  it('is not taken for one of the other size', () => {
    // Root's record starts at the same place in both, so only its shape tells them apart.
    const login = { time: WHEN, host: '192.168.2.144' };
    expect(parseLastLogin(record(8, login).subarray(0, 292), 4)).toBeUndefined();
    expect(parseLastLogin(Buffer.concat([record(4, login), Buffer.alloc(4)]), 8)).toBeUndefined();
  });

  it('is not made of text that is not padded with zero bytes', () => {
    const untidy = record(4, { time: WHEN, host: '192.168.2.144' });
    untidy.write('left over', 4 + 20, 'latin1');
    expect(parseLastLogin(untidy, 4)).toBeUndefined();
    const control = record(4, { time: WHEN, host: 'host\x1b[2Jname' });
    expect(parseLastLogin(control, 4)).toBeUndefined();
  });
});

describe('reading the last login from the host', () => {
  const others = {
    0: { time: WHEN - 500, line: 'tty1' },
    1000: { time: WHEN, host: '192.168.2.144' },
    1001: { time: WHEN - 90, host: '10.0.0.7' },
  };

  it.each([4, 8] as const)('finds a user among the others when the time takes %i bytes', async (timeBytes) => {
    // Root logged in at the console, the others over SSH.
    const sftp = sftpWith(lastlog(timeBytes, others));
    expect(await read(sftp, 1000)).toEqual({ time: WHEN, host: '192.168.2.144' });
    expect(await read(sftp, 1001)).toEqual({ time: WHEN - 90, host: '10.0.0.7' });
    expect(await read(sftp, 0)).toEqual({ time: WHEN - 500 });
    expect(sftp.open).toHaveBeenCalledWith('/var/log/lastlog', 'r');
    expect(sftp.closeHandle).toHaveBeenCalledTimes(3);
  });

  it('has none for a user who never logged in, or whose record lies past the end', async () => {
    const sftp = sftpWith(lastlog(4, others));
    expect(await read(sftp, 999)).toBeUndefined();
    expect(await read(sftp, 5000)).toBeUndefined();
  });

  it('tells the sizes apart in a file that both divide', async () => {
    // 74 records of 292 bytes are as long as 73 of 296.
    const logins = { 5: { time: WHEN, host: '10.0.0.7' }, 6: { time: WHEN - 1, host: '10.0.0.8' } };
    for (const [timeBytes, records] of [[4, 74], [8, 73]] as const) {
      const file = lastlog(timeBytes, logins, records);
      expect(file.length % 292).toBe(0);
      expect(file.length % 296).toBe(0);
      expect(await read(sftpWith(file), 5)).toEqual({ time: WHEN, host: '10.0.0.7' });
    }
  });

  it('has none on a host without the file', async () => {
    const sftp = sftpWith(undefined);
    expect(await read(sftp, 1000)).toBeUndefined();
    expect(sftp.closeHandle).not.toHaveBeenCalled();
  });

  it('has none when the server answers with an error part way', async () => {
    const sftp = sftpWith(lastlog(4, others));
    sftp.read.mockRejectedValue(new Error('Failure'));
    expect(await read(sftp, 1000)).toBeUndefined();
    expect(sftp.closeHandle).toHaveBeenCalledOnce();
  });

  it('reads on the processors that store the low byte first, as bash and zsh name them', async () => {
    const sftp = sftpWith(lastlog(8, others));
    for (const machine of [
      'aarch64-unknown-linux-gnu',
      'aarch64',
      'x86_64',
      'arm-unknown-linux-gnueabihf',
      'armv7l',
      'i686-pc-linux-gnu',
      'riscv64-unknown-linux-gnu',
      'powerpc64le-unknown-linux-gnu',
    ]) {
      expect(await read(sftp, 1000, machine), machine).toEqual({ time: WHEN, host: '192.168.2.144' });
    }
  });

  it('leaves the file alone on any other processor, and without a user id', async () => {
    const sftp = sftpWith(lastlog(4, others));
    for (const machine of [
      's390x-ibm-linux-gnu',
      'powerpc64-unknown-linux-gnu',
      'mips-unknown-linux-gnu',
      'armeb',
      'aarch64_be',
      '',
    ]) {
      expect(await read(sftp, 1000, machine), machine).toBeUndefined();
    }
    expect(await read(sftp, undefined)).toBeUndefined();
    expect(sftp.open).not.toHaveBeenCalled();
  });
});

describe('the command that prints the login messages', () => {
  it('hands the last login to the script as two arguments', () => {
    expect(loginMessagesCommand()).toMatch(/^command sh -c '[^]+' muxus-login 2>\/dev\/null; $/);
    expect(loginMessagesCommand({ time: WHEN, host: '192.168.2.144' })).toMatch(
      new RegExp(` muxus-login ${WHEN} 192\\.168\\.2\\.144 2>/dev/null; $`),
    );
    expect(loginMessagesCommand({ time: WHEN })).toMatch(new RegExp(` muxus-login ${WHEN} '' 2>/dev/null; $`));
  });
});

const SHELLS = ['bash', 'zsh'].filter((shell) =>
  (process.env.PATH ?? '').split(path.delimiter).some((folder) => existsSync(path.join(folder, shell))),
);

describe.skipIf(process.platform === 'win32')('the login messages, run by sh', () => {
  const scratch: string[] = [];
  afterEach(() => {
    for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  /** A root folder to stand in for `/`, and a home in it. */
  function host(files: Record<string, string> = {}) {
    const root = mkdtempSync(path.join(os.tmpdir(), 'muxus-login-messages-'));
    scratch.push(root);
    const home = path.join(root, 'home');
    mkdirSync(home);
    const write = (file: string, content: string) => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), content);
    };
    for (const [file, content] of Object.entries(files)) write(file, content);
    return {
      root,
      home,
      write,
      print: (...args: string[]) =>
        execFileSync('sh', ['-c', loginMessagesScript(root), 'muxus-login', ...args], {
          encoding: 'utf8',
          env: { PATH: process.env.PATH, HOME: home, TZ: 'UTC' },
        }),
    };
  }

  it('prints the generated part, then the message of the day', () => {
    const box = host({
      '/run/motd.dynamic': 'Linux piDNS 6.1.21-v7+ armv7l\n',
      '/etc/motd': '\nThe programs included with the Debian GNU/Linux system are free software.\n',
    });
    expect(box.print()).toBe(
      'Linux piDNS 6.1.21-v7+ armv7l\n\nThe programs included with the Debian GNU/Linux system are free software.\n',
    );
  });

  it('prints nothing on a host that has no message', () => {
    expect(host().print()).toBe('');
  });

  it('takes the first of the files that is there', () => {
    const box = host({ '/run/motd': 'from /run\n', '/usr/lib/motd': 'from /usr/lib\n' });
    expect(box.print()).toBe('from /run\n');
    box.write('/etc/motd', 'from /etc\n');
    expect(box.print()).toBe('from /etc\n');
  });

  it('prints the files of the folders by name, an earlier folder first', () => {
    const box = host({
      '/etc/motd': 'Welcome.\n',
      '/usr/lib/motd.d/10-insights': 'insights\n',
      '/usr/lib/motd.d/20-vendor': 'vendor, replaced\n',
      '/usr/lib/motd.d/30-quiet': 'silenced\n',
      '/run/motd.d/20-vendor': 'vendor, as the host runs\n',
      '/etc/motd.d/05 notice': 'maintenance on Sunday\n',
    });
    symlinkSync('/dev/null', path.join(box.root, 'etc/motd.d/30-quiet'));
    expect(box.print()).toBe('Welcome.\nmaintenance on Sunday\ninsights\nvendor, as the host runs\n');
  });

  it('ends a message that has no line end of its own', () => {
    const box = host({ '/etc/motd': 'no line end', '/etc/motd.d/cockpit': 'Web console: https://box:9090/' });
    expect(box.print()).toBe('no line end\nWeb console: https://box:9090/\n');
  });

  it('says nothing to a user with a .hushlogin', () => {
    const box = host({ '/etc/motd': 'Welcome.\n', '/var/log/lastlog': '' });
    box.write('/home/.hushlogin', '');
    expect(box.print(String(WHEN), '192.168.2.144')).toBe('');
  });

  // The record and GNU `date` are Linux's.
  describe.skipIf(process.platform !== 'linux')('with the last login', () => {
    it('prints it after the message of the day, as sshd words it', () => {
      const box = host({ '/etc/motd': 'Welcome.\n', '/var/log/lastlog': '' });
      expect(box.print(String(WHEN), '192.168.2.144')).toBe(
        'Welcome.\nLast login: Thu Dec 17 22:24:10 2026 from 192.168.2.144\n',
      );
    });

    it('pads the day as ctime does, and leaves out an origin it was not given', () => {
      const box = host({ '/var/log/lastlog': '' });
      const seventh = Date.UTC(2026, 11, 7, 6, 5, 4) / 1000;
      expect(box.print(String(seventh), '')).toBe('Last login: Mon Dec  7 06:05:04 2026\n');
    });

    it('leaves it out when the record was not written on the way in', () => {
      const box = host({ '/etc/motd': 'Welcome.\n', '/var/log/lastlog': '' });
      const lastYear = new Date(Date.now() - 365 * 86_400_000);
      utimesSync(path.join(box.root, 'var/log/lastlog'), lastYear, lastYear);
      expect(box.print(String(WHEN), '192.168.2.144')).toBe('Welcome.\n');
    });

    it('leaves it out on a host without the file', () => {
      expect(host({ '/etc/motd': 'Welcome.\n' }).print(String(WHEN), '192.168.2.144')).toBe('Welcome.\n');
    });
  });

  it.each(SHELLS)('runs as the start of a command in %s and goes on to the rest', (shell) => {
    // The real paths of this computer, so a .hushlogin keeps its own messages out.
    const box = host();
    box.write('/home/.hushlogin', '');
    const command = `${loginMessagesCommand({ time: WHEN, host: '192.168.2.144' })}echo started`;
    const out = execFileSync(shell, ['-c', command], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: box.home },
    });
    expect(out).toBe('started\n');
  });
});
