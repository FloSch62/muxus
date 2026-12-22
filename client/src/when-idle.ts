/**
 * Do something once the page has a moment, without being in the way of what
 * is on screen: at the latest after four times `delay`, or after `delay`
 * where the browser does not say when it is idle. Returns how to call it off.
 */
export function whenIdle(run: () => void, delay: number): () => void {
  if (typeof window.requestIdleCallback !== 'function') {
    const timer = window.setTimeout(run, delay);
    return () => window.clearTimeout(timer);
  }
  const idle = window.requestIdleCallback(run, { timeout: 4 * delay });
  return () => window.cancelIdleCallback(idle);
}
