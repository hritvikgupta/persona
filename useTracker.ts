'use client';

import { useCallback, useMemo } from 'react';
import { useAgentContext } from './AgentProvider';
import { trackEvent } from './track';
import type { TrackEventPayload } from './types';

export interface AgentTracker {
  variantId: string | null;
  variantName: string | null;
  trackClick: (extra?: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType'>>) => void;
  trackConversion: (
    eventValue?: number,
    extra?: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType' | 'eventValue'>>,
  ) => void;
  trackEvent: (
    eventType: TrackEventPayload['eventType'],
    extra?: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType'>>,
  ) => void;
}

export interface UseAgentTrackerOptions {
  componentId: string;
  variantId?: string | null;
  variantName?: string | null;
  sessionId?: string | null;
  userId?: string | null;
}

export function useAgentTracker(options: UseAgentTrackerOptions): AgentTracker {
  const { apiUrl, apiKey } = useAgentContext();
  const {
    componentId,
    variantId = null,
    variantName = null,
    sessionId = null,
    userId = null,
  } = options;

  const fire = useCallback(
    (
      eventType: TrackEventPayload['eventType'],
      extra: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType'>> = {},
    ) => {
      void trackEvent(apiUrl, apiKey, {
        componentId,
        eventType,
        variantId: extra.variantId ?? variantId,
        variantName: extra.variantName ?? variantName,
        sessionId: extra.sessionId ?? sessionId,
        userId: extra.userId ?? userId,
        eventValue: extra.eventValue,
        profileId: extra.profileId,
        meta: extra.meta,
      });
    },
    [apiUrl, apiKey, componentId, variantId, variantName, sessionId, userId],
  );

  return useMemo<AgentTracker>(
    () => ({
      variantId,
      variantName,
      trackClick: (extra) => fire('click', extra),
      trackConversion: (eventValue, extra) =>
        fire('conversion', { ...(extra ?? {}), eventValue: eventValue ?? 0 }),
      trackEvent: (eventType, extra) => fire(eventType, extra),
    }),
    [fire, variantId, variantName],
  );
}
