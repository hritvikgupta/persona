'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useAgentContext } from './AgentProvider';
import type { ElementRegistry, ScreenRegistration } from './types';

export interface UseElementRegistryOptions {
  /** Must match the wrapped component's `componentId`. */
  componentId: string;
  /** Registry name the agent will see, e.g. `'productCard'`, `'mailThread'`. */
  name: string;
}

export interface ElementRegistryHandle {
  /**
   * Returns a ref callback that records the element under `id`. Use it like:
   *   <div ref={cards.set(product.id)} />
   * On unmount the entry is dropped automatically.
   */
  set: (id: string) => (el: HTMLElement | null) => void;
  /** Direct access to the underlying map (rarely needed). */
  map: ElementRegistry;
}

/**
 * Publish a named registry of (id → live element) pairs. Lets the agent
 * scroll/focus/click any item in a rendered collection without a manifest
 * entry per id.
 *
 * The registry is mounted on the screenBus while this hook is alive and
 * removed on unmount.
 */
export function useElementRegistry(
  opts: UseElementRegistryOptions,
): ElementRegistryHandle {
  const { screenBus } = useAgentContext();
  const mapRef = useRef<ElementRegistry>(new Map());

  useEffect(() => {
    const slice: ScreenRegistration = {
      componentId: opts.componentId,
      elementRegistries: { [opts.name]: mapRef.current },
    };
    return screenBus.register(slice);
  }, [screenBus, opts.componentId, opts.name]);

  const set = useCallback(
    (id: string) => (el: HTMLElement | null) => {
      const m = mapRef.current;
      if (el) m.set(id, el);
      else m.delete(id);
    },
    [],
  );

  return { set, map: mapRef.current };
}
