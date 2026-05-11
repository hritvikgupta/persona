'use client';

import { useEffect, useRef } from 'react';
import { useAgentContext } from './AgentProvider';
import type { ScreenRegistration } from './types';

export interface UseScreenStateOptions {
  /** Must match the wrapped component's `componentId`. */
  componentId: string;
  /**
   * Called by the rail at most once per turn. Return any plain JSON-ish
   * snapshot the agent should see — current input values, which dialog is
   * open, which tab is active, derived counts, scroll position, etc.
   *
   * Pass a fresh closure every render; we capture latest by ref.
   */
  state: () => Record<string, unknown>;
}

/**
 * Publish a live state snapshot from a wrapped component. The Copilot rail
 * reads this on every chat turn so the agent has *current* state alongside
 * the source code it already sees in `<component_source>`.
 */
export function useScreenState(opts: UseScreenStateOptions): void {
  const { screenBus } = useAgentContext();
  const ref = useRef(opts.state);
  ref.current = opts.state;

  useEffect(() => {
    const slice: ScreenRegistration = {
      componentId: opts.componentId,
      getState: () => ref.current(),
    };
    return screenBus.register(slice);
  }, [screenBus, opts.componentId]);
}
