/**
 * 팀매치 상세 — 목록에 없던 것(상대팀 신청·경기 조건·리그 소속·확정 상대팀)을 보여주는 게
 * 이 화면의 존재 이유다. 라이브 경기 상태는 **일부러 넣지 않는다** — 현장 콘솔의 일이고,
 * 같은 정보를 두 화면이 각자 그리면 어느 쪽이 최신인지 알 수 없게 된다.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1AdminTeamMatchDetail } from '@/types/api';
import AdminTeamMatchDetailPage from './page';

const { hooks, approval, rejection, statusMutation } = vi.hoisted(() => ({
  hooks: { query: {} as Record<string, unknown> },
  approval: { mutateAsync: vi.fn(), isPending: false },
  rejection: { mutateAsync: vi.fn(), isPending: false },
  statusMutation: { mutate: vi.fn(), isPending: false },
}));

vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'tm-1' }) }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: ['status:write'] } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminTeamMatch: () => hooks.query,
  useV1ApproveAdminTeamMatchApplication: () => approval,
  useV1RejectAdminTeamMatchApplication: () => rejection,
  useV1ChangeTeamMatchStatus: () => statusMutation,
}));
vi.mock('@/lib/uuid', () => ({ randomUuid: () => '00000000-0000-4000-8000-000000000099' }));

const DETAIL: V1AdminTeamMatchDetail = {
  platformManaged: false,
  teamMatchId: 'tm-1',
  title: '주말 정기전',
  hostTeamId: 'team-1',
  hostTeamName: '성수 FC',
  league: { leagueId: 'lg-7', title: '가을 리그' },
  sportName: '풋살',
  sportCode: 'futsal',
  sportId: 'sport-1',
  regionId: 'region-1',
  minLevelCode: 'intermediate',
  maxLevelCode: 'intermediate',
  version: '2026-08-01T00:00:00.000Z',
  startAt: '2026-09-01T11:00:00.000Z',
  status: 'recruiting',
  createdAt: '2026-08-01T00:00:00.000Z',
  description: '매너 있는 경기 부탁드려요.',
  imageUrl: '/uploads/team-match.webp',
  levelLabel: '중급',
  regionName: '서울 성동구',
  placeName: '성수 실내풋살장',
  placeAddress: '서울 성동구 어딘가 1',
  endAt: '2026-09-01T13:00:00.000Z',
  deadlineAt: '2026-08-30T11:00:00.000Z',
  approvedApplicantTeamId: 'team-2',
  approvedApplicantTeamName: '왕십리 유나이티드',
  createdByUserId: 'user-3',
  createdByName: '김주장',
  hasGame: true,
  matchFormat: '5v5',
  formatNote: '전후반 20분',
  matchStyle: ['친선', '리그전'],
  genderRule: '남녀 혼성',
  uniformColor: '흰색',
  costNote: '구장비 반반',
  applicationCount: 2,
  applications: [
    { applicationId: 'app-1', status: 'approved', message: '잘 부탁드립니다', applicantTeamId: 'team-2', applicantTeamName: '왕십리 유나이티드', createdAt: '2026-08-10T00:00:00.000Z' },
    { applicationId: 'app-2', status: 'rejected', message: null, applicantTeamId: 'team-3', applicantTeamName: '금호 FC', createdAt: '2026-08-09T00:00:00.000Z' },
  ],
};

function renderWith(query: Record<string, unknown>) {
  hooks.query = query;
  return render(<AdminTeamMatchDetailPage />);
}

const OK = { data: DETAIL, isPending: false, isError: false, error: null, refetch: vi.fn() };

describe('AdminTeamMatchDetailPage', () => {
  beforeEach(() => {
    approval.mutateAsync.mockReset();
    approval.isPending = false;
    rejection.mutateAsync.mockReset();
    rejection.isPending = false;
  });

  it('상대팀 신청을 상태·팀 링크와 함께 보여준다', () => {
    renderWith(OK);

    const section = screen.getByRole('region', { name: '상대팀 신청' });
    expect(within(section).getByText('2건')).toBeInTheDocument();
    expect(within(section).getByRole('link', { name: '왕십리 유나이티드' })).toHaveAttribute('href', '/admin/teams/team-2');
    expect(within(section).getByText('승인')).toBeInTheDocument();
    expect(within(section).getByText('거절')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '승인' })).not.toBeInTheDocument();
  });

  it('리그 소속이면 그 리그로 가는 길을 준다', () => {
    renderWith(OK);
    expect(screen.getByRole('link', { name: /가을 리그/ })).toHaveAttribute('href', '/admin/league-matches/lg-7');
  });

  it('단발 경기면 리그 링크가 없고 요약에 그렇게 적는다', () => {
    renderWith({ ...OK, data: { ...DETAIL, league: null } });

    expect(screen.queryByRole('link', { name: /리그 ·/ })).not.toBeInTheDocument();
    const summary = screen.getByRole('complementary', { name: '팀매치 운영 요약' });
    expect(within(summary).getByText('단발 경기')).toBeInTheDocument();
  });

  it('경기 조건을 목록에 없던 값까지 보여준다', () => {
    renderWith(OK);
    const conditions = screen.getByRole('region', { name: '경기 조건' });
    expect(within(conditions).getByText('중급')).toBeInTheDocument();
    expect(within(conditions).getByText('5v5')).toBeInTheDocument();
    expect(decodeURIComponent(screen.getByRole('img', { name: '상세 이미지 미리보기' }).style.backgroundImage)).toContain('/uploads/team-match.webp');
    expect(decodeURIComponent(screen.getByRole('img', { name: '목록 이미지 미리보기' }).style.backgroundImage)).toContain('/uploads/team-match.webp');
    expect(within(conditions).getByText('친선, 리그전')).toBeInTheDocument();
    expect(within(conditions).getByText('남녀 혼성')).toBeInTheDocument();
  });

  it('서버가 잘라 보낸 목록을 총계처럼 보여주지 않는다', () => {
    // 서버는 최근 50건만 준다. 총계만 적으면 목록이 전부인 것처럼 읽힌다.
    renderWith({ ...OK, data: { ...DETAIL, applicationCount: 57 } });

    const section = screen.getByRole('region', { name: '상대팀 신청' });
    expect(within(section).getByText('2 / 57건')).toBeInTheDocument();
    expect(within(section).getByText('최근 2건만 표시해요.')).toBeInTheDocument();
  });

  it('전부 보여줄 때는 총계만 적는다', () => {
    renderWith(OK);
    const section = screen.getByRole('region', { name: '상대팀 신청' });
    expect(within(section).getByText('2건')).toBeInTheDocument();
    expect(within(section).queryByText(/만 표시해요/)).not.toBeInTheDocument();
  });

  it('빈 문자열은 대시로, 0 은 0 으로 보여준다', () => {
    renderWith({ ...OK, data: { ...DETAIL, placeAddress: '', uniformColor: null } });
    const conditions = screen.getByRole('region', { name: '경기 조건' });
    expect(within(conditions).getAllByText('-').length).toBeGreaterThan(0);
  });

  it('신청이 없으면 빈칸 대신 안내를 보여준다', () => {
    renderWith({ ...OK, data: { ...DETAIL, applications: [], applicationCount: 0 } });
    expect(screen.getByText('아직 신청한 팀이 없어요.')).toBeInTheDocument();
  });

  it('플랫폼 모집에서 첫 번째 신청 팀을 개별 승인한다', async () => {
    approval.mutateAsync.mockResolvedValue({ teamMatchStatus: 'recruiting' });
    renderWith({
      ...OK,
      data: {
        ...DETAIL,
        platformManaged: true,
        hostTeamId: null,
        hostTeamName: null,
        league: null,
        hasGame: false,
        approvedApplicantTeamId: null,
        approvedApplicantTeamName: null,
        applications: [
          { ...DETAIL.applications[0], applicationId: 'app-home', status: 'requested', applicantTeamName: '성수 FC' },
          { ...DETAIL.applications[1], applicationId: 'app-away', status: 'requested', applicantTeamName: '왕십리 FC' },
        ],
      },
    });

    fireEvent.click(screen.getAllByRole('button', { name: '승인' })[0]);

    await waitFor(() => expect(approval.mutateAsync).toHaveBeenCalledWith({
      applicationId: 'app-home',
      body: { clientCommandId: '00000000-0000-4000-8000-000000000099' },
    }));
    expect(screen.getByRole('status')).toHaveTextContent('첫 번째 팀을 승인했어요');
    expect(screen.getAllByText('Teameet 운영').length).toBeGreaterThan(0);
  });

  it('첫 승인 이후 다음 팀을 승인해 매치를 확정한다', async () => {
    approval.mutateAsync.mockResolvedValue({ teamMatchStatus: 'matched' });
    renderWith({
      ...OK,
      data: {
        ...DETAIL,
        platformManaged: true,
        hostTeamId: null,
        hostTeamName: null,
        league: null,
        hasGame: false,
        approvedApplicantTeamId: null,
        approvedApplicantTeamName: null,
        applications: [
          { ...DETAIL.applications[0], applicationId: 'app-home', status: 'approved', applicantTeamName: '성수 FC' },
          { ...DETAIL.applications[1], applicationId: 'app-away', status: 'requested', applicantTeamName: '왕십리 FC' },
        ],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: '승인하고 매치 확정' }));

    await waitFor(() => expect(approval.mutateAsync).toHaveBeenCalledWith({
      applicationId: 'app-away',
      body: { clientCommandId: '00000000-0000-4000-8000-000000000099' },
    }));
    expect(screen.getByRole('status')).toHaveTextContent('두 번째 팀을 승인해 매치를 확정했어요');
  });

  it('플랫폼 모집 신청을 사유와 함께 거절한다', async () => {
    rejection.mutateAsync.mockResolvedValue({ applicationStatus: 'rejected' });
    renderWith({
      ...OK,
      data: {
        ...DETAIL,
        platformManaged: true,
        hostTeamId: null,
        hostTeamName: null,
        league: null,
        approvedApplicantTeamId: null,
        approvedApplicantTeamName: null,
        applications: [
          { ...DETAIL.applications[0], applicationId: 'app-requested', status: 'requested', applicantTeamName: '성수 FC' },
        ],
        applicationCount: 1,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: '거절' }));
    fireEvent.change(screen.getByRole('textbox', { name: '성수 FC 거절 사유' }), { target: { value: '참가 조건이 맞지 않아요.' } });
    fireEvent.click(screen.getByRole('button', { name: '거절 확정' }));

    await waitFor(() => expect(rejection.mutateAsync).toHaveBeenCalledWith({
      applicationId: 'app-requested',
      body: {
        clientCommandId: '00000000-0000-4000-8000-000000000099',
        reason: '참가 조건이 맞지 않아요.',
      },
    }));
    expect(screen.getByRole('status')).toHaveTextContent('참가 신청을 거절했어요');
  });

  it('모집 중인 플랫폼 팀매치에는 수정 경로를 제공한다', () => {
    renderWith({ ...OK, data: { ...DETAIL, platformManaged: true, league: null, tournament: null } });
    expect(screen.getByRole('link', { name: '모집 수정' })).toHaveAttribute('href', '/admin/team-matches/tm-1/edit');
  });

  // 2026-10-01 사용자 결정 — 확정된 친선은 플랫폼 주관이 아니어도 어드민이 고친다.
  it('끝난 일반 친선에는 결과 정정 경로를 준다', () => {
    renderWith({ ...OK, data: { ...DETAIL, league: null, status: 'completed' } });
    expect(screen.getByRole('link', { name: '결과 정정' })).toHaveAttribute('href', '/admin/team-matches/tm-1/record');
  });

  it.each([
    ['아직 안 끝난 친선', { league: null, status: 'matched' as const }],
    ['리그 경기(결과 정정 레인이 따로 있다)', { status: 'completed' as const }],
    ['경기 기록이 없는 친선', { league: null, status: 'completed' as const, hasGame: false }],
  ])('%s 에는 결과 정정 경로가 없다', (_label, patch) => {
    renderWith({ ...OK, data: { ...DETAIL, ...patch } });
    expect(screen.queryByRole('link', { name: '결과 정정' })).not.toBeInTheDocument();
  });

  it('불러오지 못하면 재시도 경로를 준다', () => {
    renderWith({ data: undefined, isPending: false, isError: true, error: new Error('boom'), refetch: vi.fn() });
    expect(screen.getByText('팀매치 정보를 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument();
  });
});


it('대회 경기를 단발 경기로 오인하지 않고 관리자 대회로 연결한다', () => {
  renderWith({ ...OK, data: { ...DETAIL, league: null, tournament: { tournamentId: 'cup-1', title: '가을 컵' }, platformManaged: true } });
  expect(screen.getByRole('link', { name: '대회 · 가을 컵' })).toHaveAttribute('href', '/admin/tournaments/cup-1');
  const summary = screen.getByRole('complementary', { name: '팀매치 운영 요약' });
  expect(within(summary).getByText('대회')).toBeInTheDocument();
  expect(within(summary).getByText('가을 컵')).toBeInTheDocument();
  expect(within(summary).queryByText('단발 경기')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: '모집 수정' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '상태 변경' })).not.toBeInTheDocument();
});

it('단발 팀매치는 상세 화면에서 바로 상태를 바꿀 수 있고, 리그 경기는 상태 변경을 숨긴다', () => {
  statusMutation.mutate.mockReset();
  const { unmount } = renderWith(OK);
  expect(screen.queryByRole('button', { name: '상태 변경' })).not.toBeInTheDocument();
  unmount();

  renderWith({ ...OK, data: { ...DETAIL, league: null, tournament: null } });
  fireEvent.click(screen.getByRole('button', { name: '상태 변경' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('변경할 상태'), { target: { value: 'closed' } });
  fireEvent.change(within(dialog).getByLabelText(/사유/), { target: { value: '운영자 마감' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '확인' }));

  expect(statusMutation.mutate).toHaveBeenCalledWith(
    { id: 'tm-1', status: 'closed', reason: '운영자 마감' },
    expect.anything(),
  );
});
