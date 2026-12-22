import { describe, expect, it } from 'vitest';
import { savedHostHop, type SavedHostProfile, type SshHostEntry } from '@muxus/shared';
import { draftChanged, hostDraftChanged } from '../../../client/src/components/host-editor/draft-changes.js';
import {
  authChoice,
  blankDraft,
  draftFromEntry,
  draftFromSavedSshProfile,
  draftProblem,
  draftToRequest,
  draftToSavedSshInput,
  identityAgentForDetection,
  keyFilesCaption,
  keyModeHelp,
  signInChoice,
  signInHelp,
  signInWay,
  typedHops,
  type HostDraft,
} from '../../../client/src/components/host-editor/draft.js';
import { expandDraftRange } from '../../../client/src/components/host-editor/name-range.js';

const entry: SshHostEntry = {
  alias: 'cloud',
  aliases: ['cloud'],
  file: '/home/test/.ssh/config',
  options: {
    hostname: 'cloud.example.test',
    identityFiles: ['~/.ssh/cloud'],
    certificateFiles: ['~/.ssh/cloud-cert.pub'],
    identityAgent: '${ONEPASSWORD_SSH_AUTH_SOCK}',
    proxyCommand: 'cloudflared access ssh --hostname %h',
    remoteCommand: 'tmux new -A -s main',
    requestTty: 'yes',
    strictHostKeyChecking: 'accept-new',
  },
  resolved: {
    hostname: 'cloud.example.test',
    port: 22,
    identityFiles: ['/home/test/.ssh/cloud'],
    certificateFiles: ['/home/test/.ssh/cloud-cert.pub'],
    identitiesOnly: false,
    identityAgent: '${ONEPASSWORD_SSH_AUTH_SOCK}',
    forwardAgent: false,
    proxyJump: [],
    proxyCommand: 'cloudflared access ssh --hostname %h',
    forwards: [],
    passwordOnly: false,
  },
};

describe('SSH host editor draft', () => {
  it('loads and saves a self-contained Muxus SSH profile', () => {
    const saved: SavedHostProfile = {
      id: 'muxus-router',
      kind: 'ssh',
      name: 'Core router',
      profile: {
        kind: 'ssh',
        profileId: 'muxus-router',
        target: 'router.example.test',
        useConfig: false,
        user: 'admin',
        port: 2222,
        identityFiles: ['~/.ssh/router'],
        identitiesOnly: true,
        proxyJump: ['bastion'],
      },
      metadata: {
        profileId: 'muxus-router',
        group: 'Production',
        terminalScheme: 'nord',
        terminalFontColor: '#f8f8f2',
        terminalBackgroundColor: '#282a36',
        connectCount: 0,
      },
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const draft = draftFromSavedSshProfile(saved, false);
    expect(draft).toMatchObject({
      storage: 'muxus',
      aliasText: 'Core router',
      hostname: 'router.example.test',
      user: 'admin',
      port: '2222',
      group: 'Production',
      terminalScheme: 'nord',
      terminalFontColor: '#f8f8f2',
      terminalBackgroundColor: '#282a36',
      authMode: 'key',
      routeMode: 'jump',
    });
    expect(draftProblem(draft)).toBeNull();
    expect(draftToSavedSshInput(draft, saved.id)).toMatchObject({
      id: 'muxus-router',
      name: 'Core router',
      profile: {
        kind: 'ssh',
        target: 'router.example.test',
        useConfig: false,
        user: 'admin',
        port: 2222,
        identityFiles: ['~/.ssh/router'],
        identitiesOnly: true,
        proxyJump: ['bastion'],
      },
    });
  });

  it('loads and saves the algorithm lists of a self-contained Muxus host', () => {
    const saved: SavedHostProfile = {
      id: 'route-server',
      kind: 'ssh',
      name: 'Route server',
      profile: {
        kind: 'ssh',
        profileId: 'route-server',
        target: 'route-server.example.test',
        useConfig: false,
        kexAlgorithms: '+diffie-hellman-group14-sha1',
        macs: 'hmac-sha1',
      },
      metadata: { profileId: 'route-server', connectCount: 0 },
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    const draft = draftFromSavedSshProfile(saved, false);
    expect(draft.extras).toEqual([
      { keyword: 'KexAlgorithms', value: '+diffie-hellman-group14-sha1' },
      { keyword: 'MACs', value: 'hmac-sha1' },
    ]);
    expect(draftProblem(draft)).toBeNull();
    const profile = draftToSavedSshInput(draft, saved.id).profile;
    if (profile.kind !== 'ssh') throw new Error('Expected an SSH profile');
    expect(profile).toMatchObject({ kexAlgorithms: '+diffie-hellman-group14-sha1', macs: 'hmac-sha1' });
    expect(profile.hostKeyAlgorithms).toBeUndefined();
    expect(profile.ciphers).toBeUndefined();

    // Muxus app data has a place for the algorithm lists only.
    expect(draftProblem({ ...draft, extras: [...draft.extras, { keyword: 'Compression', value: 'yes' }] })).toBe(
      'Additional ssh_config options require OpenSSH config storage.',
    );
    for (const value of ['aes128-ctr, aes256-ctr', '+', 'aes128-ctr,,aes256-ctr', '!aes128-ctr', 'aes128-ctr;aes256-ctr']) {
      expect(draftProblem({ ...draft, extras: [{ keyword: 'Ciphers', value }] })).toBe(
        'Ciphers: use comma-separated algorithm names, optionally starting with +, ^ or -, without spaces.',
      );
    }
  });

  it('keeps the algorithm lines of a new host whichever storage it is saved in', () => {
    const draft = {
      ...blankDraft(),
      aliasText: 'route-server',
      hostname: 'route-server.example.test',
      extras: [{ keyword: 'KexAlgorithms', value: '+diffie-hellman-group14-sha1' }],
    };

    expect(draftToRequest(draft).options.extras).toEqual(draft.extras);
    expect(draftProblem({ ...draft, storage: 'muxus' })).toBeNull();
    expect(draftToSavedSshInput({ ...draft, storage: 'muxus' }).profile).toMatchObject({
      kexAlgorithms: '+diffie-hellman-group14-sha1',
    });
  });

  it('keeps saved Muxus jump hosts out of ssh_config storage', () => {
    const draft = {
      ...blankDraft(),
      aliasText: 'router',
      hostname: 'router.example.test',
      routeMode: 'jump' as const,
      proxyJump: [savedHostHop('muxus-bastion')],
    };

    expect(draftProblem({ ...draft, storage: 'muxus' })).toBeNull();
    expect(draftProblem({ ...draft, storage: 'openssh' })).toMatch(
      /Muxus app data storage/,
    );
  });

  it('loads and saves modeled connection options as first-class fields', () => {
    const draft = draftFromEntry(entry, false);
    expect(draft.authMode).toBe('key');
    expect(draft.certificateFiles).toEqual(['~/.ssh/cloud-cert.pub']);
    expect(draft.identityAgentMode).toBe('custom');
    expect(draft.identityAgent).toBe('${ONEPASSWORD_SSH_AUTH_SOCK}');
    expect(draft.routeMode).toBe('command');
    expect(draft.proxyCommand).toBe('cloudflared access ssh --hostname %h');
    expect(draft.remoteCommandMode).toBe('command');
    expect(draft.remoteCommand).toBe('tmux new -A -s main');
    expect(draft.requestTty).toBe('yes');
    expect(draft.strictHostKeyChecking).toBe('accept-new');

    expect(draftToRequest(draft, 'cloud').options).toMatchObject({
      identityFiles: ['~/.ssh/cloud'],
      certificateFiles: ['~/.ssh/cloud-cert.pub'],
      identitiesOnly: undefined,
      identityAgent: '${ONEPASSWORD_SSH_AUTH_SOCK}',
      proxyCommand: 'cloudflared access ssh --hostname %h',
      remoteCommand: 'tmux new -A -s main',
      requestTty: 'yes',
      strictHostKeyChecking: 'accept-new',
    });
  });

  it('starts new hosts with direct routing and no certificates', () => {
    const draft = blankDraft();
    expect(draft.routeMode).toBe('direct');
    expect(draft.certificateFiles).toEqual([]);
    expect(draft.identityAgentMode).toBe('default');
    expect(draft.remoteCommandMode).toBe('inherit');
    expect(draft.requestTty).toBe('inherit');
    expect(draft.strictHostKeyChecking).toBe('inherit');
    expect(draft.identitiesOnly).toBe(true);
    expect(draft.disableSftp).toBe(false);
    expect(draft.consoleCompatibility).toBe(false);
    expect(draft.terminalScheme).toBeUndefined();
    expect(draft.terminalFontColor).toBeUndefined();
    expect(draft.terminalBackgroundColor).toBeUndefined();
    expect(draftToRequest(draft).options.proxyCommand).toBeUndefined();
  });

  it('loads the Muxus-only SFTP compatibility setting', () => {
    const draft = draftFromEntry(
      {
        ...entry,
        metadata: {
          profileId: 'profile-cloud',
          connectCount: 0,
          disableSftp: true,
          consoleCompatibility: true,
          terminalScheme: 'solarized-dark',
          terminalFontColor: '#eeeeee',
          terminalBackgroundColor: '#101820',
        },
      },
      false,
    );

    expect(draft.disableSftp).toBe(true);
    expect(draft.consoleCompatibility).toBe(true);
    expect(draft.terminalScheme).toBe('solarized-dark');
    expect(draft.terminalFontColor).toBe('#eeeeee');
    expect(draft.terminalBackgroundColor).toBe('#101820');
    expect(draftToRequest(draft).options).not.toHaveProperty('disableSftp');
    expect(draftToRequest(draft).options).not.toHaveProperty('consoleCompatibility');
  });

  it('makes the specific-key promise independent of the SSH agent', () => {
    const created = {
      ...blankDraft(),
      ...authChoice({ authMode: 'key' }),
      ...authChoice({ identityFiles: ['~/.ssh/id_ed25519'] }),
    };
    expect(draftToRequest(created).options).toMatchObject({
      identityFiles: ['~/.ssh/id_ed25519'],
      identitiesOnly: true,
    });
    const savedProfile = draftToSavedSshInput({ ...created, storage: 'muxus' }).profile;
    if (savedProfile.kind !== 'ssh') throw new Error('Expected an SSH profile');
    expect(savedProfile.identitiesOnly).toBe(true);

    // Hosts saved by v0.3.0 list IdentityFile alone. Choosing their keys
    // again makes the promise, so the save repairs them.
    const loaded = draftFromEntry(entry, false);
    for (const choice of [
      authChoice({ identityFiles: [...loaded.identityFiles, '~/.ssh/backup'] }),
      authChoice({ certificateFiles: [] }),
    ]) {
      expect(draftToRequest({ ...loaded, ...choice }, 'cloud').options.identitiesOnly).toBe(true);
    }

    const agentOnly = draftFromEntry(
      { ...entry, options: { hostname: 'cloud.example.test', identitiesOnly: false } },
      false,
    );
    expect(agentOnly.authMode).toBe('default');
    const switched = {
      ...agentOnly,
      ...authChoice({ authMode: 'key' }),
      ...authChoice({ identityFiles: ['~/.ssh/cloud'] }),
    };
    expect(draftToRequest(switched, 'cloud').options.identitiesOnly).toBe(true);
  });

  it('keeps IdentitiesOnly as the config has it when other fields change', () => {
    // A hand-written IdentityFile without IdentitiesOnly still offers agent
    // keys; saving an unrelated field must not take them away.
    const draft = { ...draftFromEntry(entry, false), terminalScheme: 'nord' };
    expect(draft.authMode).toBe('key');
    expect(draftToRequest(draft, 'cloud').options.identitiesOnly).toBeUndefined();
    expect(draftToRequest(draftFromEntry(entry, true)).options.identitiesOnly).toBeUndefined();

    const explicitNo = draftFromEntry(
      { ...entry, options: { ...entry.options, identitiesOnly: false } },
      false,
    );
    expect(
      draftToRequest({ ...explicitNo, user: 'ops' }, 'cloud').options.identitiesOnly,
    ).toBe(false);
  });

  it('keeps IdentitiesOnly as a saved Muxus host has it when other fields change', () => {
    const saved = (identitiesOnly?: boolean): SavedHostProfile => ({
      id: 'imported-router',
      kind: 'ssh',
      name: 'Imported router',
      profile: {
        kind: 'ssh',
        profileId: 'imported-router',
        target: 'router.example.test',
        useConfig: false,
        identityFiles: ['~/.ssh/router'],
        identitiesOnly,
      },
      metadata: { profileId: 'imported-router', connectCount: 0 },
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    });
    for (const identitiesOnly of [undefined, false]) {
      const draft = {
        ...draftFromSavedSshProfile(saved(identitiesOnly), false),
        terminalBackgroundColor: '#101820',
      };
      const profile = draftToSavedSshInput(draft, 'imported-router').profile;
      if (profile.kind !== 'ssh') throw new Error('Expected an SSH profile');
      expect(profile.identityFiles).toEqual(['~/.ssh/router']);
      expect(profile.identitiesOnly).toBe(identitiesOnly);
    }
  });

  it('promises exactly these keys only where the draft sets IdentitiesOnly yes', () => {
    // IdentityFile alone, as listed or as kept with IdentitiesOnly no.
    const loaded = draftFromEntry(entry, false);
    const explicitNo = draftFromEntry(
      { ...entry, options: { ...entry.options, identitiesOnly: false } },
      false,
    );
    for (const draft of [loaded, explicitNo, { ...loaded, storage: 'muxus' as const }]) {
      expect(keyModeHelp(draft)).not.toMatch(/exactly/i);
      // Host *, folder credentials or the agent source may still turn agent keys off.
      expect(keyFilesCaption(draft)).toBe(
        'IdentitiesOnly yes is not set here, so keys in the SSH agent are offered too unless another setting turns that off. Changing the key or certificate files sets it.',
      );
    }
    expect(keyModeHelp(loaded)).toBe('Writes IdentityFile');

    // Choosing keys, or the mode from another one, makes the promise.
    const chosen = { ...loaded, ...authChoice({ identityFiles: ['~/.ssh/cloud'] }) };
    expect(keyModeHelp(chosen)).toBe('Writes IdentityFile — exactly these keys are offered');
    expect(keyFilesCaption(chosen)).toMatch(/^Only these key files are offered/);
    const agentOnly = draftFromEntry(
      { ...entry, options: { hostname: 'cloud.example.test', identitiesOnly: false } },
      false,
    );
    expect(keyModeHelp(agentOnly)).toBe('Writes IdentityFile — exactly these keys are offered');
    expect(keyModeHelp({ ...blankDraft(), storage: 'muxus' })).toBe(
      'Exactly these keys are offered for this Muxus connection',
    );
  });

  it('round-trips explicit agent and login-shell choices', () => {
    const draft = blankDraft();
    draft.identityAgentMode = 'environment';
    draft.remoteCommandMode = 'shell';
    draft.requestTty = 'auto';
    expect(draftToRequest(draft).options).toMatchObject({
      identityAgent: 'SSH_AUTH_SOCK',
      remoteCommand: 'none',
      requestTty: 'auto',
    });
    const savedProfile = draftToSavedSshInput(draft).profile;
    expect(savedProfile.kind).toBe('ssh');
    if (savedProfile.kind !== 'ssh') throw new Error('Expected an SSH profile');
    expect(savedProfile.remoteCommand).toBeUndefined();
  });

  it('writes ForwardX11 only when the host overrides the default', () => {
    const draft = blankDraft();
    expect(draft.forwardX11).toBe('inherit');
    expect(draftToRequest(draft).options.forwardX11).toBeUndefined();

    draft.forwardX11 = 'no';
    expect(draftToRequest(draft).options.forwardX11).toBe(false);
    draft.forwardX11 = 'yes';
    const savedProfile = draftToSavedSshInput(draft).profile;
    if (savedProfile.kind !== 'ssh') throw new Error('Expected an SSH profile');
    expect(savedProfile.forwardX11).toBe(true);

    expect(draftFromEntry({ ...entry, options: { ...entry.options, forwardX11: false } }, false).forwardX11).toBe('no');
    expect(draftFromEntry(entry, false).forwardX11).toBe('inherit');
  });

  it('selects the current per-host agent for live key detection', () => {
    const draft = blankDraft();
    expect(identityAgentForDetection(draft, '${INHERITED_AGENT}')).toBe('${INHERITED_AGENT}');

    draft.identityAgentMode = 'environment';
    expect(identityAgentForDetection(draft, '${INHERITED_AGENT}')).toBe('SSH_AUTH_SOCK');

    draft.identityAgentMode = 'custom';
    draft.identityAgent = '  ~/.1password/agent.sock  ';
    expect(identityAgentForDetection(draft, '${INHERITED_AGENT}')).toBe('~/.1password/agent.sock');

    draft.identityAgent = ' ';
    expect(identityAgentForDetection(draft, '${INHERITED_AGENT}')).toBe('none');

    draft.identityAgentMode = 'none';
    expect(identityAgentForDetection(draft, '${INHERITED_AGENT}')).toBe('none');
  });

  it('splits a prefilled quick-connect target, and leaves a bare name as the alias', () => {
    expect(blankDraft('ops@edge01.lab.test:2222')).toMatchObject({
      aliasText: 'edge01.lab.test',
      hostname: 'edge01.lab.test',
      user: 'ops',
      port: '2222',
    });
    expect(blankDraft('myairframe4')).toMatchObject({
      aliasText: 'myairframe4',
      hostname: '',
      user: '',
      port: '',
    });
  });

  it('starts a new host in the requested storage', () => {
    expect(blankDraft().storage).toBe('openssh');
    expect(blankDraft('', '', 'muxus').storage).toBe('muxus');
  });

  it('uses a bare prefilled name as the hostname of a Muxus profile', () => {
    const draft = blankDraft('myairframe4', '', 'muxus');
    expect(draft).toMatchObject({ aliasText: 'myairframe4', hostname: 'myairframe4' });
    expect(draftProblem(draft)).toBeNull();
    expect(blankDraft('ops@edge01.lab.test:2222', '', 'muxus')).toMatchObject({
      aliasText: 'edge01.lab.test',
      hostname: 'edge01.lab.test',
      user: 'ops',
      port: '2222',
    });
  });

  it('prefills the selected folder for a new host', () => {
    expect(blankDraft('', 'Production/Edge')).toMatchObject({
      group: 'Production/Edge',
    });
  });

  it('loads the login sequence from either host source and keeps it out of ssh_config', () => {
    const loginSequence = {
      steps: [
        { id: 'w', kind: 'wait' as const, pattern: '[>#]\\s*$', regex: true, timeoutSeconds: 15 },
        { id: 's', kind: 'send' as const, text: 'terminal length 0', enter: true },
      ],
    };
    expect(blankDraft().loginSequence).toEqual({ mode: 'inherit', steps: [] });
    const fromConfig = draftFromEntry(
      { ...entry, metadata: { profileId: 'p', connectCount: 0, loginSequence } },
      true,
    );
    expect(fromConfig.loginSequence).toEqual({ mode: 'custom', steps: loginSequence.steps });
    expect(draftProblem(fromConfig)).toBeNull();
    expect(JSON.stringify(draftToRequest(fromConfig))).not.toContain('terminal length');

    const fromProfile = draftFromSavedSshProfile(
      {
        id: 'r',
        kind: 'ssh',
        name: 'Router',
        profile: { kind: 'ssh', profileId: 'r', target: 'router.test', useConfig: false },
        metadata: { profileId: 'r', connectCount: 0, loginSequence: { steps: [] } },
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      false,
    );
    expect(fromProfile.loginSequence.mode).toBe('none');
    expect(JSON.stringify(draftToSavedSshInput(fromProfile))).not.toContain('loginSequence');
    expect(
      draftProblem({ ...fromConfig, loginSequence: { mode: 'custom', steps: [{ id: 'x', kind: 'secret', secretId: '', enter: true }] } }),
    ).toBe('Login sequence step 1: Choose a secret from the password vault.');
  });

  it('loads prompt waiting from either host source and keeps it out of ssh_config', () => {
    const pastePromptWait = { promptPattern: 'core-sw\\d#\\s*$', timeoutMs: 15_000 };
    expect(blankDraft().pastePromptWait.enabled).toBe(false);
    const fromConfig = draftFromEntry(
      { ...entry, metadata: { profileId: 'p', connectCount: 0, pastePromptWait } },
      false,
    );
    expect(fromConfig.pastePromptWait).toEqual({
      enabled: true,
      promptPattern: 'core-sw\\d#\\s*$',
      timeoutMs: '15000',
      errorPattern: '',
    });
    expect(draftProblem(fromConfig)).toBeNull();
    expect(JSON.stringify(draftToRequest(fromConfig))).not.toContain('core-sw');

    const fromProfile = draftFromSavedSshProfile(
      {
        id: 'r',
        kind: 'ssh',
        name: 'Router',
        profile: { kind: 'ssh', profileId: 'r', target: 'router.test', useConfig: false },
        metadata: { profileId: 'r', connectCount: 0, pastePromptWait: {} },
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      false,
    );
    expect(fromProfile.pastePromptWait.enabled).toBe(true);
    expect(JSON.stringify(draftToSavedSshInput(fromProfile))).not.toContain('pastePromptWait');
    expect(
      draftProblem({ ...fromConfig, pastePromptWait: { ...fromConfig.pastePromptWait, timeoutMs: '99' } }),
    ).toBe('Prompt timeout: Between 100 and 60000 ms.');
  });

  it('loads anti-idle from either host source and keeps it out of ssh_config', () => {
    const antiIdle = { intervalSeconds: 240, text: 'show clock', enter: true };
    expect(blankDraft().antiIdle.enabled).toBe(false);
    const fromConfig = draftFromEntry(
      { ...entry, metadata: { profileId: 'p', connectCount: 0, antiIdle } },
      false,
    );
    expect(fromConfig.antiIdle).toEqual({
      enabled: true,
      intervalSeconds: '240',
      text: 'show clock',
      enter: true,
    });
    expect(draftProblem(fromConfig)).toBeNull();
    expect(JSON.stringify(draftToRequest(fromConfig))).not.toContain('show clock');

    const fromProfile = draftFromSavedSshProfile(
      {
        id: 'r',
        kind: 'ssh',
        name: 'Router',
        profile: { kind: 'ssh', profileId: 'r', target: 'router.test', useConfig: false },
        metadata: { profileId: 'r', connectCount: 0, antiIdle },
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      false,
    );
    expect(fromProfile.antiIdle.enabled).toBe(true);
    expect(JSON.stringify(draftToSavedSshInput(fromProfile))).not.toContain('show clock');
    expect(draftProblem({ ...fromConfig, antiIdle: { ...fromConfig.antiIdle, text: '', enter: false } })).toBe(
      'Anti-idle: enter text to type, or press Enter.',
    );
  });

  it('loads keys and echo from either host source and keeps them out of ssh_config', () => {
    const modes = { backspaceKey: 'ctrl-h', enterKey: 'lf', implicitCr: true, localEcho: true } as const;
    expect(blankDraft().inputModes).toEqual({
      backspaceKey: 'del',
      enterKey: 'cr',
      implicitCr: false,
      localEcho: false,
    });
    const fromConfig = draftFromEntry(
      { ...entry, metadata: { profileId: 'p', connectCount: 0, ...modes } },
      false,
    );
    expect(fromConfig.inputModes).toEqual(modes);
    expect(JSON.stringify(draftToRequest(fromConfig))).not.toMatch(/ctrl-h|localEcho/);

    const fromProfile = draftFromSavedSshProfile(
      {
        id: 'r',
        kind: 'ssh',
        name: 'Router',
        profile: { kind: 'ssh', profileId: 'r', target: 'router.test', useConfig: false },
        metadata: { profileId: 'r', connectCount: 0, enterKey: 'crlf' },
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      false,
    );
    expect(fromProfile.inputModes).toMatchObject({ backspaceKey: 'del', enterKey: 'crlf' });
    expect(JSON.stringify(draftToSavedSshInput(fromProfile))).not.toContain('crlf');
  });
});

describe('ProxyJump none', () => {
  const options = { hostname: 'app.example.test', proxyJump: [] };

  it('stays in the block of a host that is opened and saved', () => {
    const draft = draftFromEntry({ ...entry, options }, false);
    expect(draft.routeMode).toBe('direct');
    expect(draftToRequest(draft).options.proxyJump).toEqual([]);
    expect(draftToRequest({ ...draft, routeMode: 'jump', proxyJump: ['bastion'] }).options.proxyJump).toEqual(['bastion']);
    expect(draftToRequest({ ...draft, routeMode: 'command', proxyCommand: 'nc %h %p' }).options).toMatchObject({
      proxyCommand: 'nc %h %p',
      proxyJump: undefined,
    });
  });

  it('is not written for a host without it', () => {
    const draft = draftFromEntry({ ...entry, options: { hostname: 'app.example.test' } }, false);
    expect(draftToRequest(draft).options.proxyJump).toBeUndefined();
    expect(draftToRequest(blankDraft('app')).options.proxyJump).toBeUndefined();
  });
});

describe('text typed but not added', () => {
  const direct = blankDraft('app');
  const jump = { ...direct, routeMode: 'jump' as const, proxyJump: ['bastion'] };

  it('holds saving back for a jump host, a fallback route and a port forward', () => {
    expect(draftProblem(jump)).toBeNull();
    expect(draftProblem({ ...jump, pendingJump: 'jump@10.0.0.1' })).toBe('Add or clear the jump host you typed.');
    expect(draftProblem({ ...jump, pendingFallback: 'jump@10.0.0.9' })).toBe(
      'Add or clear the fallback route you typed.',
    );
    expect(draftProblem({ ...direct, pendingForward: { ...direct.pendingForward, bindPort: '9999' } })).toBe(
      'Add or clear the port forward you typed.',
    );
  });

  it('holds saving back for a key file and a certificate', () => {
    const key = { ...direct, authMode: 'key' as const, identityFiles: ['~/.ssh/id_app'] };
    expect(draftProblem(key)).toBeNull();
    expect(draftProblem({ ...key, pendingKey: '~/.ssh/id_new' })).toBe('Add or clear the key file you typed.');
    expect(draftProblem({ ...key, identityFiles: [], pendingKey: '~/.ssh/id_new' })).toBe(
      'Add or clear the key file you typed.',
    );
    expect(draftProblem({ ...key, pendingCertificate: '~/.ssh/id_new-cert.pub' })).toBe(
      'Add or clear the certificate you typed.',
    );
    expect(draftProblem({ ...direct, pendingKey: '~/.ssh/id_new' })).toBeNull();
  });

  it('reads several jump hosts between commas', () => {
    expect(typedHops(' web-01, ops@edge:2222 ,')).toEqual(['web-01', 'ops@edge:2222']);
    expect(typedHops(' , ')).toEqual([]);
  });

  it('asks for a jump host when the list is empty', () => {
    expect(draftProblem({ ...jump, proxyJump: [] })).toBe('Add a jump host, or choose Direct connection.');
  });

  it('ignores text in a field that is not showing', () => {
    expect(draftProblem({ ...direct, pendingJump: 'jump@10.0.0.1', pendingFallback: 'b' })).toBeNull();
    expect(draftProblem({ ...jump, pendingFallback: 'b', systemOpenSsh: true })).toBeNull();
  });

  it('holds back every host of a range', () => {
    const range = expandDraftRange({ ...jump, aliasText: 'app[1-2]', pendingJump: 'edge' }, undefined);
    expect(range?.drafts.map(draftProblem)).toEqual(Array(2).fill('Add or clear the jump host you typed.'));
  });
});

describe('signing in as one choice', () => {
  const passwordRef = { sourceId: 'kp', entryId: 'e1', title: 'web admin' };
  const pick = (draft: HostDraft, way: Parameters<typeof signInChoice>[0]): HostDraft => ({
    ...draft,
    ...signInChoice(way),
  });

  it('reads every combination a host can hold', () => {
    const draft = blankDraft('web-01');
    expect(signInWay(draft)).toBe('default');
    expect(signInWay({ ...draft, authMode: 'key' })).toBe('key');
    expect(signInWay({ ...draft, authMode: 'password' })).toBe('password');
    expect(signInWay({ ...draft, authMode: 'password', passwordRef })).toBe('entry');
    expect(signInWay({ ...draft, authMode: 'password', pendingEntry: true })).toBe('entry');
    // Keys first and an entry as well: the entry only answers when no key is accepted.
    const both = { ...draft, passwordRef };
    expect(signInWay(both)).toBe('default');
    expect(signInHelp('default', both)).toContain('“web admin”');
    expect(signInHelp('default', { ...both, systemOpenSsh: true })).not.toContain('web admin');
  });

  it('writes what the Authentication page writes for the same choice', () => {
    const draft = blankDraft('web-01');
    expect(draftToRequest(pick(draft, 'password')).options.passwordOnly).toBe(true);
    expect(draftToRequest(pick(draft, 'entry')).options.passwordOnly).toBe(true);
    expect(draftToRequest(pick({ ...draft, identityFiles: ['~/.ssh/web'] }, 'key')).options).toMatchObject({
      identityFiles: ['~/.ssh/web'],
      identitiesOnly: true,
    });
    expect(draftToRequest(pick(pick(draft, 'password'), 'default'))).toEqual(draftToRequest(draft));
  });

  it('lets go of the entry only for a password asked for when connecting', () => {
    const linked: HostDraft = { ...blankDraft('web-01'), authMode: 'password', passwordRef };
    expect(pick(linked, 'password').passwordRef).toBeUndefined();
    expect(pick(linked, 'default').passwordRef).toEqual(passwordRef);
    expect(pick(linked, 'key').passwordRef).toEqual(passwordRef);
  });

  it('stays on the entry until there is one, and does not save without it', () => {
    const chosen = pick({ ...blankDraft('web-01'), hostname: 'web-01.test' }, 'entry');
    expect(signInWay(chosen)).toBe('entry');
    expect(draftProblem(chosen)).toContain('password manager entry');
    expect(draftProblem({ ...chosen, passwordRef, pendingEntry: false })).toBeNull();
    expect(draftProblem(pick(chosen, 'password'))).toBeNull();
    expect(signInWay({ ...chosen, ...authChoice({ authMode: 'password' }) })).toBe('password');
  });

  it('promises exactly the chosen keys only where that is what happens, and names them beside a certificate', () => {
    const one = { ...blankDraft('web-01'), authMode: 'key' as const, identityFiles: ['~/.ssh/web'] };
    expect(signInHelp('key', { ...one, identityFiles: [] })).toBe('Choose the key below');
    expect(signInHelp('key', one)).toBe('Offers exactly this key');
    expect(signInHelp('key', { ...one, identityFiles: ['~/.ssh/web', '~/.ssh/ops'] })).toBe('Offers exactly these keys');
    expect(signInHelp('key', { ...one, identitiesOnly: undefined })).toContain('SSH agent');
    const help = signInHelp('key', {
      ...one,
      identityFiles: ['~/.ssh/web', 'C:\\keys\\ops'],
      certificateFiles: ['~/.ssh/web-cert.pub'],
    });
    expect(help).toContain('web, ops and certificate web-cert.pub');
    expect(help).toContain('Authentication');
  });
});

describe('a host that is opened and saved without a change', () => {
  const ways: Array<[string, SshHostEntry['options']]> = [
    ['agent and default keys', {}],
    ['one key without IdentitiesOnly', { identityFiles: ['~/.ssh/web'], certificateFiles: [] }],
    ['one key with it', { identityFiles: ['~/.ssh/web'], certificateFiles: [], identitiesOnly: true }],
    ['several keys and a certificate', { identityFiles: ['~/.ssh/a', '~/.ssh/b'], certificateFiles: ['~/.ssh/a-cert.pub'], identitiesOnly: false }],
    ['password only', { passwordOnly: true }],
  ];

  it.each(ways)('keeps %s', (_name, options) => {
    for (const passwordRef of [undefined, { sourceId: 'kp', entryId: 'e1', title: 'web admin' }]) {
      const draft = draftFromEntry(
        { ...entry, options, metadata: { profileId: 'p', connectCount: 0, passwordRef } },
        false,
      );
      expect(JSON.parse(JSON.stringify(draftToRequest(draft).options))).toEqual(options);
      expect(draft.passwordRef).toEqual(passwordRef);
    }
  });
});

describe('changes that closing the editor would lose', () => {
  const opened = draftFromEntry(entry, false);

  it('finds none in a host that was only opened, or changed and changed back', () => {
    expect(hostDraftChanged(opened, opened)).toBe(false);
    expect(hostDraftChanged({ ...opened, user: 'ops' }, opened)).toBe(true);
    expect(hostDraftChanged({ ...opened, user: opened.user, extras: [] }, opened)).toBe(false);
  });

  it('ignores the trace that trying another sign-in leaves', () => {
    const plain: HostDraft = { ...opened, authMode: 'default', identitiesOnly: undefined };
    const back = { ...plain, ...signInChoice('password'), ...signInChoice('default') };
    expect(hostDraftChanged(back, plain)).toBe(false);
    // For key files it decides whether the agent is offered too, so there it counts.
    expect(hostDraftChanged({ ...opened, identitiesOnly: true }, opened)).toBe(true);
  });

  it('takes the main config file for the file a new host goes to by default', () => {
    const fresh = blankDraft();
    const root = '/home/test/.ssh/config';
    expect(hostDraftChanged({ ...fresh, file: root }, fresh, root)).toBe(false);
    expect(hostDraftChanged({ ...fresh, file: `${root}.d/work` }, fresh, root)).toBe(true);
  });

  it('counts text that is typed but not added yet', () => {
    const fresh = blankDraft();
    for (const typed of ['pendingKey', 'pendingCertificate', 'pendingJump', 'pendingFallback'] as const) {
      expect(hostDraftChanged({ ...fresh, [typed]: 'x' }, fresh)).toBe(true);
    }
    const forward = fresh.pendingForward;
    expect(hostDraftChanged({ ...fresh, pendingForward: { ...forward, bindPort: '8080' } }, fresh)).toBe(true);
    expect(hostDraftChanged({ ...fresh, pendingForward: { ...forward, type: 'remote' } }, fresh)).toBe(false);
  });

  it('does not count steps that were switched off again', () => {
    const fresh = blankDraft();
    const steps = [{ id: 's', kind: 'send' as const, text: 'enable', enter: true }];
    expect(draftChanged({ ...fresh, loginSequence: { mode: 'custom', steps } }, fresh)).toBe(true);
    expect(draftChanged({ ...fresh, loginSequence: { mode: 'inherit', steps } }, fresh)).toBe(false);
  });
});
