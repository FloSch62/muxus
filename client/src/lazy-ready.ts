import { createElement, useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react';

/** A loader that can say, without waiting, what it has loaded. */
export interface RememberingLoader<Module> {
  (): Promise<Module>;
  /** What it loaded, once that has arrived. */
  loaded(): Module | undefined;
}

/** Make a loader remember what it loaded, for {@link lazyReady}. */
export function remembering<Module>(load: () => Promise<Module>): RememberingLoader<Module> {
  let module: Module | undefined;
  const loader = async () => {
    module = await load();
    return module;
  };
  return Object.assign(loader, { loaded: () => module });
}

/**
 * A component whose code is fetched when it is first shown, if nothing asked
 * for it before. It shows its `fallback` until the code is there.
 *
 * Used in place of React's `lazy`, which leaves the waiting to the `Suspense`
 * boundary around it. Once a boundary shows its fallback, React holds the
 * content back for 300 ms so that fallbacks do not flicker, however soon the
 * code arrives. Here it comes from this computer within a few milliseconds, so
 * every menu, dialog and panel opened a third of a second late the first time,
 * and whatever shared its boundary was gone for as long.
 */
export function lazyReady<Module, Props extends object>(
  load: RememberingLoader<Module>,
  component: (module: Module) => ComponentType<Props>,
): ComponentType<Props & { fallback?: ReactNode }> {
  return function Ready({ fallback = null, ...props }: Props & { fallback?: ReactNode }) {
    const [module, setModule] = useState(() => load.loaded());
    const [failure, setFailure] = useState<{ error: unknown }>();
    useLayoutEffect(() => {
      if (module !== undefined) return undefined;
      let shown = true;
      load().then(
        (loaded) => {
          if (shown) setModule(() => loaded);
        },
        (error: unknown) => {
          if (shown) setFailure({ error });
        },
      );
      return () => {
        shown = false;
      };
    }, [module]);
    // The error boundary around it reports it, and its "Try again" loads again.
    if (failure) throw failure.error;
    return module === undefined ? fallback : createElement(component(module), props as unknown as Props);
  };
}
