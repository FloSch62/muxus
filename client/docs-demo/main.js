import './transport.js';
import './style.css';
import controls from './tour.html?raw';
import { HOTKEY_MOD_LABEL } from '../src/platform.ts';
import { usePrefsStore } from '../src/state/prefs.ts';
import { useTabsStore } from '../src/state/tabs.ts';
import { useUiStore } from '../src/state/ui.ts';

const frame = window.frameElement;
const phone = innerWidth < 640;
const scale = phone ? Math.min(0.9, innerWidth / 450) : innerHeight < 600 ? 0.9 : 1;
usePrefsStore.setState({
  themeMode: 'dark', webglRenderer: false, notifyOnNewVersion: false,
  monoFontSize: phone ? Math.round(11 / scale) : innerWidth < 1120 ? 13 : 14,
  interfaceZoom: scale,
  restoreScrollback: false,
  ...(phone && { statusBarItems: ['hostname', 'cpu', 'memory'] }),
  sidebarFolderStyles: {
    'folder:production': { color: '#ef4444', icon: 'cloud' },
    'folder:production/web': { color: '#3b82f6', icon: 'server' },
    'folder:production/data': { color: '#f97316', icon: 'storage' },
    'folder:lab': { color: '#22c55e', icon: 'lab' },
    'folder:lab/fabric': { color: '#a855f7', icon: 'lan' },
  },
});
if (phone) {
  document.documentElement.style.setProperty('--demo-scale', scale);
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
const card = find('#tour-card');
const recording = find('#recording');
const video = find('video');
const tour = find('#tour');
const expand = find('#expand');
const next = find('#next');
const previous = find('#previous');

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

// Use the client's own actions. The terminal, editor and monitors stay usable
// through the tour, and dismissing a step leaves that view open.
function terminal(target) {
  const state = useTabsStore.getState();
  const open = state.tabs.find(tab => tab.profile?.target === target && !tab.tool);
  const id = open?.id ?? state.open({ kind: 'ssh', target }, target);
  state.activate(id);
  state.showTerminal(id);
  return id;
}

const steps = [
  {
    title: 'Open a host',
    description: 'Select db-01 in Sessions to open a tab. On your computer, Muxus lists hosts from ~/.ssh/config here.',
    control: 'Sessions',
    show() {
      terminal('web-01');
      useUiStore.getState().setSidebarView('hosts');
    },
  },
  {
    title: 'Try the terminal',
    description: phone
      ? 'Tap the prompt and type help for sample commands. Run icat to draw the sunset again.'
      : 'Type help for sample commands. Run icat to draw the sunset, or press ' + HOTKEY_MOD_LABEL + 'Shift+Right to split the terminal.',
    show() {
      useUiStore.getState().setSidebarPanelOpen(false);
      terminal('build-01');
    },
  },
  {
    title: 'Edit a remote file',
    description: 'Change README.md and save. Switch back to Terminal and run cat README.md to see your edit.',
    control: 'File browser',
    show() {
      const id = terminal('web-01');
      useUiStore.getState().setSidebarView('files');
      if (phone) useUiStore.getState().setSidebarPanelOpen(false);
      useTabsStore.getState().openEditor(id, '/home/deploy/README.md');
    },
  },
  {
    title: 'Compare hosts',
    description: 'Compare CPU, memory and traffic across open connections. Select a terminal tab to return.',
    control: 'Host monitor',
    show() {
      useUiStore.getState().setSidebarPanelOpen(false);
      useTabsStore.getState().openMonitor();
    },
  },
];

let step;
function show(index) {
  const current = steps[index];
  step = index;
  find('.tour-target')?.classList.remove('tour-target');
  card.hidden = !current;
  tour.querySelector('span').textContent = current ? 'End tour' : 'Take a tour';
  if (!current) return;
  current.show();
  if (current.control) find('#root [aria-label="' + current.control + '"]')?.classList.add('tour-target');
  card.classList.toggle('on-left', !phone && index === 1 && innerWidth >= 1040);
  find('#counter').textContent = (index + 1) + ' / ' + steps.length;
  find('#tour-card h2').textContent = current.title;
  find('#tour-card p').textContent = current.description;
  previous.hidden = index === 0;
  next.textContent = index === steps.length - 1 ? 'Finish' : 'Next →';
}

tour.onclick = () => {
  if (!recording.hidden) {
    video.pause();
    recording.hidden = true;
    show(step);
    return;
  }
  if (card.hidden && !frame?.classList.contains('is-expanded')) frame?.scrollIntoView({ block: 'center' });
  show(card.hidden ? 0 : undefined);
};
find('#stop').onclick = () => show();
previous.onclick = () => show(step - 1);
next.onclick = () => show(step + 1);

find('#watch').onclick = () => {
  card.hidden = true;
  recording.hidden = false;
  tour.querySelector('span').textContent = 'Back to demo';
  const file = usePrefsStore.getState().themeMode === 'light' ? 'tour' : 'tour-dark';
  const src = '../assets/screenshots/' + file + '.mp4';
  if (video.getAttribute('src') !== src || video.error) {
    find('#recording a').href = src;
    find('#recording p').hidden = true;
    video.hidden = false;
    video.poster = '../assets/screenshots/' + file + '-poster.png';
    video.src = src;
  }
  void video.play().catch(() => {}); // The player has native controls.
};
video.onerror = () => {
  video.hidden = true;
  find('#recording p').hidden = false;
};
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (!recording.hidden || !card.hidden) tour.click();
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
    tour.disabled = false;
    frame?.dispatchEvent(new Event('muxus-ready'));
    ready();
  }
});
void import('../src/main.tsx');
