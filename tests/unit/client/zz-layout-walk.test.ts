import { afterEach, beforeEach, expect, it } from 'vitest';
import { useTabsStore, type SessionTab } from '../../../client/src/state/tabs.js';
import { workspaceGroupFocus, workspaceRoot } from '../../../client/src/state/tab-groups.js';
import { panesInOrder, serializeWorkspace, type PaneDirection } from '../../../client/src/state/workspace-layout.js';
import { choosePane } from '../../../client/src/pane-actions.js';

const state = useTabsStore.getState;
const host = (title: string) => ({ profile: { kind: 'ssh' as const, target: title }, title });
const saved = () => {
  const { groups, stage, tabs, activePaneId, root } = state();
  const sessions = tabs.filter((tab): tab is SessionTab => tab.profile !== null && tab.tool !== 'new');
  const layout = serializeWorkspace(workspaceRoot(groups!, root, stage), sessions, activePaneId);
  layout.groupFocus = workspaceGroupFocus(groups!, stage);
  return JSON.parse(JSON.stringify(layout)) as typeof layout;
};
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const directions: PaneDirection[] = ['left', 'right', 'up', 'down'];

beforeEach(() => {
  state().restore({ version: 1, root: null });
  state().setGrouped(true);
});
afterEach(() => {
  state().setGrouped(false);
  state().restore({ version: 1, root: null });
});

function check(log: string[]) {
  const { tabs, groups, stage, root, activeId, activePaneId, zoomedPaneId } = state();
  const where = () => `\n${log.slice(-12).join('\n')}`;
  if (!tabs.length) return;
  expect(groups!.length, `one pane per tab${where()}`).toBe(tabs.length);
  expect(new Set(tabs.map((tab) => tab.paneId)).size, `pane ids are unique${where()}`).toBe(tabs.length);
  for (const tab of tabs) {
    const group = groups!.find((item) => item.key === tab.id);
    expect(group && group.focused === tab.id && group.root.id === tab.paneId && group.root.activeTabId === tab.id,
      `tab ${tab.id} has its pane${where()}`).toBe(true);
  }
  expect(stage, `something is on screen${where()}`).toBeTruthy();
  const slots = panesInOrder(stage!).map((leaf) => leaf.id);
  expect(new Set(slots).size, `no tab is on screen twice${where()}`).toBe(slots.length);
  for (const id of slots) expect(tabs.some((tab) => tab.id === id), `slot ${id} is an open tab${where()}`).toBe(true);
  expect(panesInOrder(root).map((leaf) => leaf.activeTabId), `the canvas shows the stage${where()}`).toEqual(slots);
  expect(slots.includes(activeId!), `the tab in focus is on screen${where()}`).toBe(true);
  expect(tabs.find((tab) => tab.id === activeId)?.paneId, `the pane in focus is that tab's${where()}`).toBe(activePaneId);
  if (zoomedPaneId) expect(zoomedPaneId, `a pane that fills the window is the one in focus${where()}`).toBe(activePaneId);
}

it('keeps every tab placeable through any sequence of actions', () => {
  let drops = 0; let most = 0; let zoomedDrops = 0;
  for (let seed = 1; seed <= 400; seed++) {
    state().restore({ version: 1, root: null });
    state().setGrouped(true);
    const rand = random(seed);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)]!;
    const log: string[] = [`seed ${seed}`];
    for (let step = 0; step < 50; step++) {
      const { tabs, activeId, stage } = state();
      const onScreen = stage ? panesInOrder(stage).map((leaf) => leaf.id) : [];
      const action = tabs.length ? Math.floor(rand() * 15) : 0;
      const name = pick(['a', 'b', 'c']);
      const tab = tabs.length ? pick(tabs) : undefined;
      const direction = pick(directions);
      switch (action) {
        case 0: log.push(`open ${name}`); state().openPane(host(name)); break;
        case 1: log.push(`open ${name} ${direction} of focus`); state().openPane(host(name), undefined, { source: activeId!, direction }); break;
        case 2: log.push(`close ${tab!.id}`); state().close(tab!.id); break;
        case 3: case 4: log.push(`click ${tab!.id}`); state().activate(tab!.id); break;
        case 5: { const id = pick(onScreen); log.push(`focus pane of ${id}`); state().focusPane(tabs.find((item) => item.id === id)!.paneId); break; }
        case 6: case 7: case 8: {
          const besideId = pick(onScreen);
          const beside = tabs.find((item) => item.id === besideId)!;
          if (besideId === tab!.id) break;
          log.push(`drop ${tab!.id} ${direction} of ${besideId}`);
          drops++; if (state().zoomedPaneId) zoomedDrops++; most = Math.max(most, tabs.length);
          expect(state().placeTabBeside(tab!.id, beside.paneId, direction), `the drop lands\n${log.slice(-12).join('\n')}`).toBe(true);
          const now = panesInOrder(state().stage!).map((leaf) => leaf.id);
          expect(now.includes(tab!.id) && now.includes(besideId), `both are on screen\n${log.slice(-12).join('\n')}`).toBe(true);
          break;
        }
        case 9: { const id = pick(onScreen); log.push(`hide ${id}`); state().hidePanes([id]); break; }
        case 10: log.push(`show alone ${tab!.id}`); state().showAlone([tab!.id]); break;
        case 11: log.push('zoom'); state().toggleZoom(); break;
        case 12: log.push('reload'); state().restore(saved()); break;
        case 13: {
          log.push(`ask ${direction} of focus`);
          choosePane({ source: activeId!, direction });
          const asking = state().tabs.find((item) => item.id === state().activeId && item.tool === 'new');
          if (asking && rand() < 0.6) { log.push(`fill with ${name}`); state().openPane(host(name), undefined, { source: asking.newPane?.source ?? activeId!, direction }, asking.id); }
          break;
        }
        default: log.push(`close pane in focus`); state().closePane(state().activePaneId); break;
      }
      check(log);
    }
  }
  expect(drops).toBeGreaterThan(1000);
  expect(zoomedDrops).toBeGreaterThan(50);
  expect(most).toBeGreaterThan(8);
});
