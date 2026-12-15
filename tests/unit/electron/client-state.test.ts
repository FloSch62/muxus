import { describe, expect, it } from 'vitest';
import { withInstalledFolderStyles } from '../../../electron/src/client-state.js';

function snapshot(state: Record<string, unknown>, version = 20) {
  return { 'muxus-prefs': JSON.stringify({ state, version }) };
}

const sidebarFolderStyles = {
  'folder:lab': { color: '#4285f4', icon: 'lab' },
  'folder:lab/fabric': { color: '#4caf72' },
};
const installed = {
  ...snapshot({ themeMode: 'light', sidebarFolderStyles }, 19),
  'other-store': 'installed',
};

describe('folder styles for the development copy of a host database', () => {
  it('brings colours and icons into an existing empty style map without changing the dev theme', () => {
    const local = { themeMode: 'dark', darkTheme: 'nord', sidebarFolderStyles: {} };
    const development = { ...snapshot(local), 'other-store': 'development' };
    const result = withInstalledFolderStyles(development, installed);
    expect(result).toEqual({ ...snapshot({ ...local, sidebarFolderStyles }), 'other-store': 'development' });
    expect(development['muxus-prefs']).toBe(snapshot(local)['muxus-prefs']);
    expect(withInstalledFolderStyles(result, installed)).toBe(result);
  });

  it('leaves locally styled folders alone and fills in missing nested folders', () => {
    const own = { 'folder:lab': { color: '#ef5350' }, 'folder:other': { icon: 'cloud' } };
    const result = withInstalledFolderStyles(snapshot({ sidebarFolderStyles: own }), installed);
    expect(JSON.parse(result['muxus-prefs']!).state.sidebarFolderStyles).toEqual({
      ...sidebarFolderStyles, ...own,
    });
  });

  it('initializes a new profile with just the folder presentation', () => {
    const result = withInstalledFolderStyles({}, installed);
    expect(Object.keys(result)).toEqual(['muxus-prefs']);
    expect(JSON.parse(result['muxus-prefs']!)).toEqual({ state: { sidebarFolderStyles } });
  });

  it('ignores malformed snapshots and invalid styles', () => {
    const broken = { 'muxus-prefs': 'invalid json' };
    const local = snapshot({ darkTheme: 'dark' });
    expect(withInstalledFolderStyles(broken, installed)).toBe(broken);
    expect(withInstalledFolderStyles(local, broken)).toBe(local);
    expect(withInstalledFolderStyles(local, {})).toBe(local);
    const invalid = snapshot({
      sidebarFolderStyles: { 'folder:bad': { color: 'red' }, 'folder:broken': null, other: { icon: 'cloud' } },
    });
    expect(withInstalledFolderStyles(local, invalid)).toBe(local);
  });
});
