export type IosBrowser = 'safari' | 'other';

// Third-party iOS browsers and in-app browsers. Most in-app browsers omit the `Version/` and `Safari/`
// tokens, but several add them, so the tokens alone cannot tell Safari apart.
const NOT_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|KAKAOTALK|NAVER|DaumApps|Instagram|FBAN|FBAV|FB_IAB|Line\/|Twitter|Snapchat|MicroMessenger|Whale/i;

/**
 * Which iOS browser a userAgent belongs to: Safari itself, anything else (Chrome, Firefox, Edge, in-app
 * browsers), or `null` off iOS. Adding a site to the Home Screen from the Safari share sheet is the only
 * documented route to web push on iOS, so callers use this to decide what to tell the reader.
 */
export function detectIosBrowser(userAgent: string): IosBrowser | null {
  if (!/iPhone|iPod|iPad/i.test(userAgent)) return null;
  const isSafari = /Version\/[\d.]+/.test(userAgent) && /Safari\//.test(userAgent) && !NOT_SAFARI.test(userAgent);
  return isSafari ? 'safari' : 'other';
}
