'use client';

import { useEffect, useRef } from 'react';
import { useAgentContext } from './AgentProvider';
import type {
  ControlHandlers,
  ControlsManifest,
  ControlRegistration,
} from './types';

export interface UseScreenControlOptions {
  /** Must match the wrapped component's `componentId`. */
  componentId: string;
  /**
   * Static description of every controllable target on this screen. The
   * Copilot prompt receives this verbatim — keep `targetId` keys stable and
   * descriptive (e.g. `searchBar`, `settingsDialog`).
   */
  manifest: ControlsManifest;
  /**
   * Imperative handlers per target/action. Latest closure values are always
   * used; you don't need to memoize.
   */
  handlers: ControlHandlers;
}

/**
 * Register a screen-control surface on the active AgentProvider. The
 * Copilot agent can then call `invoke_control({ targetId, action, value })`
 * via the rail and the matching handler runs.
 *
 * The hook re-registers when `componentId` or the manifest shape changes.
 * Handler identity is captured by ref, so passing fresh closures every
 * render is safe.
 */
export function useScreenControl(opts: UseScreenControlOptions): void {
  const { controlBus } = useAgentContext();
  const handlersRef = useRef<ControlHandlers>(opts.handlers);
  handlersRef.current = opts.handlers;

  const manifestKey = JSON.stringify(opts.manifest);
  const componentId = opts.componentId;

  useEffect(() => {
    const proxiedHandlers = new Proxy({} as ControlHandlers, {
      get: (_t, prop: string) => handlersRef.current[prop],
      ownKeys: () => Object.keys(handlersRef.current),
      getOwnPropertyDescriptor: (_t, prop: string) =>
        prop in handlersRef.current
          ? { enumerable: true, configurable: true, value: handlersRef.current[prop] }
          : undefined,
    });
    const reg: ControlRegistration = {
      componentId,
      manifest: opts.manifest,
      handlers: proxiedHandlers,
    };
    return controlBus.register(reg);
    // manifestKey covers manifest changes; opts.manifest is intentionally not
    // listed to avoid churning on every render with a fresh object literal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controlBus, componentId, manifestKey]);
}
