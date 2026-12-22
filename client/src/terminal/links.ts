import { WebLinksAddon } from '@xterm/addon-web-links';
import type { IDisposable, Terminal } from '@xterm/xterm';
import type { EditorPosition } from '../editor-tabs.js';
import { IS_MAC } from '../platform.js';
import type { TerminalFileLinkActivation } from '../state/prefs.js';
import { terminalLinkActivationMatches, terminalLinkHint } from './file-link-activation.js';
import { activateTerminalFileLink, attachTerminalFileLinks, terminalFileTarget } from './file-links.js';
import { openTerminalWebLink, terminalWebTarget } from './web-links.js';

interface LinkOptions {
  activation: () => TerminalFileLinkActivation;
  hostConnection: () => string | undefined;
  filesEnabled: () => boolean;
  openFile: (path: string, position?: EditorPosition) => Promise<void>;
}

/** Install after term.open, when xterm has attached its link and mouse listeners. */
export function attachTerminalLinks(term: Terminal, options: LinkOptions): IDisposable {
  const { activation, hostConnection, filesEnabled, openFile } = options;
  let hovered: 'file' | 'web' | undefined;
  const hover = (kind: 'file' | 'web') => {
    hovered = kind;
    const hint = terminalLinkHint(activation(), IS_MAC);
    if (hint) term.element?.setAttribute('title', hint);
  };
  const leave = () => {
    hovered = undefined;
    term.element?.removeAttribute('title');
  };
  const openWeb = (event: MouseEvent, uri: string) =>
    openTerminalWebLink(event, uri, activation, () => term.clearSelection(), hostConnection);
  const web = new WebLinksAddon(openWeb, { hover: () => hover('web'), leave });
  term.loadAddon(web);
  const files = attachTerminalFileLinks(term, openFile, activation, filesEnabled, {
    hover: () => hover('file'),
    leave,
  });

  // An OSC 8 label can be unrelated to its destination. Show the real target
  // and accept only web URLs and files we can open in this session's editor.
  const previous = term.options.linkHandler;
  term.options.linkHandler = {
    allowNonHttpProtocols: true,
    hover: (_event, uri) => {
      hovered = terminalWebTarget(uri) ? 'web' : terminalFileTarget(uri) ? 'file' : undefined;
      term.element?.setAttribute('title', uri);
    },
    leave,
    activate: (event, uri) => {
      const file = terminalFileTarget(uri);
      if (!file) openWeb(event, uri);
      else if (filesEnabled()) activateTerminalFileLink(term, event, file, openFile, activation());
    },
  };

  // xterm checks link presses on the screen, then reports them to the PTY
  // on its parent. Stop a matching press between the two so the application
  // never gets a button down without the release consumed by activation.
  const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
  const onPress = (event: MouseEvent) => {
    if (
      !hovered ||
      (hovered === 'file' && !filesEnabled()) ||
      term.modes.mouseTrackingMode === 'none' ||
      !terminalLinkActivationMatches(event, activation())
    ) return;
    event.preventDefault();
    event.stopPropagation();
    term.focus();
  };
  screen?.addEventListener('mousedown', onPress);
  return {
    dispose: () => {
      screen?.removeEventListener('mousedown', onPress);
      term.options.linkHandler = previous;
      web.dispose();
      files.dispose();
    },
  };
}
