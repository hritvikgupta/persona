'use client';

import { useEffect, useRef } from 'react';
import { useAgentContext } from './AgentProvider';
import type {
  ScreenActions,
  ScreenActionHandlers,
  ScreenRegistration,
} from './types';

export interface UseScreenActionsOptions {
  /** Must match the wrapped component's `componentId`. */
  componentId: string;
  /**
   * Free-form action manifest. Keys are semantic action names the agent will
   * see (`openThread`, `goToDate`, `addRow`, `composeReply`, …). Each entry
   * carries a `description` and an optional `argSchema` — both are sent to
   * the agent verbatim in the system prompt.
   */
  actions: ScreenActions;
  /**
   * Handler implementations keyed by the same names as `actions`. Latest
   * closures are captured by ref, so passing fresh inline functions every
   * render is safe.
   */
  handlers: ScreenActionHandlers;
}

/**
 * Register a free-form action surface on the active AgentProvider. The
 * Copilot agent invokes any action via `invoke_action({ name, args })` and
 * the corresponding handler runs.
 *
 * No fixed verb vocabulary — the component owns the names. The bus only
 * checks that the name was registered.
 */
export function useScreenActions(opts: UseScreenActionsOptions): void {
  const { screenBus } = useAgentContext();

  const handlersRef = useRef<ScreenActionHandlers>(opts.handlers);
  handlersRef.current = opts.handlers;

  // Manifest changes re-register; fresh handler identities don't.
  const manifestKey = JSON.stringify(opts.actions);

  useEffect(() => {
    const proxiedHandlers = new Proxy({} as ScreenActionHandlers, {
      get: (_t, prop: string) => handlersRef.current[prop],
      ownKeys: () => Object.keys(handlersRef.current),
      getOwnPropertyDescriptor: (_t, prop: string) =>
        prop in handlersRef.current
          ? { enumerable: true, configurable: true, value: handlersRef.current[prop] }
          : undefined,
    });
    const slice: ScreenRegistration = {
      componentId: opts.componentId,
      actions: opts.actions,
      actionHandlers: proxiedHandlers,
    };
    return screenBus.register(slice);
    // manifestKey covers shape changes; opts.actions object identity is ignored.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screenBus, opts.componentId, manifestKey]);
}
