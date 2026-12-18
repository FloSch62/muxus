import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, inContainer, recordingIo, ssh, terminalOutput, useScratchHome } from './harness.js';

const ALICE = ['User alice', 'IdentitiesOnly yes', `IdentityFile ${fixture('id_ed25519')}`];
const MOTD = 'muxus-test: maintenance on Sunday';
const LAST_LOGIN = /Last login: (\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4}) from (\S+)\n/;
/** The end of bash's prompt, which is colored and so not one run of text. */
const PROMPT = /\$ $/;

/**
 * sshd prints the message of the day and the last login for the shell it
 * starts itself, and keeps both back from a session with a command, which an
 * integrated shell is. `plain` gets sshd's own shell, to compare with.
 */
describe('what a login says on OpenSSH', () => {
  const home = useScratchHome();
  const manager = () => home.manager({ box: ALICE, plain: ALICE }, { plain: ['plain'] });

  /** Open a terminal and return what it showed before the shell's own output. */
  async function loginText(connections: ReturnType<typeof manager>, alias: string): Promise<string> {
    const shell = await connections.connectShell(ssh(alias), recordingIo().io, 100, 30, 'xterm-256color');
    const output = terminalOutput(shell.stream);
    await output.waitFor(PROMPT);
    shell.stream.close();
    shell.lease.release();
    // bash starts with an escape sequence, and neither message holds one. sshd
    // ends its own line with a carriage return more, which no terminal shows.
    return output.text().slice(0, output.text().indexOf('\x1b')).replace(/\r+\n/g, '\n');
  }

  // A message of the day in every place pam_motd reads: a name in an earlier
  // folder replaces the same name in a later one, and a link to /dev/null
  // silences it. One file has no line end of its own.
  beforeAll(() => {
    inContainer(
      'sh',
      '-c',
      [
        `printf '%s\\n' '${MOTD}' >/etc/motd`,
        'mkdir -p /etc/motd.d /run/motd.d /usr/lib/motd.d',
        "printf 'from /usr/lib: 10\\n' >/usr/lib/motd.d/10-vendor",
        "printf 'from /usr/lib: 20, replaced\\n' >/usr/lib/motd.d/20-site",
        "printf 'from /etc: 20' >/etc/motd.d/20-site",
        "printf 'from /usr/lib: 30, silenced\\n' >/usr/lib/motd.d/30-quiet",
        'ln -sf /dev/null /etc/motd.d/30-quiet',
        "printf 'from /run: 40\\n' >/run/motd.d/40-state",
      ].join(' && '),
    );
  });
  afterAll(() => {
    inContainer(
      'sh',
      '-c',
      'rm -f /etc/motd /etc/motd.d/20-site /etc/motd.d/30-quiet /run/motd.d/40-state ' +
        '/usr/lib/motd.d/10-vendor /usr/lib/motd.d/20-site /usr/lib/motd.d/30-quiet /home/alice/.hushlogin',
    );
  });

  it('says in an integrated shell what sshd says in its own', async () => {
    const connections = manager();
    // A first login to report, which also uses up Ubuntu's one-time legal notice.
    await loginText(connections, 'plain');
    const plain = await loginText(connections, 'plain');
    const integrated = await loginText(connections, 'box');

    // sshd's own words hold all of it, or the comparison would prove nothing.
    expect(plain).toContain(`${MOTD}\nfrom /usr/lib: 10\nfrom /etc: 20\nfrom /run: 40\n`);
    expect(plain).not.toMatch(/replaced|silenced/);
    expect(plain).toMatch(LAST_LOGIN);

    expect(integrated.replace(LAST_LOGIN, '')).toBe(plain.replace(LAST_LOGIN, ''));
    expect(integrated.indexOf('Last login: ')).toBe(plain.indexOf('Last login: '));

    // Each line names the login before its own: the same origin, the integrated one later.
    const [, before, origin] = LAST_LOGIN.exec(plain)!;
    const [, reported, reportedOrigin] = LAST_LOGIN.exec(integrated)!;
    expect(reportedOrigin).toBe(origin);
    const seconds = (Date.parse(`${reported} UTC`) - Date.parse(`${before} UTC`)) / 1000;
    expect(seconds).toBeGreaterThanOrEqual(0);
    expect(seconds).toBeLessThan(30);
  });

  it('reports the login of the terminal opened before, and of no later one', async () => {
    const connections = manager();
    const first = await connections.connectShell(ssh('box'), recordingIo().io, 100, 30, 'xterm-256color');
    const one = terminalOutput(first.stream);
    await one.waitFor(PROMPT);
    first.stream.write('echo "at=$(date +%s) from=${SSH_CLIENT%% *}"\r');
    await one.waitFor(/at=\d+ from=\S+/);
    const [, at, from] = /at=(\d+) from=(\S+)/.exec(one.text())!;

    const second = await loginText(connections, 'box');
    const [, reported, origin] = LAST_LOGIN.exec(second)!;
    expect(origin).toBe(from);
    // The first terminal's login, recorded a moment before its `date` ran.
    const behind = Number(at) - Date.parse(`${reported} UTC`) / 1000;
    expect(behind).toBeGreaterThanOrEqual(0);
    expect(behind).toBeLessThan(15);
    first.stream.close();
    first.lease.release();
  });

  it('says nothing to a user with a .hushlogin', async () => {
    inContainer('touch', '/home/alice/.hushlogin');
    try {
      const connections = manager();
      expect(await loginText(connections, 'plain')).toBe('');
      expect(await loginText(connections, 'box')).toBe('');
    } finally {
      inContainer('rm', '-f', '/home/alice/.hushlogin');
    }
  });
});
