import { useEffect, useRef, useCallback } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { rpcEnabled } from '@/lib/rpc';

declare global {
  interface Window {
    __orbica_analytics_init?: string;
  }
}

export type OrbicaEvent =
  | 'page_view'
  | 'satellite_view'
  | 'rocket_view'
  | 'search'
  | 'page_exit'
  | 'location_shared'
  | 'login'
  | 'logout';

interface AnalyticsPayload {
  anonymous_user_id: string;
  session_id: string;
  event_type: OrbicaEvent;
  payload?: any;
  path: string;
  referrer: string;
  browser: string;
  os: string;
  device: string;
  screen_resolution: string;
}

// Analytics ingest. When Supabase is configured (production), events go to the
// api_track_event RPC. Otherwise they post to NEXT_PUBLIC_ANALYTICS_URL, the Go
// API's /track (its Render deployment is suspended, which is why production
// recorded nothing from 2026-10-29 until the RPC). In dev only, fall back to
// the local service. In production we NEVER fall back
// to localhost — otherwise a build missing the env var would make visitors'
// browsers try to reach their own device (triggering a scary local-network
// permission prompt); instead we just skip tracking.
const ANALYTICS_URL =
  process.env.NEXT_PUBLIC_ANALYTICS_URL ||
  (process.env.NODE_ENV !== "production" ? "http://localhost:4001" : "");

const SESSION_KEY = 'orbica_session_id';
const SESSION_EXPIRY_KEY = 'orbica_session_expiry';
const ANON_ID_KEY = 'orbica_anon_id';
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

function generateUUID(): string {
  return crypto.randomUUID();
}

function getSessionIds() {
  if (typeof window === 'undefined') return { sessionId: '', anonId: '' };

  let anonId = localStorage.getItem(ANON_ID_KEY);
  if (!anonId) {
    anonId = generateUUID();
    localStorage.setItem(ANON_ID_KEY, anonId);
  }

  const now = Date.now();
  let sessionId = localStorage.getItem(SESSION_KEY);
  const sessionExpiry = localStorage.getItem(SESSION_EXPIRY_KEY);

  if (!sessionId || !sessionExpiry || now > parseInt(sessionExpiry, 10)) {
    // Session expired or doesn't exist
    sessionId = generateUUID();
    localStorage.setItem(SESSION_KEY, sessionId);
  }

  // Renew expiry
  localStorage.setItem(SESSION_EXPIRY_KEY, (now + SESSION_TIMEOUT_MS).toString());

  return { sessionId, anonId };
}

// ── Tracking v3 ─────────────────────────────────────────────────────────
// Events go to our own /api/t edge endpoint, which adds Cloudflare's network
// facts and the database scores each hit for bots. There is deliberately NO
// fallback: the old anon RPC skipped bot scoring and was used almost only by
// scrapers (data/schemas/47_close_legacy_tracking.sql). If /api/t fails, the
// event is dropped.

// Cheap automation hints, read once per event. Never fingerprinting: no
// canvas, fonts or audio probes — just flags the browser already exposes.
function botSignals(): Record<string, unknown> {
  const nav = navigator as Navigator & { webdriver?: boolean };
  const ua = nav.userAgent || '';
  const chromeUA = /Chrome\//.test(ua) && !/Edg\/|OPR\//.test(ua);
  return {
    webdriver: nav.webdriver === true,
    headless:
      /HeadlessChrome|PhantomJS|Electron\/(?!.*Chrome)/.test(ua) ||
      (chromeUA && !('chrome' in window)) ||
      (nav.languages?.length ?? 1) === 0,
    plugins: nav.plugins?.length ?? null,
    cores: nav.hardwareConcurrency ?? null,
    langs: nav.languages?.length ?? null,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    dpr: window.devicePixelRatio || 1,
  };
}

// Per-page interaction counters for the page_exit event. Real people move,
// scroll, tap or type; scrapers that render the page usually do none of it.
const act = { moves: 0, clicks: 0, keys: 0, scrolls: 0, touches: 0, start: 0, visibleMs: 0, visibleSince: 0 };
let actBound = false;
function bindActivity() {
  if (actBound || typeof window === 'undefined') return;
  actBound = true;
  let lastMove = 0;
  window.addEventListener('mousemove', () => {
    const t = Date.now();
    if (t - lastMove > 100) { act.moves++; lastMove = t; } // throttled: count gestures, not pixels
  }, { passive: true });
  window.addEventListener('pointerdown', () => act.clicks++, { passive: true });
  window.addEventListener('keydown', () => act.keys++, { passive: true });
  window.addEventListener('scroll', () => act.scrolls++, { passive: true });
  window.addEventListener('touchstart', () => act.touches++, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (act.visibleSince) act.visibleMs += Date.now() - act.visibleSince;
      act.visibleSince = 0;
      sendExit();
    } else {
      act.visibleSince = Date.now();
    }
  });
  window.addEventListener('pagehide', () => sendExit());
}
function resetActivity() {
  const t = Date.now();
  Object.assign(act, { moves: 0, clicks: 0, keys: 0, scrolls: 0, touches: 0, start: t, visibleMs: 0, visibleSince: document.visibilityState === 'visible' ? t : 0 });
}
let exitSentFor = '';
let lastBase: AnalyticsPayload | null = null;
function sendExit() {
  if (!lastBase || exitSentFor === lastBase.path + act.start) return;
  exitSentFor = lastBase.path + act.start;
  const visible = act.visibleMs + (act.visibleSince ? Date.now() - act.visibleSince : 0);
  const body = JSON.stringify({
    ...lastBase,
    event_type: 'page_exit',
    payload: undefined,
    signals: {
      ...botSignals(),
      moves: act.moves, clicks: act.clicks, keys: act.keys, scrolls: act.scrolls, touches: act.touches,
      active_ms: Date.now() - act.start, visible_ms: visible,
      interactions: act.moves + act.clicks + act.keys + act.scrolls + act.touches,
    },
  });
  // sendBeacon survives the page unloading; it posts text/plain.
  if (!navigator.sendBeacon?.('/api/t', body)) {
    fetch('/api/t', { method: 'POST', body, keepalive: true }).catch(() => {});
  }
}

// Send one event (fire-and-forget). Usable outside React, e.g. search boxes.
export async function sendEvent(eventType: OrbicaEvent, payload?: any): Promise<void> {
  if (typeof window === 'undefined') return;
  const viaRpc = rpcEnabled();
  if (!viaRpc && !ANALYTICS_URL) return; // no endpoint configured — skip (never hit localhost in prod)

  try {
    const { sessionId, anonId } = getSessionIds();

    // Loaded at send time, not with the page: ua-parser-js is ~13 kB gzip
    // and every route used to ship it in the root layout bundle.
    const { UAParser } = await import('ua-parser-js');
    const parser = new UAParser();
    const browserObj = parser.getBrowser();
    const osObj = parser.getOS();
    const deviceObj = parser.getDevice();

    const eventData: AnalyticsPayload = {
      anonymous_user_id: anonId,
      session_id: sessionId,
      event_type: eventType,
      payload,
      path: window.location.pathname,
      referrer: document.referrer || '',
      browser: `${browserObj.name || ''} ${browserObj.version || ''}`.trim(),
      os: `${osObj.name || ''} ${osObj.version || ''}`.trim(),
      device: deviceObj.type || 'desktop',
      screen_resolution: `${window.screen.width}x${window.screen.height}`,
    };
    if (eventType === 'page_view') {
      lastBase = eventData;
      resetActivity();
    }

    if (!viaRpc) {
      await fetch(`${ANALYTICS_URL}/track`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventData),
        keepalive: true,
      }).catch(() => {});
      return;
    }

    // Swallow network errors — analytics must never surface to users.
    await fetch('/api/t', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...eventData, signals: botSignals() }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Ignore — tracking is best-effort.
  }
}

export function useAnalytics() {
  const pathname = usePathname();

  const trackEvent = sendEvent;

  const trackAction = useCallback(
    (eventType: OrbicaEvent, payload?: any) => {
      trackEvent(eventType, payload);
    },
    [trackEvent]
  );

  useEffect(() => {
    // Prevent double tracking in React Strict Mode
    if (window.__orbica_analytics_init === pathname) return;
    window.__orbica_analytics_init = pathname;

    sendExit(); // leaving the previous page (client-side navigation)
    bindActivity();
    trackEvent('page_view');
  }, [pathname, trackEvent]);

  return { trackAction };
}

// Shown next to every "use my location" button, so visitors know.
export const LOCATION_NOTE = 'Your approximate area (about 100 m, with your neighbourhood name) is also saved anonymously for site statistics.';

// The visitor allowed browser location (Your Sky, tracker, passes…). IP
// location is wrong for VPNs and company networks, so record the area they
// shared: coordinates rounded to 2 decimals (~1 km, never the exact spot) and
// the town name. Once per session; never blocks the feature that asked.
export function reportLocation(lat: number, lng: number): void {
  if (typeof window === 'undefined' || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
  try {
    if (sessionStorage.getItem('orbica_loc_sent')) return;
    sessionStorage.setItem('orbica_loc_sent', '1');
  } catch {
    // storage blocked: still send once for this page
  }
  // 3 decimals ≈ 110 m. zoom=17 asks OpenStreetMap for the street / neighbourhood level.
  const rlat = Math.round(lat * 1000) / 1000;
  const rlng = Math.round(lng * 1000) / 1000;
  fetch(`https://nominatim.openstreetmap.org/reverse?lat=${rlat}&lon=${rlng}&format=json&zoom=17&accept-language=en`)
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((d) => {
      const a = d?.address || {};
      sendEvent('location_shared', {
        lat: rlat,
        lng: rlng,
        neighbourhood: a.neighbourhood || a.suburb || a.quarter || a.hamlet || a.village || null,
        place: a.city || a.town || a.village || a.county || null,
        district: a.state_district || a.county || null,
        state: a.state || null,
        country: (a.country_code || '').toUpperCase() || null,
      });
    });
}
