import { describe, expect, it } from 'vitest';
import { isTerminalProfile, isWebProfile, type SessionProfile } from '@muxus/shared';
import { hostDetailLines } from '../../../client/src/components/sidebar/host-details.js';
import type { ManagedHost } from '../../../client/src/managed-hosts.js';
import { connectionProtocol, disconnectsOnClose } from '../../../client/src/pane-actions.js';
import { webPageReservedChords } from '../../../client/src/shortcuts.js';
import { targetKey } from '../../../client/src/state/tab-groups.js';
import type { TerminalTab } from '../../../client/src/state/tabs.js';

const page: SessionProfile = { kind: 'web', url: 'https://ilo.lab/', profileId: 'w1' };

describe('a web page as a tab', () => {
  it('is a session of its own kind, not a terminal', () => {
    expect(isWebProfile(page)).toBe(true);
    expect(isTerminalProfile(page)).toBe(false);
    expect(connectionProtocol(page)).toBe('Web');
    // Its tabs group by the saved host, or by the address when it has none.
    expect(targetKey(page)).toBe('profile:w1');
    expect(targetKey({ kind: 'web', url: 'https://ilo.lab/' })).toBe('web:https://ilo.lab/');
  });

  it('closes like a browser tab, without asking about a connection', () => {
    const tab = { status: 'connected', profile: page } as TerminalTab;
    expect(disconnectsOnClose(tab)).toBe(false);
    const desktop = { status: 'connected', profile: { kind: 'rdp', host: 'win', port: 3389 } } as TerminalTab;
    expect(disconnectsOnClose(desktop)).toBe(true);
  });

  it('shows its gateways and the direct-first choice in the host details', () => {
    const host = (profile: object) =>
      ({ kind: 'profile', entry: { id: 'w1', kind: 'web', name: 'iLO', profile, metadata: {} } }) as unknown as ManagedHost;
    expect(hostDetailLines(host({ kind: 'web', url: 'https://ilo.lab/' }))).toEqual([]);
    expect(
      hostDetailLines(
        host({
          kind: 'web',
          url: 'https://ilo.lab/',
          sshGateway: { target: 'bastion-a' },
          sshGatewayFallbacks: [{ target: 'bastion-b' }],
          directFirst: true,
        }),
      ),
    ).toEqual(['via SOCKS5 on bastion-a (then bastion-b)', 'Direct connection tried first']);
    expect(hostDetailLines(host({ kind: 'web', url: 'https://ilo.lab/', openInBrowser: true }))).toEqual([
      'Opens in the browser',
    ]);
  });
});

describe('the keys a page leaves to the app', () => {
  const reserved = new Set(webPageReservedChords({}));

  it('are those of tabs, panes and the application', () => {
    // New tab, close tab, next and previous tab, zoom the pane, settings.
    for (const chord of ['CS:KeyT', 'CS:KeyW', 'C:PageDown', 'C:PageUp', 'CS:KeyO', 'C:Comma']) {
      expect(reserved, chord).toContain(chord);
    }
  });

  it('never include what a page needs for its text', () => {
    // The quick launcher and the sidebar are on Ctrl+K and Ctrl+B, which pages use themselves.
    expect(reserved).not.toContain('C:KeyK');
    expect(reserved).not.toContain('C:KeyB');
    // Splitting is on Ctrl+Shift+arrow, which selects words in every text field.
    expect(reserved).not.toContain('CS:ArrowRight');
    for (const chord of reserved) {
      expect(chord, chord).not.toMatch(/^C:Key[A-Z]$/);
      expect(chord, chord).not.toMatch(/^[CSM]*:(Arrow|Home|End|Backspace|Delete)/);
    }
  });

  it('follow the bindings the person chose', () => {
    const custom = new Set(webPageReservedChords({ 'app.quick-launcher': ['Ctrl+Shift+KeyP'], 'tab.new': [] }));
    expect(custom).toContain('CS:KeyP');
    expect(custom).not.toContain('CS:KeyT');
  });
});
