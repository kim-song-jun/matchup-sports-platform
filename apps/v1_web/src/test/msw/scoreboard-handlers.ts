import { http, HttpResponse, type HttpHandler } from 'msw';
import type { PublicTournamentScheduleResponse } from '@/components/public-game-records/types';
import type { V1TournamentDetail } from '@/types/api';

const API = '*/api/v1';
const TIMESTAMP = '2026-12-06T05:00:00.000Z';

function ok<T>(data: T) {
  return HttpResponse.json({ status: 'success', data, timestamp: TIMESTAMP });
}

function fail(statusCode: number) {
  const code = statusCode === 404 ? 'NOT_FOUND' : 'SERVICE_UNAVAILABLE';
  return HttpResponse.json(
    { status: 'error', statusCode, code, message: '서버 원문', timestamp: TIMESTAMP },
    { status: statusCode },
  );
}

/** 전광판이 읽는 두 공개 응답을 시험이 바꿔 끼울 수 있게 둔 가짜 서버. */
export interface ScoreboardBackend {
  readonly handlers: HttpHandler[];
  /** 일정 요청마다 받은 `cursor`(첫 쪽은 `null`)와 `limit` */
  readonly scheduleRequests: { cursor: string | null; limit: string | null }[];
  readonly detailRequests: { count: number };
  /** 한 쪽짜리 응답으로 바꾼다 */
  setSchedule(response: PublicTournamentScheduleResponse): void;
  /** 쪽마다 다른 응답. `nextCursor` 는 마지막 쪽을 뺀 쪽마다 서버가 채운다 */
  setPages(pages: readonly PublicTournamentScheduleResponse[]): void;
  /** `true` 면 마지막 쪽이어도 늘 `nextCursor` 를 준다 */
  setEndlessCursor(endless: boolean): void;
  setDetail(detail: V1TournamentDetail): void;
  /** 일정 요청을 이 상태 코드로 실패시킨다. `null` 이면 다시 정상 */
  failSchedule(statusCode: number | null): void;
  failDetail(statusCode: number | null): void;
}

export function createScoreboardBackend(initial: {
  detail: V1TournamentDetail;
  schedule: PublicTournamentScheduleResponse;
}): ScoreboardBackend {
  let pages: readonly PublicTournamentScheduleResponse[] = [initial.schedule];
  let detail = initial.detail;
  let endlessCursor = false;
  let scheduleFailure: number | null = null;
  let detailFailure: number | null = null;
  const scheduleRequests: { cursor: string | null; limit: string | null }[] = [];
  const detailRequests = { count: 0 };

  const handlers = [
    http.get(`${API}/tournaments/:id/schedule`, ({ request }) => {
      const query = new URL(request.url).searchParams;
      const cursor = query.get('cursor');
      scheduleRequests.push({ cursor, limit: query.get('limit') });
      if (scheduleFailure !== null) return fail(scheduleFailure);
      const index = cursor === null ? 0 : Number(cursor);
      const page = pages[Math.min(index, pages.length - 1)];
      const hasNext = endlessCursor || index < pages.length - 1;
      return ok({ ...page, nextCursor: hasNext ? String(index + 1) : null });
    }),
    http.get(`${API}/tournaments/:id`, () => {
      detailRequests.count += 1;
      return detailFailure !== null ? fail(detailFailure) : ok(detail);
    }),
  ];

  return {
    handlers,
    scheduleRequests,
    detailRequests,
    setSchedule: (response) => { pages = [response]; },
    setPages: (next) => { pages = next; },
    setEndlessCursor: (endless) => { endlessCursor = endless; },
    setDetail: (next) => { detail = next; },
    failSchedule: (statusCode) => { scheduleFailure = statusCode; },
    failDetail: (statusCode) => { detailFailure = statusCode; },
  };
}
