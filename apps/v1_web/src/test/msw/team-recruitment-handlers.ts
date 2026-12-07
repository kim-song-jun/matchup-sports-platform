import { http, HttpResponse } from 'msw';
import type { V1SaveTeamRecruitmentPayload, V1TeamRecruitmentManager } from '@/types/api';

/**
 * 팀원 모집 설정(GET·POST·PATCH /teams/:teamId/recruitment, /extend, /close)을 서버처럼 흉내 낸다.
 * 상태를 들고 있어 시작 → 저장 → 연장 → 끝내기 흐름을 한 테스트에서 이어 볼 수 있다.
 * 규칙은 API(apps/v1_api/src/teams/team-recruitment.service.ts)와 같다: 잠긴 팀은 409, 이미 모집 중이면 409,
 * 모집 중이 아니면 저장·연장 409, 끝내기는 언제나 성공.
 */
export const TEAM_RECRUITMENT_MSW = {
  teamId: 'team-recruit-1',
  /** 테스트의 '지금'. 종료일은 여기서 30일 뒤다. */
  now: '2026-12-07T03:00:00.000Z',
  positionOptions: [
    { code: 'goleiro', label: '골레이로', goalkeeper: true },
    { code: 'fixo', label: '픽소', goalkeeper: false },
    { code: 'ala', label: '아라', goalkeeper: false },
    { code: 'pivo', label: '피보', goalkeeper: false },
  ],
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

export function teamRecruitmentFixture(overrides: Partial<V1TeamRecruitmentManager> = {}): V1TeamRecruitmentManager {
  return {
    teamId: TEAM_RECRUITMENT_MSW.teamId,
    status: 'closed',
    lockedReason: null,
    positions: [],
    message: null,
    startedAt: null,
    endsAt: null,
    closedAt: null,
    closedReason: null,
    positionOptions: TEAM_RECRUITMENT_MSW.positionOptions.map((option) => ({ ...option })),
    pendingJoinApplicationCount: 0,
    ...overrides,
  };
}

export function createTeamRecruitmentMswHandlers(initial: V1TeamRecruitmentManager = teamRecruitmentFixture()) {
  const state = {
    current: initial,
    requests: [] as Array<{ method: string; path: string; body: unknown }>,
  };
  const base = `*/api/v1/teams/${initial.teamId}/recruitment`;
  const now = () => new Date(TEAM_RECRUITMENT_MSW.now);
  const ok = () => HttpResponse.json({ status: 'success', data: state.current, timestamp: TEAM_RECRUITMENT_MSW.now });
  const conflict = (code: string, message: string) => HttpResponse.json({ status: 'error', statusCode: 409, code, message }, { status: 409 });
  const record = async (request: Request) => {
    const url = new URL(request.url);
    const body = request.method === 'GET' ? undefined : await request.clone().json().catch(() => undefined);
    state.requests.push({ method: request.method, path: url.pathname, body });
    return body;
  };

  const handlers = [
    http.get(base, async ({ request }) => {
      await record(request);
      return ok();
    }),
    http.post(base, async ({ request }) => {
      const body = (await record(request)) as V1SaveTeamRecruitmentPayload;
      if (state.current.lockedReason) return conflict(state.current.lockedReason, '모집을 켤 수 없어요.');
      if (state.current.status === 'open') return conflict('RECRUITMENT_ALREADY_OPEN', '이미 모집 중이에요.');
      state.current = {
        ...state.current,
        status: 'open',
        positions: body.positions,
        message: body.message,
        startedAt: now().toISOString(),
        endsAt: new Date(now().getTime() + 30 * DAY_MS).toISOString(),
        closedAt: null,
        closedReason: null,
      };
      return ok();
    }),
    http.patch(base, async ({ request }) => {
      const body = (await record(request)) as V1SaveTeamRecruitmentPayload;
      if (state.current.status !== 'open') return conflict('RECRUITMENT_NOT_OPEN', '모집 중이 아니에요.');
      state.current = { ...state.current, positions: body.positions, message: body.message };
      return ok();
    }),
    http.post(`${base}/extend`, async ({ request }) => {
      await record(request);
      if (state.current.status !== 'open') return conflict('RECRUITMENT_NOT_OPEN', '모집 중이 아니에요.');
      state.current = { ...state.current, endsAt: new Date(now().getTime() + 30 * DAY_MS).toISOString() };
      return ok();
    }),
    http.post(`${base}/close`, async ({ request }) => {
      await record(request);
      if (state.current.status === 'open') {
        state.current = { ...state.current, status: 'closed', closedAt: now().toISOString(), closedReason: 'manual' };
      }
      return ok();
    }),
  ];

  return { handlers, state };
}
