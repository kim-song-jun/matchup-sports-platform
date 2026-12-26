import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_DIR = resolve(process.cwd(), 'src/app');
const EXPORTS_METADATA = /export\s+(?:const\s+metadata\b|(?:async\s+)?function\s+generateMetadata\b|const\s+generateMetadata\b)/;
const REEXPORTS_METADATA = /export\s*\{[^}]*\b(?:metadata|generateMetadata)\b[^}]*\}\s*from\s*'@\/app\/([^']+)'/;
const REDIRECTS_ONLY = /import\s*\{[^}]*\b(?:redirect|permanentRedirect)\b[^}]*\}\s*from\s*'next\/navigation'/;

// The root layout's title is the bare site name, so it does not count as a screen title.
const NO_TITLE_NEEDED = new Set([
  // Rendered only inside an iframe by the admin editor; never a document a user lands on.
  'admin-content-preview/page.tsx',
]);

function pagesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pagesUnder(path);
    return entry.name === 'page.tsx' ? [path] : [];
  });
}

/** A file that re-exports another route's metadata carries that route's title. */
function metadataSource(path: string): string {
  const source = readFileSync(path, 'utf8');
  const origin = REEXPORTS_METADATA.exec(source)?.[1];
  return origin ? readFileSync(join(APP_DIR, `${origin}.tsx`), 'utf8') : source;
}

function titledByAncestorLayout(pagePath: string): boolean {
  for (let dir = dirname(pagePath); dir !== APP_DIR && dir.startsWith(APP_DIR); dir = dirname(dir)) {
    const layout = join(dir, 'layout.tsx');
    if (existsSync(layout)) {
      const source = metadataSource(layout);
      if (EXPORTS_METADATA.test(source) && source.includes('title')) return true;
    }
  }
  return false;
}

describe('route document titles', () => {
  // A page without its own metadata (or a titled layout above it) shows the bare site name in the tab,
  // history and screen-reader announcements. Client-component pages cannot export metadata, so they rely on a layout.
  it('gives every rendered page a title of its own or from a layout above it', () => {
    const untitled = pagesUnder(APP_DIR)
      .map((path) => ({ path, key: relative(APP_DIR, path).split(sep).join('/'), source: metadataSource(path) }))
      .filter(({ key }) => !NO_TITLE_NEEDED.has(key))
      .filter(({ source }) => !REDIRECTS_ONLY.test(source))
      .filter(({ path, source }) => !EXPORTS_METADATA.test(source) && !titledByAncestorLayout(path))
      .map(({ key }) => key);

    expect(untitled).toEqual([]);
  });

  it('keeps the exemptions pointing at pages that still exist', () => {
    for (const key of NO_TITLE_NEEDED) expect(existsSync(join(APP_DIR, key)), key).toBe(true);
  });
});
