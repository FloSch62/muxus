import { createElement, lazy, useState, type ComponentType, type LazyExoticComponent } from 'react';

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
 * `lazy` for code that is fetched ahead of its first use.
 *
 * On its first render React asks a lazy component for its code and is handed
 * a promise. It then shows the fallback of the boundary around the component
 * and holds the content back for a third of a second so that fallbacks do not
 * flicker, even when the code arrived long before. Where the code is there,
 * this renders the component itself, in the same pass.
 */
export function lazyReady<Module, Props extends object>(
  load: RememberingLoader<Module>,
  component: (module: Module) => ComponentType<Props>,
): ComponentType<Props> {
  const Lazy = lazy(() => load().then((loaded) => ({ default: component(loaded) })));
  return function Ready(props: Props) {
    // Decided when it is first shown: another component under one that is shown would start it over.
    const [Component] = useState<ComponentType<Props> | LazyExoticComponent<ComponentType<Props>>>(() => {
      const module = load.loaded();
      return module === undefined ? Lazy : component(module);
    });
    return createElement(Component, props);
  };
}
