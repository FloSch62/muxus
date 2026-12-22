import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../../server/src/app.js';
import { resolveConfig } from '../../../server/src/config.js';

const TOKEN = 'workspace-test-token';
let app: Awaited<ReturnType<typeof buildApp>>['app'];

beforeEach(async () => {
  ({ app } = await buildApp(
    resolveConfig({
      token: TOKEN,
      databasePath: ':memory:',
      openBrowser: false,
      prettyLogs: false,
      staticRoot: '/path/that/does/not/exist',
    }),
  ));
});

afterEach(async () => {
  await app.close();
});

function auth() {
  return { authorization: `Bearer ${TOKEN}` };
}

const layout = {
  version: 1,
  root: {
    id: 'split-1',
    type: 'split',
    direction: 'horizontal',
    ratio: 0.55,
    children: [
      {
        id: 'pane-1',
        type: 'pane',
        activeTabId: 'terminal-1',
        tabs: [
          {
            id: 'terminal-1',
            kind: 'terminal',
            title: 'Production',
            profile: { kind: 'ssh', target: 'production' },
            cwdHint: '/srv/app',
            autoTitle: 'production',
            pinned: true,
            offerReconnect: true,
          },
        ],
      },
      {
        id: 'pane-2',
        type: 'pane',
        activeTabId: 'sftp-1',
        tabs: [
          { id: 'monitor-1', kind: 'monitor', title: 'Graphs', autoTitle: 'Host monitor', pinned: true },
          { id: 'hosts-1', kind: 'hosts', title: 'Hosts' },
          {
            id: 'sftp-1',
            kind: 'sftp',
            title: 'Logs',
            connection: { source: 'openssh', id: 'production' },
            path: '/var/log',
          },
        ],
      },
    ],
  },
  activePaneId: 'pane-1',
} as const;

describe('workspace routes', () => {
  it('requires the per-run API credential', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/workspaces' });
    expect(response.statusCode).toBe(401);
  });

  it('round-trips a versioned pane tree without claiming to resume sessions', async () => {
    const save = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Daily work', layout },
    });
    expect(save.statusCode).toBe(200);
    const saved = save.json();

    const read = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${saved.id}`,
      headers: auth(),
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      id: saved.id,
      name: 'Daily work',
      layout,
      multiExecGroups: [],
      isLocked: false,
      isStartup: false,
    });

    const list = await app.inject({ method: 'GET', url: '/api/workspaces', headers: auth() });
    expect(list.json().workspaces).toEqual([
      expect.objectContaining({ id: saved.id, name: 'Daily work' }),
    ]);
    expect(list.json().workspaces[0]).not.toHaveProperty('layout');

    const latest = await app.inject({
      method: 'GET',
      url: '/api/workspaces/latest',
      headers: auth(),
    });
    expect(latest.json()).toEqual({
      workspace: expect.objectContaining({ id: saved.id, name: 'Daily work', layout }),
    });
  });

  it('allocates implicit default workspace names on the server', async () => {
    const first = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Workspace 1', layout },
    });
    expect(first.statusCode).toBe(200);

    const [second, third] = await Promise.all([
      app.inject({
        method: 'PUT',
        url: '/api/workspaces',
        headers: auth(),
        payload: { name: 'Workspace 2', allocateDefaultName: true, layout },
      }),
      app.inject({
        method: 'PUT',
        url: '/api/workspaces',
        headers: auth(),
        payload: { name: 'Workspace 2', allocateDefaultName: true, layout },
      }),
    ]);

    expect([second.statusCode, third.statusCode]).toEqual([200, 200]);
    expect(new Set([second.json().name, third.json().name])).toEqual(
      new Set(['Workspace 2', 'Workspace 3']),
    );
  });

  it('says when a workspace was used in UTC, not in a time without a zone', async () => {
    const before = Math.floor(Date.now() / 1000) * 1000;
    const { id } = (
      await app.inject({
        method: 'PUT',
        url: '/api/workspaces',
        headers: auth(),
        payload: { name: 'Shift', layout },
      })
    ).json<{ id: string }>();
    await app.inject({ method: 'POST', url: `/api/workspaces/${id}/open`, headers: auth() });
    const listed = (
      await app.inject({ method: 'GET', url: '/api/workspaces', headers: auth() })
    ).json<{ workspaces: { createdAt: string; updatedAt: string; lastOpenedAt: string }[] }>();
    const { createdAt, updatedAt, lastOpenedAt } = listed.workspaces[0]!;
    for (const time of [createdAt, updatedAt, lastOpenedAt]) {
      expect(time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(Date.parse(time)).toBeGreaterThanOrEqual(before);
      expect(Date.parse(time)).toBeLessThanOrEqual(Date.now());
    }
  });

  it('renames, opens, and configures a startup workspace', async () => {
    const save = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        name: 'Daily work',
        layout: {
          ...layout,
          root: {
            ...layout.root,
            children: [
              {
                ...layout.root.children[0],
                tabs: [
                  ...layout.root.children[0].tabs,
                  {
                    id: 'terminal-2',
                    kind: 'terminal',
                    title: 'Staging',
                    profile: { kind: 'ssh', target: 'staging' },
                    offerReconnect: true,
                  },
                ],
              },
              layout.root.children[1],
            ],
          },
        },
        multiExecGroups: [
          { id: 'routers', name: 'Routers', tabIds: ['terminal-1', 'terminal-2'] },
        ],
      },
    });
    const id = save.json().id as string;

    const rename = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${id}`,
      headers: auth(),
      payload: { name: 'Operations' },
    });
    expect(rename.statusCode).toBe(200);
    expect(rename.json()).toMatchObject({
      name: 'Operations',
      multiExecGroups: [{ id: 'routers', name: 'Routers' }],
    });

    const startup = await app.inject({
      method: 'PUT',
      url: '/api/workspaces/startup',
      headers: auth(),
      payload: { id },
    });
    expect(startup.statusCode).toBe(200);
    expect(startup.json().workspace).toMatchObject({ id, isStartup: true });

    const open = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${id}/open`,
      headers: auth(),
    });
    expect(open.statusCode).toBe(200);
    expect(open.json().lastOpenedAt).toBeDefined();

    const readStartup = await app.inject({
      method: 'GET',
      url: '/api/workspaces/startup',
      headers: auth(),
    });
    expect(readStartup.json().workspace).toMatchObject({ id, name: 'Operations' });

    const clearStartup = await app.inject({
      method: 'PUT',
      url: '/api/workspaces/startup',
      headers: auth(),
      payload: { id: null },
    });
    expect(clearStartup.statusCode).toBe(200);
    expect(clearStartup.json()).toEqual({ workspace: null });
    const clearedStartup = await app.inject({
      method: 'GET',
      url: '/api/workspaces/startup',
      headers: auth(),
    });
    expect(clearedStartup.json()).toEqual({ workspace: null });
  });

  it('locks and unlocks a workspace', async () => {
    const save = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Stable startup', layout },
    });
    const id = save.json().id as string;

    const lock = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${id}`,
      headers: auth(),
      payload: { isLocked: true },
    });
    expect(lock.statusCode).toBe(200);
    expect(lock.json()).toMatchObject({ id, isLocked: true, layout });

    const list = await app.inject({
      method: 'GET',
      url: '/api/workspaces',
      headers: auth(),
    });
    expect(list.json().workspaces).toEqual([
      expect.objectContaining({ id, isLocked: true }),
    ]);

    const blockedAutoSave = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        id,
        name: 'Stable startup',
        layout: { version: 1, root: null },
      },
    });
    expect(blockedAutoSave.statusCode).toBe(409);
    expect(blockedAutoSave.json()).toEqual({
      code: 'workspace-locked',
      message: expect.stringContaining('is locked'),
    });

    const explicitSave = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        id,
        name: 'Stable startup',
        layout: { version: 1, root: null },
        overwriteLocked: true,
      },
    });
    expect(explicitSave.statusCode).toBe(200);
    expect(explicitSave.json()).toMatchObject({
      id,
      isLocked: true,
      layout: { version: 1, root: null },
    });

    const unlock = await app.inject({
      method: 'PATCH',
      url: `/api/workspaces/${id}`,
      headers: auth(),
      payload: { isLocked: false },
    });
    expect(unlock.statusCode).toBe(200);
    expect(unlock.json()).toMatchObject({ id, isLocked: false });
  });

  it('deletes a workspace and clears its startup selection', async () => {
    const save = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Temporary', layout },
    });
    const id = save.json().id as string;
    await app.inject({
      method: 'PUT',
      url: '/api/workspaces/startup',
      headers: auth(),
      payload: { id },
    });

    const deleted = await app.inject({
      method: 'DELETE',
      url: `/api/workspaces/${id}`,
      headers: auth(),
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ deleted: true });

    const read = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${id}`,
      headers: auth(),
    });
    expect(read.statusCode).toBe(404);

    const startup = await app.inject({
      method: 'GET',
      url: '/api/workspaces/startup',
      headers: auth(),
    });
    expect(startup.json()).toEqual({ workspace: null });
  });

  it('prevents stale windows from renaming or recreating a deleted workspace', async () => {
    const save = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Authoritative name', layout },
    });
    const id = save.json().id as string;

    const staleLayoutSave = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        id,
        name: 'Stale window name',
        layout: { version: 1, root: null },
      },
    });
    expect(staleLayoutSave.statusCode).toBe(200);
    expect(staleLayoutSave.json()).toMatchObject({
      id,
      name: 'Authoritative name',
      layout: { version: 1, root: null },
    });

    await app.inject({
      method: 'DELETE',
      url: `/api/workspaces/${id}`,
      headers: auth(),
    });
    const staleSaveAfterDelete = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        id,
        name: 'Stale window name',
        layout: { version: 1, root: null },
      },
    });
    expect(staleSaveAfterDelete.statusCode).toBe(404);
    expect(staleSaveAfterDelete.json()).toEqual({
      code: 'workspace-not-found',
      message: 'workspace not found',
    });

    const idempotentCreate = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        id,
        createIfMissing: true,
        name: 'Recreated intentionally',
        layout: { version: 1, root: null },
      },
    });
    expect(idempotentCreate.statusCode).toBe(200);
    expect(idempotentCreate.json()).toMatchObject({ id, name: 'Recreated intentionally' });

    const repeatedCreate = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        id,
        createIfMissing: true,
        name: 'Must not replace the existing workspace',
        layout,
      },
    });
    expect(repeatedCreate.statusCode).toBe(200);
    expect(repeatedCreate.json()).toMatchObject({
      id,
      name: 'Recreated intentionally',
      layout: { version: 1, root: null },
    });
  });

  it('returns null when there is no latest workspace', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/workspaces/latest',
      headers: auth(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ workspace: null });
  });

  it('keeps a tiled window tiling and rejects an unknown tiling', async () => {
    const save = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Tiled', layout: { ...layout, tiling: 'rows' } },
    });
    expect(save.statusCode).toBe(200);
    const read = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${save.json().id}`,
      headers: auth(),
    });
    expect(read.json().layout).toMatchObject({ tiling: 'rows' });

    const unknown = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Odd', layout: { ...layout, tiling: 'grid' } },
    });
    expect(unknown.statusCode).toBe(400);
  });

  it('keeps the tab views of a window and rejects ones out of bounds', async () => {
    const view = { tabIds: ['terminal-1'], share: 0.35, front: 'terminal-1' };
    const tabViews = [view, { tabIds: ['terminal-2', 'terminal-3'], share: 0.65 }];
    const save = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Tab views', layout: { ...layout, tabViews } },
    });
    expect(save.statusCode).toBe(200);
    const read = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${save.json().id}`,
      headers: auth(),
    });
    expect(read.json().layout.tabViews).toEqual(tabViews);

    const odd = [
      [{ ...view, share: 0.99 }],
      [{ ...view, share: 0 }],
      [{ ...view, tabIds: [''] }],
      [{ ...view, front: '' }],
      [view, view, view, view, view],
      view,
    ];
    for (const bad of odd) {
      const refused = await app.inject({
        method: 'PUT',
        url: '/api/workspaces',
        headers: auth(),
        payload: { name: 'Odd', layout: { ...layout, tabViews: bad } },
      });
      expect(refused.statusCode).toBe(400);
    }
  });

  it('rejects invalid split dimensions', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        name: 'Broken',
        layout: {
          ...layout,
          root: { ...layout.root, ratio: 0.99 },
        },
      },
    });
    expect(response.statusCode).toBe(400);
  });

  it('rejects multi-exec groups with dangling terminal references', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: {
        name: 'Broken group',
        layout,
        multiExecGroups: [
          { id: 'routers', name: 'Routers', tabIds: ['terminal-1', 'missing'] },
        ],
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/unknown terminal tab/);
  });

  it('rejects ambiguous or dangling workspace identifiers', async () => {
    const duplicate = {
      ...layout,
      root: {
        ...layout.root,
        children: [
          layout.root.children[0],
          { ...layout.root.children[1], id: layout.root.children[0].id },
        ],
      },
    };
    const duplicateResponse = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Duplicate panes', layout: duplicate },
    });
    expect(duplicateResponse.statusCode).toBe(400);
    expect(duplicateResponse.json().message).toMatch(/duplicate workspace node id/);

    const dangling = { ...layout, activePaneId: 'missing-pane' };
    const danglingResponse = await app.inject({
      method: 'PUT',
      url: '/api/workspaces',
      headers: auth(),
      payload: { name: 'Dangling focus', layout: dangling },
    });
    expect(danglingResponse.statusCode).toBe(400);
    expect(danglingResponse.json().message).toMatch(/active pane.*does not exist/);
  });
});
