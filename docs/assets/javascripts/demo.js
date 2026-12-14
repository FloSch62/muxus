// The demo lives in its own document so its styles and shortcuts stay inside
// Muxus. Keep the recording until the client has mounted its first terminal.
(() => {
  function setup() {
    const preview = document.querySelector('.muxus-preview');
    if (!preview || preview.querySelector('iframe')) return;
    const frame = document.querySelector('#muxus-demo').content.firstElementChild.cloneNode();
    const recording = preview.querySelector('video');
    frame.addEventListener('muxus-ready', () => {
      recording.pause();
      recording.hidden = true;
      preview.classList.add('is-live');
    }, { once: true });
    preview.append(frame);
  }
  if (window.document$) window.document$.subscribe(setup);
  else setup();
})();
