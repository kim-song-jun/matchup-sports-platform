import { Logger } from '@nestjs/common';
import type { GameOperationClaim } from '../v1-game-operations-worker.service';
import {
  buildIndexNowBody,
  INDEXNOW_ENDPOINT,
  INDEXNOW_MAX_URLS_PER_REQUEST,
  IndexNowSubmitService,
  parseSitemapEntries,
  resolveIndexNowConfig,
  scheduleNextIndexNowScan,
  selectChangedUrls,
} from './indexnow-submit.service';

const KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const PRODUCTION_ENV = { V1_PUSH_ENVIRONMENT: 'production', INDEXNOW_KEY: KEY } as NodeJS.ProcessEnv;
const NOW = new Date('2026-11-30T18:00:00.000Z');
const SLACK_WEBHOOK = 'https://hooks.slack.com/services/T000/B000/XXXX';
const site = (path: string) => `https://teameet.co.kr${path}`;

function sitemapXml(entries: Array<{ loc: string; lastmod?: string }>): string {
  const rows = entries.map(({ loc, lastmod }) =>
    `<url>\n<loc>${loc}</loc>\n${lastmod ? `<lastmod>${lastmod}</lastmod>\n` : ''}<changefreq>daily</changefreq>\n<priority>0.7</priority>\n</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>`;
}

describe('resolveIndexNowConfig', () => {
  it('운영 환경과 유효한 키가 있어야 켜지고, 키 파일 주소와 사이트맵 주소는 운영 호스트로 만든다', () => {
    expect(resolveIndexNowConfig(PRODUCTION_ENV)).toEqual({
      status: 'enabled',
      key: KEY,
      host: 'teameet.co.kr',
      sitemapUrl: 'https://teameet.co.kr/sitemap.xml',
      keyLocation: `https://teameet.co.kr/${KEY}.txt`,
    });
  });

  it.each(['alpha', undefined, ''])('V1_PUSH_ENVIRONMENT 가 %p 이면 키가 있어도 켜지지 않는다', (environment) => {
    const config = resolveIndexNowConfig({ ...PRODUCTION_ENV, V1_PUSH_ENVIRONMENT: environment });
    expect(config.status).toBe('disabled');
  });

  it.each([
    ['키가 없으면', undefined, 'INDEXNOW_KEY is not set'],
    ['키가 공백이면', '   ', 'INDEXNOW_KEY is not set'],
    ['키가 8자보다 짧으면', 'abc123', 'INDEXNOW_KEY must be'],
    ['키에 허용되지 않는 글자가 있으면', 'abcd efgh/ijkl', 'INDEXNOW_KEY must be'],
  ])('%s 설정 오류로 보고 이유를 남긴다', (_name, key, reason) => {
    const config = resolveIndexNowConfig({ ...PRODUCTION_ENV, INDEXNOW_KEY: key });
    expect(config).toMatchObject({ status: 'misconfigured', reason: expect.stringContaining(reason) });
  });
});

describe('parseSitemapEntries', () => {
  it('loc 와 lastmod 를 읽고, lastmod 가 없는 항목은 null 로 둔다', () => {
    expect(parseSitemapEntries(sitemapXml([
      { loc: site('/teams/a'), lastmod: '2026-11-30T01:00:00.000Z' },
      { loc: site('/landing') },
    ]))).toEqual([
      { loc: site('/teams/a'), lastmod: '2026-11-30T01:00:00.000Z' },
      { loc: site('/landing'), lastmod: null },
    ]);
  });

  it('XML 엔티티를 풀어 쓴다', () => {
    const [entry] = parseSitemapEntries(sitemapXml([{ loc: `${site('/tournaments')}?a=1&amp;b=2` }]));
    expect(entry.loc).toBe(`${site('/tournaments')}?a=1&b=2`);
  });

  it('사이트맵이 아닌 응답과 항목이 없는 사이트맵은 빈 목록이 아니라 오류다', () => {
    expect(() => parseSitemapEntries('<html><body>502 Bad Gateway</body></html>')).toThrow('not a <urlset>');
    expect(() => parseSitemapEntries(sitemapXml([]))).toThrow('no <url> entries');
  });
});

describe('selectChangedUrls', () => {
  const window = { host: 'teameet.co.kr', since: new Date('2026-11-29T18:00:00.000Z'), until: NOW };

  it('지난 24시간에 바뀐 공개 주소만 고른다 — 창 밖·시각 없음·다른 호스트·중복은 뺀다', () => {
    const urls = selectChangedUrls([
      { loc: site('/teams/changed-a'), lastmod: '2026-11-30T09:00:00.000Z' },
      { loc: site('/matches/changed-b'), lastmod: '2026-11-29T18:00:00.001Z' },
      { loc: site('/tournaments/cup/matches/edge-end'), lastmod: '2026-11-30T18:00:00.000Z' },
      { loc: site('/teams/old-a'), lastmod: '2026-11-29T18:00:00.000Z' },
      { loc: site('/teams/old-b'), lastmod: '2026-11-01T00:00:00.000Z' },
      { loc: site('/teams/future'), lastmod: '2026-11-30T18:00:00.001Z' },
      { loc: site('/teams/no-lastmod'), lastmod: null },
      { loc: site('/teams/garbage'), lastmod: 'yesterday' },
      { loc: 'https://alpha.teameet.co.kr/teams/alpha', lastmod: '2026-11-30T09:00:00.000Z' },
      { loc: 'http://teameet.co.kr/teams/plain-http', lastmod: '2026-11-30T09:00:00.000Z' },
      { loc: 'not a url', lastmod: '2026-11-30T09:00:00.000Z' },
      { loc: site('/teams/changed-a'), lastmod: '2026-11-30T10:00:00.000Z' },
    ], window);

    expect(urls).toEqual([
      site('/teams/changed-a'),
      site('/matches/changed-b'),
      site('/tournaments/cup/matches/edge-end'),
    ]);
  });
});

describe('buildIndexNowBody', () => {
  it('IndexNow 가 요구하는 네 필드(host·key·keyLocation·urlList)만 담는다', () => {
    const config = resolveIndexNowConfig(PRODUCTION_ENV);
    if (config.status !== 'enabled') throw new Error('expected enabled config');
    expect(buildIndexNowBody(config, [site('/teams/a')])).toEqual({
      host: 'teameet.co.kr',
      key: KEY,
      keyLocation: `https://teameet.co.kr/${KEY}.txt`,
      urlList: [site('/teams/a')],
    });
  });
});

describe('scheduleNextIndexNowScan', () => {
  async function scheduledSlot(now: string) {
    const createMany = jest.fn();
    await scheduleNextIndexNowScan({ v1OutboxEvent: { createMany } } as never, new Date(now));
    expect(createMany).toHaveBeenCalledTimes(1);
    const [{ data, skipDuplicates }] = createMany.mock.calls[0];
    expect(skipDuplicates).toBe(true);
    expect(data[0].businessKey).toBe(`indexnow-submit-scan:${data[0].availableAt.toISOString()}`);
    return data[0].availableAt.toISOString();
  }

  it('다음 03:00 KST(18:00 UTC) 슬롯에 예약한다', async () => {
    await expect(scheduledSlot('2026-11-30T17:59:59.999Z')).resolves.toBe('2026-11-30T18:00:00.000Z');
    await expect(scheduledSlot('2026-11-30T18:00:00.000Z')).resolves.toBe('2026-12-01T18:00:00.000Z');
    await expect(scheduledSlot('2026-11-30T18:00:05.000Z')).resolves.toBe('2026-12-01T18:00:00.000Z');
    await expect(scheduledSlot('2026-12-31T23:00:00.000Z')).resolves.toBe('2027-01-01T18:00:00.000Z');
  });
});

describe('IndexNowSubmitService.scanHandler', () => {
  type FetchCall = { url: string; init?: RequestInit };

  function setup(options: { env?: NodeJS.ProcessEnv; slackWebhookUrl?: string; routes?: Record<string, () => Response | Promise<Response>> } = {}) {
    const calls: FetchCall[] = [];
    const routes = options.routes ?? {};
    const fetchFn = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      const route = routes[url];
      if (!route) throw new Error(`unexpected request: ${url}`);
      return route();
    }) as unknown as typeof fetch;
    const createMany = jest.fn();
    const prisma = { $transaction: jest.fn(async (run: (tx: unknown) => unknown) => run({ v1OutboxEvent: { createMany } })) };
    const service = new IndexNowSubmitService(prisma as never, {
      env: options.env ?? PRODUCTION_ENV,
      slackWebhookUrl: options.slackWebhookUrl,
      fetchFn,
      now: () => NOW,
    });
    const claim = { afterCommit: [] } as unknown as GameOperationClaim;
    const run = async () => {
      await service.scanHandler(claim, {} as never);
      for (const effect of claim.afterCommit ?? []) await effect();
    };
    return { calls, createMany, run, claim };
  }

  const submissions = (calls: FetchCall[]) => calls.filter((call) => call.url === INDEXNOW_ENDPOINT);
  const sitemapRoute = (entries: Array<{ loc: string; lastmod?: string }>) => ({
    'https://teameet.co.kr/sitemap.xml': () => new Response(sitemapXml(entries), { status: 200 }),
  });

  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('바뀐 공개 주소만 모아 IndexNow 에 한 번 보낸다', async () => {
    const { calls, run } = setup({
      routes: {
        ...sitemapRoute([
          { loc: site('/teams/changed'), lastmod: '2026-11-30T09:00:00.000Z' },
          { loc: site('/tournaments/cup/matches/confirmed'), lastmod: '2026-11-30T12:00:00.000Z' },
          { loc: site('/teams/stale'), lastmod: '2026-11-20T09:00:00.000Z' },
          { loc: site('/teams/no-lastmod') },
        ]),
        [INDEXNOW_ENDPOINT]: () => new Response('', { status: 200 }),
      },
    });

    await run();

    const [submission] = submissions(calls);
    expect(submissions(calls)).toHaveLength(1);
    expect(submission.init?.method).toBe('POST');
    expect(JSON.parse(String(submission.init?.body))).toEqual({
      host: 'teameet.co.kr',
      key: KEY,
      keyLocation: `https://teameet.co.kr/${KEY}.txt`,
      urlList: [site('/teams/changed'), site('/tournaments/cup/matches/confirmed')],
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('바뀐 주소가 없으면 아무것도 보내지 않는다', async () => {
    const { calls, run } = setup({ routes: sitemapRoute([{ loc: site('/teams/stale'), lastmod: '2026-11-01T00:00:00.000Z' }]) });

    await run();

    expect(submissions(calls)).toHaveLength(0);
    expect(error).not.toHaveBeenCalled();
  });

  it('IndexNow 한도(한 번에 1만 개)를 넘으면 나눠서 보낸다', async () => {
    const total = INDEXNOW_MAX_URLS_PER_REQUEST + 5;
    const { calls, run } = setup({
      routes: {
        ...sitemapRoute(Array.from({ length: total }, (_, index) => ({ loc: site(`/teams/team-${index}`), lastmod: '2026-11-30T09:00:00.000Z' }))),
        [INDEXNOW_ENDPOINT]: () => new Response('', { status: 202 }),
      },
    });

    await run();

    expect(submissions(calls).map((call) => JSON.parse(String(call.init?.body)).urlList.length)).toEqual([INDEXNOW_MAX_URLS_PER_REQUEST, 5]);
  });

  it('alpha 환경에서는 키가 있어도 사이트맵을 읽지도 보내지도 않는다', async () => {
    const { calls, run } = setup({ env: { ...PRODUCTION_ENV, V1_PUSH_ENVIRONMENT: 'alpha' } });

    await run();

    expect(calls).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('키가 없으면 보내지 않고 경고를 한 줄 남긴다', async () => {
    const { calls, run } = setup({ env: { V1_PUSH_ENVIRONMENT: 'production' } as NodeJS.ProcessEnv });

    await run();

    expect(calls).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('INDEXNOW_KEY is not set'));
  });

  it('어떤 경우에도 다음 슬롯을 먼저 예약한다', async () => {
    const off = setup({ env: { V1_PUSH_ENVIRONMENT: 'alpha' } as NodeJS.ProcessEnv });
    await off.run();
    expect(off.createMany).toHaveBeenCalledTimes(1);

    const failing = setup({ routes: { 'https://teameet.co.kr/sitemap.xml': () => new Response('down', { status: 503 }) } });
    await failing.run();
    expect(failing.createMany).toHaveBeenCalledTimes(1);
  });

  it('IndexNow 가 거절하면 로그와 Slack 알림을 남기고 잡은 실패시키지 않는다', async () => {
    const { calls, run } = setup({
      slackWebhookUrl: SLACK_WEBHOOK,
      routes: {
        ...sitemapRoute([{ loc: site('/teams/changed'), lastmod: '2026-11-30T09:00:00.000Z' }]),
        [INDEXNOW_ENDPOINT]: () => new Response('key not valid', { status: 403 }),
        [SLACK_WEBHOOK]: () => new Response('ok', { status: 200 }),
      },
    });

    await expect(run()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledWith(expect.stringContaining('IndexNow responded 403: key not valid'));
    const alert = calls.find((call) => call.url === SLACK_WEBHOOK);
    expect(alert).toBeDefined();
    expect(String(alert?.init?.body)).toContain('IndexNow 전송 실패');
    expect(String(alert?.init?.body)).toContain('403');
  });

  it('사이트맵을 못 읽으면 보내지 않고 같은 방식으로 알린다', async () => {
    const { calls, run } = setup({
      slackWebhookUrl: SLACK_WEBHOOK,
      routes: {
        'https://teameet.co.kr/sitemap.xml': () => new Response('bad gateway', { status: 502 }),
        [SLACK_WEBHOOK]: () => new Response('ok', { status: 200 }),
      },
    });

    await run();

    expect(submissions(calls)).toHaveLength(0);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Sitemap request failed (502)'));
    expect(calls.some((call) => call.url === SLACK_WEBHOOK)).toBe(true);
  });

  it('Slack 웹훅이 없으면 로그만 남기고, 알림 전송이 실패해도 잡은 끝난다', async () => {
    const noWebhook = setup({ routes: { 'https://teameet.co.kr/sitemap.xml': () => new Response('x', { status: 500 }) } });
    await expect(noWebhook.run()).resolves.toBeUndefined();
    expect(noWebhook.calls.map((call) => call.url)).toEqual(['https://teameet.co.kr/sitemap.xml']);

    const brokenWebhook = setup({
      slackWebhookUrl: SLACK_WEBHOOK,
      routes: {
        'https://teameet.co.kr/sitemap.xml': () => new Response('x', { status: 500 }),
        [SLACK_WEBHOOK]: () => new Response('no_service', { status: 404 }),
      },
    });
    await expect(brokenWebhook.run()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('failure alert could not be delivered'));
  });

  it('네트워크 작업은 커밋 뒤 효과로 미룬다 — 핸들러가 돌아온 시점에는 요청이 없다', async () => {
    const fetchFn = jest.fn();
    const claim = { afterCommit: [] } as unknown as GameOperationClaim;
    const prisma = { $transaction: jest.fn(async (run: (tx: unknown) => unknown) => run({ v1OutboxEvent: { createMany: jest.fn() } })) };
    const service = new IndexNowSubmitService(prisma as never, { env: PRODUCTION_ENV, fetchFn: fetchFn as never, now: () => NOW });

    await service.scanHandler(claim, {} as never);

    expect(fetchFn).not.toHaveBeenCalled();
    expect(claim.afterCommit).toHaveLength(1);
  });
});
