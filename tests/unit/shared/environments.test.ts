import { describe, expect, it } from 'vitest';
import {
  environmentArgv,
  environmentCommandLine,
  environmentTitle,
  isValidEnvironmentTarget,
  shellQuote,
  type EnvironmentTarget,
} from '@muxus/shared';
import {
  localProfileSchema,
  sessionProfileSchema,
  sshProfileSchema,
  terminalClientMessageSchema,
} from '@muxus/shared/ws-protocol';

describe('environmentArgv', () => {
  it('enters a container with the best shell it has', () => {
    expect(environmentArgv({ kind: 'container', runtime: 'docker', container: 'web-1' })).toEqual([
      'docker',
      'exec',
      '-it',
      '-e',
      'TERM=xterm-256color',
      'web-1',
      'sh',
      '-c',
      'if command -v bash >/dev/null 2>&1; then exec bash; elif command -v ash >/dev/null 2>&1; then exec ash; else exec sh; fi',
    ]);
    expect(
      environmentArgv({ kind: 'container', runtime: 'podman', container: 'db', shell: 'bash' }).slice(-2),
    ).toEqual(['db', 'bash']);
  });

  it('follows container and pod logs', () => {
    expect(environmentArgv({ kind: 'container-logs', runtime: 'docker', container: 'web' })).toEqual([
      'docker',
      'logs',
      '--follow',
      '--tail',
      '1000',
      'web',
    ]);
    expect(
      environmentArgv({
        kind: 'pod-logs',
        context: 'kind-dev',
        namespace: 'default',
        pod: 'worker-5d4b8-zq1rt',
        container: 'worker',
        previous: true,
      }),
    ).toEqual([
      'kubectl',
      '--context=kind-dev',
      '--namespace=default',
      'logs',
      'worker-5d4b8-zq1rt',
      '--container=worker',
      '--tail=1000',
      '--previous',
    ]);
  });

  it('passes kube contexts as one option, so a free-form name cannot split', () => {
    const argv = environmentArgv({
      kind: 'pod',
      context: 'arn:aws:eks:eu-central-1:1234:cluster/prod one',
      namespace: 'kube-system',
      pod: 'coredns-abc',
    });
    expect(argv.slice(0, 7)).toEqual([
      'kubectl',
      '--context=arn:aws:eks:eu-central-1:1234:cluster/prod one',
      '--namespace=kube-system',
      'exec',
      '-it',
      'coredns-abc',
      '--',
    ]);
  });

  it('enters Proxmox guests and libvirt consoles', () => {
    expect(environmentArgv({ kind: 'proxmox-lxc', vmid: 201 })).toEqual(['pct', 'enter', '201']);
    expect(environmentArgv({ kind: 'proxmox-serial', vmid: 101 })).toEqual(['qm', 'terminal', '101']);
    expect(environmentArgv({ kind: 'libvirt-console', domain: 'runner', uri: 'qemu:///system' })).toEqual([
      'virsh',
      '-c',
      'qemu:///system',
      'console',
      '--force',
      'runner',
    ]);
  });

  it('refuses names that could read as options or carry shell syntax', () => {
    const bad: EnvironmentTarget[] = [
      { kind: 'container', runtime: 'docker', container: '-v' },
      { kind: 'container', runtime: 'docker', container: 'web;rm -rf /' },
      { kind: 'pod', namespace: 'default', pod: 'Pod' },
      { kind: 'pod', namespace: 'default', pod: 'web', context: '-x' },
      { kind: 'proxmox-lxc', vmid: 5 },
      { kind: 'libvirt-console', domain: '--help' },
      { kind: 'libvirt-console', domain: 'vm', uri: 'qemu+ssh://evil/system' as 'qemu:///system' },
    ];
    for (const target of bad) {
      expect(isValidEnvironmentTarget(target)).toBe(false);
      expect(() => environmentArgv(target)).toThrow();
    }
  });
});

describe('shellQuote', () => {
  it('leaves plain words alone and quotes the rest', () => {
    expect(shellQuote('web-1')).toBe('web-1');
    expect(shellQuote('--context=kind-dev')).toBe('--context=kind-dev');
    expect(shellQuote('two words')).toBe("'two words'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(shellQuote('$(id)')).toBe("'$(id)'");
  });

  it('builds the command line an SSH session runs', () => {
    expect(environmentCommandLine({ kind: 'libvirt-console', domain: 'my vm' })).toBe("virsh console --force 'my vm'");
    expect(environmentCommandLine({ kind: 'container', runtime: 'docker', container: 'web', shell: 'sh' })).toBe(
      'docker exec -it -e TERM=xterm-256color web sh',
    );
  });
});

describe('environmentTitle', () => {
  it('names tabs after what they enter', () => {
    expect(environmentTitle({ kind: 'container', runtime: 'docker', container: 'nginx' })).toBe('nginx');
    expect(environmentTitle({ kind: 'pod-logs', namespace: 'default', pod: 'api' })).toBe('logs · api');
    expect(environmentTitle({ kind: 'proxmox-serial', vmid: 101 })).toBe('VM 101 · serial');
  });
});

describe('profile schemas', () => {
  it('accepts an environment on local and SSH sessions', () => {
    const local = localProfileSchema.parse({
      kind: 'local',
      environment: { kind: 'container', runtime: 'docker', container: 'web' },
    });
    expect(local.environment).toEqual({ kind: 'container', runtime: 'docker', container: 'web' });
    const ssh = sshProfileSchema.parse({
      kind: 'ssh',
      target: 'build-01',
      environment: { kind: 'pod', namespace: 'default', pod: 'api-1' },
    });
    expect(ssh.environment?.kind).toBe('pod');
  });

  it('rejects targets the server could not run safely', () => {
    for (const environment of [
      { kind: 'container', runtime: 'docker', container: '$(reboot)' },
      { kind: 'container', runtime: 'nerdctl', container: 'web' },
      { kind: 'pod', namespace: 'Default', pod: 'api' },
      { kind: 'proxmox-serial', vmid: 1.5 },
      { kind: 'shell', command: 'id' },
    ]) {
      expect(
        sessionProfileSchema.safeParse({ kind: 'ssh', target: 'build-01', environment }).success,
      ).toBe(false);
    }
  });
});

describe('Rex targets', () => {
  const session = 'session:01a25722-cfb3-7ca1-9fc8-365903e81072';
  const block = 'block:01a25722-cfb4-736a-afb7-d802d1ed0e19';

  it('name a terminal by its ids, a session by its name, the host’s first session, or one of its own', () => {
    for (const target of [
      { kind: 'rex' },
      { kind: 'rex', name: 'deploys' },
      { kind: 'rex', startNew: true },
      { kind: 'rex', session },
      { kind: 'rex', session, block, name: 'deploys eu-1' },
    ] as EnvironmentTarget[]) {
      expect(isValidEnvironmentTarget(target), JSON.stringify(target)).toBe(true);
      expect(sessionProfileSchema.safeParse({ kind: 'ssh', target: 'build-01', environment: target }).success).toBe(true);
      expect(localProfileSchema.safeParse({ kind: 'local', environment: target }).success).toBe(true);
    }
  });

  it('are refused when they could not be an id or a one-line name', () => {
    for (const environment of [
      { kind: 'rex', block },
      { kind: 'rex', session: 'not an id' },
      { kind: 'rex', session: 'session:../../etc' },
      { kind: 'rex', session, block: 'block:a b' },
      { kind: 'rex', session: `session:${'a'.repeat(200)}` },
      { kind: 'rex', name: 'two\nlines' },
      { kind: 'rex', name: '' },
      { kind: 'rex', name: 'x'.repeat(200) },
      { kind: 'rex', startNew: 'yes' },
    ]) {
      expect(
        sessionProfileSchema.safeParse({ kind: 'ssh', target: 'build-01', environment }).success,
        JSON.stringify(environment),
      ).toBe(false);
    }
  });

  it('are no command: they have a title but nothing to run', () => {
    expect(environmentTitle({ kind: 'rex', session, name: 'deploys' })).toBe('deploys');
    expect(environmentTitle({ kind: 'rex' })).toBe('Rex');
    expect(() => environmentArgv({ kind: 'rex', name: 'deploys' } as never)).toThrow();
  });
});

describe('terminal colors message', () => {
  it('carries hex colors and palette entries', () => {
    const parsed = terminalClientMessageSchema.safeParse({
      op: 'colors',
      foreground: '#d6deeb',
      background: '#011627',
      palette: [{ index: 0, color: '#000000' }, { index: 255, color: '#FFFFFF' }],
    });
    expect(parsed.success).toBe(true);
    expect(terminalClientMessageSchema.safeParse({ op: 'colors' }).success).toBe(true);
  });

  it('refuses anything that is not a plain color', () => {
    for (const message of [
      { op: 'colors', background: 'red' },
      { op: 'colors', background: '#fff' },
      { op: 'colors', foreground: '#11223344' },
      { op: 'colors', cursor: '#112233\u001b]0;x' },
      { op: 'colors', palette: [{ index: 256, color: '#000000' }] },
      { op: 'colors', palette: [{ index: 1, color: '1=#000000' }] },
    ]) {
      expect(terminalClientMessageSchema.safeParse(message).success, JSON.stringify(message)).toBe(false);
    }
  });
});
