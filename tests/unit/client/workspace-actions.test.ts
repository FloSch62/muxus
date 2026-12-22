import './tab-fixtures.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceSummary } from '@muxus/shared';
import { useDialogStore } from '../../../client/src/state/dialogs.js';
import { useTabsStore } from '../../../client/src/state/tabs.js';
import { useWorkspacesStore } from '../../../client/src/state/workspaces.js';
import { askWorkspaceName, switchWorkspace } from '../../../client/src/workspace-actions.js';
import {
  focusOpenWorkspace,
  openWorkspace,
  renameWorkspace,
  saveWorkspaceAs,
} from '../../../client/src/workspace-persistence.js';

vi.mock('../../../client/src/tab-focus.js', () => ({ focusActiveTabIfLost: vi.fn() }));
vi.mock('../../../client/src/workspace-persistence.js', async (original) => ({
  ...(await original<object>()),
  focusOpenWorkspace: vi.fn(() => false),
  openWorkspace: vi.fn(async (id: string) => ({ id, name: id })),
  renameWorkspace: vi.fn(async () => undefined),
  saveWorkspaceAs: vi.fn(async () => undefined),
}));

const LAB = { id: 'lab', name: 'Lab' } as WorkspaceSummary;
const NIGHT = { id: 'night', name: 'Night' } as WorkspaceSummary;

const question = () => useDialogStore.getState().queue[0];
const answer = (value: boolean | string | null) => useDialogStore.getState().resolveHead(value);

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspacesStore.setState({ workspaces: [LAB, NIGHT], activeId: LAB.id, activeName: LAB.name });
});

const openSession = () => {
  const id = useTabsStore.getState().open({ kind: 'ssh', target: 'web-01' }, 'web-01');
  useTabsStore.getState().update(id, { status: 'connected' });
};

describe('switching to a workspace', () => {
  it('asks first when sessions would end', async () => {
    openSession();
    const refused = switchWorkspace(NIGHT);
    expect(question()).toMatchObject({
      kind: 'confirm',
      title: 'Open “Night”?',
      description: 'This ends 1 live or connecting session.',
    });
    answer(false);
    await refused;
    expect(openWorkspace).not.toHaveBeenCalled();

    const agreed = switchWorkspace(NIGHT);
    answer(true);
    await agreed;
    expect(openWorkspace).toHaveBeenCalledWith('night');
  });

  it('opens at once when nothing would end', async () => {
    await switchWorkspace(NIGHT);
    expect(question()).toBeUndefined();
    expect(openWorkspace).toHaveBeenCalledWith('night');
  });

  it('leaves the open one alone, and goes to the window that shows another', async () => {
    openSession();
    await switchWorkspace(LAB);
    vi.mocked(focusOpenWorkspace).mockReturnValueOnce(true);
    await switchWorkspace(NIGHT);
    expect(focusOpenWorkspace).toHaveBeenCalledTimes(1);
    expect(question()).toBeUndefined();
    expect(openWorkspace).not.toHaveBeenCalled();
  });
});

describe('naming a workspace', () => {
  it('saves a copy under the name given, and nothing when dismissed', async () => {
    const dismissed = askWorkspaceName({ kind: 'save-as' });
    expect(question()).toMatchObject({ kind: 'prompt', initialValue: 'Lab copy', confirmLabel: 'Save' });
    answer(null);
    await dismissed;
    expect(saveWorkspaceAs).not.toHaveBeenCalled();

    const named = askWorkspaceName({ kind: 'save-as' });
    answer('Lab 2');
    await named;
    expect(saveWorkspaceAs).toHaveBeenCalledWith('Lab 2');
  });

  it('starts a rename from the present name', async () => {
    const renamed = askWorkspaceName({ kind: 'rename', id: 'lab', previousName: 'Lab' });
    expect(question()).toMatchObject({ kind: 'prompt', initialValue: 'Lab', confirmLabel: 'Rename' });
    answer('Laboratory');
    await renamed;
    expect(renameWorkspace).toHaveBeenCalledWith('lab', 'Laboratory');
  });
});
