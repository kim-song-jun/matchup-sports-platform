import { findWebAddresses, parseWebAddress, type WebAddress } from '@/lib/web-address';
import { detectNativeShell } from '@/lib/native-bridge';

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

export function getGaMeasurementId(): string | undefined {
  return process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || undefined;
}

// Console routes used only by operators. Once a page session touches one, every later
// hit carries traffic_type=internal so the GA "Internal Traffic" data filter drops it.
const INTERNAL_PATH = /^\/(admin|tournament-ops)(\/|$)/;

let initializedId: string | undefined;
let internalMarked = false;
let currentUserId: string | null = null;

const IN_APP_BROWSERS: ReadonlyArray<[RegExp, string]> = [
  [/Instagram/i, 'instagram'],
  [/FBAN|FBAV|FB_IAB/i, 'facebook'],
  [/Barcelona/i, 'threads'],
  [/KAKAOTALK/i, 'kakaotalk'],
  [/NAVER/i, 'naver'],
  [/\bLine\//i, 'line'],
  [/BAND\/?/i, 'band'],
  [/DaumApps/i, 'daum'],
];

export function detectInAppBrowser(userAgent: string): string {
  for (const [pattern, name] of IN_APP_BROWSERS) {
    if (pattern.test(userAgent)) return name;
  }
  return 'none';
}

export function getAuthEventContext(): { in_app_browser: string; app_shell: string } {
  if (typeof window === 'undefined') return { in_app_browser: 'none', app_shell: 'web' };
  const shell = detectNativeShell();
  return {
    in_app_browser: detectInAppBrowser(window.navigator.userAgent),
    app_shell: shell ?? 'web',
  };
}

// A team invite link is the credential itself (`/invite/<token>`), and the login/signup
// screens carry it onward in `?redirect=`. gtag.js reports the address bar (`dl`) and the
// previous one (`dr`) with every hit, and its history-change page_views ignore any override
// set through `set`/`config` — so the hits are rewritten on their way out instead. The three
// separators cover the plain, percent-encoded and double-encoded forms of the path.
const INVITE_TOKEN = /(\/|%2F|%252F)invite(\/|%2F|%252F)[^/?#&%\s]+/gi;
const GA_COLLECT_URL = /^https:\/\/(?:[\w-]+\.)*(?:google-analytics\.com|analytics\.google\.com)\/(?:[a-z]\/)?collect(?:[/?]|$)/;

export function redactInviteTokens(text: string): string {
  return text.replace(INVITE_TOKEN, '$1invite$2:token');
}

// Enhanced measurement reports an outbound click with the clicked address (`link_url`) and the link's text
// (`link_text`, which for an address typed in a chat is the address itself). A third-party address in a private chat
// can carry a credential or share key in its userinfo, path, query or hash, so only its origin leaves; an address on
// our own exact origin passes. An address that is not a parsable http(s) URL is dropped rather than forwarded raw.
// The addresses inside a link text are found by the chat linkifier's finder, so both always agree on what one is.
const OUTBOUND_LINK_PARAM = /(^|[?&\n])(ep\.link_url|ep\.link_text)=([^&\n]*)/g;

function externalOriginOnly(address: Pick<WebAddress, 'text' | 'bare'>): string | null {
  const url = parseWebAddress(address);
  if (url === null || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
  const ours = url.origin === window.location.origin && !url.username && !url.password;
  if (ours) return address.text;
  // A scheme-less address stays scheme-less: only its form is read as https, the text keeps what was typed.
  return address.bare ? url.host : url.origin;
}

function redactLinkText(text: string): string {
  let redacted = '';
  let cursor = 0;
  for (const address of findWebAddresses(text)) {
    redacted += text.slice(cursor, address.start) + (externalOriginOnly(address) ?? '');
    cursor = address.start + address.text.length;
  }
  return redacted + text.slice(cursor);
}

export function redactOutboundLinks(text: string): string {
  return text.replace(OUTBOUND_LINK_PARAM, (_all, lead: string, name: string, encoded: string) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(encoded);
    } catch {
      // A value that cannot be decoded cannot be inspected, so it is not sent.
      return `${lead}${name}=`;
    }
    const next = name === 'ep.link_url' ? externalOriginOnly({ text: decoded, bare: false }) ?? '' : redactLinkText(decoded);
    return `${lead}${name}=${next === decoded ? encoded : encodeURIComponent(next)}`;
  });
}

const redactHit = (text: string): string => redactOutboundLinks(redactInviteTokens(text));

function redactCollectBody<T extends BodyInit | null | undefined>(body: T): T | string {
  return typeof body === 'string' ? redactHit(body) : body;
}

// gtag.js sends hits with fetch (keepalive) and falls back to sendBeacon, always with string
// bodies. Anything that is not a GA collect request passes through untouched.
function redactOutgoingHits(): void {
  const nativeFetch = window.fetch;
  window.fetch = function patchedFetch(input, init) {
    const url = input instanceof URL ? input.href : input;
    if (typeof url === 'string' && GA_COLLECT_URL.test(url)) {
      return nativeFetch.call(this, redactHit(url), init && { ...init, body: redactCollectBody(init.body) });
    }
    return nativeFetch.call(this, input, init);
  };
  const nativeBeacon = window.navigator.sendBeacon;
  if (typeof nativeBeacon === 'function') {
    window.navigator.sendBeacon = function patchedBeacon(url, data) {
      return GA_COLLECT_URL.test(String(url))
        ? nativeBeacon.call(this, redactHit(String(url)), redactCollectBody(data))
        : nativeBeacon.call(this, url, data);
    };
  }
}

function markInternalIfConsole(path: string): void {
  if (internalMarked || !INTERNAL_PATH.test(path)) return;
  internalMarked = true;
  window.gtag!('set', { traffic_type: 'internal' });
}

// The history listener sends a page_view as soon as a link pushes a console route, before
// any route effect runs. A capture-phase click runs earlier still, so tag it there.
function markInternalOnConsoleLinkClick(event: MouseEvent): void {
  // The anchor's own origin/pathname are already resolved by the browser and never throw.
  const anchor = (event.target as Element | null)?.closest?.('a[href]');
  if (anchor instanceof HTMLAnchorElement && anchor.origin === window.location.origin) {
    markInternalIfConsole(anchor.pathname);
  }
}

/**
 * Page views come from GA enhanced measurement: the landing page from `config`, later
 * routes from its browser-history listener. Do not pass `send_page_view: false` or send
 * page_view manually — the former drops every landing page, the latter double counts.
 * `set` must be queued before `config` so the landing hit already carries it, and the
 * stub must push the `arguments` object itself — gtag.js ignores plain arrays.
 */
function ensureGtag(measurementId: string): void {
  if (typeof window === 'undefined' || initializedId === measurementId) return;
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
  }
  window.gtag('js', new Date());
  // A user property, not a plain `set` key: gtag.js drops custom keys given to `set`.
  window.gtag('set', 'user_properties', { in_app_browser: detectInAppBrowser(window.navigator.userAgent) });
  redactOutgoingHits();
  markInternalIfConsole(window.location.pathname);
  window.gtag('config', measurementId);
  document.addEventListener('click', markInternalOnConsoleLinkClick, { capture: true });
  initializedId = measurementId;
}

const AUTH_CONTEXT_EVENTS = new Set([
  'login',
  'login_start',
  'login_failed',
  'login_cancelled',
  'login_recovery_redirect',
  'login_step_up_required',
  'login_step_up_failed',
  'sign_up_start',
]);

export function trackEvent(name: string, params?: Record<string, string | number | boolean>): void {
  const measurementId = getGaMeasurementId();
  if (typeof window === 'undefined' || !measurementId) return;
  ensureGtag(measurementId);
  const payload = AUTH_CONTEXT_EVENTS.has(name) ? { ...getAuthEventContext(), ...params } : params;
  window.gtag!('event', name, payload);
}

/** Called on every route change; page views themselves are sent by gtag.js. */
export function trackRoute(path: string): void {
  const measurementId = getGaMeasurementId();
  if (typeof window === 'undefined' || !measurementId) return;
  ensureGtag(measurementId);
  markInternalIfConsole(path);
}

/**
 * Silences every hit of this page session, including the page_views gtag.js sends by itself.
 * gtag.js reads `window['ga-disable-<id>']` when a hit goes out, so it can be set after config.
 * One-way: a session that browsed as a member never counts, and leaving member access reloads the page.
 */
export function suppressAnalytics(): void {
  const measurementId = getGaMeasurementId();
  if (typeof window === 'undefined' || !measurementId) return;
  (window as unknown as Record<string, unknown>)[`ga-disable-${measurementId}`] = true;
}

/**
 * Ties hits to the signed-in member through GA4 `user_id`; `null` clears it so the next visitor in this
 * browser is not attributed to the previous member. The value is the server's pseudonymous
 * `analyticsUserId`, never the member id or contact details. It goes through `set`: a repeated `config`
 * for the same id sends another page_view.
 */
export function setAnalyticsUserId(userId: string | null): void {
  const measurementId = getGaMeasurementId();
  if (typeof window === 'undefined' || !measurementId || userId === currentUserId) return;
  ensureGtag(measurementId);
  // An undefined value is how the data layer drops a key; null would be kept as a value.
  window.gtag!('set', { user_id: userId ?? undefined });
  currentUserId = userId;
}
