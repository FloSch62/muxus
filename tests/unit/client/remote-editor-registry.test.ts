import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  confirmDiscardAllRemoteEditors,
  confirmDiscardRemoteEditors,
  noteUnsavedFiles,
  registerRemoteEditor,
  requestCloseRemoteEditor,
  saveBeforeClosing,
  type UnsavedFile,
} from '../../../client/src/editor/remote-editor-registry.js';
import { confirmAction, useDialogStore } from '../../../client/src/state/dialogs.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';

describe('remote editor registry', () => {
  it('routes a close request to the registered editor and cleans up safely', () => {
    const closeActive = vi.fn(() => true);
    const unregister = registerRemoteEditor('tab-1', {
      closeActive,
      unsaved: () => [],
    });

    expect(requestCloseRemoteEditor('tab-1')).toBe(true);
    expect(closeActive).toHaveBeenCalledOnce();

    unregister();
    expect(requestCloseRemoteEditor('tab-1')).toBe(false);
  });

  it('does not let an older cleanup remove a replacement handle', () => {
    const unregisterOld = registerRemoteEditor('tab-1', {
      closeActive: vi.fn(() => true),
      unsaved: () => [],
    });
    const replacementClose = vi.fn(() => true);
    const unregisterReplacement = registerRemoteEditor('tab-1', {
      closeActive: replacementClose,
      unsaved: () => [],
    });

    unregisterOld();
    expect(requestCloseRemoteEditor('tab-1')).toBe(true);
    expect(replacementClose).toHaveBeenCalledOnce();
    unregisterReplacement();
  });

  it('lets the close request through to the tab while its terminal is in front', () => {
    const unregister = registerRemoteEditor('tab-1', {
      closeActive: () => false,
      unsaved: () => [],
    });

    expect(requestCloseRemoteEditor('tab-1')).toBe(false);
    unregister();
  });
});

describe('closing tabs with edited files', () => {
  const cleanups: Array<() => void> = [];
  const edited = (tabId: string, ...files: UnsavedFile[]) =>
    cleanups.push(registerRemoteEditor(tabId, { closeActive: () => false, unsaved: () => files }));
  const question = () => useDialogStore.getState().queue[0];
  const answer = (value: string | boolean | null) => useDialogStore.getState().resolveHead(value);

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.restoreAllMocks();
  });

  it('asks nothing without edits', async () => {
    edited('a');
    expect(await confirmDiscardRemoteEditors(['a', 'unknown'])).toBe(true);
    expect(question()).toBeUndefined();
  });

  it('offers to save a single file, and goes on only when that worked', async () => {
    const activate = vi.spyOn(useTabsStore.getState(), 'activate').mockImplementation(() => undefined);
    const save = vi.fn(async () => true);
    edited('a');
    edited('b', { name: 'nginx.conf', folder: '/etc/nginx', save });

    let closing = confirmDiscardRemoteEditors(['a', 'b']);
    expect(question()).toMatchObject({ kind: 'unsaved-file', name: 'nginx.conf' });
    answer('save');
    expect(await closing).toBe(true);
    expect(save).toHaveBeenCalledOnce();
    expect(activate).not.toHaveBeenCalled();

    save.mockResolvedValueOnce(false);
    closing = confirmDiscardRemoteEditors(['a', 'b']);
    answer('save');
    expect(await closing).toBe(false);
    expect(activate).toHaveBeenCalledWith('b');
  });

  it('discards a single file only when told to, and keeps it on Escape', async () => {
    const save = vi.fn(async () => true);
    edited('a', { name: 'nginx.conf', folder: '/etc/nginx', save });
    let closing = confirmDiscardRemoteEditors(['a']);
    answer('discard');
    expect(await closing).toBe(true);
    closing = confirmDiscardRemoteEditors(['a']);
    answer(false);
    expect(await closing).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('does not offer to save what cannot be written now', async () => {
    edited('a', { name: 'nginx.conf', folder: '/etc/nginx' });
    const closing = confirmDiscardRemoteEditors(['a']);
    expect(question()).toMatchObject({ kind: 'confirm', title: 'Discard changes to nginx.conf?' });
    answer(true);
    expect(await closing).toBe(true);
  });

  it('names several files, and counts those after the fifth', async () => {
    const files = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `f${i + 1}`, folder: '/srv' }));
    const description = async (count: number) => {
      const unregister = registerRemoteEditor('many', { closeActive: () => false, unsaved: () => files(count) });
      const closing = confirmDiscardRemoteEditors(['many']);
      const asked = question();
      answer(false);
      expect(await closing).toBe(false);
      unregister();
      return asked?.kind === 'confirm' ? asked.description : undefined;
    };
    expect(await description(2)).toMatch(/^f1 and f2 have unsaved changes\./);
    expect(await description(5)).toMatch(/^f1, f2, f3, f4 and f5 have/);
    expect(await description(8)).toMatch(/^f1, f2, f3, f4, f5 and 3 more have/);
  });

  it('tells files with one name apart by their tab, or by their folder in the same tab', async () => {
    const readme = (folder: string): UnsavedFile => ({ name: 'README.md', folder });
    const asked = async (...tabIds: string[]) => {
      const closing = confirmDiscardRemoteEditors(tabIds);
      const request = question();
      answer(false);
      await closing;
      // Enter keeps the files: with a single one it would save.
      expect(request).toMatchObject({ kind: 'confirm', enterCancels: true });
      return request?.kind === 'confirm' ? request.description : undefined;
    };
    const web = useTabsStore.getState().open({ kind: 'ssh', target: 'web-01' }, 'web-01');
    const db = useTabsStore.getState().open({ kind: 'ssh', target: 'db-01' }, 'db-01');
    edited(web, readme('/srv'), { name: 'app.ini', folder: '/etc' });
    edited(db, readme('/srv'));
    expect(await asked(web, db)).toMatch(/^README\.md \(web-01\), app\.ini and README\.md \(db-01\) have/);

    edited(web, readme('/srv'), readme('/opt'));
    expect(await asked(web, db)).toMatch(/^README\.md \(\/srv\), README\.md \(\/opt\) and README\.md \(db-01\) have/);
  });
});

describe('saving a file that is about to close', () => {
  it('lets it close once all of its text is written', async () => {
    expect(await saveBeforeClosing(() => 'a = 1', async () => true)).toBe(true);
    expect(await saveBeforeClosing(() => '', async () => true)).toBe(true);
    expect(await saveBeforeClosing(() => 'a = 1', async () => false)).toBe(false);
  });

  it('keeps it open when more was typed while it was written', async () => {
    let text = 'a = 1';
    let written!: (saved: boolean) => void;
    const closing = saveBeforeClosing(() => text, () => new Promise((resolve) => (written = resolve)));
    text = 'a = 12';
    written(true);
    expect(await closing).toBe(false);
  });
});

describe('closing the window with edited files', () => {
  const file = (name: string): UnsavedFile => ({ name, folder: '/srv' });
  const question = () => useDialogStore.getState().queue[0];
  const answer = (value: string | boolean | null) => useDialogStore.getState().resolveHead(value);

  afterEach(() => vi.unstubAllGlobals());

  it('tells the desktop shell about the first edited file and after the last one', () => {
    const setUnsavedFiles = vi.fn();
    vi.stubGlobal('window', { muxusDesktop: { setUnsavedFiles } });
    noteUnsavedFiles('a', false);
    noteUnsavedFiles('a', true);
    noteUnsavedFiles('b', true);
    noteUnsavedFiles('a', false);
    expect(setUnsavedFiles.mock.calls).toEqual([[true]]);
    noteUnsavedFiles('b', false);
    expect(setUnsavedFiles.mock.calls).toEqual([[true], [false]]);
  });

  it('asks about the files of every tab, and not about one that a question open before it dealt with', async () => {
    const files = { a: [file('a.conf')], b: [file('b.conf')] };
    const cleanups = (['a', 'b'] as const).map((tabId) =>
      registerRemoteEditor(tabId, { closeActive: () => false, unsaved: () => files[tabId] }),
    );
    const first = confirmAction({ title: 'Discard changes to b.conf?' });
    const leaving = confirmDiscardAllRemoteEditors();
    files.b = [];
    answer(true);
    expect(await first).toBe(true);
    await vi.waitFor(() => expect(question()).toMatchObject({ title: 'Discard changes to a.conf?' }));
    answer(true);
    expect(await leaving).toBe(true);
    for (const cleanup of cleanups) cleanup();
  });
});
