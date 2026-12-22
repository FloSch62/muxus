// Plays the tour in the real client: a pointer that presses the client's own
// controls and keys that go through its own inputs. All of it runs on one
// clock, so pausing holds a glide or a half-typed word exactly where it is.

/** Thrown into a chapter that was left. Not an error. */
export const LEFT = Symbol('left');

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = t => t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
const visible = element => element.getClientRects().length > 0;

export function createActor(pointer) {
  let playing = false;
  let last = 0;
  let jobs = [];
  let position = { x: innerWidth / 2, y: innerHeight * 0.6 };
  let over;

  function tick(now) {
    if (!playing) return;
    // A hidden tab stops the frames. Go on from there instead of jumping ahead.
    const passed = Math.min(now - last, 100);
    last = now;
    actor.time += passed;
    for (const job of jobs) {
      job.spent += passed;
      const t = Math.min(1, job.spent / job.length);
      job.draw?.(t);
      if (t < 1) continue;
      jobs = jobs.filter(item => item !== job);
      job.resolve();
    }
    actor.onframe?.();
    requestAnimationFrame(tick);
  }

  const animate = (length, draw) => new Promise((resolve, reject) => {
    jobs.push({ length: Math.max(1, length), draw, resolve, reject, spent: 0 });
  });

  function place({ x, y }) {
    position = { x, y };
    // Positions are the window's, and the client can be zoomed.
    const zoom = pointer.currentCSSZoom ?? 1;
    pointer.style.transform = `translate(${x / zoom}px, ${y / zoom}px)`;
  }

  function hover(element) {
    over?.classList.remove('tour-over');
    over = element;
    over?.classList.add('tour-over');
  }

  const actor = {
    /** Time played in this chapter, in ms. */
    time: 0,
    wait: length => animate(length),

    play() {
      if (playing) return;
      playing = true;
      last = performance.now();
      requestAnimationFrame(tick);
    },
    pause() { playing = false; },
    /** Leave the chapter: whatever it waits for never comes. */
    leave() {
      const left = jobs;
      jobs = [];
      for (const job of left) job.reject(LEFT);
      hover();
      actor.time = 0;
    },

    /** The first visible match, as soon as there is one. */
    async find(selector, text) {
      for (let tries = 0; tries < 100; tries++) {
        const found = typeof selector === 'function' ? selector() : [...document.querySelectorAll(selector)]
          .find(element => visible(element) && (!text || element.textContent.trim().startsWith(text)));
        if (found) return found;
        await actor.wait(50);
      }
      throw new Error('The tour did not find ' + selector + (text ? ' ' + text : ''));
    },

    async moveTo(selector, text, at = 0.5) {
      const element = await actor.find(selector, text);
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const from = position;
      const target = () => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return { x: left + width * at, y: top + height / 2 };
      };
      const distance = Math.hypot(target().x - from.x, target().y - from.y);
      pointer.classList.add('is-shown');
      await animate(calm ? 1 : Math.min(720, 260 + distance * 0.75), t => {
        // The target can still be sliding into place.
        const to = target();
        place({ x: from.x + (to.x - from.x) * ease(t), y: from.y + (to.y - from.y) * ease(t) });
      });
      hover(element);
      return element;
    },

    async click(selector, text, at) {
      const element = await actor.moveTo(selector, text, at);
      await actor.wait(110);
      const event = {
        bubbles: true, cancelable: true, composed: true, view: window, detail: 1,
        clientX: position.x, clientY: position.y, button: 0,
      };
      const pressed = { ...event, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
      pointer.classList.add('is-down');
      element.dispatchEvent(new PointerEvent('pointerdown', pressed));
      element.dispatchEvent(new MouseEvent('mousedown', pressed));
      await actor.wait(90);
      pointer.classList.remove('is-down');
      element.dispatchEvent(new PointerEvent('pointerup', { ...pressed, buttons: 0 }));
      element.dispatchEvent(new MouseEvent('mouseup', event));
      element.dispatchEvent(new MouseEvent('click', event));
      hover();
      return element;
    },

    hide() { pointer.classList.remove('is-shown', 'is-down'); },

    /** Press keys as the keyboard would, on whatever listens for them there. */
    press(key, target = document.activeElement ?? document.body, modifiers = {}) {
      const event = { key, bubbles: true, cancelable: true, composed: true, ...modifiers };
      target.dispatchEvent(new KeyboardEvent('keydown', event));
      target.dispatchEvent(new KeyboardEvent('keyup', event));
    },

    async type(text, write, pace = 52) {
      let typed = '';
      for (const char of text) {
        typed += char;
        write(char, typed);
        // Uneven, the way people type.
        await actor.wait(pace * (0.7 + char.charCodeAt(0) * 7 % 10 / 14));
      }
    },
  };
  return actor;
}
