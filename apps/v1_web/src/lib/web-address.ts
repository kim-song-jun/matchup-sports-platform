/**
 * Finds the web addresses in a text: absolute http(s) addresses and teameet hosts written without a scheme. Pure
 * string work, shared by everything that has to agree on what an address is (the chat linkifier and the analytics
 * redaction), so a form one of them recognises is never missed by the other.
 *
 * The cut rule mirrors the server's share-link parser (`share-link.parser.ts`): an address ends at the first
 * character that is not printable ASCII, so a Korean particle or full-width mark glued to it is not part of it, and
 * ASCII sentence punctuation at the end is left out. Address characters are the same in both files; a test pins that.
 *
 * No lookbehind (iOS 16.0 shells run Safari < 16.4) and no `u` flag (`i` + `u` would let `ſ` and the Kelvin sign
 * fold into ASCII letters).
 */
export type WebAddress = {
  /** Index of the first character of `text` in the searched text. */
  start: number;
  /** The address as typed, without trailing punctuation. */
  text: string;
  /** Written without a scheme (a teameet host); it is read as https. */
  bare: boolean;
};

const ADDRESS = /https?:\/\/(?:(?![<>"'`])[\x21-\x7e])+|(^|[^\w@.\-/:%])((?:www\.|alpha\.)?teameet\.co\.kr(?![\w@-]|\.[\w-])(?::\d{1,5})?(?:[/?#](?:(?![<>"'`])[\x21-\x7e])*)?)/gi;
function trimTrailingPunctuation(candidate: string): string {
  let end = candidate.length;
  while (end > 0 && '.,;:!?)]'.includes(candidate.charAt(end - 1))) end--;
  return candidate.slice(0, end);
}

export function findWebAddresses(text: string): WebAddress[] {
  return [...text.matchAll(ADDRESS)].map((match) => {
    const bare = match[2] !== undefined;
    return {
      start: match.index + (bare ? match[1].length : 0),
      text: trimTrailingPunctuation(bare ? match[2] : match[0]),
      bare,
    };
  });
}

export function parseUrl(input: string): URL | null {
  try {
    return new URL(input);
  } catch {
    // `URL.canParse` is not in iOS 16 Safari; an unparseable address is simply not usable.
    return null;
  }
}

/** The address as a URL; a scheme-less one is read as https. Null when it does not parse. */
export function parseWebAddress(address: Pick<WebAddress, 'text' | 'bare'>): URL | null {
  return parseUrl(address.bare ? `https://${address.text}` : address.text);
}
