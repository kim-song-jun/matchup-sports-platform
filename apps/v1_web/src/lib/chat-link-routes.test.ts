import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INDEXNOW_KEY_FILE_SOURCE } from './indexnow-key';
import { CHAT_LINK_PAGE_SEGMENTS } from './chat-text-links';

const ROOT = resolve(process.cwd());
const APP = join(ROOT, 'src/app');
// Next's own matcher, so a source pattern is read exactly as the server reads it.
const { pathToRegexp } = createRequire(import.meta.url)('next/dist/compiled/path-to-regexp') as { pathToRegexp: (source: string) => RegExp };

/** Top-level `src/app` folders that serve routes but are not links a chat may open, each with the reason. */
const NOT_LINKABLE: Record<string, string> = {
  auth: 'sign-in recovery flows act on a token in the address',
  callback: 'OAuth completion; opening it signs the viewer in as whoever started it',
  login: 'sign-in',
  signup: 'sign-up',
  onboarding: 'sign-up steps',
  'account-deletion': 'account deletion flow',
  'admin-content-preview': 'iframe preview shell for the admin editor',
  'crawler-html': 'render path the proxy uses for crawlers; opening it redirects to the public address',
  'field-console-demo': 'demo',
  'tournament-ops-demo': 'demo',
  indexnow: 'route handler',
  'llms.txt': 'route handler',
  'llms-full.txt': 'route handler',
  '.well-known': 'route handler',
};
/** Segments that are redirect sources only: no folder, and the destination must be a listed page. */
const REDIRECT_ONLY = new Set(['leagues']);

function hasFile(dir: string, name: RegExp): boolean {
  return readdirSync(dir).some((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? hasFile(path, name) : name.test(entry);
  });
}

const topLevelRouteFolders = readdirSync(APP).filter((entry) => {
  const path = join(APP, entry);
  return statSync(path).isDirectory() && hasFile(path, /^(?:page|route)\.tsx?$/);
});

describe('채팅 링크가 여는 앱 페이지 목록', () => {
  it('src/app 의 모든 최상위 경로 폴더는 목록에 있거나 이유와 함께 제외돼 있다 — 새 폴더가 생기면 여기서 분류해야 한다', () => {
    const unclassified = topLevelRouteFolders.filter((name) => !CHAT_LINK_PAGE_SEGMENTS.has(name) && !(name in NOT_LINKABLE));
    expect(unclassified).toEqual([]);
  });

  it('목록의 이름은 실제 페이지가 있는 폴더이거나 목록 페이지로 가는 리다이렉트 전용 이름이고, 제외 목록과 겹치지 않는다', () => {
    for (const segment of CHAT_LINK_PAGE_SEGMENTS) {
      expect(segment in NOT_LINKABLE).toBe(false);
      if (REDIRECT_ONLY.has(segment)) {
        expect(existsSync(join(APP, segment))).toBe(false);
      } else {
        expect(hasFile(join(APP, segment), /^page\.tsx?$/)).toBe(true);
        expect(existsSync(join(APP, segment, 'route.ts'))).toBe(false);
      }
    }
    for (const name of Object.keys(NOT_LINKABLE)) expect(existsSync(join(APP, name))).toBe(true);
  });

  const config = readFileSync(join(ROOT, 'next.config.ts'), 'utf8');
  const rewritesAt = config.indexOf('async rewrites()');
  const pairs = (block: string) => [...block.matchAll(/source:\s*'([^']+)',\s*destination:\s*([^\n]+)/g)].map(([, source, destination]) => ({ source, destination }));
  const redirects = pairs(config.slice(config.indexOf('async redirects()'), rewritesAt));
  const rewriteSources = [...config.slice(rewritesAt).matchAll(/source:\s*'([^']+)'/g)].map((match) => match[1]).concat(INDEXNOW_KEY_FILE_SOURCE);
  const firstSegment = (path: string) => path.split('/')[1];
  const sample = (segment: string) => [`/${segment}`, `/${segment}/x`];

  it('테스트가 next.config 의 리다이렉트·리라이트를 실제로 읽는다(빈 목록으로 통과하지 않는다)', () => {
    expect(redirects.length).toBeGreaterThanOrEqual(5);
    expect(rewriteSources).toEqual(expect.arrayContaining(['/api/:path*', '/uploads/:path*', '/socket.io']));
    expect(redirects.map((redirect) => redirect.source)).toContain('/v1/:path*');
  });

  it('리라이트(API·업로드·소켓·아이콘·IndexNow 키)가 목록의 어떤 주소와도 맞지 않는다', () => {
    for (const source of rewriteSources) {
      for (const segment of CHAT_LINK_PAGE_SEGMENTS) {
        for (const path of sample(segment)) expect(pathToRegexp(source).test(path), `${source} matches ${path}`).toBe(false);
      }
    }
  });

  it('리다이렉트는 목록의 주소를 목록의 페이지로만 보낸다 — /v1 처럼 와일드카드로 가는 것은 목록에 없다', () => {
    for (const { source, destination } of redirects) {
      const target = /'([^']+)'/.exec(destination)?.[1] ?? '';
      for (const segment of CHAT_LINK_PAGE_SEGMENTS) {
        if (!sample(segment).some((path) => pathToRegexp(source).test(path))) continue;
        expect(CHAT_LINK_PAGE_SEGMENTS.has(firstSegment(target)), `${source} -> ${target}`).toBe(true);
      }
    }
    expect(CHAT_LINK_PAGE_SEGMENTS.has('v1')).toBe(false);
  });

  it('리다이렉트 전용 이름은 실제 리다이렉트 소스이고 목록의 페이지로 간다', () => {
    for (const name of REDIRECT_ONLY) {
      const found = redirects.filter((redirect) => firstSegment(redirect.source) === name);
      expect(found.length).toBeGreaterThan(0);
      for (const { destination } of found) expect(CHAT_LINK_PAGE_SEGMENTS.has(firstSegment(/'([^']+)'/.exec(destination)?.[1] ?? ''))).toBe(true);
    }
  });
});
