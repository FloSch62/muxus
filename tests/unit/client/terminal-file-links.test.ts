import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachTerminalFileLinks,
  resolveTerminalFilePath,
  terminalFileLinkCandidates,
  terminalFileTarget,
} from '../../../client/src/terminal/file-links.js';
import { attachTerminalLinks } from '../../../client/src/terminal/links.js';
import {
  altClickMovesCursorForFileLinkActivation,
  terminalFileLinkActivationForPlatform,
  terminalFileLinkActivationOptions,
  terminalLinkHint,
} from '../../../client/src/terminal/file-link-activation.js';
import { openTerminalWebLink } from '../../../client/src/terminal/web-links.js';

afterEach(() => vi.unstubAllGlobals());

interface ProvidedLink {
  range: { start: { x: number; y: number }; end: { x: number; y: number } };
  decorations?: { pointerCursor?: boolean; underline?: boolean };
  activate: (event: MouseEvent, text: string) => void;
  hover?: (event: MouseEvent, text: string) => void;
  leave?: (event: MouseEvent, text: string) => void;
}

interface StubLinkProvider {
  provideLinks: (
    line: number,
    callback: (links: ProvidedLink[] | undefined) => void,
  ) => void;
}

function terminalWithLine(text: string, spareCells = 1, mouseTracking = false): {
  terminal: Parameters<typeof attachTerminalFileLinks>[0];
  provider: () => StubLinkProvider;
  clearSelection: ReturnType<typeof vi.fn>;
} {
  const cell = {
    chars: '',
    getChars() {
      return this.chars;
    },
    getWidth() {
      return 1;
    },
    isUnderline: () => true,
  };
  const line = {
    isWrapped: false,
    length: text.length + spareCells,
    translateToString: () => text,
    getCell: (index: number) => {
      cell.chars = text[index] ?? '';
      return cell;
    },
  };
  let registered: StubLinkProvider | undefined;
  const clearSelection = vi.fn();
  const terminal = {
    modes: { mouseTrackingMode: mouseTracking ? 'any' : 'none' },
    options: {},
    loadAddon: vi.fn(),
    buffer: {
      active: {
        getLine: (index: number) => index === 0 ? line : undefined,
        getNullCell: () => cell,
      },
    },
    registerLinkProvider: (provider: StubLinkProvider) => {
      registered = provider;
      return { dispose: () => undefined };
    },
    clearSelection,
  } as unknown as Parameters<typeof attachTerminalFileLinks>[0];
  return {
    terminal,
    clearSelection,
    provider: () => {
      if (!registered) throw new Error('link provider was not registered');
      return registered;
    },
  };
}

function mouseEvent(
  modifiers: Partial<Pick<MouseEvent, 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>> = {},
  button = 0,
): {
  event: MouseEvent;
  preventDefault: ReturnType<typeof vi.fn>;
  stopPropagation: ReturnType<typeof vi.fn>;
} {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  return {
    event: {
      button,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      preventDefault,
      stopPropagation,
      ...modifiers,
    } as unknown as MouseEvent,
    preventDefault,
    stopPropagation,
  };
}

describe('terminal file links', () => {
  it('only offers Cmd activation on macOS', () => {
    expect(terminalFileLinkActivationOptions(false).map((option) => option.value)).toEqual([
      'alt',
      'ctrl',
      'direct',
    ]);
    expect(terminalFileLinkActivationOptions(true).map((option) => option.value)).toEqual([
      'alt',
      'meta',
      'direct',
    ]);
  });

  it('names the key a click needs, and nothing where a plain click opens the link', () => {
    expect(terminalLinkHint('alt', false)).toBe('Alt + left click to open');
    expect(terminalLinkHint('ctrl', false)).toBe('Ctrl + left click to open');
    expect(terminalLinkHint('alt', true)).toBe('Option + left click to open');
    expect(terminalLinkHint('meta', true)).toBe('Cmd + left click to open');
    expect(terminalLinkHint('direct', false)).toBeUndefined();
  });

  it('maps cross-platform modifier preferences to safe native gestures', () => {
    expect(terminalFileLinkActivationForPlatform('meta', false)).toBe('alt');
    expect(terminalFileLinkActivationForPlatform('meta', true)).toBe('meta');
    expect(terminalFileLinkActivationForPlatform('ctrl', true)).toBe('meta');
    expect(terminalFileLinkActivationForPlatform('ctrl', false)).toBe('ctrl');
  });

  it('disables xterm cursor movement only while Alt opens file links', () => {
    expect(altClickMovesCursorForFileLinkActivation('alt', false)).toBe(false);
    expect(altClickMovesCursorForFileLinkActivation('ctrl', false)).toBe(true);
    expect(altClickMovesCursorForFileLinkActivation('meta', true)).toBe(true);
    expect(altClickMovesCursorForFileLinkActivation('direct', false)).toBe(true);
  });

  it('finds absolute, relative, dotfile, and conventional file paths', () => {
    expect(
      terminalFileLinkCandidates(
        'edit /etc/hosts ./src/App.tsx ../shared/api.ts .env Dockerfile README',
      ).map((candidate) => candidate.path),
    ).toEqual([
      '/etc/hosts',
      './src/App.tsx',
      '../shared/api.ts',
      '.env',
      'Dockerfile',
      'README',
    ]);
  });

  it('supports quoted and shell-escaped paths with spaces', () => {
    expect(
      terminalFileLinkCandidates(String.raw`"/srv/my app/main.ts" './docs/user guide.md' src/a\ file.ts`).map(
        (candidate) => candidate.path,
      ),
    ).toEqual(['/srv/my app/main.ts', './docs/user guide.md', 'src/a file.ts']);
  });

  it('recognizes native Windows drive-letter and UNC paths without stripping separators', () => {
    expect(
      terminalFileLinkCandidates(
        String.raw`C:\Users\me\foo.txt C:/Users/me/bar.txt \\server\share\baz.txt`,
      ).map((candidate) => candidate.path),
    ).toEqual([
      String.raw`C:\Users\me\foo.txt`,
      'C:/Users/me/bar.txt',
      String.raw`\\server\share\baz.txt`,
    ]);
  });

  it('strips compiler locations and surrounding punctuation from the linked range', () => {
    const line = 'error: (src/main.ts:42:7), config.yaml(8,2) README.md:';
    const candidates = terminalFileLinkCandidates(line);
    expect(candidates.map((candidate) => candidate.path)).toEqual([
      'src/main.ts',
      'config.yaml',
      'README.md',
    ]);
    expect(candidates.map((candidate) => line.slice(candidate.start, candidate.end))).toEqual([
      'src/main.ts',
      'config.yaml',
      'README.md',
    ]);
  });

  it('recognizes locations in prose, code spans and file URLs', () => {
    const text = 'Read (src/main.ts:42). See `doc.md#L7-L10`, (/tmp/my app/index.ts:6:2) and file:///tmp/a%20b#L3C5.';
    const links = terminalFileLinkCandidates(text);
    expect(links.map(({ path, position }) => ({ path, position }))).toEqual([
      { path: 'src/main.ts', position: { lineNumber: 42, column: 1 } },
      { path: 'doc.md', position: { lineNumber: 7, column: 1 } },
      { path: '/tmp/my app/index.ts', position: { lineNumber: 6, column: 2 } },
      { path: '/tmp/a b', position: { lineNumber: 3, column: 5 } },
    ]);
  });

  it('finds the visible destination in literal Markdown and excludes diagnostic text', () => {
    const text = '[entry point](src/main%20app.ts#L11) [web](https://example.test/) foo.ts:2:7:error';
    const links = terminalFileLinkCandidates(text);
    expect(links.map((link) => text.slice(link.start, link.locationEnd ?? link.end))).toEqual([
      'src/main%20app.ts#L11', 'foo.ts:2:7',
    ]);
    expect(links[0]).toMatchObject({ path: 'src/main app.ts', position: { lineNumber: 11, column: 1 } });
    expect(links[1]).toMatchObject({ path: 'foo.ts', position: { lineNumber: 2, column: 7 } });
  });

  it('includes the position in the clickable area and passes it separately to the editor', () => {
    const { terminal, provider } = terminalWithLine('See src/main.ts:42:7.');
    const open = vi.fn();
    attachTerminalFileLinks(terminal, open);
    const receive = vi.fn();
    provider().provideLinks(1, receive);
    const [link] = receive.mock.calls[0]![0];
    expect(link.range).toEqual({ start: { x: 5, y: 1 }, end: { x: 20, y: 1 } });
    link.activate(mouseEvent().event);
    expect(open).toHaveBeenCalledWith('src/main.ts', { lineNumber: 42, column: 7 });
  });

  it('leaves underlined labels to a mouse-tracking application that knows their hidden destination', () => {
    const { terminal, provider } = terminalWithLine('README.md', 1, true);
    attachTerminalFileLinks(terminal, vi.fn());
    const receive = vi.fn();
    provider().provideLinks(1, receive);
    expect(receive).toHaveBeenCalledWith(undefined);
  });

  it('does not link URLs, flags, versions, or ordinary prose', () => {
    expect(
      terminalFileLinkCandidates('open https://example.test/file.txt --config v1.2.3 ordinary words')
        .map((candidate) => candidate.path),
    ).toEqual([]);
  });

  it('does not confuse tagged container image references with file paths', () => {
    expect(
      terminalFileLinkCandidates(
        'image: ghcr.io/nokia/srlinux:latest ghcr.io/srl-labs/network-multitool:latest ghcr.io/nokia/srlinux',
      ),
    ).toEqual([]);
    expect(terminalFileLinkCandidates('image: srl-labs/network-multitool:latest')).toEqual([]);
    expect(terminalFileLinkCandidates('image: srl-labs/network-multitool:42')).toEqual([]);
  });

  it('recognizes only the regular filename in long ls output, including extensionless files', () => {
    expect(
      terminalFileLinkCandidates(
        '-rw-rw-rw-.  1 root root 3.8K Jul 23 16:33 containerlab.svg',
      ).map((candidate) => candidate.path),
    ).toEqual(['containerlab.svg']);
    expect(
      terminalFileLinkCandidates(
        '-rw-r--r--.  1 root root 406K Feb 27  2025 hist',
      ).map((candidate) => candidate.path),
    ).toEqual(['hist']);
    expect(
      terminalFileLinkCandidates(
        'drwxr-xr-x.  5 root root  100 May  4  2024 demo',
      ),
    ).toEqual([]);
    expect(
      terminalFileLinkCandidates(
        '-rw-r--r--. 1 root root system_u:object_r:admin_home_t:s0 928 Dec 1 2025 lic.txt',
      ).map((candidate) => candidate.path),
    ).toEqual(['lic.txt']);
    expect(
      terminalFileLinkCandidates(
        '-rw-r--r-- 1 root root 928 2025-12-01 09:42 +0100 lic.txt',
      ).map((candidate) => candidate.path),
    ).toEqual(['lic.txt']);
  });

  it('underlines a detected path on hover and maps its terminal range', () => {
    const { terminal, provider } = terminalWithLine('output: src/main.ts');
    attachTerminalFileLinks(terminal, vi.fn());
    let links: ProvidedLink[] | undefined;
    provider().provideLinks(1, (provided) => {
      links = provided;
    });
    expect(links).toHaveLength(1);
    expect(links![0]!.range).toEqual({
      start: { x: 9, y: 1 },
      end: { x: 19, y: 1 },
    });

    expect(links![0]!.decorations).toEqual({ pointerCursor: true, underline: true });
  });

  it('does not create file links until the session positively enables them', () => {
    const { terminal, provider } = terminalWithLine('output: src/main.ts');
    let available: boolean | undefined;
    attachTerminalFileLinks(terminal, vi.fn(), 'direct', () => available === true);

    let links: ProvidedLink[] | undefined;
    provider().provideLinks(1, (provided) => {
      links = provided;
    });
    expect(links).toBeUndefined();

    available = false;
    provider().provideLinks(1, (provided) => {
      links = provided;
    });
    expect(links).toBeUndefined();

    available = true;
    provider().provideLinks(1, (provided) => {
      links = provided;
    });
    expect(links).toHaveLength(1);
  });

  it.each([
    ['direct', {}, { altKey: true }],
    ['alt', { altKey: true }, {}],
    ['ctrl', { ctrlKey: true }, {}],
    ['meta', { metaKey: true }, {}],
  ] as const)(
    'opens a link only for the configured %s activation gesture',
    (activation, matchingModifiers, nonMatchingModifiers) => {
      const { terminal, provider, clearSelection } = terminalWithLine('output: src/main.ts');
      const onOpen = vi.fn();
      attachTerminalFileLinks(terminal, onOpen, activation);
      let links: ProvidedLink[] | undefined;
      provider().provideLinks(1, (provided) => {
        links = provided;
      });

      const wrongButton = mouseEvent(matchingModifiers, 2);
      links![0]!.activate(wrongButton.event, 'src/main.ts');
      expect(onOpen).not.toHaveBeenCalled();

      const ignored = mouseEvent(nonMatchingModifiers);
      links![0]!.activate(ignored.event, 'src/main.ts');
      expect(onOpen).not.toHaveBeenCalled();
      expect(ignored.preventDefault).not.toHaveBeenCalled();
      expect(ignored.stopPropagation).not.toHaveBeenCalled();

      const selectionGesture = mouseEvent({ ...matchingModifiers, shiftKey: true });
      links![0]!.activate(selectionGesture.event, 'src/main.ts');
      expect(onOpen).not.toHaveBeenCalled();

      const matching = mouseEvent(matchingModifiers);
      links![0]!.activate(matching.event, 'src/main.ts');
      expect(onOpen).toHaveBeenCalledOnce();
      expect(onOpen).toHaveBeenCalledWith('src/main.ts');
      expect(matching.preventDefault).toHaveBeenCalledOnce();
      expect(matching.stopPropagation).toHaveBeenCalledOnce();
      expect(clearSelection).toHaveBeenCalledOnce();
    },
  );

  it('reads the activation setting when clicked so open terminals update immediately', () => {
    const { terminal, provider } = terminalWithLine('output: src/main.ts');
    const onOpen = vi.fn();
    let activation: 'alt' | 'ctrl' = 'alt';
    attachTerminalFileLinks(terminal, onOpen, () => activation);
    let links: ProvidedLink[] | undefined;
    provider().provideLinks(1, (provided) => {
      links = provided;
    });

    links![0]!.activate(mouseEvent({ ctrlKey: true }).event, 'src/main.ts');
    expect(onOpen).not.toHaveBeenCalled();

    activation = 'ctrl';
    links![0]!.activate(mouseEvent({ ctrlKey: true }).event, 'src/main.ts');
    expect(onOpen).toHaveBeenCalledWith('src/main.ts');
  });

  it('keeps a link ending in the terminal last column on the current row', () => {
    const text = 'output: src/main.ts';
    const { terminal, provider } = terminalWithLine(text, 0);
    attachTerminalFileLinks(terminal, vi.fn());
    let links: ProvidedLink[] | undefined;

    provider().provideLinks(1, (provided) => {
      links = provided;
    });

    expect(links![0]!.range).toEqual({
      start: { x: 9, y: 1 },
      end: { x: text.length, y: 1 },
    });
  });
});

describe('link hints', () => {
  it('shows the needed key while a file path is hovered', () => {
    const { terminal, provider } = terminalWithLine('see src/main.ts');
    const element = { querySelector: () => null, setAttribute: vi.fn(), removeAttribute: vi.fn() };
    Object.assign(terminal, { element });
    let activation: 'alt' | 'direct' = 'alt';
    const links = attachTerminalLinks(terminal, {
      activation: () => activation,
      filesEnabled: () => true,
      hostConnection: () => undefined,
      openFile: vi.fn(),
    });
    let file: ProvidedLink | undefined;
    provider().provideLinks(1, (provided) => {
      file = provided?.[0];
    });
    const { event } = mouseEvent();
    file!.hover!(event, 'src/main.ts');
    expect(element.setAttribute).toHaveBeenCalledExactlyOnceWith('title', 'Alt + left click to open');
    file!.leave!(event, 'src/main.ts');
    expect(element.removeAttribute).toHaveBeenCalledWith('title');

    activation = 'direct';
    file!.hover!(event, 'src/main.ts');
    expect(element.setAttribute).toHaveBeenCalledOnce();
    links.dispose();
  });
});

describe('OSC 8 links', () => {
  it('only captures the mouse press if the matching release will open the link', () => {
    const { terminal } = terminalWithLine('web', 1, true);
    const screen = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    const element = { querySelector: () => screen, setAttribute: vi.fn(), removeAttribute: vi.fn() };
    Object.assign(terminal, { element, focus: vi.fn() });
    const links = attachTerminalLinks(terminal, {
      activation: () => 'direct',
      filesEnabled: () => false,
      hostConnection: () => undefined,
      openFile: vi.fn(),
    });
    const press = screen.addEventListener.mock.calls[0]![1] as (event: MouseEvent) => void;
    const handler = terminal.options.linkHandler!;
    const range = { start: { x: 1, y: 1 }, end: { x: 3, y: 1 } };
    const mouse = mouseEvent();
    for (const uri of ['file:///tmp/disabled', 'javascript:alert(1)', 'https://']) {
      handler.hover!(mouse.event, uri, range);
      press(mouse.event);
    }
    expect(mouse.stopPropagation).not.toHaveBeenCalled();
    const url = 'https://example.test/guide';
    handler.hover!(mouse.event, url, range);
    expect(element.setAttribute).toHaveBeenLastCalledWith('title', url);
    const selection = mouseEvent({ shiftKey: true });
    press(selection.event);
    expect(selection.stopPropagation).not.toHaveBeenCalled();
    press(mouse.event);
    expect(mouse.stopPropagation).toHaveBeenCalledOnce();
    handler.leave!(mouse.event, url, range);
    press(mouse.event);
    expect(mouse.stopPropagation).toHaveBeenCalledOnce();
    links.dispose();
    expect(screen.removeEventListener).toHaveBeenCalledWith('mousedown', press);
  });

  it('decodes session file URLs without treating other schemes or hosts as local paths', () => {
    expect(terminalFileTarget('file://localhost/tmp/a%20b.ts:12:4')).toEqual({
      path: '/tmp/a b.ts', position: { lineNumber: 12, column: 4 },
    });
    expect(terminalFileTarget('file:///C:/Projects/note.md#L9')?.path).toBe('C:/Projects/note.md');
    expect(terminalFileTarget('./src/a.ts#L9')?.path).toBe('./src/a.ts');
    for (const uri of [
      'https://test.invalid/index.html', 'file://other/etc/hosts', 'file:////share/a.txt',
      'file:///%2Fshare/a.txt', 'file:///a%00.txt', 'file:///a%ZZ', 'file:///a.txt?run',
      'javascript:alert(1)', 'vscode://file/tmp/example.ts', '//other/foo',
    ]) expect(terminalFileTarget(uri)).toBeUndefined();
  });

  it('routes explicit destinations with the current gesture, session permissions and web allowlist', () => {
    const { terminal } = terminalWithLine('read more');
    const openFile = vi.fn();
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    let enabled = false;
    const links = attachTerminalLinks(terminal, {
      activation: () => 'direct',
      filesEnabled: () => enabled,
      hostConnection: () => undefined,
      openFile,
    });
    const activate = (uri: string, event = mouseEvent().event) =>
      terminal.options.linkHandler!.activate(event, uri, { start: { x: 1, y: 1 }, end: { x: 9, y: 1 } });
    const file = 'file:///dir/src.ts#L16C4';
    activate(file);
    enabled = true;
    activate(file, mouseEvent({ shiftKey: true }).event);
    activate('javascript:alert(1)');
    activate('file://other/dir/src.ts');
    expect(openFile).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    activate(file);
    expect(openFile).toHaveBeenCalledWith('/dir/src.ts', { lineNumber: 16, column: 4 });
    activate('https://example.test/guide');
    expect(open).toHaveBeenCalledWith('https://example.test/guide', '_blank', 'noopener');
    links.dispose();
  });
});

describe('terminal web links', () => {
  it.each([
    ['direct', {}, { altKey: true }],
    ['alt', { altKey: true }, {}],
    ['ctrl', { ctrlKey: true }, {}],
    ['meta', { metaKey: true }, {}],
  ] as const)(
    'opens a valid web URL only for the configured %s activation gesture',
    (activation, matchingModifiers, nonMatchingModifiers) => {
      const open = vi.fn();
      const clearSelection = vi.fn();
      vi.stubGlobal('window', { open });

      const wrongButton = mouseEvent(matchingModifiers, 2);
      openTerminalWebLink(wrongButton.event, 'https://google.com', activation, clearSelection);

      const ignored = mouseEvent(nonMatchingModifiers);
      openTerminalWebLink(ignored.event, 'https://google.com', activation, clearSelection);

      const selectionGesture = mouseEvent({ ...matchingModifiers, shiftKey: true });
      openTerminalWebLink(
        selectionGesture.event,
        'https://google.com',
        activation,
        clearSelection,
      );

      expect(open).not.toHaveBeenCalled();
      expect(ignored.preventDefault).not.toHaveBeenCalled();
      expect(ignored.stopPropagation).not.toHaveBeenCalled();

      const matching = mouseEvent(matchingModifiers);
      openTerminalWebLink(matching.event, 'https://google.com', activation, clearSelection);

      expect(open).toHaveBeenCalledWith('https://google.com/', '_blank', 'noopener');
      expect(matching.preventDefault).toHaveBeenCalledOnce();
      expect(matching.stopPropagation).toHaveBeenCalledOnce();
      expect(clearSelection).toHaveBeenCalledOnce();
    },
  );

  it('reads the activation setting when clicked so open terminals update immediately', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    let activation: 'alt' | 'ctrl' = 'alt';

    openTerminalWebLink(
      mouseEvent({ ctrlKey: true }).event,
      'https://google.com',
      () => activation,
    );
    expect(open).not.toHaveBeenCalled();

    activation = 'ctrl';

    openTerminalWebLink(
      mouseEvent({ ctrlKey: true }).event,
      'https://google.com',
      () => activation,
    );

    expect(open).toHaveBeenCalledWith('https://google.com/', '_blank', 'noopener');
  });

  it('ignores malformed and non-web URLs', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });
    const event = mouseEvent();

    openTerminalWebLink(event.event, 'file:///etc/passwd');
    openTerminalWebLink(event.event, 'not a URL');

    expect(open).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
  });
});

describe('terminal file path resolution', () => {
  it('normalizes absolute and current-directory-relative paths', () => {
    expect(resolveTerminalFilePath('/srv/app/../config.toml', '/ignored')).toBe('/srv/config.toml');
    expect(resolveTerminalFilePath('./src/../README.md', '/srv/app')).toBe('/srv/app/README.md');
    expect(resolveTerminalFilePath('../../etc/hosts', '/srv/app')).toBe('/etc/hosts');
  });

  it('resolves the current user home only when SFTP supplied it', () => {
    expect(resolveTerminalFilePath('~/.ssh/config', '/srv/app')).toBeUndefined();
    expect(resolveTerminalFilePath('~/.ssh/config', '/srv/app', '/home/alice')).toBe(
      '/home/alice/.ssh/config',
    );
    expect(resolveTerminalFilePath('~bob/.ssh/config', '/srv/app', '/home/alice')).toBeUndefined();
  });

  it('requires an absolute shell working directory for relative paths', () => {
    expect(resolveTerminalFilePath('src/main.ts')).toBeUndefined();
    expect(resolveTerminalFilePath('src/main.ts', '.')).toBeUndefined();
  });

  it('normalizes Windows drive-letter and UNC paths for local terminals', () => {
    expect(
      resolveTerminalFilePath(String.raw`C:\Users\me\..\config.toml`, undefined, undefined, 'local'),
    ).toBe(String.raw`C:\Users\config.toml`);
    expect(
      resolveTerminalFilePath('src/main.ts', String.raw`C:\Users\me`, undefined, 'local'),
    ).toBe(String.raw`C:\Users\me\src\main.ts`);
    expect(
      resolveTerminalFilePath(String.raw`\\server\share\dir\..\file.txt`, undefined, undefined, 'local'),
    ).toBe(String.raw`\\server\share\file.txt`);
    expect(
      resolveTerminalFilePath('C:/Users/me/file.txt', '/srv/app'),
    ).toBeUndefined();
  });
});
