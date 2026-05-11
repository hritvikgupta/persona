'use client';

import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { useAgentContext } from './AgentProvider';
import { dedupedFetch } from './cache';
import type { AgentConfig, WithAgentProps, PersonalizeResponse, TrackEventPayload } from './types';
import { trackEvent } from './track';

export { AgentConfig, WithAgentProps };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Walks up from a click target to find the closest interactive element. Used
// for auto-instrumented click tracking — buttons, anchors, role="button", and
// anything explicitly marked `data-track`. Returns null for clicks on plain
// content (text, images without a button/link wrapper, etc.).
function findInteractiveAncestor(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof Element)) return null;
  return node.closest<HTMLElement>(
    'button, a[href], [role="button"], [data-track], [data-conversion]',
  );
}

function describeInteractive(el: HTMLElement): Record<string, unknown> {
  const meta: Record<string, unknown> = {
    tag: el.tagName.toLowerCase(),
    text: (el.textContent || '').trim().slice(0, 120) || undefined,
  };
  const href = (el as HTMLAnchorElement).href;
  if (href) meta.href = href;
  const id = el.id;
  if (id) meta.elementId = id;
  const track = el.getAttribute('data-track');
  if (track) meta.track = track;
  const cta = el.getAttribute('data-cta');
  if (cta) meta.cta = cta;
  return meta;
}

function matchUrlFor(personalizeUrl: string): string {
  return personalizeUrl.replace(/\/personalize\/?$/, '/match');
}

/**
 * Higher-order component that automatically personalizes a React component
 * by fetching prop overrides from your Personalayout backend.
 *
 * @example
 * const PersonalizedHero = withAgent(HeroSection, {
 *   componentId: 'hero-v1',
 * });
 *
 * <PersonalizedHero userData={{ plan: 'pro', industry: 'ecommerce' }} />
 */
export function withAgent<P extends object>(
  WrappedComponent: React.ComponentType<P>,
  config: AgentConfig<P>
) {
  const {
    componentId,
    mode = 'adaptive',
    matchThreshold,
    fallbackToAdaptive,
    skill,
    editableElements,
    mapOverrides,
    mock,
    fallback,
    onError,
    onSuccess,
    onLoadingChange,
  } = config;

  return function AgentWrappedComponent(
    props: P & WithAgentProps
  ): React.ReactElement | null {
    const { userData, ...restProps } = props;
    const { apiUrl, apiKey, timeout, retries, copilotBus } = useAgentContext();
    // Stable ref to the latest props so the copilot subscription can
    // type-check incoming patches against current values without becoming
    // stale across re-renders.
    const propsRef = useRef<P & WithAgentProps>(props);
    propsRef.current = props;

    const [state, setState] = useState<'idle' | 'loading' | 'success' | 'error'>(
      'idle'
    );
    const [overrides, setOverrides] = useState<Partial<P>>({});
    const [variant, setVariant] = useState<{ variantId: string | null; variantName: string | null }>(
      { variantId: null, variantName: null },
    );
    const abortRef = useRef<AbortController | null>(null);
    const isMountedRef = useRef(true);
    const trackedImpressionRef = useRef<string | null>(null);
    // Dedupe auto-tracked clicks and conversions per (variant + element) for
    // the lifetime of this mounted instance. A user repeat-clicking the same
    // CTA otherwise inflates that variant's CTR/CVR above 100%, which makes
    // the leaderboard meaningless. The programmatic `agent.trackClick` /
    // `agent.trackConversion` API stays unfiltered — those calls are
    // explicit and the developer owns the semantics.
    const trackedClicksRef = useRef<Set<string>>(new Set());
    const trackedConversionsRef = useRef<Set<string>>(new Set());

    const userDataObj = isPlainObject(userData) ? userData : {};
    const sessionId =
      typeof userDataObj.sessionId === 'string' ? userDataObj.sessionId : null;
    const userId =
      typeof userDataObj.userId === 'string'
        ? userDataObj.userId
        : typeof userDataObj.id === 'string'
        ? userDataObj.id
        : null;

    const fireTrack = useCallback(
      (
        eventType: TrackEventPayload['eventType'],
        extra: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType'>> = {},
      ) => {
        void trackEvent(apiUrl, apiKey, {
          componentId,
          eventType,
          variantId: extra.variantId ?? variant.variantId,
          variantName: extra.variantName ?? variant.variantName,
          sessionId: extra.sessionId ?? sessionId,
          userId: extra.userId ?? userId,
          eventValue: extra.eventValue,
          profileId: extra.profileId,
          meta: extra.meta,
        });
      },
      [apiUrl, apiKey, variant.variantId, variant.variantName, sessionId, userId],
    );

    const agent = useMemo(
      () => ({
        variantId: variant.variantId,
        variantName: variant.variantName,
        trackClick: (extra?: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType'>>) =>
          fireTrack('click', extra),
        trackConversion: (
          eventValue?: number,
          extra?: Partial<Omit<TrackEventPayload, 'componentId' | 'eventType' | 'eventValue'>>,
        ) => fireTrack('conversion', { ...(extra ?? {}), eventValue: eventValue ?? 0 }),
      }),
      [fireTrack, variant.variantId, variant.variantName],
    );

    const handleError = useCallback(
      (err: Error) => {
        if (!isMountedRef.current) return;
        setState('error');
        onError?.(err);
        // Always log to console for developer visibility
        console.error(`[withAgent][${componentId}]`, err);
      },
      [onError, componentId]
    );

    const handleSuccess = useCallback(
      (mapped: Partial<P>) => {
        if (!isMountedRef.current) return;
        setOverrides(mapped);
        setState('success');
        onSuccess?.(mapped);
      },
      [onSuccess]
    );

    const fetchPersonalization = useCallback(async () => {
      // Copilot mode: no automatic fetch. Overrides only arrive via the
      // CopilotRail event bus (see the subscription effect below).
      if (mode === 'copilot') {
        setState('idle');
        onLoadingChange?.(false);
        return;
      }

      if (!userData) {
        setState('idle');
        setOverrides({});
        onLoadingChange?.(false);
        return;
      }

      // ── Mock mode (development) ───────────────────────────────
      if (mock !== undefined) {
        onLoadingChange?.(true);
        await new Promise((r) => setTimeout(r, 50)); // mimic micro-task
        const mockOverrides = mock === true ? {} : isPlainObject(mock) ? mock : {};
        const mapped = mapOverrides
          ? mapOverrides(mockOverrides)
          : (mockOverrides as Partial<P>);
        handleSuccess(mapped);
        onLoadingChange?.(false);
        return;
      }

      // ── Real API call ─────────────────────────────────────────
      setState('loading');
      onLoadingChange?.(true);

      const cacheKey = JSON.stringify({
        componentId,
        userData,
        mode,
        matchThreshold,
        fallbackToAdaptive,
        skill,
        editableElements,
      });

      try {
        const data = await dedupedFetch<PersonalizeResponse>(
          cacheKey,
          async () => {
            const controller = new AbortController();
            abortRef.current = controller;

            const timer = setTimeout(() => controller.abort(), timeout);
            let lastErr: Error | null = null;

            for (let attempt = 0; attempt <= (retries ?? 1); attempt++) {
              try {
                const targetUrl = mode === 'predefined' ? matchUrlFor(apiUrl) : apiUrl;
                const res = await fetch(targetUrl, {
                  method: 'POST',
                  signal: controller.signal,
                  headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey,
                  },
                  body: JSON.stringify({
                    componentId,
                    userData,
                    ...(mode === 'predefined' && { threshold: matchThreshold }),
                    ...(skill !== undefined && { skill }),
                    ...(editableElements !== undefined && { editableElements }),
                  }),
                });

                clearTimeout(timer);

                if (!res.ok) {
                  const text = await res.text();
                  throw new Error(
                    `Personalization failed (${res.status}): ${text}`
                  );
                }

                const json = (await res.json()) as PersonalizeResponse;

                if (
                  mode === 'predefined' &&
                  fallbackToAdaptive &&
                  (!json?.overrides || Object.keys(json.overrides).length === 0)
                ) {
                  const adaptiveRes = await fetch(apiUrl, {
                    method: 'POST',
                    signal: controller.signal,
                    headers: {
                      'Content-Type': 'application/json',
                      'x-api-key': apiKey,
                    },
                    body: JSON.stringify({
                      componentId,
                      userData,
                      ...(skill !== undefined && { skill }),
                      ...(editableElements !== undefined && { editableElements }),
                    }),
                  });
                  if (!adaptiveRes.ok) {
                    const adaptiveText = await adaptiveRes.text();
                    throw new Error(
                      `Adaptive fallback failed (${adaptiveRes.status}): ${adaptiveText}`
                    );
                  }
                  return (await adaptiveRes.json()) as PersonalizeResponse;
                }

                return json;
              } catch (err: unknown) {
                const errorInstance =
                  err instanceof Error ? err : new Error(String(err));
                lastErr = errorInstance;

                // Don't retry on user abort
                if (errorInstance.name === 'AbortError') throw errorInstance;

                if (attempt < (retries ?? 1)) {
                  const delay = 1000 * Math.pow(2, attempt); // exponential backoff
                  await new Promise((res) => setTimeout(res, delay));
                }
              }
            }

            throw lastErr ?? new Error('Unknown personalization error');
          }
        );

        const rawOverrides = isPlainObject(data?.overrides)
          ? data.overrides
          : {};

        const mapped = mapOverrides
          ? mapOverrides(rawOverrides)
          : (rawOverrides as Partial<P>);

        const resolvedVariantId = data?.variantId ?? null;
        const resolvedVariantName = data?.variantName ?? null;
        if (isMountedRef.current) {
          setVariant({ variantId: resolvedVariantId, variantName: resolvedVariantName });
        }

        // Auto-track impressions for traffic + variant performance.
        // Dedup by variant+component in this mounted instance.
        const variantKey = `${componentId}:${resolvedVariantId ?? 'adaptive'}`;
        if (trackedImpressionRef.current !== variantKey) {
          trackedImpressionRef.current = variantKey;

          void trackEvent(apiUrl, apiKey, {
            componentId,
            eventType: 'impression',
            variantId: resolvedVariantId,
            variantName: resolvedVariantName,
            sessionId,
            userId,
            meta: {
              mode,
              reasoning: data?.reasoning,
              tookMs: data?.tookMs,
            },
          });
        }

        handleSuccess(mapped);
      } catch (err: unknown) {
        handleError(err instanceof Error ? err : new Error(String(err)));
      } finally {
        if (isMountedRef.current) {
          onLoadingChange?.(false);
        }
      }
    }, [
      userData,
      apiUrl,
      apiKey,
      timeout,
      retries,
      mode,
      matchThreshold,
      fallbackToAdaptive,
      mock,
      mapOverrides,
      handleSuccess,
      handleError,
      onLoadingChange,
    ]);

    useEffect(() => {
      isMountedRef.current = true;
      fetchPersonalization();
      return () => {
        isMountedRef.current = false;
        abortRef.current?.abort();
      };
    }, [fetchPersonalization]);

    // Copilot wiring. Always register so the rail can list this component;
    // only subscribe to incoming patches when this instance is in copilot mode.
    useEffect(() => {
      const unregister = copilotBus.register({ componentId, editableElements });
      if (mode !== 'copilot') return unregister;
      const unsubscribe = copilotBus.subscribe(componentId, (patch) => {
        if (!isMountedRef.current) return;
        const incoming = isPlainObject(patch.overrides) ? patch.overrides : {};
        // Drop any key whose incoming value type doesn't match the prop's
        // current shape (array vs object vs primitive). Stops a hallucinated
        // string from blowing up an Array.prototype.map at render time.
        const current = propsRef.current as unknown as Record<string, unknown>;
        const safe: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(incoming)) {
          const cur = current[k];
          if (Array.isArray(cur)) {
            if (!Array.isArray(v)) continue;
          } else if (cur !== null && typeof cur === 'object') {
            if (v === null || typeof v !== 'object' || Array.isArray(v)) continue;
          }
          safe[k] = v;
        }
        const mapped = mapOverrides
          ? mapOverrides(safe)
          : (safe as Partial<P>);
        setOverrides((prev) => ({ ...prev, ...mapped }));
        setState('success');
      });
      return () => {
        unsubscribe();
        unregister();
      };
    }, [copilotBus, mode, mapOverrides]);

    // Render fallback while loading (if provided)
    if (state === 'loading' && fallback !== undefined) {
      return fallback;
    }

    // Merge: default props first, overrides win. Inject `agent` last so the
    // wrapped component can call trackClick/trackConversion programmatically.
    const mergedProps = { ...restProps, ...overrides, agent } as P;

    // Auto-instrumented click + conversion tracking. Capture-phase listener
    // walks from event.target up to the nearest interactive element so the
    // wrapped component doesn't need to wire any handlers itself. Elements
    // tagged `data-conversion` (optionally with `data-conversion-value`) also
    // fire a conversion event automatically.
    const handleAutoClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const interactive = findInteractiveAncestor(e.target);
      if (!interactive) return;
      const meta = describeInteractive(interactive);
      const variantSlot = variant.variantId ?? 'adaptive';
      const elementKey =
        interactive.getAttribute('data-track') ||
        interactive.getAttribute('data-cta') ||
        interactive.id ||
        `${interactive.tagName.toLowerCase()}:${(interactive.textContent || '').trim().slice(0, 40)}`;

      const clickKey = `${variantSlot}::${elementKey}`;
      if (!trackedClicksRef.current.has(clickKey)) {
        trackedClicksRef.current.add(clickKey);
        fireTrack('click', { meta });
      }

      const conversionAttr = interactive.getAttribute('data-conversion');
      if (conversionAttr !== null) {
        const conversionKey = `${variantSlot}::${conversionAttr || elementKey}`;
        if (!trackedConversionsRef.current.has(conversionKey)) {
          trackedConversionsRef.current.add(conversionKey);
          const rawValue =
            interactive.getAttribute('data-conversion-value') ||
            interactive.getAttribute('data-value');
          const eventValue = rawValue ? Number(rawValue) : 0;
          fireTrack('conversion', {
            eventValue: Number.isFinite(eventValue) ? eventValue : 0,
            meta: { ...meta, conversionTag: conversionAttr || true },
          });
        }
      }
    };

    return (
      <div data-adapt-agent-root="" style={{ display: 'contents' }} onClickCapture={handleAutoClick}>
        <WrappedComponent {...mergedProps} />
      </div>
    );
  };
}
