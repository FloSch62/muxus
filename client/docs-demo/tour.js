// The tour's player: the bar above the client, and what its buttons do.
import { themeForMode } from '../src/appearance.ts';
import { usePrefsStore } from '../src/state/prefs.ts';
import { createActor, LEFT } from './actor.js';
import { createChapters } from './chapters.js';

const PAUSE = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';
const PLAY = 'M7 4.5v15l12-7.5z';
const find = selector => document.querySelector(selector);

export function createTour({ phone, onstart }) {
  const bar = find('#demo-bar');
  const toggle = find('#toggle');
  const pointer = find('#tour-pointer');
  pointer.classList.toggle('is-touch', phone);
  const actor = createActor(pointer);
  const { list, clean } = createChapters(actor, { phone });
  // Chapters do not follow each other by themselves where motion is unwanted.
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const seconds = Math.round(list.reduce((sum, chapter) => sum + chapter.seconds, 0));
  let index = -1;
  // idle, playing, paused, yours (the visitor took over), ended (a chapter) or done
  let state = 'idle';

  find('#tour .time').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const buttons = list.map((chapter, i) => {
    const button = document.createElement('button');
    button.append(document.createElement('i'), chapter.name);
    button.onclick = () => go(i);
    find('#chapters').append(button);
    return button;
  });

  function caption(title, text, keys = []) {
    find('.caption h2').textContent = title;
    find('.caption p').replaceChildren(...keys.map(key => {
      const cap = document.createElement('kbd');
      cap.textContent = key;
      return cap;
    }), text);
  }

  function set(next) {
    state = next;
    const running = next === 'playing';
    if (running) actor.play();
    else actor.pause();
    // While it plays, the pointer on screen is the tour's.
    pointer.hidden = !running && next !== 'paused';
    bar.dataset.state = next;
    toggle.title = running ? 'Pause' : next === 'done' ? 'Play again' : 'Play';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.querySelector('path').setAttribute('d', running ? PAUSE : PLAY);
    find('#previous').disabled = index <= 0;
    buttons.forEach((button, i) => {
      if (i === index) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
      if (i !== index) button.style.setProperty('--played', i < index ? 1 : 0);
    });
    const chapter = list[index];
    if (next === 'yours') caption('Your turn', 'The tour waits. Press play to go on with “' + chapter.name + '”.');
    else if (next === 'done') caption('That was the tour', 'Now it is yours: every host here works.');
    else if (chapter) caption(chapter.title, chapter.text, chapter.keys);
  }

  actor.onframe = () => {
    const chapter = list[index];
    buttons[index]?.style.setProperty('--played', Math.min(1, actor.time / (chapter.seconds * 1000)));
  };

  /** Play a chapter from its start. One that follows the last finds its scene set. */
  async function go(i, follows = false) {
    actor.leave();
    index = i;
    clean();
    set('playing');
    const chapter = list[i];
    try {
      if (!follows || i === 0) await chapter.scene();
      await chapter.play();
      await actor.wait(chapter.seconds * 1000 - actor.time);
    } catch (error) {
      if (error === LEFT) return;
      // The visitor changed what this chapter needs. The next one sets its own scene.
      console.error(error);
      follows = false;
      if (i + 1 < list.length) return go(i + 1);
    }
    if (calm && i + 1 < list.length) set('ended');
    else if (i + 1 < list.length) void go(i + 1, true);
    else finish();
  }

  function finish() {
    actor.leave();
    clean();
    index = list.length;
    set('done');
  }

  function stop() {
    actor.leave();
    clean();
    index = -1;
    set('idle');
  }

  toggle.onclick = () => {
    if (state === 'playing') set('paused');
    else if (state === 'paused') set('playing');
    else if (state === 'ended') void go(index + 1, true);
    else if (state === 'done') void go(0);
    // The visitor may have moved everything: set the scene again.
    else void go(index);
  };
  find('#tour').onclick = () => {
    onstart?.();
    void go(0);
  };
  find('#previous').onclick = () => void go(Math.max(0, Math.min(index, list.length) - 1));
  find('#next').onclick = () => index + 1 < list.length ? void go(index + 1) : finish();
  find('#stop').onclick = stop;

  // A click or a key in the client takes over at once, and still does what it does.
  const take = event => {
    if (!event.isTrusted || bar.contains(event.target)) return;
    if (state !== 'playing' && state !== 'paused') return;
    if (event.key === 'Escape') return;
    actor.leave();
    set('yours');
  };
  window.addEventListener('pointerdown', take, true);
  window.addEventListener('keydown', take, true);

  // The bar wears the client's theme, also when the visitor picks another one.
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const paint = () => {
    const prefs = usePrefsStore.getState();
    const mode = prefs.themeMode === 'os' ? (dark.matches ? 'dark' : 'light') : prefs.themeMode;
    const theme = themeForMode(prefs, mode);
    const colors = {
      bar: theme.sidebar, ink: theme.text, muted: theme.muted, accent: theme.primary,
      'on-accent': mode === 'dark' ? theme.sidebar : theme.paper,
    };
    for (const [name, color] of Object.entries(colors)) document.body.style.setProperty('--' + name, color);
  };
  // The client's dialogs open below the bar, which stays lit and usable.
  new ResizeObserver(() => {
    const height = bar.getBoundingClientRect().height / (document.body.currentCSSZoom ?? 1);
    document.body.style.setProperty('--bar-height', height + 'px');
  }).observe(bar);
  usePrefsStore.subscribe(paint);
  dark.addEventListener('change', paint);
  paint();

  return { stop, get state() { return state; } };
}
