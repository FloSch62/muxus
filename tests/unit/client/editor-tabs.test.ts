import { describe, expect, it } from 'vitest';
import {
  closeEditorTab,
  keepEditorTab,
  NO_EDITOR_TABS,
  openEditorTab,
  type EditorTabs,
} from '../../../client/src/editor-tabs.js';

/** Open files one after the other; a name ending in `?` is only looked at. */
function opened(...files: string[]): EditorTabs {
  return files.reduce(
    (tabs, file) => (file.endsWith('?') ? openEditorTab(tabs, file.slice(0, -1), true) : openEditorTab(tabs, file)),
    NO_EDITOR_TABS,
  );
}

describe('the files open in an editor', () => {
  it('opens each file for good in a tab of its own', () => {
    expect(opened('a', 'b')).toEqual({ paths: ['a', 'b'], active: 'b', preview: undefined });
  });

  it('shows a file that is only looked at in a tab the next one takes over', () => {
    expect(opened('a?')).toEqual({ paths: ['a'], active: 'a', preview: 'a' });
    expect(opened('a?', 'b?', 'c?')).toEqual({ paths: ['c'], active: 'c', preview: 'c' });
  });

  it('takes that tab over where it is, between the files that stay', () => {
    expect(opened('a', 'b?', 'c', 'd?')).toEqual({ paths: ['a', 'd', 'c'], active: 'd', preview: 'd' });
  });

  it('leaves the file that is only looked at alone when another is opened for good', () => {
    expect(opened('a?', 'b')).toEqual({ paths: ['a', 'b'], active: 'b', preview: 'a' });
  });

  it('keeps a file that is opened for good after it was looked at', () => {
    expect(opened('a?', 'a')).toEqual({ paths: ['a'], active: 'a', preview: undefined });
    expect(opened('a?', 'a', 'b?')).toEqual({ paths: ['a', 'b'], active: 'b', preview: 'b' });
  });

  it('brings a file that is open already to the front, as it is', () => {
    // Looking at a file that stays does not make it one that goes.
    expect(opened('a', 'b', 'a?')).toEqual({ paths: ['a', 'b'], active: 'a', preview: undefined });
    // Nor does it give up the tab of the one that was looked at before.
    expect(opened('a', 'b?', 'a?')).toEqual({ paths: ['a', 'b'], active: 'a', preview: 'b' });
    expect(opened('a?', 'a?')).toEqual({ paths: ['a'], active: 'a', preview: 'a' });
  });

  it('keeps the file that is only looked at when told to, and no other', () => {
    expect(keepEditorTab(opened('a?'), 'a')).toEqual({ paths: ['a'], active: 'a', preview: undefined });
    const tabs = opened('a', 'b?');
    expect(keepEditorTab(tabs, 'a')).toBe(tabs);
    expect(keepEditorTab(tabs, 'missing')).toBe(tabs);
  });

  it('closes a file and brings the one beside it to the front', () => {
    expect(closeEditorTab(opened('a', 'b', 'c'), 'c')).toEqual({ paths: ['a', 'b'], active: 'b', preview: undefined });
    const middle = openEditorTab(opened('a', 'b', 'c'), 'b');
    expect(closeEditorTab(middle, 'b')).toEqual({ paths: ['a', 'c'], active: 'c', preview: undefined });
    expect(closeEditorTab(opened('a'), 'a')).toEqual({ paths: [], active: undefined, preview: undefined });
  });

  it('leaves the front file in front when another is closed', () => {
    expect(closeEditorTab(opened('a', 'b', 'c'), 'a')).toEqual({ paths: ['b', 'c'], active: 'c', preview: undefined });
  });

  it('forgets a closed file was only looked at, so the next one gets a tab of its own', () => {
    const closed = closeEditorTab(opened('a', 'b?'), 'b');
    expect(closed).toEqual({ paths: ['a'], active: 'a', preview: undefined });
    expect(openEditorTab(closed, 'c', true)).toEqual({ paths: ['a', 'c'], active: 'c', preview: 'c' });
  });

  it('ignores a file that is not open', () => {
    const tabs = opened('a');
    expect(closeEditorTab(tabs, 'missing')).toBe(tabs);
  });
});
