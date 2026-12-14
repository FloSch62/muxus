/**
 * The files open in an editor strip, kept free of React so the rules can be
 * tested. A file opened by a single click is only being looked at: it sits in
 * a tab the next such file takes over, so clicking through a folder does not
 * leave a tab behind for every file. Opening it for good, or changing it,
 * keeps it.
 */
export interface EditorTabs {
  paths: string[];
  active?: string;
  /** The file that is only being looked at; the next one opened that way replaces it. */
  preview?: string;
}

/** A one-based location requested when opening a file. */
export interface EditorPosition {
  lineNumber: number;
  column: number;
}

export const NO_EDITOR_TABS: EditorTabs = { paths: [] };

/**
 * Open `path` and bring it to the front. With `preview`, it takes the tab of
 * the file that was only being looked at, where there is one. A file that is
 * open already stays where it is, and opening it for good keeps it.
 */
export function openEditorTab(tabs: EditorTabs, path: string, preview = false): EditorTabs {
  if (tabs.paths.includes(path)) {
    return { ...tabs, active: path, preview: !preview && tabs.preview === path ? undefined : tabs.preview };
  }
  const replaced = preview && tabs.preview !== undefined ? tabs.paths.indexOf(tabs.preview) : -1;
  if (replaced >= 0) return { paths: tabs.paths.with(replaced, path), active: path, preview: path };
  return { paths: [...tabs.paths, path], active: path, preview: preview ? path : tabs.preview };
}

/** Keep the file that was only being looked at, as an edit or a double-click does. */
export function keepEditorTab(tabs: EditorTabs, path: string): EditorTabs {
  return tabs.preview === path ? { ...tabs, preview: undefined } : tabs;
}

/** Close `path`; the file beside it comes to the front in its place. */
export function closeEditorTab(tabs: EditorTabs, path: string): EditorTabs {
  const index = tabs.paths.indexOf(path);
  if (index < 0) return tabs;
  const paths = tabs.paths.filter((candidate) => candidate !== path);
  return {
    paths,
    active: tabs.active === path ? paths[Math.min(index, paths.length - 1)] : tabs.active,
    preview: tabs.preview === path ? undefined : tabs.preview,
  };
}
