import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PUBLIC_PAGE_PATTERNS, isPublicPagePath } from './public-page-paths';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

function pageFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pageFiles(path);
    return entry.name === 'page.tsx' ? [path] : [];
  });
}

/** `(group)` folders are not part of the address. */
const routeOf = (file: string) =>
  `/${relative(APP_DIR, dirname(file)).split('/').filter((part) => part && !part.startsWith('(')).join('/')}`;

const sampleOf = (route: string) => route.replace(/\[[^\]]+\]/g, 'sample-1');

function sourcesOf(file: string): string[] {
  const sources = [readFileSync(file, 'utf8')];
  for (let dir = dirname(file); dir.startsWith(APP_DIR); dir = dirname(dir)) {
    const layout = join(dir, 'layout.tsx');
    if (existsSync(layout)) sources.push(readFileSync(layout, 'utf8'));
  }
  return sources;
}

const pages = pageFiles(APP_DIR).map((file) => ({ file, route: routeOf(file) }));
const guarded = pages.filter(({ file }) => sourcesOf(file).some((source) => /<RequireAuth\b/.test(source)));

describe('public page allow-list', () => {
  it('opens none of the pages that sit behind RequireAuth', () => {
    expect(guarded.map(({ route }) => route)).toEqual(expect.arrayContaining(['/my', '/teams/[id]/edit', '/admin']));
    expect(guarded.filter(({ route }) => isPublicPagePath(sampleOf(route))).map(({ route }) => route)).toEqual([]);
  });

  it('has no entry without a page', () => {
    const routes = new Set(pages.map(({ route }) => route));
    expect(PUBLIC_PAGE_PATTERNS.filter((pattern) => !routes.has(pattern))).toEqual([]);
  });

  it('opens a page only when that very route is listed, never through a neighbouring dynamic entry', () => {
    const wrong = pages
      .filter(({ route }) => isPublicPagePath(sampleOf(route)) !== PUBLIC_PAGE_PATTERNS.includes(route))
      .map(({ route }) => route);
    expect(wrong).toEqual([]);
  });

  it('stays closed for an address it does not know', () => {
    expect(isPublicPagePath('/teams/sample-1/unknown')).toBe(false);
    expect(isPublicPagePath('/brand-new-page')).toBe(false);
  });
});
