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
  /** The visitor does the steps, instead of watching them. */
  let hands = false;
  let step;
  let asked = false;
  /** Counts what was started, so that whatever was left knows it. */
  let run = 0;
  // idle, playing, paused, yours (the visitor took over), ended (a chapter), done,
  // trying (the visitor does a step) or showing (the tour does it for them)
  let state = 'idle';

  find('#tour .time').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  const buttons = list.map((chapter, i) => {
    const button = document.createElement('button');
    button.append(document.createElement('i'), chapter.name);
    button.onclick = () => go(i);
    find('#chapters').append(button);
    return button;
  });

  const tagged = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  /** Backquotes in the text mark what to type. */
  function caption(title, text, keys = []) {
    find('.caption h2').textContent = title;
    find('.caption p').replaceChildren(
      ...keys.map(key => tagged('kbd', key)),
      ...text.split('`').map((part, i) => i % 2 ? tagged('code', part) : part),
    );
  }

  function set(next, done = false) {
    state = next;
    const running = next === 'playing';
    // The clock also runs while the visitor does a step: it watches for the result.
    if (running || next === 'trying' || next === 'showing') actor.play();
    else actor.pause();
    // While the tour acts, the pointer on screen is the tour's.
    pointer.hidden = !['playing', 'paused', 'showing'].includes(next);
    bar.dataset.state = next;
    toggle.title = running ? 'Pause' : next === 'done' ? 'Play again' : 'Play';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.querySelector('path').setAttribute('d', running ? PAUSE : PLAY);
    find('#hand span').textContent = next === 'trying' ? 'Show me' : 'Try it yourself';
    // Nothing to be shown between two steps, and no second round by hand on offer.
    find('#hand').disabled = next === 'trying' && !step;
    find('#hand').hidden = next === 'done' && hands;
    find('.caption').classList.toggle('is-done', done);
    find('#previous').disabled = index <= 0;
    buttons.forEach((button, i) => {
      if (i === index) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
      if (i !== index) button.style.setProperty('--played', i < index ? 1 : 0);
    });
    const chapter = list[index];
    if (next === 'yours') caption('Your turn', 'The tour waits. Press play to go on with “' + chapter.name + '”.');
    else if (next === 'done') caption('That was the tour', 'Now it is yours: every host here works.');
    else if (step) caption(chapter.title, step.ask, step.keys);
    else if (chapter) caption(chapter.title, chapter.text, chapter.keys);
    if (next !== 'trying') hideRings();
  }

  // What to press, and where to drop it, while the visitor does a step.
  const rings = { target: find('#tour-target'), place: find('#tour-place') };
  function ring(element, box) {
    element.classList.toggle('is-shown', !!box);
    if (!box) return;
    const zoom = element.currentCSSZoom ?? 1;
    const out = element === rings.target ? 3 : -4;
    element.style.transform = `translate(${(box.left - out) / zoom}px, ${(box.top - out) / zoom}px)`;
    element.style.width = (box.width + 2 * out) / zoom + 'px';
    element.style.height = (box.height + 2 * out) / zoom + 'px';
    element.classList.toggle('is-narrow', box.width < 110);
    element.classList.toggle('is-flat', box.height < 50);
  }
  /** Not where the visitor has opened something else on top of it. */
  function uncovered(target) {
    if (!target) return undefined;
    const { left, top, width, height } = target.getBoundingClientRect();
    const front = document.elementFromPoint(left + width / 2, top + height / 2);
    return front && (target.contains(front) || front.contains(target)) ? target : undefined;
  }
  function hideRings() {
    for (const element of Object.values(rings)) ring(element);
  }

  actor.onframe = () => {
    const chapter = list[index];
    if (!chapter) return;
    const { steps } = chapter;
    const played = hands ? (step ? steps.indexOf(step) : steps.length) / steps.length : actor.time / (chapter.seconds * 1000);
    buttons[index].style.setProperty('--played', Math.min(1, played));
    if (state !== 'trying' || !step) return;
    const target = uncovered(step.target());
    ring(rings.target, target ? target.getBoundingClientRect() : undefined);
    // The client draws the place itself as soon as something is over it.
    ring(rings.place, target && !find('[data-muxus-drop]') ? step.to?.() : undefined);
  };

  /** The visitor does the steps of a chapter, or asks to be shown. */
  async function byHand(steps, mine) {
    let done = steps[0].watch();
    for (const [i, next] of steps.entries()) {
      await attempt(next, done, mine);
      // Watch for the next step from here on: some visitors are faster than the text.
      done = steps[i + 1]?.watch();
      await actor.wait(next.linger ?? 1300);
    }
  }

  async function attempt(next, done, mine) {
    step = next;
    asked = false;
    set('trying');
    step.target()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    while (!done()) {
      if (!asked) {
        await actor.wait(60);
        continue;
      }
      asked = false;
      set('showing');
      try {
        await step.show();
        await actor.until(done, 2500);
      } catch (error) {
        if (run !== mine) throw LEFT;
        // The visitor went on by hand, or changed what this step needs.
        if (error !== LEFT) console.error(error);
      }
      set('trying');
    }
    // Say what this was good for, and leave time to look at it.
    step = undefined;
    set('trying', true);
    hideRings();
  }

  /** Take a chapter from its start. One that follows the last finds its scene set. */
  async function go(i, follows = false) {
    actor.leave();
    const mine = ++run;
    index = i;
    step = undefined;
    clean();
    set(hands ? 'trying' : 'playing');
    const chapter = list[i];
    try {
      if (!follows) await chapter.scene?.();
      await chapter.begin?.();
      if (hands) await byHand(chapter.steps, mine);
      else {
        for (const next of chapter.steps) await next.show();
        await actor.wait(chapter.seconds * 1000 - actor.time);
      }
    } catch (error) {
      if (error === LEFT || run !== mine) return;
      // The visitor changed what this chapter needs. The next one sets its own scene.
      console.error(error);
      return i + 1 < list.length ? go(i + 1) : finish();
    }
    if (calm && !hands && i + 1 < list.length) set('ended');
    else if (i + 1 < list.length) void go(i + 1, true);
    else finish();
  }

  function rest(next, at) {
    actor.leave();
    run++;
    clean();
    step = undefined;
    index = at;
    set(next);
  }
  const finish = () => rest('done', list.length);
  const stop = () => rest('idle', -1);

  const start = (byHand, i = 0) => {
    hands = byHand;
    void go(i);
  };
  toggle.onclick = () => {
    if (state === 'playing') set('paused');
    else if (state === 'paused') set('playing');
    else if (state === 'ended') void go(index + 1, true);
    else if (state === 'done') start(false);
    // The visitor may have moved everything: set the scene again.
    else start(false, index);
  };
  find('#tour').onclick = () => {
    onstart?.();
    start(false);
  };
  find('#hand').onclick = () => {
    if (state === 'trying') asked = true;
    else {
      if (state === 'idle') onstart?.();
      start(true, list[index] ? index : 0);
    }
  };
  find('#previous').onclick = () => void go(Math.max(0, Math.min(index, list.length) - 1));
  find('#next').onclick = () => index + 1 < list.length ? void go(index + 1) : finish();
  find('#stop').onclick = stop;

  // A click or a key in the client takes over at once, and still does what it does.
  const take = event => {
    if (!event.isTrusted || bar.contains(event.target) || event.key === 'Escape') return;
    // Being shown a step ends there. The same step is the visitor's again.
    if (state === 'showing') actor.leave();
    if (state !== 'playing' && state !== 'paused') return;
    actor.leave();
    run++;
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
