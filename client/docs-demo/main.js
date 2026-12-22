import './transport.js';
import './style.css';
import controls from './tour.html?raw';
import { usePrefsStore } from '../src/state/prefs.ts';
import { useTabsStore } from '../src/state/tabs.ts';
import { useUiStore } from '../src/state/ui.ts';
import { createTour } from './tour.js';

const frame = window.frameElement;
const phone = innerWidth < 640;
const scale = phone ? Math.min(0.9, innerWidth / 450) : innerHeight < 600 ? 0.9 : 1;
usePrefsStore.setState({
  themeMode: 'dark', webglRenderer: false, notifyOnNewVersion: false,
  monoFontSize: phone ? Math.round(11 / scale) : innerWidth < 1120 ? 13 : 14,
  interfaceZoom: scale,
  restoreScrollback: false,
  monitorIntervalMs: 2000,
  monitorKeptHosts: ['db-01', 'cache-01', 'build-01'].map(alias => 'ssh:' + alias),
  ...(phone && { statusBarItems: ['hostname', 'cpu', 'memory'], monitorColumns: ['cpu', 'memory'] }),
  sidebarFolderStyles: {
    'folder:production': { color: '#ef4444', icon: 'cloud' },
    'folder:production/web': { color: '#3b82f6', icon: 'server' },
    'folder:production/data': { color: '#f97316', icon: 'storage' },
    'folder:lab': { color: '#22c55e', icon: 'lab' },
    'folder:lab/fabric': { color: '#a855f7', icon: 'lan' },
  },
});
document.documentElement.style.setProperty('--demo-scale', scale);
if (phone) {
  const collapse = () => useUiStore.getState().setSidebarPanelOpen(false);
  collapse();
  // Give the selected terminal or editor the whole screen on narrow phones.
  useTabsStore.subscribe((state, last) => {
    if (state.activeId !== last.activeId || state.tabs.some((tab, i) =>
      tab.activeEditorPath && tab.activeEditorPath !== last.tabs[i]?.activeEditorPath
    )) collapse();
  });
}

document.body.insertAdjacentHTML('afterbegin', controls);
const find = selector => document.querySelector(selector);
const expand = find('#expand');

find('#docs').hidden = !!frame;
expand.hidden = !frame;
find('#reset').onclick = () => location.reload();
expand.onclick = () => {
  const full = frame.classList.toggle('is-expanded');
  expand.title = full ? 'Exit full screen' : 'Expand demo';
  expand.setAttribute('aria-label', expand.title);
  expand.querySelector('path').setAttribute('d', full
    ? 'M9 4v5H4m11-5v5h5M4 15h5v5m6 0v-5h5'
    : 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5');
};

const tour = createTour({
  phone,
  onstart() {
    if (!frame?.classList.contains('is-expanded')) frame?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  },
});
window.addEventListener('keydown', event => {
  // The tour presses Escape too, to close a menu it opened.
  if (event.key !== 'Escape' || event.defaultPrevented || !event.isTrusted) return;
  if (['yours', 'trying', 'showing'].includes(tour.state)) return; // Escape is the visitor's to use in the client.
  if (tour.state !== 'idle') tour.stop();
  else if (frame?.classList.contains('is-expanded')) expand.click();
});

// Let the parent page keep its keyboard and scroll position on first render.
if (frame) {
  const release = event => {
    if (event.target.closest('#root')) {
      event.target.blur();
      window.parent.focus();
    }
  };
  document.addEventListener('focusin', release);
  const enable = () => document.removeEventListener('focusin', release);
  document.addEventListener('pointerdown', enable, { once: true });
  document.addEventListener('keydown', enable, { once: true });
}

const ready = useTabsStore.subscribe(state => {
  if (state.tabs.some(tab => tab.status === 'connected')) {
    find('#tour').disabled = find('#hand').disabled = false;
    frame?.dispatchEvent(new Event('muxus-ready'));
    ready();
  }
});
void import('../src/main.tsx');
