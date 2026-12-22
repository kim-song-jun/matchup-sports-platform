// Server HTML is cached by CloudFront without cookies in the key, so it must not depend on the request's cookies or headers.
const NEXT_HEADERS_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]next\/headers['"]/g;

/** Line numbers (1-based) where the source imports `next/headers`. */
export function findNextHeadersImports(source) {
  return [...source.matchAll(NEXT_HEADERS_IMPORT)].map((match) => source.slice(0, match.index).split('\n').length);
}
