// Plays the tour in the real client: a pointer that presses the client's own
// controls and keys that go through its own inputs. All of it runs on one
// clock, so pausing holds a glide or a half-typed word exactly where it is.

/** Thrown into a chapter that was left. Not an error. */
export const LEFT = Symbol('left');

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const middle = ({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 });
const ease = t => t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
/** The first match on screen now, if there is one. */
export const seen = (selector, text) => [...document.querySelectorAll(selector)].find(element =>
  element.getClientRects().length > 0 && (!text || element.textContent.trim().startsWith(text)));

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

    /** Wait for something to become true. With no limit it waits for the visitor. */
    async until(check, limit = Infinity) {
      for (let waited = 0; ; waited += 60) {
        const result = check();
        if (result) return result;
        if (waited > limit) throw new Error('The tour did not find what it waited for: ' + check);
        await actor.wait(60);
      }
    },

    /** The first visible match, as soon as there is one. */
    async find(selector, text) {
      return actor.until(typeof selector === 'function' ? selector : () => seen(selector, text), 5000).catch(error => {
        throw error === LEFT ? error : new Error('The tour did not find ' + selector + (text ? ' ' + text : ''));
      });
    },

    /** Move to a point that can itself move: the target may still be sliding into place. */
    async glide(target, length, ondraw) {
      const from = position;
      const distance = Math.hypot(target().x - from.x, target().y - from.y);
      pointer.classList.add('is-shown');
      await animate(calm ? 1 : length ?? Math.min(680, 240 + distance * 0.7), t => {
        const to = target();
        place({ x: from.x + (to.x - from.x) * ease(t), y: from.y + (to.y - from.y) * ease(t) });
        ondraw?.(position);
      });
    },

    async moveTo(selector, text) {
      const element = await actor.find(selector, text);
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      await actor.glide(() => middle(element.getBoundingClientRect()));
      hover(element);
      return element;
    },

    async click(selector, text) {
      const element = await actor.moveTo(selector, text);
      await actor.wait(90);
      const event = {
        bubbles: true, cancelable: true, composed: true, view: window, detail: 1,
        clientX: position.x, clientY: position.y, button: 0,
      };
      const pressed = { ...event, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true };
      pointer.classList.add('is-down');
      element.dispatchEvent(new PointerEvent('pointerdown', pressed));
      element.dispatchEvent(new MouseEvent('mousedown', pressed));
      await actor.wait(80);
      pointer.classList.remove('is-down');
      element.dispatchEvent(new PointerEvent('pointerup', { ...pressed, buttons: 0 }));
      element.dispatchEvent(new MouseEvent('mouseup', event));
      element.dispatchEvent(new MouseEvent('click', event));
      hover();
      return element;
    },

    /** Drag something onto a place, given as a function of its box, with the browser's own drag events. */
    async drag(selector, area, label, brisk) {
      const grip = await actor.moveTo(selector);
      const source = grip.closest('[draggable="true"]');
      const dataTransfer = new DataTransfer();
      const fire = (type, on, relatedTarget) => on?.dispatchEvent(new DragEvent(type, {
        bubbles: true, cancelable: true, composed: true, dataTransfer, relatedTarget,
        clientX: position.x, clientY: position.y, screenX: screenX + position.x, screenY: screenY + position.y,
      }));
      const under = () => document.elementFromPoint(position.x, position.y);
      let last;
      const over = () => {
        const next = under();
        // What was left has to hear of it, or it keeps its own drop line.
        if (last && next !== last) fire('dragleave', last, next);
        last = next;
        fire('dragover', next);
      };
      await actor.wait(140);
      pointer.classList.add('is-down', 'is-dragging');
      pointer.querySelector('span').textContent = label;
      try {
        fire('dragstart', source);
        await actor.wait(160);
        await actor.glide(() => middle(area()), brisk ? 800 : 950, over);
        // Rest there, so the preview of the place can be read.
        for (let i = 0; i < (brisk ? 5 : 8); i++) {
          over();
          await actor.wait(70);
        }
        fire('drop', under());
      } finally {
        fire('dragend', source);
        pointer.classList.remove('is-down', 'is-dragging');
        hover();
      }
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
