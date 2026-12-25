/**
 * llms.txt 는 AI 크롤러가 사이트를 이해하는 첫 문서다. 여기서 500 이 나면 크롤러에게는
 * "이 사이트엔 llms.txt 가 없다"와 같은 결과가 된다 — 대회 목록 조회가 실패해도
 * 안내서 본문은 반드시 나가야 한다는 것이 이 라우트의 핵심 계약이다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANDROID_PLAY_STORE_URL, IOS_APP_STORE_URL } from '@/lib/app-store-links';
import { faqById } from '@/lib/public-content/faq';
import { expectNoNonFootballCompetitionClaim } from '@/test/public-claims';

const fetchPublicV1 = vi.fn();

vi.mock('@/lib/seo', async () => {
  const actual = await vi.importActual<typeof import('@/lib/seo')>('@/lib/seo');
  return { ...actual, fetchPublicV1: (path: string) => fetchPublicV1(path) };
});

const { GET } = await import('./route');
const { PUBLIC_SITE_ROUTES } = await import('@/lib/public-site/routes');

// 끝난 대회를 거르는 기준일이 실제 오늘이면 고정 일정 fixture 가 시간이 지나며 빠진다 — 날짜만 고정한다.
beforeEach(() => {
  fetchPublicV1.mockReset();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-20T03:00:00.000Z'));
});

// 이 프로젝트 vitest 설정에는 restoreMocks 가 없다 — 아래 테스트가 거는 console.error spy 를
// 직접 되돌리지 않으면 이후 파일까지 경고가 벙어리로 남는다.
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('GET /llms.txt', () => {
  it('모집 중·진행 중 대회만 골라 최신 URL 과 함께 싣는다', async () => {
    fetchPublicV1.mockResolvedValue({
      items: [
        {
          id: 'open-1',
          title: '가을 풋살컵',
          status: 'open',
          sport: { code: 'futsal', name: '풋살' },
          scheduledAt: '2026-10-01T01:00:00.000Z',
          venue: '서울 강남 풋살파크',
        },
        {
          id: 'live-1',
          title: '진행 중 리그',
          status: 'in_progress',
          sport: { code: 'basketball', name: '농구' },
          scheduledAt: null,
          venue: null,
        },
        {
          id: 'done-1',
          title: '끝난 대회',
          status: 'completed',
          sport: { code: 'futsal', name: '풋살' },
          scheduledAt: '2026-01-01T01:00:00.000Z',
          venue: '어딘가',
        },
      ],
      pageInfo: { hasNext: false, nextCursor: null },
    });

    const body = await (await GET()).text();

    expect(body).toContain('https://teameet.co.kr/tournaments/open-1');
    expect(body).toContain('https://teameet.co.kr/tournaments/live-1');
    // 종료된 대회를 모집·진행 중 목록에 올리면 AI 가 낡은 대회를 열려 있다고 답한다.
    expect(body).not.toContain('tournaments/done-1');
    // 일정·장소가 없는 대회도 빈 구분자 없이 깔끔하게 나가야 한다.
    expect(body).toContain('- [진행 중 리그](https://teameet.co.kr/tournaments/live-1): 농구\n');
    expect(body).not.toContain('· ·');
  });

  describe('끝 날짜가 지난 대회', () => {
    const item = (id: string, status: string, scheduledAt: string | null, scheduledEndAt: string | null) => ({
      id, title: `대회 ${id}`, status, sport: { code: 'futsal', name: '풋살' }, scheduledAt, scheduledEndAt, venue: '구장',
    });
    const listed = async (now: string, items: ReturnType<typeof item>[]) => {
      vi.setSystemTime(new Date(now));
      fetchPublicV1.mockResolvedValue({ items, pageInfo: { hasNext: false, nextCursor: null } });
      const body = await (await GET()).text();
      return items.filter((entry) => body.includes(`tournaments/${entry.id}`)).map((entry) => entry.id);
    };
    // 한국 기준 11-26 00:30 — 11-25(KST) 까지 열린 대회는 하루 지난 뒤다.
    const AFTER_MIDNIGHT = '2026-11-25T15:30:00.000Z';
    const items = [
      item('range-ended', 'in_progress', '2026-11-11T01:00:00.000Z', '2026-11-25T09:00:00.000Z'),
      item('single-ended', 'in_progress', '2026-11-25T01:00:00.000Z', null),
      item('range-today', 'in_progress', '2026-11-11T01:00:00.000Z', '2026-11-26T09:00:00.000Z'),
      item('single-today', 'open', '2026-11-26T01:00:00.000Z', null),
      item('upcoming', 'open', '2026-12-05T01:00:00.000Z', null),
      item('no-schedule', 'open', null, null),
    ];

    it('끝 날짜(없으면 시작 날짜)가 한국 날짜로 어제 이전이면 상태가 안 닫혔어도 빼고, 오늘 이후·일정 미정은 남긴다', async () => {
      expect(await listed(AFTER_MIDNIGHT, items)).toEqual(['range-today', 'single-today', 'upcoming', 'no-schedule']);
    });

    it('끝나는 날 한국 시간 밤 11시 59분까지는 남기고 자정이 지나면 뺀다', async () => {
      const endsOnTheDay = [item('last-day', 'in_progress', '2026-11-11T01:00:00.000Z', '2026-11-25T14:59:00.000Z')];

      expect(await listed('2026-11-25T14:59:30.000Z', endsOnTheDay)).toEqual(['last-day']);
      expect(await listed('2026-11-25T15:00:00.000Z', endsOnTheDay)).toEqual([]);
    });

    it('끝난 대회가 목록 자리 15개를 차지하지 않는다', async () => {
      const crowded = [
        ...Array.from({ length: 15 }, (_, index) => item(`old-${index}`, 'in_progress', '2026-11-01T01:00:00.000Z', null)),
        item('still-open', 'open', '2026-12-01T01:00:00.000Z', null),
      ];

      expect(await listed(AFTER_MIDNIGHT, crowded)).toEqual(['still-open']);
    });
  });

  it('도움말·이용 대상·문의 페이지를 한 줄 설명과 함께 싣고, 문의 이메일은 사업자 정보 설정 값을 쓴다', async () => {
    fetchPublicV1.mockImplementation(async (path: string) =>
      path === '/public/site-info' ? { contactEmail: 'help@example.com' } : null,
    );

    const body = await (await GET()).text();

    for (const route of PUBLIC_SITE_ROUTES) {
      expect(body).toContain(`- [${route.title}](https://teameet.co.kr${route.path}): ${route.summary}\n`);
    }
    expect(body).toContain('- 이메일: help@example.com\n');
    expect(body).not.toContain('teameetsports@naver.com');
    // 요약(첫 절 앞)은 AI 가 가장 먼저 인용한다 — 대회 종목을 축구·풋살 밖으로 약속하지 않는다.
    expectNoNonFootballCompetitionClaim(body.slice(0, body.indexOf('\n## ')));
  });

  it('공식 채널 줄에 인스타그램과 두 앱 스토어 주소를 싣는다', async () => {
    fetchPublicV1.mockResolvedValue(null);

    const body = await (await GET()).text();

    expect(body).toContain('- 인스타그램: https://www.instagram.com/teameet_official/\n');
    expect(body).toContain(`${IOS_APP_STORE_URL}\n`);
    expect(body).toContain(`${ANDROID_PLAY_STORE_URL}\n`);
  });

  it('상태가 모집인 대회는 정원이 찼어도 싣기 때문에, 목록 제목이 지금 신청할 수 있다고 약속하지 않는다', async () => {
    fetchPublicV1.mockResolvedValue({
      items: [
        {
          id: 'full-1',
          title: '정원 찬 대회',
          status: 'open',
          teamCount: 8,
          confirmedCount: 8,
          pendingPaymentCount: 0,
          sport: { code: 'futsal', name: '풋살' },
          scheduledAt: '2026-11-14T01:00:00.000Z',
          venue: '서울 강남 풋살파크',
        },
      ],
      pageInfo: { hasNext: false, nextCursor: null },
    });

    const body = await (await GET()).text();

    expect(body).toContain('tournaments/full-1');
    expect(body).toContain('## 모집 단계이거나 진행 중인 대회');
    expect(body).not.toContain('현재 모집 중이거나');
    expect(body).toContain('신청할 수 있는지는 각 대회 페이지에서 확인해 주세요');
  });

  it('대회 목록 조회가 실패해도 200 과 안내서 본문을 내고, 실패를 로그에 남긴다', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchPublicV1.mockRejectedValue(new Error('upstream down'));

    const response = await GET();
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    expect(body).toContain('# Teameet');
    expect(body).toContain('https://teameet.co.kr/sitemap.xml');
    // 목록 섹션은 통째로 빠지되 안내서는 살아 있어야 한다.
    expect(body).not.toContain('## 모집 단계이거나 진행 중인 대회');
    // 조용히 삼키면 upstream 장애를 관측할 방법이 없다.
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('llms.txt'), expect.any(Error));
  });

  describe('핵심 사실·자주 묻는 질문 블록', () => {
    function sectionOf(body: string, heading: string): string {
      const start = body.indexOf(`\n${heading}\n`);
      expect(start, `${heading} 절이 없어요`).toBeGreaterThan(-1);
      const next = body.indexOf('\n## ', start + 1);
      return body.slice(start, next === -1 ? undefined : next);
    }

    /** answer 가 원문 문단 일부를 순서대로 ' ' 로 이은 것과 정확히 같은지 — 지어낸 글이 끼면 false. */
    function isOrderedParagraphJoin(answer: string, paragraphs: readonly string[], from = 0): boolean {
      for (let i = from; i < paragraphs.length; i += 1) {
        if (answer === paragraphs[i]) return true;
        const head = `${paragraphs[i]} `;
        if (answer.startsWith(head) && isOrderedParagraphJoin(answer.slice(head.length), paragraphs, i + 1)) return true;
      }
      return false;
    }

    it('대회 목록 조회가 실패해도 두 절이 모두 나오고, 「무엇의 원출처인가」 바로 뒤에 놓인다', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      fetchPublicV1.mockRejectedValue(new Error('upstream down'));

      const body = await (await GET()).text();

      expect(body).not.toContain('## 모집 단계이거나 진행 중인 대회');
      const order = ['## 무엇의 원출처인가', '## 핵심 사실', '## 자주 묻는 질문', '## 핵심 페이지'].map((h) =>
        body.indexOf(`\n${h}\n`),
      );
      expect(order.every((index) => index > -1)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it('핵심 사실에 종목·팀 만들기 무료·대회 참가비는 대회별·앱 스토어·결과 확정을 싣는다', async () => {
      fetchPublicV1.mockResolvedValue(null);

      const facts = sectionOf(await (await GET()).text(), '## 핵심 사실');

      expect(facts).toContain('축구·풋살·러닝·수영 네 종목');
      expect(facts).toContain('팀 만들기는 현재 무료예요');
      expect(facts).toContain('대회 참가비는 대회마다 주최 측이 정해요');
      expect(facts).toContain(`[App Store](${IOS_APP_STORE_URL})`);
      expect(facts).toContain(`[Google Play](${ANDROID_PLAY_STORE_URL})`);
      expect(facts).toContain('어드민이 확인하면 확정돼요');
    });

    it('자주 묻는 질문 8개는 FAQ_ITEMS 의 질문·답 그대로이고, 근거 링크는 /faq 앵커를 가리킨다', async () => {
      fetchPublicV1.mockResolvedValue(null);

      const faq = sectionOf(await (await GET()).text(), '## 자주 묻는 질문');
      const blocks = faq.split('\n### ').slice(1);

      expect(blocks).toHaveLength(8);
      for (const block of blocks) {
        const [question, answer, source] = block.split('\n');
        const url = new URL(source.replace('근거: ', ''));
        expect(url.pathname).toBe('/faq');
        const anchor = url.hash.slice(1);
        const item = faqById(anchor);
        // 없는 앵커를 가리키면 근거 링크가 /faq 맨 위로만 열린다.
        expect(item, `${anchor} 는 FAQ_ITEMS 에 없는 id`).toBeDefined();
        expect(question).toBe(item!.question);
        // 답은 FAQ 원문 문단을 이어 붙인 것이어야 한다 — 새로 지어낸 문장이 섞이면 /faq 와 어긋난다.
        expect(isOrderedParagraphJoin(answer, item!.answer), `${anchor} 답이 원문 문단의 연결이 아님`).toBe(true);
      }
    });

    it('두 절의 링크에는 유입 표식(from=)이 붙지 않는다', async () => {
      fetchPublicV1.mockResolvedValue(null);

      const body = await (await GET()).text();
      const block = body.slice(body.indexOf('\n## 핵심 사실\n'), body.indexOf('\n## 핵심 페이지\n'));

      expect(block).toContain('/faq#');
      expect(block).not.toMatch(/[?&]from=/);
    });

    it('두 절 모두 대회에 러닝·수영을 약속하는 문장을 담지 않는다', async () => {
      fetchPublicV1.mockResolvedValue(null);

      const body = await (await GET()).text();
      expectNoNonFootballCompetitionClaim(body.slice(body.indexOf('\n## 핵심 사실\n'), body.indexOf('\n## 핵심 페이지\n')));
    });
  });
});
