import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import {
  bringToFront,
  comeToFront,
  focusTab,
  leavesKeyboard,
  noteTabFocus,
  tabArrival,
} from '../../../client/src/tab-focus.js';
import { registerTerminal, type TerminalHandle } from '../../../client/src/terminal/terminal-registry.js';

class Place {
  hidden = false;
  constructor(
    readonly name: string,
    private readonly matches = '',
  ) {}
  focus() {
    give(this);
  }
  closest(selector: string): Place | null {
    return this.matches && selector.includes(this.matches) ? this : null;
  }
}

let focused: Place | undefined;
let unregister = () => {};

function give(place: Place) {
  if (!place.hidden) focused = place;
}

const place = (name: string, matches?: string) => new Place(name, matches);

/** The element of the tab `tab-1` with these places in it. */
function panelOf(...places: Place[]) {
  const panel = {
    contains: (element: unknown) => places.includes(element as Place),
    querySelector: (selector: string) => places.find((place) => place.closest(selector)) ?? null,
  };
  vi.stubGlobal('document', {
    getElementById: (id: string) => (id === 'tab-panel-tab-1' ? panel : null),
    get activeElement() {
      return focused;
    },
  });
  return panel;
}

const noted = (panel: unknown, target: Place) =>
  noteTabFocus({ currentTarget: panel, target } as unknown as Parameters<typeof noteTabFocus>[0]);

const terminalAt = (input: Place) => {
  unregister = registerTerminal('tab-1', { focus: () => input.focus() } as unknown as TerminalHandle);
};

beforeEach(() => {
  vi.stubGlobal('Element', Place);
  focused = place('the tab in the strip');
});

afterEach(() => {
  unregister();
  unregister = () => {};
  vi.unstubAllGlobals();
});

describe('the keyboard of a tab', () => {
  it('goes to the terminal, wherever it was in the tab before', () => {
    const terminal = place('terminal');
    const find = place('find');
    const panel = panelOf(terminal, find);
    terminalAt(terminal);
    noted(panel, find);
    focusTab('tab-1');
    expect(focused).toBe(terminal);
  });

  it('goes to the open file that hides the terminal', () => {
    const terminal = place('terminal');
    const editor = place('editor');
    const panel = panelOf(terminal, editor);
    terminalAt(terminal);
    noted(panel, terminal);
    noted(panel, editor);
    terminal.hidden = true;
    focusTab('tab-1');
    expect(focused).toBe(editor);
  });

  it('stays where it is in the tab', () => {
    const terminal = place('terminal');
    const find = place('find');
    panelOf(terminal, find);
    terminalAt(terminal);
    find.focus();
    focusTab('tab-1');
    expect(focused).toBe(find);
  });

  it('goes back to a search field that leaves the shortcuts to the app, and to no other text field', () => {
    const strip = focused;
    const field = place('address', 'input');
    noted(panelOf(field), field);
    focusTab('tab-1');
    expect(focused).toBe(strip);

    const filter = place('filter', '[data-app-shortcuts]');
    noted(panelOf(filter), filter);
    focusTab('tab-1');
    expect(focused).toBe(filter);
  });

  it('goes to the files where nothing had it yet, or only the field with their folder', () => {
    const folder = place('folder', 'input');
    const files = place('files', '[data-file-listing]');
    const panel = panelOf(folder, files);
    focusTab('tab-1');
    expect(focused).toBe(files);

    noted(panel, folder);
    focused = place('the terminal beside it');
    focusTab('tab-1');
    expect(focused).toBe(files);
  });

  it('does not go to a menu that was opened from the tab', () => {
    const search = place('search');
    const panel = panelOf(search);
    noted(panel, search);
    noted(panel, place('menu'));
    focusTab('tab-1');
    expect(focused).toBe(search);
  });
});

describe('a tab that comes to the front', () => {
  it('knows how it comes only while it does', () => {
    let seen: unknown;
    comeToFront('pressed', () => {
      seen = tabArrival();
    });
    expect(seen).toBe('pressed');
    expect(tabArrival()).toBeUndefined();
    expect(() => comeToFront('pressed', () => {
      throw new Error('no');
    })).toThrow('no');
    expect(tabArrival()).toBeUndefined();
  });

  it('leaves the keyboard to someone typing elsewhere when the tab before it closed by itself', () => {
    const body = place('nothing');
    panelOf();
    Object.assign(document, { body });
    const leaves = (how: 'pressed' | 'unattended') => {
      let result = false;
      comeToFront(how, () => {
        result = leavesKeyboard();
      });
      return result;
    };
    expect(leaves('unattended')).toBe(true);
    expect(leaves('pressed')).toBe(false);
    expect(leavesKeyboard()).toBe(false);
    focused = body;
    expect(leaves('unattended')).toBe(false);
  });

  it('has the keyboard at once when what stands around it is pressed', () => {
    const terminal = place('terminal');
    panelOf(terminal);
    terminalAt(terminal);
    const front = (activeId: string) => () => useTabsStore.setState({ activeId });
    front('tab-1')();
    // It was in front already: the press alone decides.
    bringToFront(front('tab-1'));
    expect(focused?.name).toBe('the tab in the strip');
    front('tab-2')();
    bringToFront(front('tab-1'));
    expect(focused).toBe(terminal);
    useTabsStore.setState({ activeId: null });
  });
});
