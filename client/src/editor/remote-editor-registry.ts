import { chooseUnsavedFile, confirmAction, questionsAnswered } from '../state/dialogs.js';
import { useTabsStore } from '../state/tabs.js';
import { tabTitle } from '../tab-titles.js';

/** An open file with edits that are not saved. */
export interface UnsavedFile {
  name: string;
  /** The folder it is in. */
  folder: string;
  /**
   * Writes the file and says whether that worked; when it did not, the file is
   * in front with the reason. Absent while the file cannot be written.
   */
  save?: () => Promise<boolean>;
}

interface RemoteEditorHandle {
  unsaved(): UnsavedFile[];
  /** Close the file in front; false when the terminal is in front instead. */
  closeActive(): boolean;
}

/** File names a question lists before it only counts the rest. */
const MAX_NAMED_FILES = 5;

const handles = new Map<string, RemoteEditorHandle>();

export function registerRemoteEditor(tabId: string, handle: RemoteEditorHandle): () => void {
  handles.set(tabId, handle);
  return () => {
    if (handles.get(tabId) === handle) handles.delete(tabId);
  };
}

const unsavedTabs = new Set<string>();

/** Tell the desktop shell while any file has unsaved edits: the window then asks before it closes. */
export function noteUnsavedFiles(tabId: string, unsaved: boolean): void {
  const before = unsavedTabs.size > 0;
  if (unsaved) unsavedTabs.add(tabId);
  else unsavedTabs.delete(tabId);
  const now = unsavedTabs.size > 0;
  if (now !== before) window.muxusDesktop?.setUnsavedFiles?.(now);
}

/**
 * Write a file that is about to close. The editor takes keys meanwhile, and
 * what was typed after the text went out is not saved: the file then stays.
 */
export async function saveBeforeClosing(
  text: () => string | undefined,
  save: () => Promise<boolean>,
): Promise<boolean> {
  const written = text();
  return (await save()) && text() === written;
}

/** Whether an edited file may close: it was saved now, or its edits may go. */
export async function confirmUnsavedFile({ name, save }: UnsavedFile): Promise<boolean> {
  if (save) {
    const choice = await chooseUnsavedFile(name);
    return choice === 'save' ? save() : choice === 'discard';
  }
  return confirmAction({
    title: `Discard changes to ${name}?`,
    description: 'This file has unsaved changes. Closing it now loses those edits.',
    confirmLabel: 'Discard changes',
    destructive: true,
    enterCancels: true,
  });
}

/** One deliberate question covers every dirty file in the requested tab set. */
export async function confirmDiscardRemoteEditors(tabIds: string[]): Promise<boolean> {
  const dirty = tabIds.flatMap((tabId) =>
    (handles.get(tabId)?.unsaved() ?? []).map(({ save, ...file }) => ({
      ...file,
      tabId,
      save: save && (async () => {
        const saved = await save();
        // The reason is shown in the file's own tab, which may be behind another.
        if (!saved) useTabsStore.getState().activate(tabId);
        return saved;
      }),
    })),
  );
  const [first] = dirty;
  if (!first) return true;
  if (dirty.length === 1) return confirmUnsavedFile(first);
  return confirmAction({
    title: 'Discard unsaved files?',
    description: `${nameFiles(dirty.map((file) => toldApart(file, dirty)))} have unsaved changes. Closing them now loses those edits.`,
    confirmLabel: 'Discard changes',
    destructive: true,
    enterCancels: true,
  });
}

/** The same question for every file of the window, before it closes or reloads. */
export async function confirmDiscardAllRemoteEditors(): Promise<boolean> {
  // The answer to a question that is open may be about these very files.
  await questionsAnswered();
  return confirmDiscardRemoteEditors([...handles.keys()]);
}

type FileInTab = Pick<UnsavedFile, 'name' | 'folder'> & { tabId: string };

/** The name of a file, with its tab or its folder where another one has the same. */
function toldApart({ name, folder, tabId }: FileInTab, files: readonly FileInTab[]): string {
  const namesakes = files.filter((file) => file.name === name);
  if (namesakes.length === 1) return name;
  if (namesakes.filter((file) => file.tabId === tabId).length > 1) return `${name} (${folder})`;
  const tab = useTabsStore.getState().tabs.find(({ id }) => id === tabId);
  return tab ? `${name} (${tabTitle(tab)})` : name;
}

function nameFiles(names: string[]): string {
  const shown = names.slice(0, MAX_NAMED_FILES);
  const rest = names.length - shown.length;
  const last = rest > 0 ? `${rest} more` : shown.pop();
  return `${shown.join(', ')} and ${last}`;
}

/** Route the desktop close-file chord to the active Monaco tab before the
 * containing terminal or SFTP window is considered for closing. */
export function requestCloseRemoteEditor(tabId: string): boolean {
  return handles.get(tabId)?.closeActive() ?? false;
}
