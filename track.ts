'use client';

import type { TrackEventPayload } from './types';

function trackUrlFor(apiUrl: string): string {
  return apiUrl.replace(/\/personalize\/?$/, '/track').replace(/\/match\/?$/, '/track');
}

export async function trackEvent(
  apiUrl: string,
  apiKey: string,
  payload: TrackEventPayload,
): Promise<void> {
  const targetUrl = trackUrlFor(apiUrl);
  try {
    await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      keepalive: true,
    });
  } catch (err) {
    console.warn('[withAgent/track] failed:', err);
  }
}
